import Phaser from 'phaser';
import { Grid, TILE, type Cover, type Point } from '../core/grid';
import { Enemy, Soldier, type Blast, type LogLine, type Tracer } from '../core/entities';
import { LEVEL_1 } from '../data/map';
import {
  COVER_HIT_MULTIPLIER, ENEMIES, GUNMAN_ADVANCE_TIME, GUNMAN_HOLD_TIME, HEAL_BETWEEN_WAVES, SQUAD, TIME_BETWEEN_WAVES, VAULT_SPEED_MULTIPLIER, waveComposition,
} from '../data/units';
import { Renderer, LAYOUT } from '../ui/Renderer';
import { pad2 } from '../core/format';

export type Phase = 'setup' | 'wave' | 'intermission' | 'gameover';

const COVER_RANK: Record<Cover, number> = { none: 0, half: 1, full: 2 };

export class GameScene extends Phaser.Scene {
  grid!: Grid;
  soldiers: Soldier[] = [];
  enemies: Enemy[] = [];
  tracers: Tracer[] = [];
  blasts: Blast[] = [];
  log: LogLine[] = [];

  phase: Phase = 'setup';
  paused = false;
  wave = 0;
  spawnQueue: string[] = [];
  intermission = 0;
  kills = 0;
  score = 0;
  missionTime = 0;

  selected = -1;
  targeting = false;
  pointer: Point = { x: -1000, y: -1000 };
  hint = '';
  hintTimer = 0;

  private spawnTimer = 0;
  private spawnInterval = 1;
  private hpScale = 1;
  private flowField!: Float32Array;
  private flowTimer = 0;
  private lastCallout = new Map<Soldier, number>();
  private view!: Renderer;

  constructor() { super('Game'); }

  create() {
    this.grid = new Grid(LEVEL_1);
    this.soldiers = [];
    this.enemies = [];
    this.tracers = [];
    this.blasts = [];
    this.log = [];
    this.phase = 'setup';
    this.paused = false;
    this.wave = 0;
    this.kills = 0;
    this.score = 0;
    this.missionTime = 0;
    this.selected = 0;
    this.targeting = false;
    this.lastCallout.clear();

    SQUAD.forEach((def, i) => {
      const tile = this.grid.starts[i] ?? this.grid.starts[0];
      this.soldiers.push(new Soldier(def, this.grid.center(tile), tile));
    });
    this.recomputeFlow();

    this.view = new Renderer(this);
    this.setupInput();
    this.addLog('SQUAD DEPLOYED. AWAITING ORDERS.');
  }

  // ───────────────────────────────────────── input ─────────────────────────────────────────

  private setupInput() {
    this.input.mouse?.disableContextMenu();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => { this.pointer = { x: p.worldX, y: p.worldY }; });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onClick(p));

    const kb = this.input.keyboard!;
    kb.on('keydown-SPACE', () => this.togglePause());
    kb.on('keydown-Q', () => this.activateSkill());
    kb.on('keydown-ESC', () => { this.targeting = false; });
    kb.on('keydown-ENTER', () => this.startNextWave());
    kb.on('keydown-R', () => { if (this.phase === 'gameover') this.scene.restart(); });
    ['ONE', 'TWO', 'THREE', 'FOUR'].forEach((k, i) => kb.on(`keydown-${k}`, () => this.select(i)));
  }

  private onClick(p: Phaser.Input.Pointer) {
    if (this.phase === 'gameover') { this.scene.restart(); return; }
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

    if (this.targeting) {
      if (p.rightButtonDown()) { this.targeting = false; return; }
      this.useTargetedSkill({ x, y });
      return;
    }

    if (p.leftButtonDown()) {
      const hit = this.soldiers.findIndex((s) => s.alive && Math.hypot(s.x - x, s.y - y) < TILE * 0.55);
      if (hit >= 0) { this.select(hit); return; }
    }
    this.orderMove({ x, y });
  }

  private select(i: number) {
    if (!this.soldiers[i]?.alive) return;
    this.selected = i;
    this.targeting = false;
  }

  get selectedSoldier(): Soldier | null {
    const s = this.soldiers[this.selected];
    return s && s.alive ? s : null;
  }

  private orderMove(px: Point) {
    const s = this.selectedSoldier;
    if (!s) return;
    const target = this.grid.tileAt(px.x, px.y);
    if (!this.grid.isWalkable(target.x, target.y)) { this.showHint('CANNOT MOVE THERE'); return; }
    if (this.soldiers.some((o) => o !== s && o.alive && o.dest && o.dest.x === target.x && o.dest.y === target.y)) {
      this.showHint('POSITION ALREADY ASSIGNED');
      return;
    }
    const path = this.grid.findPath(this.grid.tileAt(s.x, s.y), target);
    if (!path) { this.showHint('NO ROUTE'); return; }
    s.path = path;
    s.dest = target;
    s.leanTarget = null;
    this.recomputeFlow();
  }

  private togglePause() {
    if (this.phase === 'gameover') return;
    this.paused = !this.paused;
  }

  private startNextWave() {
    if (this.phase !== 'setup' && this.phase !== 'intermission') return;
    this.wave++;
    const comp = waveComposition(this.wave);
    this.spawnQueue = comp.types;
    this.hpScale = comp.hpScale;
    this.spawnInterval = comp.spawnInterval;
    this.spawnTimer = 0;
    this.phase = 'wave';
    this.addLog(`WAVE ${pad2(this.wave)} INBOUND: ${comp.types.length} HOSTILES`, 'warn');
  }

  // ───────────────────────────────────────── skills ─────────────────────────────────────────

  private activateSkill() {
    const s = this.selectedSoldier;
    if (!s || this.phase === 'gameover') return;
    if (s.skillCooldown > 0) { this.showHint(`${s.def.skill.name.toUpperCase()} READY IN ${Math.ceil(s.skillCooldown)}S`); return; }
    const skill = s.def.skill;
    if (skill.targeted) { this.targeting = !this.targeting; return; }

    if (skill.kind === 'overdrive') {
      s.overdrive = skill.duration!;
      this.addLog(`${s.def.name.toUpperCase()}: SUPPRESSING FIRE!`);
    } else if (skill.kind === 'heal') {
      for (const o of this.soldiers) {
        if (o.alive && Math.hypot(o.x - s.x, o.y - s.y) <= skill.radius! * TILE) {
          o.hp = Math.min(o.def.maxHp, o.hp + skill.amount!);
        }
      }
      this.blasts.push({ x: s.x, y: s.y, radius: skill.radius! * TILE, kind: 'heal', life: 0.6, maxLife: 0.6 });
      this.addLog(`${s.def.name.toUpperCase()}: PATCHING YOU UP.`);
    }
    s.skillCooldown = skill.cooldown;
  }

  private useTargetedSkill(target: Point) {
    const s = this.selectedSoldier;
    if (!s) { this.targeting = false; return; }
    const skill = s.def.skill;
    const d = Math.hypot(target.x - s.x, target.y - s.y);

    if (skill.kind === 'grenade') {
      if (d > skill.range! * TILE) { this.showHint('OUT OF THROWING RANGE'); return; }
      const r = skill.radius! * TILE;
      for (const e of this.enemies) {
        if (e.alive && Math.hypot(e.x - target.x, e.y - target.y) <= r + e.def.radius * TILE) this.damageEnemy(e, skill.damage!);
      }
      this.blasts.push({ x: target.x, y: target.y, radius: r, kind: 'explosion', life: 0.5, maxLife: 0.5 });
      this.cameras.main.shake(120, 0.004);
      this.addLog(`${s.def.name.toUpperCase()}: FRAG OUT!`);
    } else if (skill.kind === 'piercing') {
      const end = this.piercingEnd(s, target);
      for (const e of this.enemies) {
        if (e.alive && distToSegment(e, s, end) <= e.def.radius * TILE + 4) this.damageEnemy(e, skill.damage!);
      }
      this.tracers.push({ x1: s.x, y1: s.y, x2: end.x, y2: end.y, hostile: false, life: 0.4, maxLife: 0.4, width: 4 });
      s.aim = target;
    }
    s.skillCooldown = skill.cooldown;
    this.targeting = false;
  }

  piercingEnd(s: Soldier, target: Point): Point {
    const dx = target.x - s.x, dy = target.y - s.y;
    const len = Math.hypot(dx, dy) || 1;
    const far = { x: s.x + (dx / len) * s.def.skill.range! * TILE, y: s.y + (dy / len) * s.def.skill.range! * TILE };
    return this.grid.firstBlockedPoint(s, far) ?? far;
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
        this.spawnTimer = this.spawnInterval;
        const type = this.spawnQueue.pop()!;
        const sp = Phaser.Utils.Array.GetRandom(this.grid.spawns);
        const c = this.grid.center(sp);
        this.enemies.push(new Enemy(ENEMIES[type], c.x + rand(-6, 6), c.y + rand(-6, 6), this.hpScale));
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

    for (const t of this.tracers) t.life -= dt;
    this.tracers = this.tracers.filter((t) => t.life > 0);
    for (const b of this.blasts) b.life -= dt;
    this.blasts = this.blasts.filter((b) => b.life > 0);

    if (this.phase === 'wave' && !this.spawnQueue.length && !this.enemies.length) {
      this.phase = 'intermission';
      this.intermission = TIME_BETWEEN_WAVES;
      for (const s of this.soldiers) if (s.alive) s.hp = Math.min(s.def.maxHp, s.hp + HEAL_BETWEEN_WAVES);
      this.addLog(`WAVE ${pad2(this.wave)} REPELLED. SQUAD +${HEAL_BETWEEN_WAVES} HP.`);
    } else if (this.phase === 'intermission') {
      this.intermission -= dt;
      if (this.intermission <= 0) this.startNextWave();
    }

    if (!this.soldiers.some((s) => s.alive)) {
      this.phase = 'gameover';
      this.targeting = false;
      this.addLog('ALL UNITS LOST.', 'alert');
    }
    if (this.selected >= 0 && !this.soldiers[this.selected].alive) {
      this.selected = this.soldiers.findIndex((s) => s.alive);
      this.targeting = false;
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
      const next = this.grid.center(s.path[0]);
      if (moveTowards(s, next, s.def.speed * TILE * dt * vault)) s.path.shift();
      s.aim = next;
      s.leanTarget = null;
      return;
    }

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
    const reach = e.def.attackRange * TILE;

    // smashing a window
    if (e.breaching) {
      if (this.grid.get(e.breaching.x, e.breaching.y) !== 'window') { e.breaching = null; }
      else {
        if (e.attackTimer <= 0) {
          e.attackTimer = e.def.attackInterval;
          if (this.grid.damageWindow(e.breaching, e.def.damage)) {
            const c = this.grid.center(e.breaching);
            this.blasts.push({ x: c.x, y: c.y, radius: TILE, kind: 'breach', life: 0.5, maxLife: 0.5 });
            this.addLog(`WINDOW BREACHED AT ${this.grid.gridRef(e.breaching)}`, 'alert');
            e.breaching = null;
            this.recomputeFlow();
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
      // ranged enemies can hit a soldier who is leaning out of cover; melee needs a clear path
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

  /** Walk downhill on the flow field towards the squad, smashing windows in the way. */
  private advanceEnemy(e: Enemy, dt: number) {
    const here = this.grid.tileAt(e.x, e.y);
    const next = this.grid.isWalkable(here.x, here.y, 'enemy') ? this.grid.nextStep(this.flowField, here, 'enemy') : null;
    if (next && this.grid.get(next.x, next.y) === 'window') {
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
      s.leanTarget = null;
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
    if (this.log.length > 30) this.log.shift();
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
