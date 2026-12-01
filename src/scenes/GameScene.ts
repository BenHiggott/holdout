// The mission screen. Game rules live in src/sim (Mission); this scene only handles input,
// selection, the camera and other interface state, advances the simulation, and hands
// drawing to the Renderer.

import Phaser from 'phaser';
import { TILE, type Point } from '../core/grid';
import type { Soldier } from '../core/entities';
import { MAPS } from '../data/map';
import { DEFAULT_SQUAD } from '../data/units';
import { Mission, type ChopperState } from '../sim/Mission';
import { turnTowards } from '../sim/util';
import { Renderer } from '../ui/Renderer';
import { Sound } from '../ui/Sound';
import { LAYOUT, TOP_H, VIEW_H, VIEW_W } from '../ui/layout';
import { loadSetup, saveSetup } from './settings';

/** One sound system for the whole game (browsers limit how many audio contexts a page may open). */
const sound = new Sound();

/** What a left-click on the map will do for the selection. */
export type OrderMode = 'move' | 'skill' | 'fortify';

const PAN_SPEED = 900; // pixels per second with the arrow keys
const DOUBLE_TAP = 0.35; // seconds: press a soldier's number twice to jump the camera to them
const DRAG_START = 6; // pixels the mouse must move before a click becomes a box selection

export class GameScene extends Phaser.Scene {
  mission!: Mission;

  // interface state (not part of the simulation)
  paused = false;
  /** Indexes into mission.soldiers. */
  selection: number[] = [];
  mode: OrderMode = 'move';
  /** Mouse position in world coordinates. */
  pointer: Point = { x: -1000, y: -1000 };
  /** The box being dragged out to select soldiers (world coordinates), if any. */
  dragBox: { x0: number; y0: number; x1: number; y1: number } | null = null;
  hint = '';
  hintTimer = 0;
  /** The setup briefing box closes once the player starts giving orders. */
  briefingOpen = true;
  /** Simulation steps per frame. Automated tests raise this to fast-forward. */
  speed = 1;

  private view!: Renderer;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private press: { x: number; y: number; wx: number; wy: number; shift: boolean } | null = null;
  private panFrom: { x: number; y: number; sx: number; sy: number } | null = null;
  private minimapDrag = false;
  private lastTap = { key: -1, at: 0 };
  private lastChopper: ChopperState = 'none';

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
    this.selection = [0];
    this.mode = 'move';
    this.briefingOpen = true;
    this.hintTimer = 0;
    this.dragBox = null;
    this.press = null;
    this.panFrom = null;
    this.lastChopper = 'none';

    const g = this.mission.grid;
    const cam = this.cameras.main;
    // the map shows between the top bar and the bottom console; let the camera scroll so every
    // edge of the map can be brought into that window
    cam.setBounds(0, -TOP_H, g.width * TILE, g.height * TILE + LAYOUT.height - VIEW_H);
    this.view = new Renderer(this);
    this.lookAt(this.squadCentre());
    this.setupInput();
  }

  // ───────────────────────────────────────── selection ─────────────────────────────────────────

  get selectedSoldiers(): Soldier[] {
    return this.selection.map((i) => this.mission.soldiers[i]).filter((s) => s?.alive);
  }

  /** The selected soldier when exactly one is selected (skills and fortifying need one). */
  get selectedSoldier(): Soldier | null {
    const s = this.selectedSoldiers;
    return s.length === 1 ? s[0] : null;
  }

  isSelected(i: number) { return this.selection.includes(i); }

  private select(i: number, add = false) {
    if (!this.mission.soldiers[i]?.alive) return;
    this.briefingOpen = false;
    this.mode = 'move';
    if (!add) this.selection = [i];
    else this.selection = this.isSelected(i) ? this.selection.filter((j) => j !== i) : [...this.selection, i];
  }

  private selectAll() {
    this.selection = this.mission.soldiers.map((s, i) => (s.alive ? i : -1)).filter((i) => i >= 0);
    this.mode = 'move';
    this.briefingOpen = false;
  }

  // ───────────────────────────────────────── camera ─────────────────────────────────────────

  /** Scroll so a world point sits in the middle of the map window. */
  lookAt(p: Point) {
    this.cameras.main.setScroll(p.x - VIEW_W / 2, p.y - TOP_H - VIEW_H / 2);
  }

  /** Smoothly pan so a world point sits in the middle of the map window. */
  private panTo(p: Point, ms = 900) {
    // camera.pan centres on the whole canvas; the map window sits a little higher than that
    this.cameras.main.pan(p.x, p.y + (LAYOUT.height / 2 - (TOP_H + VIEW_H / 2)), ms, 'Sine.easeInOut');
  }

  private squadCentre(): Point {
    const list = this.selectedSoldiers.length ? this.selectedSoldiers : this.mission.soldiers.filter((s) => s.alive);
    if (!list.length) return this.mission.grid.lzCenter();
    return { x: list.reduce((a, s) => a + s.x, 0) / list.length, y: list.reduce((a, s) => a + s.y, 0) / list.length };
  }

  // ───────────────────────────────────────── input ─────────────────────────────────────────

  private setupInput() {
    this.input.mouse?.disableContextMenu();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.onPointerMove(p));
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => this.onPointerUp(p));
    // real-time-with-pause: stop the clock if the player tabs away
    this.game.events.on(Phaser.Core.Events.BLUR, this.autoPause, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.game.events.off(Phaser.Core.Events.BLUR, this.autoPause, this));

    const kb = this.input.keyboard!;
    this.cursors = kb.createCursorKeys();
    const m = () => this.mission;
    kb.on('keydown-SPACE', () => { if (m().active) this.paused = !this.paused; });
    kb.on('keydown-S', () => this.showHint(sound.toggleMute() ? 'SOUND OFF' : 'SOUND ON'));
    kb.on('keydown-Q', () => this.activateSkill());
    kb.on('keydown-B', () => {
      if (!m().active) return;
      if (!this.selectedSoldier) { this.showHint('SELECT ONE SOLDIER TO FORTIFY'); return; }
      this.mode = this.mode === 'fortify' ? 'move' : 'fortify';
    });
    kb.on('keydown-A', () => this.toggleAuto());
    kb.on('keydown-G', () => this.selectAll());
    kb.on('keydown-C', () => this.panTo(this.squadCentre(), 400));
    kb.on('keydown-ESC', () => this.cancelOrDeselect());
    kb.on('keydown-ENTER', () => m().startNextWave());
    kb.on('keydown-R', () => { if (!m().active) this.scene.restart(); });
    kb.on('keydown-M', () => { if (m().phase === 'setup' || !m().active) this.scene.start('Menu'); });
    kb.on('keydown-F', () => {
      m().setFog(!m().fog);
      saveSetup(this.registry, { ...loadSetup(this.registry), fog: m().fog });
      this.showHint(`FOG OF WAR ${m().fog ? 'ON' : 'OFF'}`);
    });
    ['ONE', 'TWO', 'THREE', 'FOUR'].forEach((k, i) => kb.on(`keydown-${k}`, (ev: KeyboardEvent) => this.numberKey(i, ev.shiftKey)));
  }

  private numberKey(i: number, shift: boolean) {
    const now = this.time.now / 1000;
    const s = this.mission.soldiers[i];
    if (!s?.alive) return;
    if (!shift && this.lastTap.key === i && now - this.lastTap.at < DOUBLE_TAP) this.panTo(s, 350);
    this.lastTap = { key: i, at: now };
    this.select(i, shift);
  }

  private autoPause() {
    if (this.mission.active && this.mission.phase !== 'setup' && !this.paused) {
      this.paused = true;
      this.showHint('PAUSED WHILE THE WINDOW WAS IN THE BACKGROUND');
    }
  }

  private onPointerMove(p: Phaser.Input.Pointer) {
    this.pointer = { x: p.worldX, y: p.worldY };
    if (this.panFrom) {
      const cam = this.cameras.main;
      cam.setScroll(this.panFrom.sx - (p.x - this.panFrom.x), this.panFrom.sy - (p.y - this.panFrom.y));
      return;
    }
    if (this.minimapDrag) { this.jumpFromMinimap(p.x, p.y); return; }
    if (this.press && !this.dragBox && Math.hypot(p.x - this.press.x, p.y - this.press.y) > DRAG_START) {
      this.dragBox = { x0: this.press.wx, y0: this.press.wy, x1: p.worldX, y1: p.worldY };
    }
    if (this.dragBox) { this.dragBox.x1 = p.worldX; this.dragBox.y1 = p.worldY; }
  }

  private onPointerDown(p: Phaser.Input.Pointer) {
    const m = this.mission;
    if (p.button === 1) { // middle button: drag the map around
      this.panFrom = { x: p.x, y: p.y, sx: this.cameras.main.scrollX, sy: this.cameras.main.scrollY };
      return;
    }
    if (!m.active) { if (p.button === 0) this.scene.restart(); return; }
    if (p.button === 2) { this.cancelOrDeselect(); return; }
    const shift = !!(p.event as MouseEvent | undefined)?.shiftKey;

    // minimap: click (or drag) to move the camera
    if (this.view.minimapContains(p.x, p.y)) { this.minimapDrag = true; this.jumpFromMinimap(p.x, p.y); return; }

    // unit cards in the bottom console
    if (p.y >= LAYOUT.hudTop) {
      const i = Math.floor((p.x - LAYOUT.cardX) / (LAYOUT.cardW + LAYOUT.cardGap));
      const inCard = (p.x - LAYOUT.cardX) % (LAYOUT.cardW + LAYOUT.cardGap) <= LAYOUT.cardW;
      if (i >= 0 && i < m.soldiers.length && inCard) {
        if (!shift && this.selection.length === 1 && this.selection[0] === i) this.activateSkill(); else this.select(i, shift);
      }
      return;
    }
    if (p.y < TOP_H) return; // top status bar
    this.press = { x: p.x, y: p.y, wx: p.worldX, wy: p.worldY, shift };
  }

  private onPointerUp(p: Phaser.Input.Pointer) {
    if (p.button === 1) { this.panFrom = null; return; }
    if (this.minimapDrag) { this.minimapDrag = false; return; }
    const press = this.press;
    this.press = null;
    if (!press || p.button !== 0) return;
    if (this.dragBox) { this.finishBox(press.shift); return; }
    this.click(p.worldX, p.worldY, press.shift);
  }

  /** Select every soldier inside the dragged box. */
  private finishBox(add: boolean) {
    const b = this.dragBox!;
    this.dragBox = null;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    const inside = this.mission.soldiers.map((s, i) => (s.alive && s.x >= x0 - 8 && s.x <= x1 + 8 && s.y >= y0 - 8 && s.y <= y1 + 8 ? i : -1)).filter((i) => i >= 0);
    if (!inside.length) return;
    this.briefingOpen = false;
    this.mode = 'move';
    this.selection = add ? [...new Set([...this.selection, ...inside])] : inside;
  }

  /** A plain left-click on the map. */
  private click(x: number, y: number, shift: boolean) {
    const m = this.mission;
    this.briefingOpen = false;
    const one = this.selectedSoldier;
    if (this.mode === 'skill' && one) { this.report(m.useSkill(one, { x, y }), () => { this.mode = 'move'; }); return; }
    if (this.mode === 'fortify' && one) { this.report(m.orderFortify(one, m.grid.tileAt(x, y)), () => { this.mode = 'move'; }); return; }

    const hit = m.soldiers.findIndex((o) => o.alive && Math.hypot(o.x - x, o.y - y) < TILE * 0.6);
    if (hit >= 0) { this.select(hit, shift); return; }
    const group = this.selectedSoldiers;
    if (group.length === 1) this.report(m.orderMove(group[0], { x, y }));
    else if (group.length > 1) this.report(m.orderGroupMove(group, { x, y }));
  }

  private jumpFromMinimap(sx: number, sy: number) {
    const w = this.view.minimapToWorld(sx, sy);
    if (w) this.lookAt(w);
  }

  /** Show an order's error in the hint line, or run `onOk` if it went through. */
  private report(result: string | null, onOk?: () => void) {
    if (result) this.showHint(result); else onOk?.();
  }

  /** Q / card click: fire the selected soldier's skill, or start aiming it if it needs a target. */
  private activateSkill() {
    if (!this.mission.active) return;
    const s = this.selectedSoldier;
    if (!s) { if (this.selectedSoldiers.length > 1) this.showHint('SELECT ONE SOLDIER TO USE A SKILL'); return; }
    if (s.skillCooldown > 0) { this.showHint(`${s.def.skill.name.toUpperCase()} READY IN ${Math.ceil(s.skillCooldown)}S`); return; }
    if (s.def.skill.targeted) { this.mode = this.mode === 'skill' ? 'move' : 'skill'; return; }
    this.report(this.mission.useSkill(s));
  }

  private toggleAuto() {
    const group = this.selectedSoldiers.filter((s) => s.def.skill.autoable !== false);
    if (!group.length) { if (this.selectedSoldier) this.showHint(this.mission.toggleAuto(this.selectedSoldier)); return; }
    if (group.length === 1) { this.showHint(this.mission.toggleAuto(group[0])); return; }
    const on = group.some((s) => !s.autoSkill);
    for (const s of group) s.autoSkill = on;
    this.showHint(`AUTO SKILLS ${on ? 'ON' : 'OFF'} FOR ${group.length} SOLDIERS`);
  }

  /** Right-click / ESC: first back out of skill or fortify targeting, then deselect. */
  private cancelOrDeselect() {
    this.dragBox = null;
    this.press = null;
    if (this.mode !== 'move') { this.mode = 'move'; return; }
    this.selection = [];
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

    // arrow keys scroll the map (even while paused)
    const cam = this.cameras.main;
    const k = this.cursors;
    const pan = PAN_SPEED * Math.min(deltaMs / 1000, 0.1);
    if (k.left.isDown) cam.scrollX -= pan;
    if (k.right.isDown) cam.scrollX += pan;
    if (k.up.isDown) cam.scrollY -= pan;
    if (k.down.isDown) cam.scrollY += pan;

    for (const ev of m.events.splice(0)) if (ev.type === 'shake') cam.shake(ev.duration, ev.intensity);
    // watch the helicopter go: pan to the landing zone as it lifts off
    if (m.chopper === 'departing' && this.lastChopper !== 'departing') this.panTo(m.grid.lzCenter(), 1000);
    this.lastChopper = m.chopper;

    this.selection = this.selection.filter((i) => m.soldiers[i]?.alive);
    if (!this.selectedSoldier && this.mode !== 'move') this.mode = 'move';
    if (!m.active) { this.mode = 'move'; this.dragBox = null; }

    // ease each soldier's drawn lean and facing towards where they are firing
    for (const s of m.soldiers) {
      const tx = s.leanTarget ? s.leanTarget.x - s.x : 0, ty = s.leanTarget ? s.leanTarget.y - s.y : 0;
      const ease = Math.min(1, dt * 10);
      s.lean.x += (tx * 0.8 - s.lean.x) * ease;
      s.lean.y += (ty * 0.8 - s.lean.y) * ease;
      if (s.aim) s.facing = turnTowards(s.facing, Math.atan2(s.aim.y - s.y, s.aim.x - s.x), dt * 10);
    }
    this.view.draw();
    sound.update(m, cam.scrollX, cam.scrollY, this.paused);
  }
}
