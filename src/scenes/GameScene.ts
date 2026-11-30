import Phaser from 'phaser';
import { Grid, ORTHO, TILE, type Cover, type Point } from '../core/grid';
import { Enemy, Soldier, type Blast, type Ghost, type LogLine, type Tracer } from '../core/entities';
import { MAPS, type MapDef } from '../data/map';
import {
  COVER_HIT_MULTIPLIER, ENEMIES, FORTIFY, GUNMAN_ADVANCE_TIME, GUNMAN_HOLD_TIME, HEAL_BETWEEN_WAVES,
  LAST_KNOWN_FADE, MUZZLE_FLASH_REVEAL, SQUAD, START_SUPPLIES, SUPPLIES_PER_WAVE, TIME_BETWEEN_WAVES,
  VAULT_SPEED_MULTIPLIER, VISION_BEYOND_RANGE, AUTO_SKILL, planWave, type WavePlan,
} from '../data/units';
import { Renderer, LAYOUT } from '../ui/Renderer';
import { pad2 } from '../core/format';

export type Phase = 'setup' | 'wave' | 'intermission' | 'gameover';
/** What a left-click on the map will do for the selected soldier. */
export type OrderMode = 'move' | 'skill' | 'fortify';

const COVER_RANK: Record<Cover, number> = { none: 0, half: 1, full: 2 };

export class GameScene extends Phaser.Scene {
  map!: MapDef;
  grid!: Grid;
  soldiers: Soldier[] = [];
  enemies: Enemy[] = [];
  tracers: Tracer[] = [];
  blasts: Blast[] = [];
  ghosts: Ghost[] = [];
  log: LogLine[] = [];

  phase: Phase = 'setup';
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

  selected = -1;
  mode: OrderMode = 'move';
  pointer: Point = { x: -1000, y: -1000 };
  hint = '';
  hintTimer = 0;
  /** The setup briefing box closes once the player starts giving orders. */
  briefingOpen = true;

  fog = true;
  /** 1 where at least one soldier can currently see the tile. */
  visible!: Uint8Array;
  visVersion = 0;

  private spawnTimer = 0;
  private flowField!: Float32Array;
  private flowTimer = 0;
  private visTimer = 0;
  private lastCallout = new Map<Soldier, number>();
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
    this.log = [];
    this.phase = 'setup';
    this.paused = false;
    this.wave = 0;
    this.kills = 0;
    this.score = 0;
    this.supplies = START_SUPPLIES;
    this.missionTime = 0;
    this.selected = 0;
    this.mode = 'move';
    this.briefingOpen = true;
    this.fog = this.registry.get('fog') ?? true;
    this.visible = new Uint8Array(this.grid.width * this.grid.height);
    this.lastCallout.clear();

    SQUAD.forEach((def, i) => {
      const tile = this.grid.starts[i] ?? this.grid.starts[0];
      const soldier = new Soldier(def, this.grid.center(tile), tile);
      soldier.autoSkill = this.registry.get('autoSkills')?.[i] ?? true;
      this.soldiers.push(soldier);
    });
    this.recomputeFlow();
    this.updateVisibility();

    this.view = new Renderer(this);
    this.setupInput();
    this.addLog(`SQUAD DEPLOYED: ${this.map.name}.`);
    this.planNextWave();
  }

  zoneName(id: string) { return this.map.zones[id] ?? `ZONE ${id}`; }
  planText(p: WavePlan) { return `${p.kind} FROM ${p.zones.map((z) => this.zoneName(z)).join(' + ')}`; }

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
    this.addLog(`INTEL: WAVE ${pad2(this.plan.number)} ${this.planText(this.plan)}`, 'warn');
  }

  private startNextWave() {
    if (this.phase !== 'setup' && this.phase !== 'intermission') return;
    this.wave = this.plan.number;
    this.spawnQueue = [...this.plan.types];
    this.spawnTimer = 0;
    this.phase = 'wave';
    this.addLog(`WAVE ${pad2(this.wave)} INBOUND: ${this.spawnQueue.length} HOSTILES`, 'alert');
  }

  // ───────────────────────────────────────── fortify ─────────────────────────────────────────

  private toggleFortify() {
    const s = this.selectedSoldier;
    if (!s || this.phase === 'gameover') return;
    this.mode = this.mode === 'fortify' ? 'move' : 'fortify';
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
    if (this.tileTaken(t)) return { error: 'A SOLDIER IS USING THAT TILE' };
    if (this.soldiers.some((o) => o.alive && g.tileAt(o.x, o.y).x === t.x && g.tileAt(o.x, o.y).y === t.y)) return { error: 'A SOLDIER IS STANDING THERE' };
    const cost = FORTIFY[kind].cost;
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
    s.job = { kind: opt.kind, target: t, spot: best.spot, progress: 0, time: FORTIFY[opt.kind].time, cost: opt.cost };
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
    s.autoSkill = !s.autoSkill;
    this.showHint(`${s.def.name.toUpperCase()}: AUTO ${s.def.skill.name.toUpperCase()} ${s.autoSkill ? 'ON' : 'OFF'}`);
  }

  /** Perform a soldier's skill (from a player order or the soldier's own judgement). Returns false if it couldn't. */
  private executeSkill(s: Soldier, target?: Point): boolean {
    const skill = s.def.skill;
    const name = s.def.name.toUpperCase();
    if (s.skillCooldown > 0) return false;

    if (skill.kind === 'overdrive') {
      s.overdrive = skill.duration!;
      this.addLog(`${name}: SUPPRESSING FIRE!`);
    } else if (skill.kind === 'heal') {
      for (const o of this.soldiers) {
        if (o.alive && Math.hypot(o.x - s.x, o.y - s.y) <= skill.radius! * TILE) o.hp = Math.min(o.def.maxHp, o.hp + skill.amount!);
      }
      this.blasts.push({ x: s.x, y: s.y, radius: skill.radius! * TILE, kind: 'heal', life: 0.6, maxLife: 0.6 });
      this.addLog(`${name}: PATCHING YOU UP.`);
    } else if (skill.kind === 'grenade') {
      if (!target) return false;
      if (Math.hypot(target.x - s.x, target.y - s.y) > skill.range! * TILE) { this.showHint('OUT OF THROWING RANGE'); return false; }
      const r = skill.radius! * TILE;
      for (const e of this.enemies) {
        if (e.alive && Math.hypot(e.x - target.x, e.y - target.y) <= r + e.def.radius * TILE) this.damageEnemy(e, skill.damage!);
      }
      this.blasts.push({ x: target.x, y: target.y, radius: r, kind: 'explosion', life: 0.5, maxLife: 0.5 });
      this.cameras.main.shake(120, 0.004);
      this.addLog(`${name}: FRAG OUT!`);
    } else if (skill.kind === 'piercing') {
      if (!target) return false;
      const end = this.piercingEnd(s, target);
      for (const e of this.piercingHits(s, end)) this.damageEnemy(e, skill.damage!);
      this.tracers.push({ x1: s.x, y1: s.y, x2: end.x, y2: end.y, hostile: false, life: 0.4, maxLife: 0.4, width: 4 });
      s.aim = target;
      this.addLog(`${name}: PIERCING ROUND, SEND IT.`);
    }
    s.skillCooldown = skill.cooldown;
    return true;
  }

  private piercingHits(s: Point, end: Point) {
    return this.enemies.filter((e) => e.alive && distToSegment(e, s, end) <= e.def.radius * TILE + 4);
  }

  /**
   * Soldier AI for skills set to AUTO: use the skill when there's a worthwhile opportunity.
   * Only enemies this soldier can actually see count. Thresholds live in AUTO_SKILL (units.ts).
   */
  private autoSkill(s: Soldier) {
    if (!s.autoSkill || s.skillCooldown > 0 || s.moving || s.job || this.phase !== 'wave') return;
    const skill = s.def.skill;
    const reach = (skill.range ?? s.def.range) * TILE;
    const seen = this.enemies.filter((e) => e.alive && dist(e, s) <= reach && this.grid.lineOfFire(s, e));
    const isHeavy = (e: Enemy) => e.def.id === 'heavy';

    if (skill.kind === 'overdrive') {
      const inRange = seen.filter((e) => dist(e, s) <= s.def.range * TILE);
      if (inRange.length >= AUTO_SKILL.suppressMinEnemies || inRange.some(isHeavy)) this.executeSkill(s);
    } else if (skill.kind === 'piercing') {
      // pick the shot line that passes through the most enemies (Heavies count double)
      let best: { target: Enemy; score: number; hits: Enemy[] } | null = null;
      for (const e of seen) {
        const hits = this.piercingHits(s, this.piercingEnd(s, e));
        const score = hits.length + hits.filter(isHeavy).length;
        if (!best || score > best.score) best = { target: e, score, hits };
      }
      if (best && (best.hits.length >= AUTO_SKILL.pierceMinEnemies || best.hits.some(isHeavy))) this.executeSkill(s, best.target);
    } else if (skill.kind === 'grenade') {
      const r = skill.radius! * TILE;
      let best: { at: Point; count: number } | null = null;
      for (const e of seen) {
        const near = this.enemies.filter((o) => o.alive && dist(o, e) <= r);
        const at = { x: near.reduce((a, o) => a + o.x, 0) / near.length, y: near.reduce((a, o) => a + o.y, 0) / near.length };
        const friendlyClose = this.soldiers.some((o) => o.alive && dist(o, at) <= r + TILE * AUTO_SKILL.grenadeSafetyTiles);
        const count = this.enemies.filter((o) => o.alive && dist(o, at) <= r).length;
        if (!friendlyClose && dist(at, s) <= reach && (!best || count > best.count)) best = { at, count };
      }
      if (best && best.count >= AUTO_SKILL.grenadeMinEnemies) this.executeSkill(s, best.at);
    } else if (skill.kind === 'heal') {
      const near = this.soldiers.filter((o) => o.alive && dist(o, s) <= skill.radius! * TILE);
      const missing = near.reduce((a, o) => a + (o.def.maxHp - o.hp), 0);
      if (near.some((o) => o.hp / o.def.maxHp < AUTO_SKILL.healBelowFraction) || missing >= AUTO_SKILL.healMissingTotal) this.executeSkill(s);
    }
  }

  piercingEnd(s: Soldier, target: Point): Point {
    const dx = target.x - s.x, dy = target.y - s.y;
    const len = Math.hypot(dx, dy) || 1;
    const far = { x: s.x + (dx / len) * s.def.skill.range! * TILE, y: s.y + (dy / len) * s.def.skill.range! * TILE };
    return this.grid.firstBlockedPoint(s, far) ?? far;
  }

  // ───────────────────────────────────────── fog of war ─────────────────────────────────────────

  private updateVisibility() {
    this.visTimer = 0.15;
    const g = this.grid;
    const vis = this.visible;
    vis.fill(0);
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const r = s.def.range + VISION_BEYOND_RANGE;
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
    if (!this.paused && this.phase !== 'gameover') this.step(dt);
    if (this.hintTimer > 0) this.hintTimer -= dt;
    // ease each soldier's drawn lean towards where they are firing from
    for (const s of this.soldiers) {
      const tx = s.leanTarget ? s.leanTarget.x - s.x : 0, ty = s.leanTarget ? s.leanTarget.y - s.y : 0;
      const k = Math.min(1, dt * 10);
      s.lean.x += (tx * 0.8 - s.lean.x) * k;
      s.lean.y += (ty * 0.8 - s.lean.y) * k;
    }
    this.view.draw();
  }

  private step(dt: number) {
    if (this.phase !== 'setup') this.missionTime += dt;

    if (this.phase === 'wave' && this.spawnQueue.length) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = this.plan.spawnInterval;
        const type = this.spawnQueue.pop()!;
        const tiles = this.plan.zones.flatMap((z) => this.grid.zones.get(z) ?? []);
        const c = this.grid.center(Phaser.Utils.Array.GetRandom(tiles));
        this.enemies.push(new Enemy(ENEMIES[type], c.x + rand(-6, 6), c.y + rand(-6, 6), this.plan.hpScale));
      }
    }

    this.flowTimer -= dt;
    if (this.flowTimer <= 0) this.recomputeFlow();

    for (const s of this.soldiers) s.threatCover = null;
    for (const e of this.enemies) if (e.alive) this.updateEnemy(e, dt);
    for (const s of this.soldiers) if (s.alive) this.updateSoldier(s, dt);
    this.separateEnemies();

    const before = this.enemies.length;
    this.enemies = this.enemies.filter((e) => e.alive);
    this.kills += before - this.enemies.length;

    this.visTimer -= dt;
    if (this.visTimer <= 0) this.updateVisibility();
    this.trackSightings(dt);

    for (const t of this.tracers) t.life -= dt;
    this.tracers = this.tracers.filter((t) => t.life > 0);
    for (const b of this.blasts) b.life -= dt;
    this.blasts = this.blasts.filter((b) => b.life > 0);

    if (this.phase === 'wave' && !this.spawnQueue.length && !this.enemies.length) {
      this.phase = 'intermission';
      this.intermission = TIME_BETWEEN_WAVES;
      this.supplies += SUPPLIES_PER_WAVE;
      for (const s of this.soldiers) if (s.alive) s.hp = Math.min(s.def.maxHp, s.hp + HEAL_BETWEEN_WAVES);
      this.ghosts = [];
      this.addLog(`WAVE ${pad2(this.wave)} REPELLED. +${HEAL_BETWEEN_WAVES} HP, +${SUPPLIES_PER_WAVE} SUPPLIES.`);
      this.planNextWave();
    } else if (this.phase === 'intermission') {
      this.intermission -= dt;
      if (this.intermission <= 0) this.startNextWave();
    }

    if (!this.soldiers.some((s) => s.alive)) {
      this.phase = 'gameover';
      this.mode = 'move';
      this.addLog('ALL UNITS LOST.', 'alert');
    }
    if (this.selected >= 0 && !this.soldiers[this.selected].alive) {
      this.selected = -1;
      this.mode = 'move';
    }
  }

  private recomputeFlow() {
    this.flowTimer = 0.4;
    const sources = this.soldiers.filter((s) => s.alive).map((s) => this.grid.tileAt(s.x, s.y));
    this.flowField = this.grid.distanceField(sources, 'enemy');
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

    // building: no shooting while hands are full
    if (s.job) { s.leanTarget = null; this.workOnJob(s, dt); return; }

    s.autoTimer -= dt;
    if (s.autoTimer <= 0) { s.autoTimer = 0.25; this.autoSkill(s); }

    // nearest enemy we have a line of fire to (possibly by leaning out of cover)
    let target: Enemy | null = null;
    let from: Point | null = null;
    let best = s.def.range * TILE;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.x - s.x, e.y - s.y);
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
    const hitChance = s.def.accuracy * (1 - 0.3 * (best / (s.def.range * TILE))) * COVER_HIT_MULTIPLIER[cover];
    const hit = Math.random() < hitChance;
    const end = hit ? { x: target.x, y: target.y } : { x: target.x + rand(-14, 14), y: target.y + rand(-14, 14) };
    this.tracers.push({ x1: from.x, y1: from.y, x2: end.x, y2: end.y, hostile: false, life: 0.08, maxLife: 0.08, width: s.def.id === 'sniper' ? 2.5 : 1.25 });
    if (hit) this.damageEnemy(target, s.def.damage);
  }

  private updateEnemy(e: Enemy, dt: number) {
    e.attackTimer -= dt;
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.revealed = Math.max(0, e.revealed - dt);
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
    if (e.advancing > 0) { e.advancing -= dt; this.advanceEnemy(e, dt); return; }

    // pick the nearest soldier this enemy can attack right now
    let target: Soldier | null = null;
    let exposed: Point | null = null;
    let best = Infinity;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const d = Math.hypot(s.x - e.x, s.y - e.y);
      if (d > reach + (e.def.ranged ? 0 : TILE * 0.3) || d >= best) continue;
      // ranged enemies can hit a soldier who is leaning out of cover (or busy building); melee needs a clear path
      const f = e.def.ranged ? (s.moving ? (this.grid.hasLineOfSight(s, e) ? s : null) : this.grid.lineOfFire(s, e))
        : (this.grid.hasLineOfSight(s, e) ? s : null);
      if (f) { best = d; target = s; exposed = f; }
    }

    if (target && exposed) {
      if (e.def.ranged) {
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

    this.advanceEnemy(e, dt);
  }

  /** Walk downhill on the flow field towards the squad, smashing anything destructible in the way. */
  private advanceEnemy(e: Enemy, dt: number) {
    const here = this.grid.tileAt(e.x, e.y);
    const next = this.grid.isWalkable(here.x, here.y, 'enemy') ? this.grid.nextStep(this.flowField, here, 'enemy') : null;
    if (next && this.grid.isDestructible(next.x, next.y)) {
      const c = this.grid.center(here);
      if (Math.hypot(c.x - e.x, c.y - e.y) < TILE * 0.3) { e.breaching = next; return; }
      moveTowards(e, c, e.def.speed * TILE * dt);
      return;
    }
    let goal: Point;
    if (next) goal = this.grid.center(next);
    else {
      const nearest = this.soldiers.filter((s) => s.alive).sort((a, b) => dist(a, e) - dist(b, e))[0];
      goal = nearest ?? this.grid.center(here);
    }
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
        if (!a.breaching) nudge(this.grid, a, -dx * push, -dy * push);
        if (!b.breaching) nudge(this.grid, b, dx * push, dy * push);
      }
    }
  }

  private damageEnemy(e: Enemy, amount: number) {
    if (!e.alive) return;
    e.hp -= amount;
    e.hitFlash = 0.08;
    if (e.hp <= 0) this.score += e.def.score;
  }

  private damageSoldier(s: Soldier, amount: number) {
    s.hp = Math.max(0, s.hp - amount);
    s.hurtFlash = 0.15;
    if (!s.alive) {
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
    if (this.log.length > 40) this.log.shift();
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
