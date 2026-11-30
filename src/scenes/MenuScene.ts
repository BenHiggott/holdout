// Mission setup screen: choose a map, review the squad, set options, deploy.
// The squad panel is laid out so it can grow into real squad selection later.

import Phaser from 'phaser';
import { Grid, type TileType } from '../core/grid';
import { MAPS } from '../data/map';
import { SQUAD } from '../data/units';
import { LAYOUT } from '../ui/Renderer';
import { C, FONT, hex } from '../ui/theme';

type Text = Phaser.GameObjects.Text;
interface Rect { x: number; y: number; w: number; h: number }

const W = LAYOUT.width;
const H = LAYOUT.height;
const PAD = 24;
const GAP = 16;
const CARD_W = (W - PAD * 2 - GAP * 3) / 4;
const MAP_Y = 96;
const MAP_H = 352;
const SQUAD_Y = 494;
const SQUAD_H = 236;
const MINI = 7; // pixels per tile in the map previews

const MINI_COLORS: Partial<Record<TileType, number>> = {
  ground: 0x0a0c0d, floor: 0x1c2024, door: 0x2c3236, wall: 0x6d747a, vehicle: 0x50575c,
  window: 0xa9b2b8, crate: 0x41474c, desk: 0x41474c, sandbags: 0x41474c, lowwall: 0x41474c,
};

export class MenuScene extends Phaser.Scene {
  private mapIndex = 0;
  private fog = true;
  private auto: boolean[] = [];
  private hover: string | null = null;
  private grids: Grid[] = [];
  private gfx!: Phaser.GameObjects.Graphics;
  private mapCards: Rect[] = [];
  private squadCards: Rect[] = [];
  private fogButton!: Rect;
  private deployButton!: Rect;
  private texts: { mapName: Text[]; autoLabel: Text[]; fog: Text; deploy: Text } = {} as never;

  constructor() { super('Menu'); }

  create() {
    this.mapIndex = this.registry.get('mapIndex') ?? 0;
    this.fog = this.registry.get('fog') ?? true;
    this.auto = this.registry.get('autoSkills') ?? SQUAD.map(() => true);
    this.grids = MAPS.map((m) => new Grid(m));
    this.cameras.main.setBackgroundColor(hex(C.bg));

    this.gfx = this.add.graphics();
    this.drawStaticText();
    this.drawScanlines();
    this.cameras.main.postFX?.addVignette(0.5, 0.5, 0.95, 0.35);

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => { this.hover = this.hitTest(p.x, p.y); });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.click(this.hitTest(p.x, p.y)));
    const kb = this.input.keyboard!;
    kb.on('keydown-LEFT', () => this.pickMap(this.mapIndex - 1));
    kb.on('keydown-RIGHT', () => this.pickMap(this.mapIndex + 1));
    ['ONE', 'TWO', 'THREE', 'FOUR'].forEach((k, i) => kb.on(`keydown-${k}`, () => this.pickMap(i)));
    kb.on('keydown-F', () => this.click('fog'));
    kb.on('keydown-ENTER', () => this.click('deploy'));
  }

  private text(x: number, y: number, str: string, size: number, color: number, extra: Phaser.Types.GameObjects.Text.TextStyle = {}) {
    return this.add.text(x, y, str, { fontFamily: FONT, fontSize: `${size}px`, color: hex(color), resolution: 2, ...extra }).setDepth(2);
  }

  private pickMap(i: number) { this.mapIndex = (i + MAPS.length) % MAPS.length; }

  private click(target: string | null) {
    if (!target) return;
    if (target.startsWith('map')) {
      const i = Number(target.slice(3));
      if (i === this.mapIndex) this.click('deploy'); else this.pickMap(i);
    } else if (target.startsWith('unit')) {
      const i = Number(target.slice(4));
      this.auto[i] = !this.auto[i];
    } else if (target === 'fog') {
      this.fog = !this.fog;
    } else if (target === 'deploy') {
      this.registry.set('mapIndex', this.mapIndex);
      this.registry.set('fog', this.fog);
      this.registry.set('autoSkills', [...this.auto]);
      this.scene.start('Game');
    }
  }

  private hitTest(x: number, y: number): string | null {
    const inside = (r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    const m = this.mapCards.findIndex(inside);
    if (m >= 0) return `map${m}`;
    const u = this.squadCards.findIndex(inside);
    if (u >= 0) return `unit${u}`;
    if (inside(this.fogButton)) return 'fog';
    if (inside(this.deployButton)) return 'deploy';
    return null;
  }

  // ───────────────────────────── layout (text is created once) ─────────────────────────────

  private drawStaticText() {
    this.text(PAD, 13, 'HOLDOUT', 18, C.text);
    this.text(PAD + 96, 17, '//  TACTICAL DEFENCE COMMAND', 13, C.textDim);
    this.text(W - PAD, 17, 'PROTOTYPE BUILD 0.4', 11, C.textFaint).setOrigin(1, 0);

    this.text(PAD, MAP_Y - 26, 'SELECT OPERATION', 12, C.accent);
    this.text(W - PAD, MAP_Y - 25, '← →  OR  1-4  TO CHOOSE   //   CLICK AGAIN OR ENTER TO DEPLOY', 10, C.textDim).setOrigin(1, 0);

    this.texts.mapName = [];
    MAPS.forEach((m, i) => {
      const x = PAD + i * (CARD_W + GAP), y = MAP_Y;
      this.mapCards.push({ x, y, w: CARD_W, h: MAP_H });
      this.text(x + 12, y + 11, `OP ${String(i + 1).padStart(2, '0')}`, 10, C.textDim);
      this.texts.mapName.push(this.text(x + 12, y + 24, m.name, 17, C.text));
      const by = y + 56 + this.grids[i].height * MINI + 12;
      this.text(x + 12, by, m.briefing, 11, C.textDim, { wordWrap: { width: CARD_W - 24 }, lineSpacing: 3 });
      this.text(x + 12, by + 58, 'ENTRY ZONES', 9, C.textFaint);
      this.text(x + 12, by + 72, Object.values(m.zones).join('  ·  '), 10, C.text, { wordWrap: { width: CARD_W - 24 }, lineSpacing: 3 });
      const g = this.grids[i];
      const count = (t: TileType) => g.tiles.flat().filter((v) => v === t).length;
      const cover = (['crate', 'desk', 'sandbags', 'lowwall', 'vehicle'] as TileType[]).reduce((a, t) => a + count(t), 0);
      this.text(x + 12, y + MAP_H - 22, `${count('window')} WINDOWS   ${count('door')} DOOR TILES   ${cover} COVER`, 10, C.textDim);
    });

    this.text(PAD, SQUAD_Y - 26, 'SQUAD  //  4 OF 4 ASSIGNED', 12, C.accent);
    this.text(W - PAD, SQUAD_Y - 25, 'CLICK A SOLDIER TO SET THEIR SKILL TO AUTO OR MANUAL   //   SQUAD SELECTION COMES IN A LATER BUILD', 10, C.textDim).setOrigin(1, 0);
    this.texts.autoLabel = [];
    SQUAD.forEach((d, i) => {
      const x = PAD + i * (CARD_W + GAP), y = SQUAD_Y;
      this.squadCards.push({ x, y, w: CARD_W, h: SQUAD_H });
      this.text(x + 16 + 19, y + 22, d.code, 11, C.friendly).setOrigin(0.5);
      this.text(x + 64, y + 10, d.name.toUpperCase(), 17, C.text);
      this.text(x + 64, y + 30, d.role.toUpperCase(), 11, C.textDim);
      const stats = `HP ${d.maxHp}   RANGE ${d.range}   SPEED ${d.speed}`;
      this.text(x + 16, y + 58, stats, 11, C.text);
      this.text(x + 16, y + 84, 'SKILL', 9, C.textFaint);
      this.text(x + 16, y + 98, d.skill.name.toUpperCase(), 13, C.text);
      this.text(x + 16, y + 118, `${d.skill.description} Cooldown ${d.skill.cooldown}s.`, 11, C.textDim, { wordWrap: { width: CARD_W - 32 }, lineSpacing: 3 });
      this.texts.autoLabel.push(this.text(x + 16, y + SQUAD_H - 28, '', 12, C.accent));
    });

    const by = H - 72;
    this.fogButton = { x: PAD, y: by, w: 220, h: 48 };
    this.texts.fog = this.text(PAD + 16, by + 16, '', 13, C.text);
    this.text(PAD + 244, by + 9, 'IN MISSION:  CLICK SELECT & MOVE  //  RIGHT-CLICK DESELECT  //  Q SKILL  //  A AUTO', 11, C.textDim);
    this.text(PAD + 244, by + 27, 'B FORTIFY  //  SPACE PAUSE (ORDERS STILL WORK)  //  F FOG  //  ENTER NEXT WAVE', 11, C.textDim);
    this.deployButton = { x: W - PAD - 260, y: by, w: 260, h: 48 };
    this.texts.deploy = this.text(W - PAD - 130, by + 24, '', 16, C.bg).setOrigin(0.5);
  }

  private drawScanlines() {
    const g = this.add.graphics().setDepth(10);
    for (let y = 0; y < H; y += 3) g.fillStyle(0x000000, 0.18).fillRect(0, y, W, 1);
  }

  // ───────────────────────────── per frame ─────────────────────────────

  update(time: number) {
    const g = this.gfx;
    const now = time / 1000;
    g.clear();

    g.fillStyle(C.panel).fillRect(0, 0, W, 46);
    g.lineStyle(1, C.panelEdge).lineBetween(0, 45.5, W, 45.5);

    MAPS.forEach((_, i) => {
      const r = this.mapCards[i];
      const sel = i === this.mapIndex;
      const hov = this.hover === `map${i}`;
      g.fillStyle(sel ? 0x111417 : C.panel).fillRect(r.x, r.y, r.w, r.h);
      g.lineStyle(sel ? 1.5 : 1, sel ? C.accent : hov ? C.textDim : C.panelEdge).strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
      if (sel) corners(g, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 10, C.accent);
      this.texts.mapName[i].setColor(hex(sel ? C.accent : C.text));
      this.drawMiniMap(g, i, r.x + 12, r.y + 56, sel, now);
    });

    SQUAD.forEach((_, i) => {
      const r = this.squadCards[i];
      const hov = this.hover === `unit${i}`;
      g.fillStyle(C.panel).fillRect(r.x, r.y, r.w, r.h);
      g.lineStyle(1, hov ? C.textDim : C.panelEdge).strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
      // NATO-style friendly frame
      g.lineStyle(1.25, C.friendly).strokeRect(r.x + 16.5, r.y + 12.5, 38, 20);
      const on = this.auto[i];
      this.texts.autoLabel[i].setText(on ? '■ AUTO SKILL: ON' : '□ AUTO SKILL: OFF (MANUAL)').setColor(hex(on ? C.accent : C.textDim));
    });

    const fb = this.fogButton;
    g.lineStyle(1, this.hover === 'fog' ? C.text : C.panelEdge).strokeRect(fb.x + 0.5, fb.y + 0.5, fb.w, fb.h);
    this.texts.fog.setText(`F  FOG OF WAR: ${this.fog ? 'ON' : 'OFF'}`).setColor(hex(this.fog ? C.text : C.textDim));

    const db = this.deployButton;
    const pulse = 0.85 + 0.15 * Math.sin(now * 3);
    g.fillStyle(C.accent, this.hover === 'deploy' ? 1 : pulse).fillRect(db.x, db.y, db.w, db.h);
    this.texts.deploy.setText(`DEPLOY TO ${MAPS[this.mapIndex].name}  ▸`);
  }

  private drawMiniMap(g: Phaser.GameObjects.Graphics, i: number, x0: number, y0: number, selected: boolean, now: number) {
    const grid = this.grids[i];
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const c = MINI_COLORS[grid.get(x, y)] ?? 0x0a0c0d;
        g.fillStyle(c).fillRect(x0 + x * MINI, y0 + y * MINI, MINI, MINI);
      }
    }
    // entry zones in amber, squad start positions in white
    const a = selected ? 0.6 + 0.4 * Math.sin(now * 4) : 0.6;
    for (const tiles of grid.zones.values()) for (const t of tiles) g.fillStyle(C.accent, a).fillRect(x0 + t.x * MINI + 1, y0 + t.y * MINI + 1, MINI - 2, MINI - 2);
    for (const t of grid.starts) g.fillStyle(C.friendly).fillRect(x0 + t.x * MINI + 1, y0 + t.y * MINI + 1, MINI - 2, MINI - 2);
    g.lineStyle(1, C.panelEdge).strokeRect(x0 - 0.5, y0 - 0.5, grid.width * MINI + 1, grid.height * MINI + 1);
  }
}

function corners(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, len: number, color: number) {
  g.lineStyle(1.5, color, 1);
  g.lineBetween(x, y, x + len, y).lineBetween(x, y, x, y + len);
  g.lineBetween(x + w, y, x + w - len, y).lineBetween(x + w, y, x + w, y + len);
  g.lineBetween(x, y + h, x + len, y + h).lineBetween(x, y + h, x, y + h - len);
  g.lineBetween(x + w, y + h, x + w - len, y + h).lineBetween(x + w, y + h, x + w, y + h - len);
}
