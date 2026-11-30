import Phaser from 'phaser';
import { Grid, ORTHO, TILE, type Cover, type Point } from '../core/grid';
import {
  Airdrop, Enemy, Soldier,
  type Blast, type Flare, type Ghost, type LogLine, type Mine, type Tracer,
} from '../core/entities';
import { MAPS, type MapDef } from '../data/map';
import {
  AIRDROP, AUTO_SKILL, COVER_HIT_MULTIPLIER, DEFAULT_SQUAD, DIG_IN, ENEMIES, EXTRACTION, FORTIFY,
  GUNMAN_ADVANCE_TIME, GUNMAN_HOLD_TIME, HEAL_BETWEEN_WAVES, LAST_KNOWN_FADE, MUZZLE_FLASH_REVEAL, ROSTER,
  START_SUPPLIES, SUPPLIES_PER_WAVE, TIME_BETWEEN_WAVES, UPGRADES, VAULT_SPEED_MULTIPLIER, VISION_BEYOND_RANGE,
  planWave, type UpgradeKind, type WavePlan,
} from '../data/units';
import { Renderer, LAYOUT } from '../ui/Renderer';
import { pad2 } from '../core/format';

export type Phase = 'setup' | 'wave' | 'intermission' | 'extract' | 'gameover';
/** What a left-click on the map will do for the selected soldier. */
export type OrderMode = 'move' | 'skill' | 'fortify';
/** How the mission ended. */
export type Outcome = 'extracted' | 'wiped' | 'missed';

const COVER_RANK: Record<Cover, number> = { none: 0, half: 1, full: 2 };

export class GameScene extends Phaser.Scene {
  map!: MapDef;
  grid!: Grid;
  soldiers: Soldier[] = [];
  enemies: Enemy[] = [];
  tracers: Tracer[] = [];
  blasts: Blast[] = [];
  ghosts: Ghost[] = [];
  drops: Airdrop[] = [];
  mines: Mine[] = [];
  flares: Flare[] = [];
  log: LogLine[] = [];

  phase: Phase = 'setup';
  outcome: Outcome | null = null;
  paused = false;
  wave = 0;
  /** The wave that is coming next (during setup/intermission) or currently attacking. */
  plan!: WavePlan;
  spawnQueue: string[] = [];
  intermission = 0;
  kills = 0;
  score = 0;
  supplies = START_SUPPLIES;
  missionTime = 0;

  /** Extraction: seconds until the helicopter lands, then seconds it waits on the ground. */
  chopperEta = 0;
  chopperGround = 0;
  get chopperLanded() { return this.phase === 'extract' && this.chopperEta <= 0; }

  selected = -1;
  mode: OrderMode = 'move';
  pointer: Point = { x: -1000, y: -1000 };
  hint = '';
  hintTimer = 0;
  /** The setup briefing box closes once the player starts giving orders. */
  briefingOpen = true;

  fog = true;
  /** 1 where at least one soldier (or a flare) can currently see the tile. */
  visible!: Uint8Array;
  visVersion = 0;

  private spawnTimer = 0;
  private dugInLeft = 0;
  private trickleTimer = 0;
  private flowField!: Float32Array;
  private flowTimer = 0;
  private visTimer = 0;
  private lastCallout = new Map<Soldier, number>();
  private digInReported = 0;
  private view!: Renderer;

  constructor() { super('Game'); }

  create() {
    this.map = MAPS[this.registry.get('mapIndex') ?? 0] ?? MAPS[0];
    this.grid = new Grid(this.map);
    this.soldiers = [];
    this.enemies = [];
    this.tracers = [];
    this.blasts = [];
    this.ghosts = [];
    this.drops = [];
    this.mines = [];
    this.flares = [];
    this.log = [];
    this.phase = 'setup';
    this.outcome = null;
    this.paused = false;
    this.wave = 0;
    this.kills = 0;
    this.score = 0;
    this.supplies = START_SUPPLIES;
    this.missionTime = 0;
    this.chopperEta = 0;
    this.chopperGround = 0;
    this.selected = 0;
    this.mode = 'move';
    this.briefingOpen = true;
    this.digInReported = 0;
    this.fog = this.registry.get('fog') ?? true;
    this.visible = new Uint8Array(this.grid.width * this.grid.height);
    this.lastCallout.clear();

    const squadIds: string[] = this.registry.get('squad') ?? DEFAULT_SQUAD;
    const auto: Record<string, boolean> = this.registry.get('autoSkills') ?? {};
    squadIds.map((id) => ROSTER.find((d) => d.id === id)).filter((d) => !!d).forEach((def, i) => {
      const tile = this.grid.starts[i] ?? this.grid.starts[0];
      const soldier = new Soldier(def!, this.grid.center(tile), tile);
      soldier.autoSkill = (def!.skill.autoable ?? true) && (auto[def!.id] ?? true);
      this.soldiers.push(soldier);
    });
    this.recomputeFlow();
    this.updateVisibility();

    this.view = new Renderer(this);
    this.setupInput();
    this.addLog(`SQUAD DEPLOYED: ${this.map.name}. HOLD ${this.map.waves} WAVES, THEN EXTRACT.`);
    this.planNextWave();
  }

  zoneName(id: string) { return this.map.zones[id] ?? `ZONE ${id}`; }
  planText(p: WavePlan) { return `${p.kind} FROM ${p.zones.map((z) => this.zoneName(z)).join(' + ')}`; }
  get lzRef() { return this.grid.gridRef(this.grid.tileAt(this.grid.lzCenter().x, this.grid.lzCenter().y)); }
  get dugInCount() { return this.enemies.filter((e) => e.role === 'dugin').length; }
  get extractedCount() { return this.soldiers.filter((s) => s.extracted).length; }

  // ───────────────────────────────────────── input ─────────────────────────────────────────

  private setupInput() {
    this.input.mouse?.disableContextMenu();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => { this.pointer = { x: p.worldX, y: p.worldY }; });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onClick(p));

    const kb = this.input.keyboard!;
    kb.on('keydown-SPACE', () => this.togglePause());
    kb.on('keydown-Q', () => this.activateSkill());
    kb.on('keydown-B', () => this.toggleFortify());
    kb.on('keydown-A', () => this.toggleAutoSkill());
    kb.on('keydown-ESC', () => this.cancelOrDeselect());
    kb.on('keydown-ENTER', () => this.startNextWave());
    kb.on('keydown-R', () => { if (this.phase === 'gameover') this.scene.restart(); });
    kb.on('keydown-M', () => { if (this.phase === 'setup' || this.phase === 'gameover') this.scene.start('Menu'); });
    kb.on('keydown-F', () => {
      this.fog = !this.fog;
      this.registry.set('fog', this.fog);
      this.visVersion++;
      this.showHint(`FOG OF WAR ${this.fog ? 'ON' : 'OFF'}`);
    });
    ['ONE', 'TWO', 'THREE', 'FOUR'].forEach((k, i) => kb.on(`keydown-${k}`, () => this.select(i)));
  }

  private onClick(p: Phaser.Input.Pointer) {
    if (this.phase === 'gameover') { this.scene.restart(); return; }
    if (p.rightButtonDown()) { this.cancelOrDeselect(); return; }
    const x = p.worldX, y = p.worldY;

    // unit cards in the bottom console
    if (p.y >= LAYOUT.hudTop) {
      const i = Math.floor((p.x - LAYOUT.cardX) / (LAYOUT.cardW + LAYOUT.cardGap));
      const inCard = (p.x - LAYOUT.cardX) % (LAYOUT.cardW + LAYOUT.cardGap) <= LAYOUT.cardW;
      if (i >= 0 && i < this.soldiers.length && inCard) {
        if (this.selected === i) this.activateSkill(); else this.select(i);
      }
      return;
    }
    if (y < 0) return; // top status bar
    this.briefingOpen = false;

    if (this.mode === 'skill') { this.useTargetedSkill({ x, y }); return; }
    if (this.mode === 'fortify') { this.orderFortify(this.grid.tileAt(x, y)); return; }

    const hit = this.soldiers.findIndex((s) => s.alive && Math.hypot(s.x - x, s.y - y) < TILE * 0.55);
    if (hit >= 0) { this.select(hit); return; }
    this.orderMove({ x, y });
  }

  /** Right-click / ESC: first back out of skill or fortify targeting, then deselect. */
  private cancelOrDeselect() {
    if (this.mode !== 'move') { this.mode = 'move'; return; }
    this.selected = -1;
  }

  private select(i: number) {
    if (!this.soldiers[i]?.alive) return;
    this.briefingOpen = false;
    this.selected = i;
    this.mode = 'move';
  }

  get selectedSoldier(): Soldier | null {
    const s = this.soldiers[this.selected];
    return s && s.alive ? s : null;
  }

  private tileTaken(t: Point, except?: Soldier) {
    return this.soldiers.some((o) => o !== except && o.alive && (
      (o.dest && o.dest.x === t.x && o.dest.y === t.y) ||
      (o.job && o.job.target.x === t.x && o.job.target.y === t.y)));
  }

  private orderMove(px: Point) {
    const s = this.selectedSoldier;
    if (!s) return;
    const target = this.grid.tileAt(px.x, px.y);
    if (!this.grid.isWalkable(target.x, target.y)) { this.showHint('CANNOT MOVE THERE'); return; }
    if (this.tileTaken(target, s)) { this.showHint('POSITION ALREADY ASSIGNED'); return; }
    const path = this.grid.findPath(this.grid.tileAt(s.x, s.y), target);
    if (!path) { this.showHint('NO ROUTE'); return; }
    this.cancelJob(s);
    s.path = path;
    s.dest = target;
    s.leanTarget = null;
    this.recomputeFlow();
  }

  private togglePause() {
    if (this.phase === 'gameover') return;
    this.paused = !this.paused;
  }

  // ───────────────────────────────────────── waves ─────────────────────────────────────────

  private planNextWave() {
    this.plan = planWave(this.wave + 1, [...this.grid.zones.keys()]);
    const last = this.plan.number === this.map.waves ? ' (FINAL WAVE)' : '';
    this.addLog(`INTEL: WAVE ${pad2(this.plan.number)}${last} ${this.planText(this.plan)}`, 'warn');
  }

  private startNextWave() {
    if (this.phase !== 'setup' && this.phase !== 'intermission') return;
    this.wave = this.plan.number;
    this.spawnQueue = [...this.plan.types];
    this.dugInLeft = this.plan.dugIn;
    this.spawnTimer = 0;
    this.phase = 'wave';
    this.addLog(`WAVE ${pad2(this.wave)}/${pad2(this.map.waves)} INBOUND: ${this.spawnQueue.length} HOSTILES`, 'alert');
  }

  private spawnEnemy(type: string, zones: string[], hpScale: number) {
    const tiles = zones.flatMap((z) => this.grid.zones.get(z) ?? []);
    const c = this.grid.center(Phaser.Utils.Array.GetRandom(tiles));
    const e = new Enemy(ENEMIES[type], c.x + rand(-6, 6), c.y + rand(-6, 6), hpScale);
    if (type === 'gunman' && this.dugInLeft > 0) {
      this.dugInLeft--;
      e.role = 'dugin';
      e.hold = this.pickHoldTile(e);
      e.holdPath = (e.hold && this.grid.findPath(this.grid.tileAt(e.x, e.y), e.hold)) || [];
    }
    this.enemies.push(e);
  }

  /** Somewhere near the landing zone with cover (or room for sandbags), not already taken. */
  private pickHoldTile(e: Enemy): Point | null {
    const g = this.grid;
    const lz = g.tileAt(g.lzCenter().x, g.lzCenter().y);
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
        candidates.push({ t: { x, y }, score: cover * 2 + Math.random() * 3 });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const c of candidates.slice(0, 8)) if (g.findPath(from, c.t)) return c.t;
    return null;
  }

  // ───────────────────────────────────────── extraction ─────────────────────────────────────────

  private startExtraction() {
    this.phase = 'extract';
    this.chopperEta = EXTRACTION.chopperEta;
    this.chopperGround = EXTRACTION.groundTime;
    this.trickleTimer = 2;
    this.addLog(`ALL ${this.map.waves} WAVES HELD. EXFIL APPROVED.`, 'warn');
    this.addLog(`CHOPPER INBOUND TO ${this.map.lz} (${this.lzRef}), ETA ${EXTRACTION.chopperEta}S.`, 'warn');
    if (this.dugInCount) this.addLog(`WARNING: ${this.dugInCount} ${this.dugInCount === 1 ? 'HOSTILE' : 'HOSTILES'} DUG IN AROUND THE LZ.`, 'alert');
  }

  private updateExtraction(dt: number) {
    // the enemy keeps coming while you make a run for it
    this.trickleTimer -= dt;
    if (this.trickleTimer <= 0) {
      this.trickleTimer = EXTRACTION.trickleInterval;
      const zones = [...this.grid.zones.keys()];
      this.spawnEnemy(Math.random() < 0.5 ? 'rusher' : 'gunman', [zones[Math.floor(Math.random() * zones.length)]], this.plan.hpScale);
    }

    if (this.chopperEta > 0) {
      this.chopperEta -= dt;
      if (this.chopperEta <= 0) this.addLog(`CHOPPER ON THE GROUND AT ${this.map.lz}. ${EXTRACTION.groundTime}S TO DUST OFF.`, 'alert');
      return;
    }
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const t = this.grid.tileAt(s.x, s.y);
      if (this.grid.isLz(t.x, t.y)) {
        s.extracted = true;
        s.path = [];
        this.cancelJob(s);
        this.addLog(`${s.def.name.toUpperCase()} IS ON THE CHOPPER.`);
      }
    }
    this.chopperGround -= dt;
    const remaining = this.soldiers.filter((s) => s.alive).length;
    if (remaining === 0 || this.chopperGround <= 0) this.endMission();
  }

  private endMission() {
    const out = this.extractedCount;
    const left = this.soldiers.filter((s) => s.alive).length;
    this.outcome = out > 0 ? 'extracted' : left > 0 ? 'missed' : 'wiped';
    if (this.outcome === 'extracted') {
      this.score += out * 250;
      this.addLog(`DUST OFF. ${out} OF ${this.soldiers.length} EXTRACTED.`, 'warn');
      if (left) this.addLog(`${left} LEFT BEHIND.`, 'alert');
    } else if (this.outcome === 'missed') {
      this.addLog('THE CHOPPER LEFT WITHOUT YOU.', 'alert');
    }
    this.phase = 'gameover';
    this.mode = 'move';
  }

  // ───────────────────────────────────────── airdrops ─────────────────────────────────────────

  /** Can a crate land here? Open ground outside, away from enemy entries and the landing zone. */
  dropTileOk(t: Point): boolean {
    const g = this.grid;
    if (g.get(t.x, t.y) !== 'ground' || g.isIndoors(t.x, t.y) || g.isLz(t.x, t.y)) return false;
    for (const tiles of g.zones.values()) {
      if (tiles.some((z) => Math.hypot(z.x - t.x, z.y - t.y) < AIRDROP.minDistanceFromEntry)) return false;
    }
    return !this.drops.some((d) => d.tile.x === t.x && d.tile.y === t.y);
  }

  private scheduleDrop(at?: Point, fallTime: number = AIRDROP.fallTime) {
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
      if (!options.length) return;
      tile = options[Math.floor(Math.random() * options.length)];
    }
    const kinds = Object.keys(UPGRADES) as UpgradeKind[];
    let roll = Math.random() * kinds.reduce((a, k) => a + UPGRADES[k].weight, 0);
    const kind = kinds.find((k) => (roll -= UPGRADES[k].weight) < 0) ?? 'supplies';
    const c = g.center(tile);
    this.drops.push(new Airdrop(tile, c.x, c.y, kind, fallTime));
    this.addLog(`AIRDROP INBOUND: ${UPGRADES[kind].name} AT ${g.gridRef(tile)}.`, 'warn');
  }

  private updateDrops(dt: number) {
    for (const d of this.drops) {
      if (!d.landed) { d.fall -= dt; continue; }
      d.age += dt;
    }
    // soldiers standing still on a landed crate open it
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const t = this.grid.tileAt(s.x, s.y);
      const d = this.drops.find((o) => o.landed && o.tile.x === t.x && o.tile.y === t.y);
      if (!d || s.moving) { s.opening = 0; continue; }
      s.opening += dt;
      if (s.opening >= AIRDROP.openTime) {
        s.opening = 0;
        this.applyUpgrade(s, d.kind);
        this.drops = this.drops.filter((o) => o !== d);
      }
    }
    for (const d of this.drops) {
      if (d.age > AIRDROP.lifetime) this.addLog(`AIRDROP AT ${this.grid.gridRef(d.tile)} LOST.`);
    }
    this.drops = this.drops.filter((d) => d.age <= AIRDROP.lifetime);
  }

  private applyUpgrade(s: Soldier, kind: UpgradeKind) {
    const u = UPGRADES[kind];
    const name = s.def.name.toUpperCase();
    if (u.max !== undefined) {
      const have = s.upgrades[kind] ?? 0;
      if (have >= u.max) {
        this.supplies += 3;
        this.addLog(`${name}: ALREADY KITTED OUT. +3 SUPPLIES INSTEAD.`);
        return;
      }
      s.upgrades[kind] = have + 1;
      if (kind === 'armour') s.hp += 30;
      this.addLog(`${name}: ${u.name} (${u.short} ${have + 1}).`, 'warn');
    } else if (kind === 'medkit') {
      for (const o of this.soldiers) if (o.alive) o.hp = o.maxHp;
      this.addLog(`${name}: MEDKITS. SQUAD FULLY PATCHED UP.`, 'warn');
    } else if (kind === 'supplies') {
      this.supplies += 6;
      this.addLog(`${name}: +6 SUPPLIES.`, 'warn');
    } else if (kind === 'ammo') {
      for (const o of this.soldiers) o.skillCooldown = 0;
      this.addLog(`${name}: AMMO AND CHARGES. ALL SKILLS READY.`, 'warn');
    }
    this.blasts.push({ x: s.x, y: s.y, radius: TILE, kind: 'built', life: 0.5, maxLife: 0.5 });
  }

  // ───────────────────────────────────────── fortify ─────────────────────────────────────────

  private toggleFortify() {
    const s = this.selectedSoldier;
    if (!s || this.phase === 'gameover') return;
    this.mode = this.mode === 'fortify' ? 'move' : 'fortify';
  }

  fortifyCost(s: Soldier | null, kind: 'sandbags' | 'board') {
    return Math.max(1, FORTIFY[kind].cost - (s?.def.fortifyDiscount ?? 0));
  }

  /** What fortification (if any) the selected soldier could build on a tile, and why not if not. */
  fortifyOption(t: Point): { kind: 'sandbags' | 'board'; cost: number } | { error: string } {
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
    if (this.soldiers.some((o) => o.alive && g.tileAt(o.x, o.y).x === t.x && g.tileAt(o.x, o.y).y === t.y)) return { error: 'A SOLDIER IS STANDING THERE' };
    const cost = this.fortifyCost(this.selectedSoldier, kind);
    if (this.supplies < cost) return { error: `NEED ${cost} SUPPLIES` };
    return { kind, cost };
  }

  private orderFortify(t: Point) {
    const s = this.selectedSoldier;
    if (!s) { this.mode = 'move'; return; }
    const opt = this.fortifyOption(t);
    if ('error' in opt) { this.showHint(opt.error); return; }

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
    if (!best) { this.showHint('NO WAY TO REACH THAT SPOT'); return; }

    this.cancelJob(s);
    this.supplies -= opt.cost;
    const time = FORTIFY[opt.kind].time / (s.def.buildSpeed ?? 1);
    s.job = { kind: opt.kind, target: t, spot: best.spot, progress: 0, time, cost: opt.cost };
    s.path = best.path;
    s.dest = best.spot;
    s.leanTarget = null;
    this.mode = 'move';
    this.recomputeFlow();
  }

  private cancelJob(s: Soldier) {
    if (!s.job) return;
    this.supplies += s.job.cost;
    s.job = null;
  }

  private workOnJob(s: Soldier, dt: number) {
    const job = s.job!;
    job.progress += dt;
    s.aim = this.grid.center(job.target);
    if (job.progress < job.time) return;

    const t = job.target;
    const type = this.grid.get(t.x, t.y);
    const c = this.grid.center(t);
    const blocked = this.enemies.some((e) => Math.hypot(e.x - c.x, e.y - c.y) < TILE * 0.7);
    const valid = job.kind === 'board' ? (type === 'window' || type === 'broken') : (type === 'ground' || type === 'floor' || type === 'door');
    s.job = null;
    if (!valid || blocked) {
      this.supplies += job.cost;
      this.addLog(`${s.def.name.toUpperCase()}: CAN'T BUILD AT ${this.grid.gridRef(t)}.`);
      return;
    }
    this.grid.build(t, job.kind === 'board' ? 'boarded' : 'sandbags');
    this.blasts.push({ x: c.x, y: c.y, radius: TILE * 0.8, kind: 'built', life: 0.5, maxLife: 0.5 });
    this.addLog(`${s.def.name.toUpperCase()}: ${job.kind === 'board' ? 'WINDOW BOARDED' : 'SANDBAGS PLACED'} AT ${this.grid.gridRef(t)}.`);
    this.recomputeFlow();
    this.visTimer = 0;
  }

  // ───────────────────────────────────────── skills ─────────────────────────────────────────

  /** Q / card click: fire the selected soldier's skill, or start aiming it if it needs a target. */
  private activateSkill() {
    const s = this.selectedSoldier;
    if (!s || this.phase === 'gameover') return;
    if (s.skillCooldown > 0) { this.showHint(`${s.def.skill.name.toUpperCase()} READY IN ${Math.ceil(s.skillCooldown)}S`); return; }
    if (s.def.skill.targeted) { this.mode = this.mode === 'skill' ? 'move' : 'skill'; return; }
    this.executeSkill(s);
  }

  private useTargetedSkill(target: Point) {
    const s = this.selectedSoldier;
    if (!s) { this.mode = 'move'; return; }
    if (this.executeSkill(s, target)) this.mode = 'move';
  }

  private toggleAutoSkill() {
    const s = this.selectedSoldier;
    if (!s) return;
    if (s.def.skill.autoable === false) { this.showHint(`${s.def.skill.name.toUpperCase()} IS MANUAL ONLY`); return; }
    s.autoSkill = !s.autoSkill;
    this.showHint(`${s.def.name.toUpperCase()}: AUTO ${s.def.skill.name.toUpperCase()} ${s.autoSkill ? 'ON' : 'OFF'}`);
  }

  /** Is a targeted skill's aim point within reach? (for drawing previews) */
  skillInRange(s: Soldier, target: Point) {
    return Math.hypot(target.x - s.x, target.y - s.y) <= (s.def.skill.range ?? 0) * TILE;
  }

  /** Perform a soldier's skill (from a player order or the soldier's own judgement). Returns false if it couldn't. */
  private executeSkill(s: Soldier, target?: Point): boolean {
    const skill = s.def.skill;
    const name = s.def.name.toUpperCase();
    if (s.skillCooldown > 0) return false;
    if (skill.targeted) {
      if (!target) return false;
      if (!this.skillInRange(s, target)) { this.showHint('OUT OF RANGE'); return false; }
    }

    switch (skill.kind) {
      case 'overdrive':
        s.overdrive = skill.duration!;
        this.addLog(`${name}: SUPPRESSING FIRE!`);
        break;
      case 'heal':
        for (const o of this.soldiers) {
          if (o.alive && dist(o, s) <= skill.radius! * TILE) o.hp = Math.min(o.maxHp, o.hp + skill.amount!);
        }
        this.blasts.push({ x: s.x, y: s.y, radius: skill.radius! * TILE, kind: 'heal', life: 0.6, maxLife: 0.6 });
        this.addLog(`${name}: PATCHING YOU UP.`);
        break;
      case 'grenade': {
        const r = skill.radius! * TILE;
        for (const e of this.enemies) if (e.alive && dist(e, target!) <= r + e.def.radius * TILE) this.damageEnemy(e, skill.damage!);
        this.blasts.push({ x: target!.x, y: target!.y, radius: r, kind: 'explosion', life: 0.5, maxLife: 0.5 });
        this.cameras.main.shake(120, 0.004);
        this.addLog(`${name}: FRAG OUT!`);
        break;
      }
      case 'piercing': {
        const end = this.piercingEnd(s, target!);
        for (const e of this.piercingHits(s, end)) this.damageEnemy(e, skill.damage!);
        this.tracers.push({ x1: s.x, y1: s.y, x2: end.x, y2: end.y, hostile: false, life: 0.4, maxLife: 0.4, width: 4 });
        s.aim = target!;
        this.addLog(`${name}: PIERCING ROUND, SEND IT.`);
        break;
      }
      case 'claymore': {
        const t = this.grid.tileAt(target!.x, target!.y);
        if (!this.grid.isWalkable(t.x, t.y)) { this.showHint('PLANT IT ON OPEN FLOOR OR GROUND'); return false; }
        const c = this.grid.center(t);
        this.mines.push({ x: c.x, y: c.y, arm: 0.6, damage: skill.damage!, radius: skill.radius! * TILE });
        s.aim = c;
        this.addLog(`${name}: CLAYMORE SET AT ${this.grid.gridRef(t)}.`);
        break;
      }
      case 'flashbang': {
        const r = skill.radius! * TILE;
        for (const e of this.enemies) if (e.alive && dist(e, target!) <= r) { e.stunned = skill.duration!; e.breaching = null; }
        this.blasts.push({ x: target!.x, y: target!.y, radius: r, kind: 'flash', life: 0.6, maxLife: 0.6 });
        this.addLog(`${name}: FLASHBANG OUT!`);
        break;
      }
      case 'flare':
        this.flares.push({ x: target!.x, y: target!.y, radius: skill.radius! * TILE, life: skill.duration!, maxLife: skill.duration! });
        this.visTimer = 0;
        this.addLog(`${name}: FLARE UP.`);
        break;
      case 'airdrop': {
        const t = this.grid.tileAt(target!.x, target!.y);
        if (!this.dropTileOk(t)) { this.showHint('DROPS NEED OPEN GROUND OUTSIDE, AWAY FROM ENEMY ENTRIES'); return false; }
        this.addLog(`${name}: SUPPLY DROP REQUESTED AT ${this.grid.gridRef(t)}.`);
        this.scheduleDrop(t, 5);
        break;
      }
    }
    s.skillCooldown = skill.cooldown;
    return true;
  }

  piercingEnd(s: Soldier, target: Point): Point {
    const range = (s.def.skill.range ?? 18) * TILE;
    const dx = target.x - s.x, dy = target.y - s.y;
    const len = Math.hypot(dx, dy) || 1;
    const far = { x: s.x + (dx / len) * range, y: s.y + (dy / len) * range };
    return this.grid.firstBlockedPoint(s, far) ?? far;
  }

  private piercingHits(s: Point, end: Point) {
    return this.enemies.filter((e) => e.alive && distToSegment(e, s, end) <= e.def.radius * TILE + 4);
  }

  /**
   * Soldier AI for skills set to AUTO: use the skill when there's a worthwhile opportunity.
   * Only enemies this soldier can actually see count. Thresholds live in AUTO_SKILL (units.ts).
   */
  private autoSkill(s: Soldier) {
    if (!s.autoSkill || s.skillCooldown > 0 || s.moving || s.job) return;
    if (this.phase !== 'wave' && this.phase !== 'extract') return;
    const skill = s.def.skill;
    const reach = (skill.range ?? s.range) * TILE;
    const seen = this.enemies.filter((e) => e.alive && dist(e, s) <= reach && this.grid.lineOfFire(s, e));
    const isHeavy = (e: Enemy) => e.def.id === 'heavy';

    switch (skill.kind) {
      case 'overdrive': {
        const inRange = seen.filter((e) => dist(e, s) <= s.rangePx);
        if (inRange.length >= AUTO_SKILL.suppressMinEnemies || inRange.some(isHeavy)) this.executeSkill(s);
        break;
      }
      case 'piercing': {
        // pick the shot line that passes through the most enemies (Heavies count double)
        let best: { target: Enemy; score: number; hits: Enemy[] } | null = null;
        for (const e of seen) {
          const hits = this.piercingHits(s, this.piercingEnd(s, e));
          const score = hits.length + hits.filter(isHeavy).length;
          if (!best || score > best.score) best = { target: e, score, hits };
        }
        if (best && (best.hits.length >= AUTO_SKILL.pierceMinEnemies || best.hits.some(isHeavy))) this.executeSkill(s, best.target);
        break;
      }
      case 'grenade': {
        const at = this.bestCluster(seen, skill.radius! * TILE, s, reach);
        if (at && at.count >= AUTO_SKILL.grenadeMinEnemies) this.executeSkill(s, at.at);
        break;
      }
      case 'flashbang': {
        const at = this.bestCluster(seen.filter((e) => e.stunned <= 0), skill.radius! * TILE, s, reach, 0);
        const close = seen.find((e) => e.stunned <= 0 && !e.def.ranged && this.soldiers.some((o) => o.alive && dist(o, e) < TILE * 2.2));
        if (at && at.count >= AUTO_SKILL.flashMinEnemies) this.executeSkill(s, at.at);
        else if (close) this.executeSkill(s, { x: close.x, y: close.y });
        break;
      }
      case 'heal': {
        const near = this.soldiers.filter((o) => o.alive && dist(o, s) <= skill.radius! * TILE);
        const missing = near.reduce((a, o) => a + (o.maxHp - o.hp), 0);
        if (near.some((o) => o.hp / o.maxHp < AUTO_SKILL.healBelowFraction) || missing >= AUTO_SKILL.healMissingTotal) this.executeSkill(s);
        break;
      }
      case 'claymore': {
        // plant a mine on the route of the nearest approaching enemy
        const threat = seen.filter((e) => e.role !== 'dugin').sort((a, b) => dist(a, s) - dist(b, s))[0];
        if (!threat || dist(threat, s) > AUTO_SKILL.claymoreTriggerTiles * TILE) break;
        const d = dist(threat, s);
        const k = Math.min(2.5 * TILE, d - TILE * 1.5) / d;
        if (k <= 0) break;
        const spot = { x: s.x + (threat.x - s.x) * k, y: s.y + (threat.y - s.y) * k };
        const t = this.grid.tileAt(spot.x, spot.y);
        if (this.grid.isWalkable(t.x, t.y) && !this.mines.some((m) => dist(m, spot) < TILE * 1.5)) this.executeSkill(s, spot);
        break;
      }
      case 'flare': {
        // light up where we last saw something, or the landing zone during extraction
        const ghost = [...this.ghosts].reverse().find((g) => dist(g, s) <= reach && !this.flares.some((f) => dist(f, g) < f.radius));
        if (ghost) { this.executeSkill(s, { x: ghost.x, y: ghost.y }); break; }
        const lz = this.grid.lzCenter();
        if (this.phase === 'extract' && !this.isVisibleAt(lz) && dist(lz, s) <= reach) this.executeSkill(s, lz);
        break;
      }
      case 'airdrop':
        break; // always the player's call
    }
  }

  /** The best blast point among visible enemies, avoiding friendly soldiers. */
  private bestCluster(seen: Enemy[], r: number, s: Soldier, reach: number, safetyTiles = AUTO_SKILL.grenadeSafetyTiles) {
    let best: { at: Point; count: number } | null = null;
    for (const e of seen) {
      const near = this.enemies.filter((o) => o.alive && dist(o, e) <= r);
      const at = { x: near.reduce((a, o) => a + o.x, 0) / near.length, y: near.reduce((a, o) => a + o.y, 0) / near.length };
      if (safetyTiles > 0 && this.soldiers.some((o) => o.alive && dist(o, at) <= r + TILE * safetyTiles)) continue;
      const count = this.enemies.filter((o) => o.alive && dist(o, at) <= r).length;
      if (dist(at, s) <= reach && (!best || count > best.count)) best = { at, count };
    }
    return best;
  }

  // ───────────────────────────────────────── fog of war ─────────────────────────────────────────

  private updateVisibility() {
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

  isVisibleAt(p: Point) {
    if (!this.fog) return true;
    const t = this.grid.tileAt(p.x, p.y);
    return this.grid.inBounds(t.x, t.y) && this.visible[t.y * this.grid.width + t.x] === 1;
  }

  enemyVisible(e: Enemy) { return !this.fog || e.revealed > 0 || this.isVisibleAt(e); }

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

  // ───────────────────────────────────────── simulation ─────────────────────────────────────────

  update(_time: number, deltaMs: number) {
    const dt = Math.min(deltaMs / 1000, 0.05);
    // Automated tests can fast-forward by setting window.__speed (simulation steps per frame).
    const steps = Math.max(1, Math.min(8, Number((window as unknown as { __speed?: number }).__speed) || 1));
    for (let i = 0; i < steps; i++) if (!this.paused && this.phase !== 'gameover') this.step(dt);
    if (this.hintTimer > 0) this.hintTimer -= dt;
    // ease each soldier's drawn lean towards where they are firing from
    for (const s of this.soldiers) {
      const tx = s.leanTarget ? s.leanTarget.x - s.x : 0, ty = s.leanTarget ? s.leanTarget.y - s.y : 0;
      const k = Math.min(1, dt * 10);
      s.lean.x += (tx * 0.8 - s.lean.x) * k;
      s.lean.y += (ty * 0.8 - s.lean.y) * k;
      if (s.aim) s.facing = turnTowards(s.facing, Math.atan2(s.aim.y - s.y, s.aim.x - s.x), dt * 10);
    }
    this.view.draw();
  }

  private step(dt: number) {
    if (this.phase !== 'setup') this.missionTime += dt;

    if (this.phase === 'wave' && this.spawnQueue.length) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = this.plan.spawnInterval;
        this.spawnEnemy(this.spawnQueue.pop()!, this.plan.zones, this.plan.hpScale);
      }
    }
    if (this.phase === 'extract') this.updateExtraction(dt);
    if (this.phase === 'gameover') return;

    this.flowTimer -= dt;
    if (this.flowTimer <= 0) this.recomputeFlow();

    for (const s of this.soldiers) s.threatCover = null;
    for (const e of this.enemies) if (e.alive) this.updateEnemy(e, dt);
    for (const s of this.soldiers) if (s.alive) this.updateSoldier(s, dt);
    this.separateEnemies();
    this.updateMines(dt);
    this.updateDrops(dt);

    const before = this.enemies.length;
    this.enemies = this.enemies.filter((e) => e.alive);
    this.kills += before - this.enemies.length;

    for (const f of this.flares) f.life -= dt;
    const flaresBefore = this.flares.length;
    this.flares = this.flares.filter((f) => f.life > 0);
    if (this.flares.length !== flaresBefore) this.visTimer = 0;
    this.visTimer -= dt;
    if (this.visTimer <= 0) this.updateVisibility();
    this.trackSightings(dt);

    for (const t of this.tracers) t.life -= dt;
    this.tracers = this.tracers.filter((t) => t.life > 0);
    for (const b of this.blasts) b.life -= dt;
    this.blasts = this.blasts.filter((b) => b.life > 0);

    // a wave is over when every attacker is down (dug-in enemies stay behind and wait)
    const attackers = this.enemies.filter((e) => e.role !== 'dugin').length;
    if (this.phase === 'wave' && !this.spawnQueue.length && !attackers) {
      for (const s of this.soldiers) if (s.alive) s.hp = Math.min(s.maxHp, s.hp + HEAL_BETWEEN_WAVES);
      this.ghosts = [];
      if (this.wave >= this.map.waves) {
        this.startExtraction();
      } else {
        this.phase = 'intermission';
        this.intermission = TIME_BETWEEN_WAVES;
        this.supplies += SUPPLIES_PER_WAVE;
        this.addLog(`WAVE ${pad2(this.wave)} REPELLED. +${HEAL_BETWEEN_WAVES} HP, +${SUPPLIES_PER_WAVE} SUPPLIES.`);
        if (this.wave >= AIRDROP.firstAfterWave) this.scheduleDrop();
        this.planNextWave();
      }
    } else if (this.phase === 'intermission') {
      this.intermission -= dt;
      if (this.intermission <= 0) this.startNextWave();
    }

    if (!this.soldiers.some((s) => s.alive)) {
      if (this.extractedCount > 0) this.endMission();
      else {
        this.outcome = 'wiped';
        this.phase = 'gameover';
        this.mode = 'move';
        this.addLog('ALL UNITS LOST.', 'alert');
      }
    }
    if (this.selected >= 0 && !this.soldiers[this.selected]?.alive) {
      this.selected = -1;
      this.mode = 'move';
    }
  }

  private recomputeFlow() {
    this.flowTimer = 0.4;
    const sources = this.soldiers.filter((s) => s.alive).map((s) => this.grid.tileAt(s.x, s.y));
    this.flowField = this.grid.distanceField(sources, 'enemy');
  }

  private updateMines(dt: number) {
    for (const m of this.mines) {
      m.arm -= dt;
      if (m.arm > 0) continue;
      if (!this.enemies.some((e) => e.alive && dist(e, m) <= TILE * 0.9)) continue;
      for (const e of this.enemies) if (e.alive && dist(e, m) <= m.radius) this.damageEnemy(e, m.damage);
      this.blasts.push({ x: m.x, y: m.y, radius: m.radius, kind: 'explosion', life: 0.5, maxLife: 0.5 });
      this.cameras.main.shake(100, 0.003);
      m.arm = Infinity; // spent
    }
    this.mines = this.mines.filter((m) => m.arm !== Infinity);
  }

  private updateSoldier(s: Soldier, dt: number) {
    s.skillCooldown = Math.max(0, s.skillCooldown - dt);
    s.overdrive = Math.max(0, s.overdrive - dt);
    s.hurtFlash = Math.max(0, s.hurtFlash - dt);
    s.fireTimer -= dt;

    // moving: soldiers don't shoot while repositioning
    if (s.path.length) {
      const here = this.grid.tileAt(s.x, s.y);
      const vault = this.grid.get(here.x, here.y) === 'broken' ? VAULT_SPEED_MULTIPLIER : 1;
      const next = s.path[0];
      if (!this.grid.isWalkable(next.x, next.y)) { // something was built in the way
        const route = s.dest ? this.grid.findPath(here, s.dest) : null;
        if (route) s.path = route; else { s.path = []; this.cancelJob(s); }
        return;
      }
      const c = this.grid.center(next);
      if (moveTowards(s, c, s.def.speed * TILE * dt * vault)) s.path.shift();
      s.aim = c;
      s.leanTarget = null;
      return;
    }

    // building, or opening a crate: no shooting while hands are full
    if (s.job) { s.leanTarget = null; this.workOnJob(s, dt); return; }
    if (s.opening > 0) { s.leanTarget = null; return; }

    s.autoTimer -= dt;
    if (s.autoTimer <= 0) { s.autoTimer = 0.25; this.autoSkill(s); }

    // nearest enemy we have a line of fire to (possibly by leaning out of cover)
    let target: Enemy | null = null;
    let from: Point | null = null;
    let best = s.rangePx;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = dist(e, s);
      if (d >= best) continue;
      const f = this.grid.lineOfFire(s, e);
      if (f) { best = d; target = e; from = f; }
    }
    if (!target || !from) { s.leanTarget = null; return; }

    this.callout(s, target);
    s.aim = { x: target.x, y: target.y };
    s.leanTarget = from === s ? null : from;
    if (s.fireTimer > 0) return;

    s.fireTimer = s.def.fireInterval / (s.overdrive > 0 ? 3 : 1);
    const cover = this.grid.coverFrom(target, from);
    const hitChance = s.accuracy * (1 - 0.3 * (best / s.rangePx)) * COVER_HIT_MULTIPLIER[cover];
    const hit = Math.random() < hitChance;
    const end = hit ? { x: target.x, y: target.y } : { x: target.x + rand(-14, 14), y: target.y + rand(-14, 14) };
    this.tracers.push({ x1: from.x, y1: from.y, x2: end.x, y2: end.y, hostile: false, life: 0.08, maxLife: 0.08, width: s.def.id === 'sniper' ? 2.5 : 1.25 });
    if (hit) this.damageEnemy(target, s.damage);
  }

  private updateEnemy(e: Enemy, dt: number) {
    e.attackTimer -= dt;
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.revealed = Math.max(0, e.revealed - dt);
    if (e.stunned > 0) { e.stunned -= dt; return; }
    const reach = e.def.attackRange * TILE;

    // smashing through a window, boards or sandbags
    if (e.breaching) {
      if (!this.grid.isDestructible(e.breaching.x, e.breaching.y)) { e.breaching = null; }
      else {
        if (e.attackTimer <= 0) {
          e.attackTimer = e.def.attackInterval;
          const t = e.breaching;
          const c = this.grid.center(t);
          if (!this.isVisibleAt(c)) this.blasts.push({ x: c.x, y: c.y, radius: TILE * 0.7, kind: 'ping', life: 0.6, maxLife: 0.6 });
          const destroyed = this.grid.damageStructure(t, e.def.damage);
          if (destroyed) {
            this.blasts.push({ x: c.x, y: c.y, radius: TILE, kind: 'breach', life: 0.5, maxLife: 0.5 });
            const what = destroyed === 'window' ? 'WINDOW BREACHED' : destroyed === 'boarded' ? 'BOARDS TORN DOWN' : 'SANDBAGS DESTROYED';
            this.addLog(`${what} AT ${this.grid.gridRef(t)}`, 'alert');
            e.breaching = null;
            this.recomputeFlow();
            this.visTimer = 0;
          }
        }
        return;
      }
    }

    // gunmen don't camp: after holding a spot for a while they push forward before re-engaging
    if (e.advancing > 0 && e.role === 'assault') { e.advancing -= dt; this.advanceEnemy(e, dt); return; }

    // pick the nearest soldier this enemy can attack right now
    let target: Soldier | null = null;
    let exposed: Point | null = null;
    let best = Infinity;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const d = dist(s, e);
      if (d > reach + (e.def.ranged ? 0 : TILE * 0.3) || d >= best) continue;
      // ranged enemies can hit a soldier who is leaning out of cover (or busy building); melee needs a clear path
      const f = e.def.ranged ? (s.moving ? (this.grid.hasLineOfSight(s, e) ? s : null) : this.grid.lineOfFire(s, e))
        : (this.grid.hasLineOfSight(s, e) ? s : null);
      if (f) { best = d; target = s; exposed = f; }
    }

    if (target && exposed) {
      e.facing = Math.atan2(target.y - e.y, target.x - e.x);
      if (e.def.ranged && e.role === 'assault') {
        e.engagedTime += dt;
        if (e.engagedTime > GUNMAN_HOLD_TIME + Math.random()) { e.engagedTime = 0; e.advancing = GUNMAN_ADVANCE_TIME; }
      }
      const cover = e.def.ranged ? this.grid.coverFrom(target, e) : 'none';
      if (e.def.ranged && (target.threatCover === null || COVER_RANK[cover] < COVER_RANK[target.threatCover])) target.threatCover = cover;
      if (e.attackTimer <= 0) {
        e.attackTimer = e.def.attackInterval;
        if (e.def.ranged) {
          e.revealed = MUZZLE_FLASH_REVEAL;
          const falloff = 1 - 0.3 * (best / reach);
          const hit = Math.random() < e.def.accuracy * falloff * COVER_HIT_MULTIPLIER[cover];
          const aimAt = { x: target.x + target.lean.x, y: target.y + target.lean.y };
          const end = hit ? aimAt : { x: aimAt.x + rand(-16, 16), y: aimAt.y + rand(-16, 16) };
          this.tracers.push({ x1: e.x, y1: e.y, x2: end.x, y2: end.y, hostile: true, life: 0.1, maxLife: 0.1, width: 1.25 });
          if (hit) this.damageSoldier(target, e.def.damage);
        } else {
          this.damageSoldier(target, e.def.damage);
        }
      }
      return;
    }

    if (e.role === 'dugin') this.digIn(e, dt);
    else this.advanceEnemy(e, dt);
  }

  /** Dug-in enemies walk to their spot near the landing zone, throw up sandbags if exposed, and wait. */
  private digIn(e: Enemy, dt: number) {
    if (e.dug) return;
    if (e.holdPath.length) {
      const next = e.holdPath[0];
      if (!this.grid.isWalkable(next.x, next.y)) { e.holdPath = []; return; }
      const c = this.grid.center(next);
      e.facing = Math.atan2(c.y - e.y, c.x - e.x);
      if (moveTowards(e, c, e.def.speed * TILE * dt)) e.holdPath.shift();
      return;
    }
    e.dug = true;
    // face the squad's position and, with no cover that way, build some
    const here = this.grid.tileAt(e.x, e.y);
    const squad = this.soldiers.find((s) => s.alive) ?? null;
    const towards = squad ?? this.grid.center(this.grid.starts[0]);
    e.facing = Math.atan2(towards.y - e.y, towards.x - e.x);
    if (this.grid.coverFrom(e, towards) === 'none') {
      const dx = Math.round(Math.cos(e.facing)), dy = Math.round(Math.sin(e.facing));
      const options = [[dx, 0], [0, dy]].filter(([ox, oy]) => ox || oy);
      for (const [ox, oy] of options) {
        const t = { x: here.x + ox, y: here.y + oy };
        const free = this.grid.get(t.x, t.y) === 'ground' && !this.grid.isLz(t.x, t.y)
          && !this.enemies.some((o) => o !== e && this.grid.tileAt(o.x, o.y).x === t.x && this.grid.tileAt(o.x, o.y).y === t.y)
          && !this.soldiers.some((s) => s.alive && this.grid.tileAt(s.x, s.y).x === t.x && this.grid.tileAt(s.x, s.y).y === t.y)
          && !this.drops.some((d) => d.tile.x === t.x && d.tile.y === t.y);
        if (free) { this.grid.build(t, 'sandbags'); this.recomputeFlow(); this.visTimer = 0; break; }
      }
    }
    if (this.missionTime - this.digInReported > 20) {
      this.digInReported = this.missionTime;
      this.addLog(`INTEL: HOSTILES DIGGING IN NEAR ${this.map.lz}.`, 'warn');
    }
  }

  /** Walk downhill on the flow field towards the squad, smashing anything destructible in the way. */
  private advanceEnemy(e: Enemy, dt: number) {
    const here = this.grid.tileAt(e.x, e.y);
    const next = this.grid.isWalkable(here.x, here.y, 'enemy') ? this.grid.nextStep(this.flowField, here, 'enemy') : null;
    if (next && this.grid.isDestructible(next.x, next.y)) {
      const c = this.grid.center(here);
      e.facing = Math.atan2(next.y * TILE - here.y * TILE, next.x * TILE - here.x * TILE);
      if (dist(c, e) < TILE * 0.3) { e.breaching = next; return; }
      moveTowards(e, c, e.def.speed * TILE * dt);
      return;
    }
    let goal: Point;
    if (next) goal = this.grid.center(next);
    else {
      const nearest = this.soldiers.filter((s) => s.alive).sort((a, b) => dist(a, e) - dist(b, e))[0];
      goal = nearest ?? this.grid.center(here);
    }
    if (dist(goal, e) > 1) e.facing = Math.atan2(goal.y - e.y, goal.x - e.x);
    const vault = this.grid.get(here.x, here.y) === 'broken' ? VAULT_SPEED_MULTIPLIER : 1;
    moveTowards(e, goal, e.def.speed * TILE * dt * vault);
  }

  /** Push overlapping enemies apart a little so they spread out instead of stacking. */
  private separateEnemies() {
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const min = (a.def.radius + b.def.radius) * TILE;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d === 0 || d >= min) continue;
        const push = (min - d) / 2 / d;
        if (!a.breaching && !a.dug) nudge(this.grid, a, -dx * push, -dy * push);
        if (!b.breaching && !b.dug) nudge(this.grid, b, dx * push, dy * push);
      }
    }
  }

  private damageEnemy(e: Enemy, amount: number) {
    if (!e.alive) return;
    e.hp -= amount;
    e.hitFlash = 0.08;
    if (e.hp <= 0) this.score += e.def.score + (e.role === 'dugin' ? 15 : 0);
  }

  private damageSoldier(s: Soldier, amount: number) {
    s.hp = Math.max(0, s.hp - amount);
    s.hurtFlash = 0.15;
    if (s.dead) {
      s.path = [];
      s.dest = null;
      s.job = null;
      s.leanTarget = null;
      s.diedAt = this.missionTime;
      this.addLog(`${s.def.name.toUpperCase()} IS DOWN!`, 'alert');
      this.recomputeFlow();
    }
  }

  /** Occasional radio chatter when a soldier first engages. */
  private callout(s: Soldier, e: Enemy) {
    const last = this.lastCallout.get(s) ?? -Infinity;
    if (this.missionTime - last < 12) return;
    this.lastCallout.set(s, this.missionTime);
    const dir = compass(Math.atan2(e.y - s.y, e.x - s.x));
    const lines = [`CONTACT ${dir}!`, `HOSTILE ${dir}, ENGAGING.`, `EYES ON, ${dir}.`];
    this.addLog(`${s.def.name.toUpperCase()}: ${lines[Math.floor(Math.random() * lines.length)]}`);
  }

  addLog(text: string, level: LogLine['level'] = 'info') {
    this.log.push({ time: this.missionTime, text, level });
    if (this.log.length > 60) this.log.shift();
  }

  private showHint(msg: string) {
    this.hint = msg;
    this.hintTimer = 2.2;
  }
}

// ───────────────────────────────────────── helpers ─────────────────────────────────────────

function rand(a: number, b: number) { return a + Math.random() * (b - a); }
function dist(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.y - b.y); }

function compass(angle: number) {
  const names = ['EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST', 'NORTH', 'NORTH-EAST'];
  return names[(Math.round(angle / (Math.PI / 4)) + 8) % 8];
}

/** Rotate angle `a` towards `b` by at most `step` radians. */
function turnTowards(a: number, b: number, step: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d) <= step ? b : a + Math.sign(d) * step;
}

/** Move `p` towards `goal` by up to `step` pixels. Returns true on arrival. */
function moveTowards(p: Point, goal: Point, step: number): boolean {
  const dx = goal.x - p.x, dy = goal.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d <= step) { p.x = goal.x; p.y = goal.y; return true; }
  p.x += (dx / d) * step;
  p.y += (dy / d) * step;
  return false;
}

/** Shift a unit, but never into a tile it can't stand on. */
function nudge(grid: Grid, p: Point, dx: number, dy: number) {
  const t = grid.tileAt(p.x + dx, p.y + dy);
  if (grid.isWalkable(t.x, t.y)) { p.x += dx; p.y += dy; }
}

function distToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
