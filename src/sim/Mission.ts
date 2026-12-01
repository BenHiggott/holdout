// One mission's complete game state and rules, with no dependency on Phaser or the browser.
// The GameScene turns player input into calls on this (orderMove, useSkill...), calls step()
// every frame, and draws what it finds here. Tests and the balance simulator drive it directly.

import { Grid, ORTHO, TILE, type Point } from '../core/grid';
import { Airdrop, Enemy, Soldier, type Blast, type Flare, type Ghost, type LogLine, type Mine, type Tracer } from '../core/entities';
import { Rng } from '../core/rng';
import { pad2 } from '../core/format';
import type { MapDef } from '../data/map';
import {
  AIRDROP, DIG_IN, ENEMIES, EXTRACTION, FLANK, FORTIFY, HEAL_BETWEEN_WAVES, LAST_KNOWN_FADE, ROSTER, START_SUPPLIES,
  SUPPLIES_PER_WAVE, TIME_BETWEEN_WAVES, UPGRADES, VISION_BEYOND_RANGE, planWave, type UpgradeKind, type WavePlan,
} from '../data/units';
import { CHATTER, CHATTER_COOLDOWN, KILL_LINE_CHANCE, SPEECH_GAP, SPEECH_TIME, type ChatterKey } from '../data/chatter';
import { updateEnemy, updateMines, updateSoldier, separateEnemies } from './combat';
import { autoSkill, executeSkill } from './skills';
import { dist, sameTile } from './util';

export type Phase = 'setup' | 'wave' | 'intermission' | 'extract' | 'gameover';
/** How the mission ended. */
export type Outcome = 'extracted' | 'wiped' | 'captured';
/** Where the extraction helicopter is. */
export type ChopperState = 'none' | 'inbound' | 'landed' | 'departing';
/** Something the display may want to react to (screen shake, later sounds). */
export type MissionEvent = { type: 'shake'; duration: number; intensity: number };
/** An order either succeeds (null) or explains why not, for the hint line. */
export type OrderResult = string | null;

export interface MissionOptions {
  map: MapDef;
  /** Roster ids, in key order (1-4). */
  squad: string[];
  /** Per roster id: start with the skill on AUTO? (default true) */
  auto?: Record<string, boolean>;
  fog?: boolean;
  /** Seed for every random roll, so a mission can be replayed exactly. */
  seed?: number;
}

export class Mission {
  readonly map: MapDef;
  readonly grid: Grid;
  readonly rng: Rng;
  soldiers: Soldier[] = [];
  enemies: Enemy[] = [];
  tracers: Tracer[] = [];
  blasts: Blast[] = [];
  ghosts: Ghost[] = [];
  drops: Airdrop[] = [];
  mines: Mine[] = [];
  flares: Flare[] = [];
  log: LogLine[] = [];
  events: MissionEvent[] = [];

  phase: Phase = 'setup';
  outcome: Outcome | null = null;
  wave = 0;
  /** The wave that is coming next (during setup/intermission) or currently attacking. */
  plan!: WavePlan;
  spawnQueue: string[] = [];
  intermission = 0;
  kills = 0;
  score = 0;
  supplies = START_SUPPLIES;
  missionTime = 0;

  /** Extraction: seconds until the helicopter lands, seconds it waits on the ground, seconds until it's out of sight. */
  chopper: ChopperState = 'none';
  chopperEta = 0;
  chopperGround = 0;
  chopperDepart = 0;

  fog: boolean;
  /** 1 where at least one soldier (or a flare) can currently see the tile. */
  visible: Uint8Array;
  visVersion = 0;

  /** Enemy pathing: cost from every tile to the nearest soldier. */
  flowField!: Float32Array;
  private flowKey = '';
  flowTimer = 0;
  visTimer = 0;
  /** Satellite coverage: enemies outdoors are visible through the fog. */
  satellite = false;
  private spawnTimer = 0;
  private dugInLeft = 0;
  private trickleTimer = 0;
  private digInReported = -Infinity;

  constructor(opts: MissionOptions) {
    this.map = opts.map;
    this.grid = new Grid(opts.map);
    this.rng = new Rng(opts.seed);
    this.fog = opts.fog ?? true;
    this.visible = new Uint8Array(this.grid.width * this.grid.height);

    opts.squad.map((id) => ROSTER.find((d) => d.id === id)).forEach((def, i) => {
      if (!def) return;
      const tile = this.grid.starts[i] ?? this.grid.starts[0];
      const soldier = new Soldier(def, this.grid.center(tile), tile);
      soldier.autoSkill = (def.skill.autoable ?? true) && (opts.auto?.[def.id] ?? true);
      this.soldiers.push(soldier);
    });
    this.recomputeFlow();
    this.updateVisibility();
    this.addLog(`SQUAD DEPLOYED: ${this.map.name}. HOLD ${this.map.waves} WAVES, THEN EXTRACT.`);
    this.planNextWave();
  }

  // ───────────────────────────── queries for the display ─────────────────────────────

  zoneName(id: string) { return this.map.zones[id] ?? `ZONE ${id}`; }
  planText(p: WavePlan) { return `${p.kind} FROM ${p.zones.map((z) => this.zoneName(z)).join(' + ')}`; }
  get lzRef() { const c = this.grid.lzCenter(); return this.grid.gridRef(this.grid.tileAt(c.x, c.y)); }
  get dugInCount() { return this.enemies.filter((e) => e.role === 'dugin').length; }
  get attackerCount() { return this.enemies.filter((e) => e.role !== 'dugin').length + this.spawnQueue.length; }
  get extractedCount() { return this.soldiers.filter((s) => s.extracted).length; }
  get active() { return this.phase !== 'gameover'; }

  isVisibleAt(p: Point) {
    if (!this.fog) return true;
    const t = this.grid.tileAt(p.x, p.y);
    return this.grid.inBounds(t.x, t.y) && this.visible[t.y * this.grid.width + t.x] === 1;
  }

  enemyVisible(e: Enemy) { return !this.fog || e.revealed > 0 || this.isVisibleAt(e) || (this.satellite && this.inTheOpen(e)); }

  /** Outdoors, where satellite coverage can see. */
  inTheOpen(p: Point) {
    const t = this.grid.tileAt(p.x, p.y);
    return this.grid.inBounds(t.x, t.y) && !this.grid.isIndoors(t.x, t.y);
  }

  setFog(on: boolean) {
    this.fog = on;
    if (on) this.updateVisibility(); else this.visVersion++;
  }

  // ───────────────────────────── orders ─────────────────────────────

  tileTaken(t: Point, except?: Soldier) {
    return this.soldiers.some((o) => o !== except && o.alive && (
      (o.dest && o.dest.x === t.x && o.dest.y === t.y) ||
      (o.job && o.job.target.x === t.x && o.job.target.y === t.y)));
  }

  orderMove(s: Soldier, px: Point): OrderResult {
    if (!s.alive) return 'THAT SOLDIER CAN\'T ACT';
    const target = this.grid.tileAt(px.x, px.y);
    if (!this.grid.isWalkable(target.x, target.y)) return 'CANNOT MOVE THERE';
    if (this.tileTaken(target, s)) return 'POSITION ALREADY ASSIGNED';
    return this.moveTo(s, target);
  }

  /**
   * Move several soldiers at once. They spread over the nearest free tiles around the point
   * clicked (closest soldier to each spot), instead of all piling onto one tile.
   */
  orderGroupMove(group: Soldier[], px: Point): OrderResult {
    const squad = group.filter((s) => s.alive);
    if (squad.length <= 1) return squad.length ? this.orderMove(squad[0], px) : 'NOBODY SELECTED';
    const g = this.grid;
    const target = g.tileAt(px.x, px.y);
    if (!g.isWalkable(target.x, target.y)) return 'CANNOT MOVE THERE';

    const busy = (t: Point) => this.soldiers.some((o) => !squad.includes(o) && o.alive && (
      (o.dest && o.dest.x === t.x && o.dest.y === t.y) || (o.job && o.job.target.x === t.x && o.job.target.y === t.y)));
    const spots = this.nearbyFreeTiles(target, squad.length, busy);
    if (!spots.length) return 'NO ROOM THERE';

    const unassigned = [...squad];
    let moved = 0, error: OrderResult = null;
    for (const spot of spots) {
      const c = g.center(spot);
      unassigned.sort((a, b) => dist(a, c) - dist(b, c));
      const s = unassigned.shift()!;
      const r = this.moveTo(s, spot);
      if (r) error = r; else moved++;
    }
    return moved ? null : error;
  }

  /** Up to `n` walkable tiles near `from`, nearest first, skipping any that `busy` rules out. */
  nearbyFreeTiles(from: Point, n: number, busy: (t: Point) => boolean): Point[] {
    const g = this.grid;
    const out: Point[] = [];
    const seen = new Set([from.y * g.width + from.x]);
    const queue = [from];
    while (queue.length && out.length < n) {
      const t = queue.shift()!;
      if (!busy(t)) out.push(t);
      if (Math.abs(t.x - from.x) + Math.abs(t.y - from.y) > 8) continue;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = t.x + ox, ny = t.y + oy;
        if (!g.isWalkable(nx, ny) || seen.has(ny * g.width + nx)) continue;
        seen.add(ny * g.width + nx);
        queue.push({ x: nx, y: ny });
      }
    }
    return out;
  }

  /** Send a soldier to a tile (no checks for other soldiers' spots). */
  private moveTo(s: Soldier, target: Point): OrderResult {
    if (!s.alive) return 'THAT SOLDIER CAN\'T ACT';
    const path = this.grid.findPath(this.grid.tileAt(s.x, s.y), target);
    if (!path) return 'NO ROUTE';
    this.cancelJob(s);
    s.path = path;
    s.dest = target;
    s.leanTarget = null;
    this.recomputeFlow();
    return null;
  }

  /** Fire a soldier's skill (at `target` if it needs one). */
  useSkill(s: Soldier, target?: Point): OrderResult {
    if (!s.alive || !this.active) return 'THAT SOLDIER CAN\'T ACT';
    if (s.skillCooldown > 0) return `${s.def.skill.name.toUpperCase()} READY IN ${Math.ceil(s.skillCooldown)}S`;
    return executeSkill(this, s, target);
  }

  toggleAuto(s: Soldier): string {
    if (s.def.skill.autoable === false) return `${s.def.skill.name.toUpperCase()} IS MANUAL ONLY`;
    s.autoSkill = !s.autoSkill;
    return `${s.def.name.toUpperCase()}: AUTO ${s.def.skill.name.toUpperCase()} ${s.autoSkill ? 'ON' : 'OFF'}`;
  }

  skillInRange(s: Soldier, target: Point) {
    return dist(target, s) <= (s.def.skill.range ?? 0) * TILE;
  }

  // ───────────────────────────── waves ─────────────────────────────

  planNextWave() {
    this.plan = planWave(this.wave + 1, [...this.grid.zones.keys()], this.rng);
    const last = this.plan.number === this.map.waves ? ' (FINAL WAVE)' : '';
    this.addLog(`INTEL: WAVE ${pad2(this.plan.number)}${last} ${this.planText(this.plan)}`, 'warn');
  }

  /** Begin the planned wave now (from setup, or to cut a break short). */
  startNextWave() {
    if (this.phase !== 'setup' && this.phase !== 'intermission') return;
    this.wave = this.plan.number;
    this.spawnQueue = [...this.plan.types];
    this.dugInLeft = this.plan.dugIn;
    this.spawnTimer = 0;
    this.phase = 'wave';
    this.addLog(`WAVE ${pad2(this.wave)}/${pad2(this.map.waves)} INBOUND: ${this.spawnQueue.length} HOSTILES`, 'alert');
  }

  spawnEnemy(type: string, zones: string[], hpScale: number) {
    const tiles = zones.flatMap((z) => this.grid.zones.get(z) ?? []);
    const c = this.grid.center(this.rng.pick(tiles));
    const e = new Enemy(ENEMIES[type], c.x + this.rng.range(-6, 6), c.y + this.rng.range(-6, 6), hpScale, this.rng.next());
    if (type === 'gunman' && this.dugInLeft > 0 && this.dugInCount < DIG_IN.maxAlive) {
      this.dugInLeft--;
      e.role = 'dugin';
      e.hold = this.pickHoldTile(e);
      e.holdPath = (e.hold && this.grid.findPath(this.grid.tileAt(e.x, e.y), e.hold)) || [];
    } else {
      // not every attacker takes the obvious line: some swing round to a flank, some hang back
      if (this.rng.chance(FLANK.chance[type] ?? 0)) e.route = this.flankRoute(e);
      if (this.rng.chance(FLANK.hesitateChance)) e.hesitate = this.rng.range(0, FLANK.hesitateMax[type] ?? 0);
    }
    this.enemies.push(e);
    return e;
  }

  /** A path to open ground off to one side of the squad, so this enemy arrives from a flank. */
  flankRoute(e: Enemy): Point[] {
    const g = this.grid;
    const squad = this.soldiers.filter((s) => s.alive);
    if (!squad.length) return [];
    const c = { x: squad.reduce((a, s) => a + s.x, 0) / squad.length, y: squad.reduce((a, s) => a + s.y, 0) / squad.length };
    const from = g.tileAt(e.x, e.y);
    const direct = this.flowField[from.y * g.width + from.x];
    const approach = Math.atan2(e.y - c.y, e.x - c.x);
    for (let attempt = 0; attempt < 6; attempt++) {
      const side = this.rng.chance(0.5) ? 1 : -1;
      const angle = approach + side * this.rng.range(FLANK.minAngle, FLANK.maxAngle) * (Math.PI / 180);
      const d = this.rng.range(FLANK.minDist, FLANK.maxDist) * TILE;
      const want = g.tileAt(c.x + Math.cos(angle) * d, c.y + Math.sin(angle) * d);
      const spot = this.nearbyFreeTiles(want, 12, () => false).find((t) => g.get(t.x, t.y) === 'ground' && !g.isIndoors(t.x, t.y));
      if (!spot) continue;
      const path = g.findPath(from, spot);
      // a detour, not a tour of the whole map
      if (path && path.length <= (Number.isFinite(direct) ? direct * 1.8 + 10 : 60)) return path;
    }
    return [];
  }

  /** Somewhere near the landing zone with cover (or room for sandbags), not already taken. */
  private pickHoldTile(e: Enemy): Point | null {
    const g = this.grid;
    const c = g.lzCenter();
    const lz = g.tileAt(c.x, c.y);
    const taken = this.enemies.filter((o) => o.hold).map((o) => o.hold!);
    const from = g.tileAt(e.x, e.y);
    const candidates: { t: Point; score: number }[] = [];
    for (let y = lz.y - DIG_IN.radius; y <= lz.y + DIG_IN.radius; y++) {
      for (let x = lz.x - DIG_IN.radius; x <= lz.x + DIG_IN.radius; x++) {
        if (g.get(x, y) !== 'ground' || g.isLz(x, y) || g.isIndoors(x, y)) continue;
        const d = Math.hypot(x - lz.x, y - lz.y);
        if (d < 2.5 || d > DIG_IN.radius) continue;
        if (taken.some((t) => Math.abs(t.x - x) + Math.abs(t.y - y) < 2)) continue;
        const cover = ORTHO.filter(([ox, oy]) => g.coverOf(x + ox, y + oy) !== 'none').length;
        candidates.push({ t: { x, y }, score: cover * 2 + this.rng.next() * 3 });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const cand of candidates.slice(0, 8)) if (g.findPath(from, cand.t)) return cand.t;
    return null;
  }

  // ───────────────────────────── extraction ─────────────────────────────

  startExtraction() {
    this.phase = 'extract';
    this.chopper = 'inbound';
    this.chopperEta = EXTRACTION.chopperEta;
    this.chopperGround = EXTRACTION.groundTime;
    this.chopperDepart = EXTRACTION.departTime;
    this.trickleTimer = 2;
    this.addLog(`ALL ${this.map.waves} WAVES HELD. EXFIL APPROVED.`, 'warn');
    this.addLog(`CHOPPER INBOUND TO ${this.map.lz} (${this.lzRef}), ETA ${EXTRACTION.chopperEta}S.`, 'warn');
    const n = this.dugInCount;
    if (n) this.addLog(`WARNING: ${n} ${n === 1 ? 'HOSTILE' : 'HOSTILES'} DUG IN AROUND THE LZ.`, 'alert');
    const caller = this.soldiers.find((s) => s.def.id === 'radio' && s.alive) ?? this.soldiers.find((s) => s.alive);
    if (caller) this.chatter(caller, 'exfil', {}, true);
  }

  private updateExtraction(dt: number) {
    // the enemy keeps coming while you make a run for it
    this.trickleTimer -= dt;
    if (this.trickleTimer <= 0) {
      this.trickleTimer = EXTRACTION.trickleInterval;
      this.spawnEnemy(this.rng.chance(0.5) ? 'rusher' : 'gunman', [this.rng.pick([...this.grid.zones.keys()])], this.plan.hpScale);
    }

    if (this.chopper === 'inbound') {
      this.chopperEta -= dt;
      if (this.chopperEta <= 0) {
        this.chopper = 'landed';
        this.addLog(`CHOPPER ON THE GROUND AT ${this.map.lz}. ${EXTRACTION.groundTime}S TO DUST OFF.`, 'alert');
      }
      return;
    }
    if (this.chopper === 'landed') {
      for (const s of this.soldiers) {
        if (!s.alive) continue;
        const t = this.grid.tileAt(s.x, s.y);
        if (!this.grid.isLz(t.x, t.y)) continue;
        s.extracted = true;
        s.path = [];
        this.cancelJob(s);
        this.chatter(s, 'aboard', {}, true);
      }
      this.chopperGround -= dt;
      if (!this.soldiers.some((s) => s.alive) || this.chopperGround <= 0) this.startDeparture();
      return;
    }
    if (this.chopper === 'departing') {
      this.chopperDepart -= dt;
      if (this.chopperDepart <= 0) this.endMission();
    }
  }

  /** Dust off: the helicopter lifts and flies away; anyone not aboard is left behind. */
  private startDeparture() {
    this.chopper = 'departing';
    this.chopperDepart = EXTRACTION.departTime;
    const aboard = this.extractedCount;
    this.addLog(`DUST OFF. ${aboard} OF ${this.soldiers.length} ON BOARD.`, aboard ? 'warn' : 'alert');
    for (const s of this.soldiers) if (s.alive) this.chatter(s, 'leftBehind', {}, true);
  }

  private endMission() {
    const out = this.extractedCount;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      s.captured = true;
      s.path = [];
      this.addLog(`${s.def.name.toUpperCase()} WAS LEFT BEHIND. CAPTURED.`, 'alert');
    }
    const captured = this.soldiers.filter((s) => s.captured).length;
    this.outcome = out > 0 ? 'extracted' : captured > 0 ? 'captured' : 'wiped';
    if (this.outcome === 'extracted') {
      this.score += out * 250;
      this.addLog(`CHOPPER IS CLEAR. ${out} OF ${this.soldiers.length} EXTRACTED.`, 'warn');
    } else if (this.outcome === 'captured') {
      this.addLog('NOBODY MADE IT ONTO THE CHOPPER.', 'alert');
    } else {
      this.addLog('ALL UNITS LOST.', 'alert');
    }
    this.chopper = 'none';
    this.phase = 'gameover';
  }

  // ───────────────────────────── airdrops ─────────────────────────────

  /** Can a crate land here? Open ground outside, away from enemy entries and the landing zone. */
  dropTileOk(t: Point): boolean {
    const g = this.grid;
    if (g.get(t.x, t.y) !== 'ground' || g.isIndoors(t.x, t.y) || g.isLz(t.x, t.y)) return false;
    for (const tiles of g.zones.values()) {
      if (tiles.some((z) => Math.hypot(z.x - t.x, z.y - t.y) < AIRDROP.minDistanceFromEntry)) return false;
    }
    return !this.drops.some((d) => d.tile.x === t.x && d.tile.y === t.y);
  }

  scheduleDrop(at?: Point, fallTime: number = AIRDROP.fallTime) {
    const g = this.grid;
    let tile = at && this.dropTileOk(at) ? at : null;
    if (!tile) {
      // somewhere outside, a short dash from the squad: close enough to tempt, far enough to hurt
      const squad = this.soldiers.filter((s) => s.alive);
      const reach = g.distanceField(squad.map((s) => g.tileAt(s.x, s.y)), 'soldier');
      const options: Point[] = [];
      for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) {
        const d = reach[y * g.width + x];
        if (d >= 5 && d <= 14 && this.dropTileOk({ x, y })) options.push({ x, y });
      }
      if (!options.length) return null;
      tile = this.rng.pick(options);
    }
    const kinds = Object.keys(UPGRADES) as UpgradeKind[];
    // satellite coverage only helps in the fog, and one uplink is enough
    const weight = (k: UpgradeKind) =>
      k === 'satellite' && (!this.fog || this.satellite || this.drops.some((d) => d.kind === 'satellite')) ? 0 : UPGRADES[k].weight;
    let roll = this.rng.next() * kinds.reduce((a, k) => a + weight(k), 0);
    const kind = kinds.find((k) => (roll -= weight(k)) < 0) ?? 'supplies';
    const c = g.center(tile);
    const drop = new Airdrop(tile, c.x, c.y, kind, fallTime);
    this.drops.push(drop);
    this.addLog(`AIRDROP INBOUND: ${UPGRADES[kind].name} AT ${g.gridRef(tile)}.`, 'warn');
    return drop;
  }

  private updateDrops(dt: number) {
    for (const d of this.drops) {
      if (!d.landed) d.fall -= dt; else d.age += dt;
    }
    // soldiers standing still on a landed crate open it
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const d = this.drops.find((o) => o.landed && sameTile(this.grid, s, o.tile));
      if (!d || s.moving) { s.opening = 0; continue; }
      s.opening += dt;
      if (s.opening >= AIRDROP.openTime) {
        s.opening = 0;
        this.applyUpgrade(s, d.kind);
        this.drops = this.drops.filter((o) => o !== d);
      }
    }
    for (const d of this.drops) if (d.age > AIRDROP.lifetime) this.addLog(`AIRDROP AT ${this.grid.gridRef(d.tile)} LOST.`);
    this.drops = this.drops.filter((d) => d.age <= AIRDROP.lifetime);
  }

  applyUpgrade(s: Soldier, kind: UpgradeKind) {
    const u = UPGRADES[kind];
    if (u.max !== undefined) {
      const have = s.upgrades[kind] ?? 0;
      if (have >= u.max) {
        this.supplies += 3;
        this.say(s, 'ALREADY KITTED OUT. +3 SUPPLIES INSTEAD.', true);
        return;
      }
      s.upgrades[kind] = have + 1;
      if (kind === 'armour') s.hp += 30;
      this.chatter(s, 'crate', { item: `${u.name} (${u.short} ${have + 1})` }, true, 'warn');
    } else if (kind === 'medkit') {
      for (const o of this.soldiers) if (o.alive) o.hp = o.maxHp;
      this.say(s, 'MEDKITS! EVERYONE PATCH UP.', true, 'warn');
    } else if (kind === 'supplies') {
      this.supplies += 6;
      this.say(s, '+6 SUPPLIES. LET\'S BUILD.', true, 'warn');
    } else if (kind === 'ammo') {
      for (const o of this.soldiers) o.skillCooldown = 0;
      this.say(s, 'AMMO AND CHARGES. ALL SKILLS READY.', true, 'warn');
    } else if (kind === 'satellite') {
      this.satellite = true;
      this.say(s, 'UPLINK IS UP. EYES ON ANYTHING IN THE OPEN.', true, 'warn');
      this.addLog('SATELLITE COVERAGE ONLINE: ENEMIES OUTDOORS ARE TRACKED.', 'warn');
    }
    this.blasts.push({ x: s.x, y: s.y, radius: TILE, kind: 'built', life: 0.5, maxLife: 0.5 });
  }

  // ───────────────────────────── fortify ─────────────────────────────

  fortifyCost(s: Soldier | null, kind: 'sandbags' | 'board') {
    return Math.max(1, FORTIFY[kind].cost - (s?.def.fortifyDiscount ?? 0));
  }

  /** What fortification (if any) soldier `s` could build on a tile, and why not if not. */
  fortifyOption(t: Point, s: Soldier | null): { kind: 'sandbags' | 'board'; cost: number } | { error: string } {
    const g = this.grid;
    if (!g.inBounds(t.x, t.y)) return { error: 'OUT OF BOUNDS' };
    const type = g.get(t.x, t.y);
    let kind: 'sandbags' | 'board';
    if (type === 'window' || type === 'broken') kind = 'board';
    else if (type === 'ground' || type === 'floor' || type === 'door') kind = 'sandbags';
    else return { error: 'CAN\'T FORTIFY THERE' };
    if ([...g.zones.values()].some((z) => z.some((p) => p.x === t.x && p.y === t.y))) return { error: 'TOO CLOSE TO THE ENEMY ENTRY' };
    if (g.isLz(t.x, t.y)) return { error: 'KEEP THE LANDING ZONE CLEAR' };
    if (this.drops.some((d) => d.tile.x === t.x && d.tile.y === t.y)) return { error: 'THERE\'S A SUPPLY CRATE THERE' };
    if (this.tileTaken(t)) return { error: 'A SOLDIER IS USING THAT TILE' };
    if (this.soldiers.some((o) => o.alive && sameTile(g, o, t))) return { error: 'A SOLDIER IS STANDING THERE' };
    const cost = this.fortifyCost(s, kind);
    if (this.supplies < cost) return { error: `NEED ${cost} SUPPLIES` };
    return { kind, cost };
  }

  orderFortify(s: Soldier, t: Point): OrderResult {
    if (!s.alive) return 'THAT SOLDIER CAN\'T ACT';
    const opt = this.fortifyOption(t, s);
    if ('error' in opt) return opt.error;

    // Work from the nearest free tile beside the target (from inside, for windows, if possible).
    const here = this.grid.tileAt(s.x, s.y);
    let best: { spot: Point; path: Point[]; score: number } | null = null;
    for (const [ox, oy] of ORTHO) {
      const spot = { x: t.x + ox, y: t.y + oy };
      if (!this.grid.isWalkable(spot.x, spot.y) || this.tileTaken(spot, s)) continue;
      const path = spot.x === here.x && spot.y === here.y ? [] : this.grid.findPath(here, spot);
      if (!path) continue;
      const score = path.length + (opt.kind === 'board' && !this.grid.isIndoors(spot.x, spot.y) ? 20 : 0);
      if (!best || score < best.score) best = { spot, path, score };
    }
    if (!best) return 'NO WAY TO REACH THAT SPOT';

    this.cancelJob(s);
    this.supplies -= opt.cost;
    const time = FORTIFY[opt.kind].time / (s.def.buildSpeed ?? 1);
    s.job = { kind: opt.kind, target: t, spot: best.spot, progress: 0, time, cost: opt.cost };
    s.path = best.path;
    s.dest = best.spot;
    s.leanTarget = null;
    this.recomputeFlow();
    return null;
  }

  cancelJob(s: Soldier) {
    if (!s.job) return;
    this.supplies += s.job.cost;
    s.job = null;
  }

  /** One tick of building for a soldier at their work spot. */
  workOnJob(s: Soldier, dt: number) {
    const job = s.job!;
    job.progress += dt;
    s.aim = this.grid.center(job.target);
    if (job.progress < job.time) return;

    const t = job.target;
    const type = this.grid.get(t.x, t.y);
    const c = this.grid.center(t);
    const blocked = this.enemies.some((e) => dist(e, c) < TILE * 0.7);
    const valid = job.kind === 'board' ? (type === 'window' || type === 'broken') : (type === 'ground' || type === 'floor' || type === 'door');
    s.job = null;
    if (!valid || blocked) {
      this.supplies += job.cost;
      this.say(s, `CAN'T BUILD AT ${this.grid.gridRef(t)}.`, true);
      return;
    }
    this.grid.build(t, job.kind === 'board' ? 'boarded' : 'sandbags');
    this.blasts.push({ x: c.x, y: c.y, radius: TILE * 0.8, kind: 'built', life: 0.5, maxLife: 0.5 });
    this.say(s, `${job.kind === 'board' ? 'WINDOW BOARDED' : 'SANDBAGS UP'} AT ${this.grid.gridRef(t)}.`, true);
    this.mapChanged();
  }

  // ───────────────────────────── fog of war ─────────────────────────────

  updateVisibility() {
    this.visTimer = 0.15;
    const g = this.grid;
    const vis = this.visible;
    vis.fill(0);
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const r = s.range + VISION_BEYOND_RANGE + (s.def.visionBonus ?? 0);
      const st = g.tileAt(s.x, s.y);
      const eyes = g.leanPoints(s);
      for (let y = Math.max(0, st.y - r); y <= Math.min(g.height - 1, st.y + r); y++) {
        for (let x = Math.max(0, st.x - r); x <= Math.min(g.width - 1, st.x + r); x++) {
          const i = y * g.width + x;
          if (vis[i] || (x - st.x) ** 2 + (y - st.y) ** 2 > r * r) continue;
          const c = g.center({ x, y });
          if (eyes.some((e) => g.hasLineOfSight(e, c))) vis[i] = 1;
        }
      }
    }
    // flares light everything around them
    for (const f of this.flares) {
      const ft = g.tileAt(f.x, f.y), r = Math.ceil(f.radius / TILE);
      for (let y = ft.y - r; y <= ft.y + r; y++) for (let x = ft.x - r; x <= ft.x + r; x++) {
        if (g.inBounds(x, y) && dist(g.center({ x, y }), f) <= f.radius) vis[y * g.width + x] = 1;
      }
    }
    this.visVersion++;
  }

  /** Leave a fading "last known position" marker for enemies that just slipped out of sight. */
  private trackSightings(dt: number) {
    for (const e of this.enemies) {
      const v = this.enemyVisible(e);
      if (e.seen && !v && e.alive) this.ghosts.push({ x: e.x, y: e.y, age: 0, heavy: e.def.id === 'heavy' });
      e.seen = v;
    }
    for (const gh of this.ghosts) gh.age += dt;
    this.ghosts = this.ghosts.filter((gh) => gh.age < LAST_KNOWN_FADE && !this.isVisibleAt(gh));
  }

  // ───────────────────────────── the simulation tick ─────────────────────────────

  step(dt: number) {
    if (this.phase === 'gameover') return;
    if (this.phase !== 'setup') this.missionTime += dt;
    for (const s of this.soldiers) if (s.speech && (s.speech.ttl -= dt) <= 0) s.speech = null;

    if (this.phase === 'wave' && this.spawnQueue.length) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = this.plan.spawnInterval;
        this.spawnEnemy(this.spawnQueue.pop()!, this.plan.zones, this.plan.hpScale);
      }
    }
    if (this.phase === 'extract') this.updateExtraction(dt);
    if (!this.active) return; // the helicopter may have just left

    this.flowTimer -= dt;
    if (this.flowTimer <= 0) this.recomputeFlow();

    for (const s of this.soldiers) s.threatCover = null;
    for (const e of this.enemies) if (e.alive) updateEnemy(this, e, dt);
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      updateSoldier(this, s, dt);
      s.autoTimer -= dt;
      if (s.autoTimer <= 0) { s.autoTimer = 0.25; autoSkill(this, s); }
    }
    separateEnemies(this);
    updateMines(this, dt);
    this.updateDrops(dt);

    const before = this.enemies.length;
    this.enemies = this.enemies.filter((e) => e.alive);
    this.kills += before - this.enemies.length;

    for (const f of this.flares) f.life -= dt;
    const flaresBefore = this.flares.length;
    this.flares = this.flares.filter((f) => f.life > 0);
    if (this.flares.length !== flaresBefore) this.visTimer = 0;
    this.visTimer -= dt;
    // sightlines only matter with fog of war on (with it off, everything is visible anyway)
    if (this.fog && this.visTimer <= 0) this.updateVisibility();
    this.trackSightings(dt);

    for (const t of this.tracers) t.life -= dt;
    this.tracers = this.tracers.filter((t) => t.life > 0);
    for (const b of this.blasts) b.life -= dt;
    this.blasts = this.blasts.filter((b) => b.life > 0);

    this.updateWaveFlow(dt);

    // everyone dead (or everyone left aboard a chopper that hasn't gone yet: that's handled above)
    if (this.active && !this.soldiers.some((s) => s.alive) && !(this.phase === 'extract' && this.extractedCount > 0)) this.endMission();
  }

  /** A wave is over when every attacker is down (dug-in enemies stay behind and wait). */
  private updateWaveFlow(dt: number) {
    if (this.phase === 'wave' && this.attackerCount === 0) {
      for (const s of this.soldiers) if (s.alive) s.hp = Math.min(s.maxHp, s.hp + HEAL_BETWEEN_WAVES);
      this.ghosts = [];
      if (this.wave >= this.map.waves) {
        this.startExtraction();
        return;
      }
      this.phase = 'intermission';
      this.intermission = TIME_BETWEEN_WAVES;
      this.supplies += SUPPLIES_PER_WAVE;
      this.addLog(`WAVE ${pad2(this.wave)} REPELLED. +${HEAL_BETWEEN_WAVES} HP, +${SUPPLIES_PER_WAVE} SUPPLIES.`);
      if (this.wave >= AIRDROP.firstAfterWave) this.scheduleDrop();
      this.planNextWave();
    } else if (this.phase === 'intermission') {
      this.intermission -= dt;
      if (this.intermission <= 0) this.startNextWave();
    }
  }

  recomputeFlow() {
    this.flowTimer = 0.4;
    const sources = this.soldiers.filter((s) => s.alive).map((s) => this.grid.tileAt(s.x, s.y));
    // nothing to redo if no soldier has changed tile and nothing was built or destroyed
    const key = `${this.grid.version}|${sources.map((t) => `${t.x},${t.y}`).join(' ')}`;
    if (key === this.flowKey) return;
    this.flowKey = key;
    this.flowField = this.grid.distanceField(sources, 'enemy');
  }

  /** Something was built or destroyed: paths and sightlines need refreshing. */
  mapChanged() {
    this.recomputeFlow();
    this.visTimer = 0;
  }

  // ───────────────────────────── damage and chatter ─────────────────────────────

  damageEnemy(e: Enemy, amount: number, by?: Soldier) {
    if (!e.alive) return;
    e.hp -= amount;
    e.hitFlash = 0.08;
    if (e.hp > 0) return;
    this.score += e.def.score + (e.role === 'dugin' ? 15 : 0);
    if (!by) return;
    by.kills++;
    if (by.alive && this.rng.chance(KILL_LINE_CHANCE)) this.chatter(by, 'kill');
  }

  damageSoldier(s: Soldier, amount: number) {
    s.hp = Math.max(0, s.hp - amount);
    s.hurtFlash = 0.15;
    if (!s.dead) {
      const frac = s.hp / s.maxHp;
      if (frac < 0.35) this.chatter(s, 'hurt');
      else if (frac < 0.75) this.chatter(s, 'hit');
      return;
    }
    s.path = [];
    s.dest = null;
    s.job = null;
    s.leanTarget = null;
    s.speech = null;
    s.diedAt = this.missionTime;
    this.addLog(`${s.def.name.toUpperCase()} IS DOWN!`, 'alert');
    const buddy = this.soldiers.filter((o) => o.alive).sort((a, b) => dist(a, s) - dist(b, s))[0];
    if (buddy) this.chatter(buddy, 'manDown', { name: s.def.name.toUpperCase() }, true);
    this.recomputeFlow();
  }

  /**
   * A soldier says something: it shows over their head and goes in the comms log.
   * Urgent lines always get through; others wait until the soldier hasn't spoken for a moment.
   */
  say(s: Soldier, text: string, urgent = false, level: LogLine['level'] = 'info') {
    if (!urgent && this.missionTime - s.lastSpoke < SPEECH_GAP) return false;
    s.speech = { text, ttl: SPEECH_TIME };
    s.lastSpoke = this.missionTime;
    this.addLog(`${s.def.name.toUpperCase()}: ${text}`, level);
    return true;
  }

  /** Pick a line of the given kind (sometimes one of the soldier's own) and say it. */
  chatter(s: Soldier, key: ChatterKey, vars: Record<string, string> = {}, urgent = false, level: LogLine['level'] = 'info') {
    const last = s.chatterAt[key] ?? -Infinity;
    if (!urgent && this.missionTime - last < CHATTER_COOLDOWN[key]) return;
    const own = s.def.lines?.[key];
    let line = this.rng.pick(own && this.rng.chance(0.5) ? own : CHATTER[key]);
    for (const [k, v] of Object.entries(vars)) line = line.split(`{${k}}`).join(v);
    if (this.say(s, line, urgent, level)) s.chatterAt[key] = this.missionTime;
  }

  reportDigIn() {
    if (this.missionTime - this.digInReported < 20) return;
    this.digInReported = this.missionTime;
    this.addLog(`INTEL: HOSTILES DIGGING IN NEAR ${this.map.lz}.`, 'warn');
  }

  shake(duration: number, intensity: number) { this.events.push({ type: 'shake', duration, intensity }); }

  addLog(text: string, level: LogLine['level'] = 'info') {
    this.log.push({ time: this.missionTime, text, level });
    if (this.log.length > 60) this.log.shift();
  }
}
