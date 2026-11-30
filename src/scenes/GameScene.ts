import Phaser from 'phaser';
import { Grid, TILE, type Point } from '../core/grid';
import { Enemy, Soldier, type Blast, type Tracer } from '../core/entities';
import { LEVEL_1 } from '../data/map';
import {
  COVER_HIT_MULTIPLIER, ENEMIES, HEAL_BETWEEN_WAVES, SQUAD, TIME_BETWEEN_WAVES, waveComposition,
} from '../data/units';

type Phase = 'setup' | 'wave' | 'intermission' | 'gameover';

const HUD_H = 96;
const COLORS = {
  ground: 0x2f3a2a, groundAlt: 0x334030,
  floor: 0x5a5148, floorAlt: 0x554c43,
  wall: 0x24242a, wallTop: 0x3a3a44,
  window: 0x7fb8d6, door: 0x6b4a2f, crate: 0x8a6a3a, crateEdge: 0x5c4424,
  spawn: 0x5a2020,
  hud: 0x15171c, card: 0x22252d, cardSel: 0x2f3542,
  hp: 0x5fd38d, hpLow: 0xe0504a, cooldown: 0x4fa3ff, ready: 0xf2c14e,
};

export class GameScene extends Phaser.Scene {
  private grid!: Grid;
  private soldiers: Soldier[] = [];
  private enemies: Enemy[] = [];
  private tracers: Tracer[] = [];
  private blasts: Blast[] = [];

  private phase: Phase = 'setup';
  private paused = false;
  private wave = 0;
  private spawnQueue: string[] = [];
  private spawnTimer = 0;
  private spawnInterval = 1;
  private hpScale = 1;
  private intermission = 0;
  private kills = 0;
  private score = 0;

  private flowField!: Float32Array;
  private flowTimer = 0;

  private selected = -1;
  private targeting = false;
  private pointer: Point = { x: -1000, y: -1000 };

  private gfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private soldierLabels: Phaser.GameObjects.Text[] = [];
  private cardTexts: Phaser.GameObjects.Text[][] = [];
  private infoText!: Phaser.GameObjects.Text;
  private helpText!: Phaser.GameObjects.Text;
  private banner!: Phaser.GameObjects.Text;
  private toast!: Phaser.GameObjects.Text;
  private toastTimer = 0;

  constructor() { super('Game'); }

  create() {
    this.grid = new Grid(LEVEL_1);
    this.soldierLabels = [];
    this.soldiers = [];
    this.enemies = [];
    this.tracers = [];
    this.blasts = [];
    this.phase = 'setup';
    this.paused = false;
    this.wave = 0;
    this.kills = 0;
    this.score = 0;
    this.selected = 0;
    this.targeting = false;

    this.drawMap();
    this.gfx = this.add.graphics();

    SQUAD.forEach((def, i) => {
      const tile = this.grid.starts[i] ?? this.grid.starts[0];
      const s = new Soldier(def, this.grid.center(tile), tile);
      this.soldiers.push(s);
      this.soldierLabels.push(this.add.text(0, 0, def.id[0].toUpperCase(), {
        fontFamily: 'monospace', fontSize: '14px', color: '#101010', fontStyle: 'bold',
      }).setOrigin(0.5));
    });
    this.recomputeFlow();

    this.buildHud();
    this.setupInput();
  }

  // ───────────────────────────────────────── setup ─────────────────────────────────────────

  private drawMap() {
    const g = this.add.graphics();
    const { grid } = this;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const t = grid.get(x, y);
        const px = x * TILE, py = y * TILE;
        const alt = (x + y) % 2 === 0;
        switch (t) {
          case 'ground': g.fillStyle(alt ? COLORS.ground : COLORS.groundAlt).fillRect(px, py, TILE, TILE); break;
          case 'floor': g.fillStyle(alt ? COLORS.floor : COLORS.floorAlt).fillRect(px, py, TILE, TILE); break;
          case 'wall':
            g.fillStyle(COLORS.wall).fillRect(px, py, TILE, TILE);
            g.fillStyle(COLORS.wallTop).fillRect(px + 2, py + 2, TILE - 4, TILE - 8);
            break;
          case 'window':
            g.fillStyle(COLORS.wall).fillRect(px, py, TILE, TILE);
            g.fillStyle(COLORS.window, 0.8).fillRect(px + 4, py + 4, TILE - 8, TILE - 8);
            g.lineStyle(1, 0xffffff, 0.5).lineBetween(px + 8, py + 24, px + 24, py + 8);
            break;
          case 'door':
            g.fillStyle(COLORS.door).fillRect(px, py, TILE, TILE);
            g.lineStyle(1, 0x000000, 0.25).strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
            break;
          case 'crate': {
            const under = this.isIndoors(x, y) ? COLORS.floor : COLORS.ground;
            g.fillStyle(under).fillRect(px, py, TILE, TILE);
            g.fillStyle(COLORS.crate).fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
            g.lineStyle(2, COLORS.crateEdge).strokeRect(px + 3, py + 3, TILE - 6, TILE - 6);
            g.lineBetween(px + 4, py + 4, px + TILE - 4, py + TILE - 4);
            g.lineBetween(px + TILE - 4, py + 4, px + 4, py + TILE - 4);
            break;
          }
        }
      }
    }
    for (const s of grid.spawns) {
      g.fillStyle(COLORS.spawn, 0.7).fillCircle(s.x * TILE + TILE / 2, s.y * TILE + TILE / 2, TILE * 0.45);
    }
  }

  private isIndoors(x: number, y: number) {
    const n = [this.grid.get(x - 1, y), this.grid.get(x + 1, y), this.grid.get(x, y - 1), this.grid.get(x, y + 1)];
    return n.filter((t) => t === 'floor').length >= 2;
  }

  private buildHud() {
    const top = this.grid.height * TILE;
    this.hudGfx = this.add.graphics().setDepth(10);
    const style = { fontFamily: 'monospace', fontSize: '14px', color: '#e8e8e8' };
    this.cardTexts = SQUAD.map((_, i) => {
      const x = 12 + i * 316;
      return [
        this.add.text(x + 10, top + 8, '', { ...style, fontStyle: 'bold' }).setDepth(11),
        this.add.text(x + 10, top + 46, '', { ...style, fontSize: '12px', color: '#b8bcc8' }).setDepth(11),
        this.add.text(x + 296, top + 8, '', { ...style, fontSize: '12px', color: '#8a8f9c' }).setOrigin(1, 0).setDepth(11),
      ];
    });
    this.infoText = this.add.text(8, 6, '', {
      ...style, fontSize: '15px', backgroundColor: '#000000aa', padding: { x: 6, y: 3 },
    }).setDepth(12);
    this.helpText = this.add.text(this.grid.width * TILE - 8, 6,
      'Click soldier / 1-4: select   Click floor: move   Q: skill   SPACE: pause   ENTER: next wave', {
        ...style, fontSize: '12px', color: '#c8ccd8', backgroundColor: '#000000aa', padding: { x: 6, y: 4 },
      }).setOrigin(1, 0).setDepth(12);
    this.banner = this.add.text(this.grid.width * TILE / 2, 64, '', {
      ...style, fontSize: '22px', fontStyle: 'bold', align: 'center',
      backgroundColor: '#000000cc', padding: { x: 18, y: 10 },
    }).setOrigin(0.5).setDepth(20);
    this.toast = this.add.text(this.grid.width * TILE / 2, top - 30, '', {
      ...style, fontSize: '14px', backgroundColor: '#000000cc', padding: { x: 10, y: 5 },
    }).setOrigin(0.5).setDepth(20).setVisible(false);
  }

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

  // ───────────────────────────────────────── input ─────────────────────────────────────────

  private onClick(p: Phaser.Input.Pointer) {
    const x = p.worldX, y = p.worldY;
    if (this.phase === 'gameover') { this.scene.restart(); return; }

    // HUD cards
    if (y >= this.grid.height * TILE) {
      const i = Math.floor((x - 12) / 316);
      if (i >= 0 && i < this.soldiers.length) {
        if (this.selected === i) this.activateSkill(); else this.select(i);
      }
      return;
    }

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

  private get selectedSoldier(): Soldier | null {
    const s = this.soldiers[this.selected];
    return s && s.alive ? s : null;
  }

  private orderMove(px: Point) {
    const s = this.selectedSoldier;
    if (!s) return;
    const target = this.grid.tileAt(px.x, px.y);
    if (!this.grid.isWalkable(target.x, target.y)) { this.showToast("Can't move there"); return; }
    if (this.soldiers.some((o) => o !== s && o.alive && o.dest && o.dest.x === target.x && o.dest.y === target.y)) {
      this.showToast('Another soldier is already taking that spot');
      return;
    }
    const path = this.grid.findPath(this.grid.tileAt(s.x, s.y), target);
    if (!path) { this.showToast('No route there'); return; }
    s.path = path;
    s.dest = target;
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
    this.showToast(`Wave ${this.wave}: ${comp.types.length} hostiles inbound`);
  }

  // ───────────────────────────────────────── skills ─────────────────────────────────────────

  private activateSkill() {
    const s = this.selectedSoldier;
    if (!s || this.phase === 'gameover') return;
    if (s.skillCooldown > 0) { this.showToast(`${s.def.skill.name} ready in ${Math.ceil(s.skillCooldown)}s`); return; }
    const skill = s.def.skill;
    if (skill.targeted) { this.targeting = !this.targeting; return; }

    if (skill.kind === 'overdrive') {
      s.overdrive = skill.duration!;
    } else if (skill.kind === 'heal') {
      for (const o of this.soldiers) {
        if (o.alive && Math.hypot(o.x - s.x, o.y - s.y) <= skill.radius! * TILE) {
          o.hp = Math.min(o.def.maxHp, o.hp + skill.amount!);
        }
      }
      this.blasts.push({ x: s.x, y: s.y, radius: skill.radius! * TILE, color: 0x5fd38d, life: 0.5, maxLife: 0.5 });
    }
    s.skillCooldown = skill.cooldown;
  }

  private useTargetedSkill(target: Point) {
    const s = this.selectedSoldier;
    if (!s) { this.targeting = false; return; }
    const skill = s.def.skill;
    const d = Math.hypot(target.x - s.x, target.y - s.y);

    if (skill.kind === 'grenade') {
      if (d > skill.range! * TILE) { this.showToast('Out of throwing range'); return; }
      const r = skill.radius! * TILE;
      for (const e of this.enemies) {
        if (e.alive && Math.hypot(e.x - target.x, e.y - target.y) <= r + e.def.radius * TILE) this.damageEnemy(e, skill.damage!);
      }
      this.blasts.push({ x: target.x, y: target.y, radius: r, color: 0xffa040, life: 0.45, maxLife: 0.45 });
      this.cameras.main.shake(120, 0.004);
    } else if (skill.kind === 'piercing') {
      const end = this.piercingEnd(s, target);
      for (const e of this.enemies) {
        if (e.alive && distToSegment(e, s, end) <= e.def.radius * TILE + 4) this.damageEnemy(e, skill.damage!);
      }
      this.tracers.push({ x1: s.x, y1: s.y, x2: end.x, y2: end.y, color: 0xd8b8ff, life: 0.35, maxLife: 0.35, width: 4 });
      s.aim = target;
    }
    s.skillCooldown = skill.cooldown;
    this.targeting = false;
  }

  private piercingEnd(s: Soldier, target: Point): Point {
    const dx = target.x - s.x, dy = target.y - s.y;
    const len = Math.hypot(dx, dy) || 1;
    const far = { x: s.x + (dx / len) * s.def.skill.range! * TILE, y: s.y + (dy / len) * s.def.skill.range! * TILE };
    return this.grid.firstBlockedPoint(s, far) ?? far;
  }

  // ───────────────────────────────────────── simulation ─────────────────────────────────────────

  update(_time: number, deltaMs: number) {
    const dt = Math.min(deltaMs / 1000, 0.05);
    if (!this.paused && this.phase !== 'gameover') this.step(dt);
    if (this.toastTimer > 0) { this.toastTimer -= dt; if (this.toastTimer <= 0) this.toast.setVisible(false); }
    this.render();
  }

  private step(dt: number) {
    // spawning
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

    for (const s of this.soldiers) if (s.alive) this.updateSoldier(s, dt);
    for (const e of this.enemies) if (e.alive) this.updateEnemy(e, dt);
    this.separateEnemies();

    // remove the dead
    const before = this.enemies.length;
    this.enemies = this.enemies.filter((e) => e.alive);
    this.kills += before - this.enemies.length;

    for (const t of this.tracers) t.life -= dt;
    this.tracers = this.tracers.filter((t) => t.life > 0);
    for (const b of this.blasts) b.life -= dt;
    this.blasts = this.blasts.filter((b) => b.life > 0);

    // wave flow
    if (this.phase === 'wave' && !this.spawnQueue.length && !this.enemies.length) {
      this.phase = 'intermission';
      this.intermission = TIME_BETWEEN_WAVES;
      for (const s of this.soldiers) if (s.alive) s.hp = Math.min(s.def.maxHp, s.hp + HEAL_BETWEEN_WAVES);
      this.showToast(`Wave ${this.wave} cleared! Squad patched up (+${HEAL_BETWEEN_WAVES} HP)`);
    } else if (this.phase === 'intermission') {
      this.intermission -= dt;
      if (this.intermission <= 0) this.startNextWave();
    }

    if (!this.soldiers.some((s) => s.alive)) {
      this.phase = 'gameover';
      this.targeting = false;
    }
    if (this.selected >= 0 && !this.soldiers[this.selected].alive) {
      this.selected = this.soldiers.findIndex((s) => s.alive);
      this.targeting = false;
    }
  }

  private recomputeFlow() {
    this.flowTimer = 0.4;
    const sources = this.soldiers.filter((s) => s.alive).map((s) => this.grid.tileAt(s.x, s.y));
    this.flowField = this.grid.distanceField(sources);
  }

  private updateSoldier(s: Soldier, dt: number) {
    s.skillCooldown = Math.max(0, s.skillCooldown - dt);
    s.overdrive = Math.max(0, s.overdrive - dt);
    s.hurtFlash = Math.max(0, s.hurtFlash - dt);
    s.fireTimer -= dt;

    // moving: soldiers don't shoot while repositioning
    if (s.path.length) {
      const next = this.grid.center(s.path[0]);
      if (moveTowards(s, next, s.def.speed * TILE * dt)) s.path.shift();
      s.aim = next;
      return;
    }

    // acquire nearest visible enemy in range
    let target: Enemy | null = null;
    let best = s.def.range * TILE;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.x - s.x, e.y - s.y);
      if (d < best && this.grid.hasLineOfSight(s, e)) { best = d; target = e; }
    }
    if (!target) return;
    s.aim = { x: target.x, y: target.y };
    if (s.fireTimer > 0) return;

    s.fireTimer = s.def.fireInterval / (s.overdrive > 0 ? 3 : 1);
    const hitChance = s.def.accuracy * (1 - 0.3 * (best / (s.def.range * TILE)));
    const hit = Math.random() < hitChance;
    const end = hit ? { x: target.x, y: target.y } : { x: target.x + rand(-14, 14), y: target.y + rand(-14, 14) };
    this.tracers.push({ x1: s.x, y1: s.y, x2: end.x, y2: end.y, color: s.def.color, life: 0.08, maxLife: 0.08, width: s.def.id === 'sniper' ? 3 : 1.5 });
    if (hit) this.damageEnemy(target, s.def.damage);
  }

  private updateEnemy(e: Enemy, dt: number) {
    e.attackTimer -= dt;
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    const reach = e.def.attackRange * TILE;

    // pick the nearest soldier this enemy can attack right now
    let target: Soldier | null = null;
    let best = Infinity;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const d = Math.hypot(s.x - e.x, s.y - e.y);
      if (d <= reach + TILE * 0.3 && d < best && (!e.def.ranged || this.grid.hasLineOfSight(e, s))) { best = d; target = s; }
    }

    if (target) {
      if (e.attackTimer <= 0) {
        e.attackTimer = e.def.attackInterval;
        if (e.def.ranged) {
          const covered = this.grid.isInCover(target, e);
          const hit = Math.random() < e.def.accuracy * (covered ? COVER_HIT_MULTIPLIER : 1);
          const end = hit ? { x: target.x, y: target.y } : { x: target.x + rand(-16, 16), y: target.y + rand(-16, 16) };
          this.tracers.push({ x1: e.x, y1: e.y, x2: end.x, y2: end.y, color: 0xff6a4a, life: 0.1, maxLife: 0.1, width: 1.5 });
          if (hit) this.damageSoldier(target, e.def.damage);
        } else {
          this.damageSoldier(target, e.def.damage);
        }
      }
      return;
    }

    // walk downhill on the flow field towards the squad
    const here = this.grid.tileAt(e.x, e.y);
    const next = this.grid.isWalkable(here.x, here.y) ? this.grid.nextStep(this.flowField, here) : null;
    let goal: Point;
    if (next) goal = this.grid.center(next);
    else {
      const nearest = this.soldiers.filter((s) => s.alive).sort((a, b) => dist(a, e) - dist(b, e))[0];
      goal = nearest ?? this.grid.center(here);
    }
    moveTowards(e, goal, e.def.speed * TILE * dt);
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
        nudge(this.grid, a, -dx * push, -dy * push);
        nudge(this.grid, b, dx * push, dy * push);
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
      this.showToast(`${s.def.name} is down!`);
      this.recomputeFlow();
    }
  }

  private showToast(msg: string) {
    this.toast.setText(msg).setVisible(true);
    this.toastTimer = 2.5;
  }

  // ───────────────────────────────────────── drawing ─────────────────────────────────────────

  private render() {
    const g = this.gfx;
    g.clear();
    const sel = this.selectedSoldier;

    // selected soldier: weapon range, path, hover tile
    if (sel && this.phase !== 'gameover') {
      g.lineStyle(1, sel.def.color, 0.35).strokeCircle(sel.x, sel.y, sel.def.range * TILE);
      if (sel.path.length) {
        g.lineStyle(2, sel.def.color, 0.6).beginPath().moveTo(sel.x, sel.y);
        for (const p of sel.path) { const c = this.grid.center(p); g.lineTo(c.x, c.y); }
        g.strokePath();
      }
      if (!this.targeting && this.pointer.y < this.grid.height * TILE) {
        const t = this.grid.tileAt(this.pointer.x, this.pointer.y);
        g.lineStyle(2, this.grid.isWalkable(t.x, t.y) ? 0xffffff : 0xff4040, 0.5).strokeRect(t.x * TILE, t.y * TILE, TILE, TILE);
      }
    }
    // other soldiers' paths, faintly
    for (const s of this.soldiers) {
      if (s === sel || !s.alive || !s.dest || !s.path.length) continue;
      const c = this.grid.center(s.dest);
      g.lineStyle(1, s.def.color, 0.4).strokeRect(c.x - TILE / 2 + 2, c.y - TILE / 2 + 2, TILE - 4, TILE - 4);
    }

    // enemies
    for (const e of this.enemies) {
      const r = e.def.radius * TILE;
      g.fillStyle(e.hitFlash > 0 ? 0xffffff : e.def.color).fillCircle(e.x, e.y, r);
      g.lineStyle(1.5, 0x000000, 0.6).strokeCircle(e.x, e.y, r);
      if (e.def.ranged) g.fillStyle(0x000000, 0.7).fillRect(e.x - 2, e.y - 2, 4, 4);
      if (e.hp < e.maxHp) {
        g.fillStyle(0x000000, 0.7).fillRect(e.x - r, e.y - r - 6, r * 2, 3);
        g.fillStyle(0xff5050).fillRect(e.x - r, e.y - r - 6, (r * 2 * e.hp) / e.maxHp, 3);
      }
    }

    // soldiers
    this.soldiers.forEach((s, i) => {
      const label = this.soldierLabels[i];
      if (!s.alive) {
        g.lineStyle(3, 0x777777).lineBetween(s.x - 8, s.y - 8, s.x + 8, s.y + 8).lineBetween(s.x + 8, s.y - 8, s.x - 8, s.y + 8);
        label.setVisible(false);
        return;
      }
      const r = TILE * 0.36;
      if (i === this.selected) g.lineStyle(3, 0xffffff, 0.9).strokeCircle(s.x, s.y, r + 4);
      if (s.aim) {
        const a = Math.atan2(s.aim.y - s.y, s.aim.x - s.x);
        g.lineStyle(4, 0x111111).lineBetween(s.x, s.y, s.x + Math.cos(a) * (r + 7), s.y + Math.sin(a) * (r + 7));
      }
      g.fillStyle(s.hurtFlash > 0 ? 0xff4040 : s.def.color).fillCircle(s.x, s.y, r);
      g.lineStyle(2, 0x000000, 0.7).strokeCircle(s.x, s.y, r);
      if (s.overdrive > 0) g.lineStyle(2, 0xffe080, 0.5 + 0.5 * Math.sin(this.time.now / 60)).strokeCircle(s.x, s.y, r + 8);
      // small HP bar under the soldier
      g.fillStyle(0x000000, 0.7).fillRect(s.x - 13, s.y + r + 3, 26, 4);
      g.fillStyle(s.hp / s.def.maxHp > 0.35 ? COLORS.hp : COLORS.hpLow).fillRect(s.x - 13, s.y + r + 3, (26 * s.hp) / s.def.maxHp, 4);
      label.setPosition(s.x, s.y).setVisible(true);
    });

    // shots and explosions
    for (const t of this.tracers) g.lineStyle(t.width, t.color, t.life / t.maxLife).lineBetween(t.x1, t.y1, t.x2, t.y2);
    for (const b of this.blasts) {
      const k = 1 - b.life / b.maxLife;
      g.fillStyle(b.color, 0.45 * (1 - k)).fillCircle(b.x, b.y, b.radius * (0.4 + 0.6 * k));
      g.lineStyle(2, b.color, 1 - k).strokeCircle(b.x, b.y, b.radius * (0.4 + 0.6 * k));
    }

    // skill targeting preview
    if (this.targeting && sel) {
      const skill = sel.def.skill;
      if (skill.kind === 'grenade') {
        const ok = Math.hypot(this.pointer.x - sel.x, this.pointer.y - sel.y) <= skill.range! * TILE;
        g.lineStyle(1, 0xffa040, 0.4).strokeCircle(sel.x, sel.y, skill.range! * TILE);
        g.fillStyle(ok ? 0xffa040 : 0xff3030, 0.25).fillCircle(this.pointer.x, this.pointer.y, skill.radius! * TILE);
        g.lineStyle(2, ok ? 0xffa040 : 0xff3030, 0.9).strokeCircle(this.pointer.x, this.pointer.y, skill.radius! * TILE);
      } else if (skill.kind === 'piercing') {
        const end = this.piercingEnd(sel, this.pointer);
        g.lineStyle(3, 0xd8b8ff, 0.6).lineBetween(sel.x, sel.y, end.x, end.y);
      }
    }

    this.renderHud();
  }

  private renderHud() {
    const top = this.grid.height * TILE;
    const h = this.hudGfx;
    h.clear();
    h.fillStyle(COLORS.hud).fillRect(0, top, this.grid.width * TILE, HUD_H);

    this.soldiers.forEach((s, i) => {
      const x = 12 + i * 316, y = top + 6, w = 304, hgt = HUD_H - 12;
      const [title, sub, key] = this.cardTexts[i];
      h.fillStyle(i === this.selected ? COLORS.cardSel : COLORS.card).fillRect(x, y, w, hgt);
      h.fillStyle(s.def.color).fillRect(x, y, 4, hgt);
      if (i === this.selected) h.lineStyle(2, 0xffffff, 0.6).strokeRect(x, y, w, hgt);

      title.setText(`${s.def.name}  ·  ${s.def.role}`).setColor(s.alive ? '#e8e8e8' : '#666666');
      if (!s.alive) { sub.setText('KIA'); key.setText(`[${i + 1}]`); return; }

      // HP bar
      h.fillStyle(0x000000).fillRect(x + 10, y + 26, 284, 10);
      h.fillStyle(s.hp / s.def.maxHp > 0.35 ? COLORS.hp : COLORS.hpLow).fillRect(x + 10, y + 26, (284 * s.hp) / s.def.maxHp, 10);

      // skill cooldown bar
      const ready = s.skillCooldown <= 0;
      const frac = ready ? 1 : 1 - s.skillCooldown / s.def.skill.cooldown;
      h.fillStyle(0x000000).fillRect(x + 10, y + 64, 284, 8);
      h.fillStyle(ready ? COLORS.ready : COLORS.cooldown).fillRect(x + 10, y + 64, 284 * frac, 8);

      sub.setText(`HP ${Math.ceil(s.hp)}/${s.def.maxHp}   Q: ${s.def.skill.name}${ready ? ' (ready)' : ` ${Math.ceil(s.skillCooldown)}s`}`);
      key.setText(`[${i + 1}]`);
    });

    // top info line
    const remaining = this.enemies.length + this.spawnQueue.length;
    let info = `Wave ${this.wave}   Kills ${this.kills}   Score ${this.score}`;
    if (this.phase === 'wave') info += `   Hostiles left ${remaining}`;
    if (this.phase === 'intermission') info += `   Next wave in ${Math.ceil(this.intermission)}s`;
    this.infoText.setText(info);

    // central banner
    let banner = '';
    if (this.phase === 'gameover') {
      banner = `SQUAD WIPED OUT\nYou held for ${Math.max(0, this.wave - 1)} wave${this.wave === 2 ? '' : 's'}  ·  ${this.kills} kills  ·  score ${this.score}\n\nClick or press R to try again`;
    } else if (this.paused) {
      banner = 'PAUSED\nGive orders, then press SPACE to resume';
    } else if (this.phase === 'setup') {
      banner = 'HOLDOUT\nPosition your squad, then press ENTER to start wave 1';
    } else if (this.targeting && this.selectedSoldier) {
      this.banner.setText('');
      this.showToast(`${this.selectedSoldier.def.skill.name}: click a target (right-click / ESC to cancel)`);
      this.toastTimer = 0.1;
    }
    this.banner.setText(banner).setVisible(banner !== '');
    this.helpText.setVisible(this.phase !== 'gameover');
  }
}

// ───────────────────────────────────────── helpers ─────────────────────────────────────────

function rand(a: number, b: number) { return a + Math.random() * (b - a); }
function dist(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.y - b.y); }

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
