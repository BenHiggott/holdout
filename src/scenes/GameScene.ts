// The mission screen. Game rules live in src/sim (Mission); this scene only handles input,
// selection and other interface state, advances the simulation, and hands drawing to the Renderer.

import Phaser from 'phaser';
import { TILE, type Point } from '../core/grid';
import type { Soldier } from '../core/entities';
import { MAPS } from '../data/map';
import { DEFAULT_SQUAD } from '../data/units';
import { Mission } from '../sim/Mission';
import { turnTowards } from '../sim/util';
import { Renderer } from '../ui/Renderer';
import { LAYOUT } from '../ui/layout';
import { loadSetup, saveSetup } from './settings';

/** What a left-click on the map will do for the selected soldier. */
export type OrderMode = 'move' | 'skill' | 'fortify';

export class GameScene extends Phaser.Scene {
  mission!: Mission;

  // interface state (not part of the simulation)
  paused = false;
  selected = -1;
  mode: OrderMode = 'move';
  pointer: Point = { x: -1000, y: -1000 };
  hint = '';
  hintTimer = 0;
  /** The setup briefing box closes once the player starts giving orders. */
  briefingOpen = true;
  /** Simulation steps per frame. Automated tests raise this to fast-forward. */
  speed = 1;

  private view!: Renderer;

  constructor() { super('Game'); }

  create() {
    const setup = loadSetup(this.registry);
    this.mission = new Mission({
      map: MAPS[setup.mapIndex] ?? MAPS[0],
      squad: setup.squad.length ? setup.squad : DEFAULT_SQUAD,
      auto: setup.autoSkills,
      fog: setup.fog,
    });
    this.paused = false;
    this.selected = 0;
    this.mode = 'move';
    this.briefingOpen = true;
    this.hintTimer = 0;

    this.view = new Renderer(this);
    this.setupInput();
  }

  get selectedSoldier(): Soldier | null {
    const s = this.mission.soldiers[this.selected];
    return s && s.alive ? s : null;
  }

  // ───────────────────────────────────────── input ─────────────────────────────────────────

  private setupInput() {
    this.input.mouse?.disableContextMenu();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => { this.pointer = { x: p.worldX, y: p.worldY }; });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onClick(p));
    // real-time-with-pause: stop the clock if the player tabs away
    this.game.events.on(Phaser.Core.Events.BLUR, this.autoPause, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.game.events.off(Phaser.Core.Events.BLUR, this.autoPause, this));

    const kb = this.input.keyboard!;
    const m = () => this.mission;
    kb.on('keydown-SPACE', () => { if (m().active) this.paused = !this.paused; });
    kb.on('keydown-Q', () => this.activateSkill());
    kb.on('keydown-B', () => { if (this.selectedSoldier && m().active) this.mode = this.mode === 'fortify' ? 'move' : 'fortify'; });
    kb.on('keydown-A', () => { const s = this.selectedSoldier; if (s) this.showHint(m().toggleAuto(s)); });
    kb.on('keydown-ESC', () => this.cancelOrDeselect());
    kb.on('keydown-ENTER', () => m().startNextWave());
    kb.on('keydown-R', () => { if (!m().active) this.scene.restart(); });
    kb.on('keydown-M', () => { if (m().phase === 'setup' || !m().active) this.scene.start('Menu'); });
    kb.on('keydown-F', () => {
      m().setFog(!m().fog);
      saveSetup(this.registry, { ...loadSetup(this.registry), fog: m().fog });
      this.showHint(`FOG OF WAR ${m().fog ? 'ON' : 'OFF'}`);
    });
    ['ONE', 'TWO', 'THREE', 'FOUR'].forEach((k, i) => kb.on(`keydown-${k}`, () => this.select(i)));
  }

  private autoPause() {
    if (this.mission.active && this.mission.phase !== 'setup' && !this.paused) {
      this.paused = true;
      this.showHint('PAUSED WHILE THE WINDOW WAS IN THE BACKGROUND');
    }
  }

  private onClick(p: Phaser.Input.Pointer) {
    const m = this.mission;
    if (!m.active) { this.scene.restart(); return; }
    if (p.rightButtonDown()) { this.cancelOrDeselect(); return; }
    const x = p.worldX, y = p.worldY;

    // unit cards in the bottom console
    if (p.y >= LAYOUT.hudTop) {
      const i = Math.floor((p.x - LAYOUT.cardX) / (LAYOUT.cardW + LAYOUT.cardGap));
      const inCard = (p.x - LAYOUT.cardX) % (LAYOUT.cardW + LAYOUT.cardGap) <= LAYOUT.cardW;
      if (i >= 0 && i < m.soldiers.length && inCard) {
        if (this.selected === i) this.activateSkill(); else this.select(i);
      }
      return;
    }
    if (y < 0) return; // top status bar
    this.briefingOpen = false;

    const s = this.selectedSoldier;
    if (this.mode === 'skill' && s) { this.report(m.useSkill(s, { x, y }), () => { this.mode = 'move'; }); return; }
    if (this.mode === 'fortify' && s) { this.report(m.orderFortify(s, m.grid.tileAt(x, y)), () => { this.mode = 'move'; }); return; }

    const hit = m.soldiers.findIndex((o) => o.alive && Math.hypot(o.x - x, o.y - y) < TILE * 0.55);
    if (hit >= 0) { this.select(hit); return; }
    if (s) this.report(m.orderMove(s, { x, y }));
  }

  /** Show an order's error in the hint line, or run `onOk` if it went through. */
  private report(result: string | null, onOk?: () => void) {
    if (result) this.showHint(result); else onOk?.();
  }

  /** Q / card click: fire the selected soldier's skill, or start aiming it if it needs a target. */
  private activateSkill() {
    const s = this.selectedSoldier;
    if (!s || !this.mission.active) return;
    if (s.skillCooldown > 0) { this.showHint(`${s.def.skill.name.toUpperCase()} READY IN ${Math.ceil(s.skillCooldown)}S`); return; }
    if (s.def.skill.targeted) { this.mode = this.mode === 'skill' ? 'move' : 'skill'; return; }
    this.report(this.mission.useSkill(s));
  }

  /** Right-click / ESC: first back out of skill or fortify targeting, then deselect. */
  private cancelOrDeselect() {
    if (this.mode !== 'move') { this.mode = 'move'; return; }
    this.selected = -1;
  }

  private select(i: number) {
    if (!this.mission.soldiers[i]?.alive) return;
    this.briefingOpen = false;
    this.selected = i;
    this.mode = 'move';
  }

  private showHint(msg: string) {
    this.hint = msg;
    this.hintTimer = 2.2;
  }

  // ───────────────────────────────────────── frame ─────────────────────────────────────────

  update(_time: number, deltaMs: number) {
    const m = this.mission;
    const dt = Math.min(deltaMs / 1000, 0.05);
    for (let i = 0; i < Math.max(1, Math.min(8, this.speed)); i++) if (!this.paused) m.step(dt);
    if (this.hintTimer > 0) this.hintTimer -= dt;

    for (const ev of m.events.splice(0)) if (ev.type === 'shake') this.cameras.main.shake(ev.duration, ev.intensity);
    if (this.selected >= 0 && !this.selectedSoldier) { this.selected = -1; this.mode = 'move'; }
    if (!m.active) this.mode = 'move';

    // ease each soldier's drawn lean and facing towards where they are firing
    for (const s of m.soldiers) {
      const tx = s.leanTarget ? s.leanTarget.x - s.x : 0, ty = s.leanTarget ? s.leanTarget.y - s.y : 0;
      const k = Math.min(1, dt * 10);
      s.lean.x += (tx * 0.8 - s.lean.x) * k;
      s.lean.y += (ty * 0.8 - s.lean.y) * k;
      if (s.aim) s.facing = turnTowards(s.facing, Math.atan2(s.aim.y - s.y, s.aim.x - s.x), dt * 10);
    }
    this.view.draw();
  }
}
