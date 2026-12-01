// Mission setup screen: choose an operation (map), pick a squad from the roster, set options, deploy.

import Phaser from 'phaser';
import { Grid, type TileType } from '../core/grid';
import { MAPS } from '../data/map';
import { ROSTER, SQUAD_SIZE } from '../data/units';
import { LAYOUT } from '../ui/layout';
import { loadSetup, saveSetup } from './settings';
import { C, FONT, hex } from '../ui/theme';

type Text = Phaser.GameObjects.Text;
interface Rect { x: number; y: number; w: number; h: number }

const W = LAYOUT.width;
const H = LAYOUT.height;
const PAD = 24;
const OPS_Y = 96;
const ROW_H = 42;
const LIST_W = 300;
const PREVIEW_X = PAD + LIST_W + 20;
const PREVIEW_W = 480, PREVIEW_H = 264; // the big map preview; each map is scaled to fit
const ROSTER_Y = 448;
const CARD_GAP = 8;
const CARD_W = (W - PAD * 2 - CARD_GAP * (ROSTER.length - 1)) / ROSTER.length;
const CARD_H = 300;

const MINI_COLORS: Partial<Record<TileType, number>> = {
  tree: 0x26302b, rock: 0x4a4f54, water: 0x0b1418,
  ground: 0x0a0c0d, floor: 0x1c2024, door: 0x2c3236, wall: 0x6d747a, vehicle: 0x50575c,
  window: 0xa9b2b8, crate: 0x41474c, desk: 0x41474c, sandbags: 0x41474c, lowwall: 0x41474c,
};

export class MenuScene extends Phaser.Scene {
  private mapIndex = 0;
  private fog = true;
  private squad: string[] = [];
  private auto: Record<string, boolean> = {};
  private hover: string | null = null;
  private grids: Grid[] = [];
  private gfx!: Phaser.GameObjects.Graphics;
  private preview!: Phaser.GameObjects.RenderTexture;
  private rows: Rect[] = [];
  private cards: Rect[] = [];
  private autoChips: Rect[] = [];
  private fogButton!: Rect;
  private deployButton!: Rect;
  private message = '';
  private messageTimer = 0;
  private t: {
    rowName: Text[]; rowSub: Text[]; mapName: Text; mapBrief: Text; mapZones: Text; mapFacts: Text;
    cardName: Text[]; cardState: Text[]; cardAuto: Text[]; squadCount: Text; fog: Text; deploy: Text; message: Text;
  } = {} as never;

  constructor() { super('Menu'); }

  create() {
    const setup = loadSetup(this.registry);
    this.mapIndex = setup.mapIndex;
    this.fog = setup.fog;
    this.squad = [...setup.squad];
    this.auto = { ...setup.autoSkills };
    this.grids = MAPS.map((m) => new Grid(m));
    this.rows = [];
    this.cards = [];
    this.autoChips = [];
    this.cameras.main.setBackgroundColor(hex(C.bg));

    this.preview = this.add.renderTexture(PREVIEW_X, OPS_Y, PREVIEW_W, PREVIEW_H).setOrigin(0, 0).setDepth(0);
    this.gfx = this.add.graphics().setDepth(1);
    this.buildText();
    this.drawScanlines();
    this.cameras.main.postFX?.addVignette(0.5, 0.5, 0.95, 0.35);

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => { this.hover = this.hitTest(p.x, p.y); });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.click(this.hitTest(p.x, p.y)));
    const kb = this.input.keyboard!;
    kb.on('keydown-UP', () => this.pickMap(this.mapIndex - 1));
    kb.on('keydown-DOWN', () => this.pickMap(this.mapIndex + 1));
    kb.on('keydown-F', () => this.click('fog'));
    kb.on('keydown-ENTER', () => this.click('deploy'));
  }

  private text(x: number, y: number, str: string, size: number, color: number, extra: Phaser.Types.GameObjects.Text.TextStyle = {}) {
    return this.add.text(x, y, str, { fontFamily: FONT, fontSize: `${size}px`, color: hex(color), resolution: 2, ...extra }).setDepth(2);
  }

  private say(msg: string) { this.message = msg; this.messageTimer = 2.5; }

  private pickMap(i: number) { this.mapIndex = (i + MAPS.length) % MAPS.length; this.refreshMap(); }

  private click(target: string | null) {
    if (!target) return;
    if (target.startsWith('row')) {
      const i = Number(target.slice(3));
      if (i === this.mapIndex) this.click('deploy'); else this.pickMap(i);
    } else if (target.startsWith('auto')) {
      const d = ROSTER[Number(target.slice(4))];
      if (d.skill.autoable === false) { this.say(`${d.skill.name.toUpperCase()} IS ALWAYS YOUR CALL`); return; }
      this.auto[d.id] = !(this.auto[d.id] ?? true);
    } else if (target.startsWith('card')) {
      const d = ROSTER[Number(target.slice(4))];
      if (this.squad.includes(d.id)) this.squad = this.squad.filter((id) => id !== d.id);
      else if (this.squad.length >= SQUAD_SIZE) this.say(`SQUAD IS FULL (${SQUAD_SIZE}). CLICK A SOLDIER IN THE SQUAD TO STAND THEM DOWN.`);
      else this.squad.push(d.id);
    } else if (target === 'fog') {
      this.fog = !this.fog;
    } else if (target === 'deploy') {
      if (!this.squad.length) { this.say('PICK AT LEAST ONE SOLDIER'); return; }
      saveSetup(this.registry, { mapIndex: this.mapIndex, fog: this.fog, squad: [...this.squad], autoSkills: { ...this.auto } });
      this.scene.start('Game');
    }
  }

  private hitTest(x: number, y: number): string | null {
    const inside = (r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    const row = this.rows.findIndex(inside);
    if (row >= 0) return `row${row}`;
    const chip = this.autoChips.findIndex(inside);
    if (chip >= 0) return `auto${chip}`;
    const card = this.cards.findIndex(inside);
    if (card >= 0) return `card${card}`;
    if (inside(this.fogButton)) return 'fog';
    if (inside(this.deployButton)) return 'deploy';
    return null;
  }

  // ───────────────────────────── layout (text is created once) ─────────────────────────────

  private buildText() {
    this.text(PAD, 13, 'HOLDOUT', 18, C.text);
    this.text(PAD + 96, 17, '//  TACTICAL DEFENCE COMMAND  //  MISSION SETUP', 13, C.textDim);
    this.text(W - PAD, 17, 'PROTOTYPE BUILD 0.8', 11, C.textFaint).setOrigin(1, 0);

    // operations list
    this.text(PAD, OPS_Y - 26, 'SELECT OPERATION', 12, C.accent);
    this.text(PAD + LIST_W, OPS_Y - 25, '↑ ↓ TO CHOOSE', 10, C.textDim).setOrigin(1, 0);
    this.t.rowName = []; this.t.rowSub = [];
    MAPS.forEach((m, i) => {
      const y = OPS_Y + i * ROW_H;
      this.rows.push({ x: PAD, y, w: LIST_W, h: ROW_H - 4 });
      this.text(PAD + 12, y + 6, `OP ${String(i + 1).padStart(2, '0')}`, 10, C.textFaint);
      this.t.rowName.push(this.text(PAD + 56, y + 4, m.name, 15, C.text));
      this.t.rowSub.push(this.text(PAD + 56, y + 22, `${m.waves} WAVES   //   EXTRACT ${m.lz}`, 10, C.textDim));
    });

    // selected operation details
    const dx = PREVIEW_X + PREVIEW_W + 20, dw = W - PAD - dx;
    this.t.mapName = this.text(dx, OPS_Y - 4, '', 22, C.accent);
    this.t.mapBrief = this.text(dx, OPS_Y + 30, '', 12, C.text, { wordWrap: { width: dw }, lineSpacing: 4 });
    this.text(dx, OPS_Y + 108, 'ENTRY ZONES', 9, C.textFaint);
    this.t.mapZones = this.text(dx, OPS_Y + 122, '', 11, C.text, { lineSpacing: 4 });
    this.t.mapFacts = this.text(dx, OPS_Y + 200, '', 11, C.textDim, { lineSpacing: 5 });
    const ly = OPS_Y + PREVIEW_H + 8;
    this.text(PREVIEW_X + 14, ly, 'YOUR SQUAD', 9, C.textDim);
    this.text(PREVIEW_X + 126, ly, 'ENEMY ENTRY', 9, C.textDim);
    this.text(PREVIEW_X + 244, ly, 'EXTRACTION LZ', 9, C.textDim);

    // roster
    this.t.squadCount = this.text(PAD, ROSTER_Y - 26, '', 12, C.accent);
    this.text(W - PAD, ROSTER_Y - 25, 'CLICK A SOLDIER TO ADD OR REMOVE THEM   //   CLICK AUTO TO SET WHETHER THEY USE THEIR SKILL ON THEIR OWN', 10, C.textDim).setOrigin(1, 0);
    this.t.cardName = []; this.t.cardState = []; this.t.cardAuto = [];
    ROSTER.forEach((d, i) => {
      const x = PAD + i * (CARD_W + CARD_GAP), y = ROSTER_Y;
      this.cards.push({ x, y, w: CARD_W, h: CARD_H });
      this.autoChips.push({ x: x + 8, y: y + CARD_H - 30, w: CARD_W - 16, h: 22 });
      const ww = { wordWrap: { width: CARD_W - 20 }, lineSpacing: 2 };
      this.text(x + 10 + 18, y + 20, d.code, 10, C.friendly).setOrigin(0.5);
      this.t.cardName.push(this.text(x + 54, y + 9, d.name.toUpperCase(), 14, C.text));
      this.text(x + 54, y + 25, d.role.toUpperCase(), 9, C.textDim);
      this.text(x + 10, y + 42, `HP ${d.maxHp}   RANGE ${d.range}\nSPEED ${d.speed}`, 10, C.text, { lineSpacing: 2 });
      this.text(x + 10, y + 74, d.skill.name.toUpperCase(), 11, C.accent);
      this.text(x + 10, y + 90, `${d.skill.description} ${d.skill.cooldown}s cooldown.`, 10, C.textDim, ww);
      if (d.trait) this.text(x + 10, y + 160, d.trait, 10, C.text, ww);
      this.text(x + 10, y + 206, `"${d.bio}"`, 10, C.textFaint, ww);
      this.t.cardState.push(this.text(x + CARD_W / 2, y + CARD_H - 48, '', 11, C.textDim).setOrigin(0.5, 0));
      this.t.cardAuto.push(this.text(x + CARD_W / 2, y + CARD_H - 19, '', 10, C.text).setOrigin(0.5));
    });

    // footer
    const by = H - 70;
    this.fogButton = { x: PAD, y: by, w: 220, h: 48 };
    this.t.fog = this.text(PAD + 16, by + 16, '', 13, C.text);
    this.text(PAD + 244, by + 9, 'IN MISSION:  CLICK OR DRAG A BOX TO SELECT  //  G WHOLE SQUAD  //  ARROWS SCROLL  //  Q SKILL  //  A AUTO', 11, C.textDim);
    this.text(PAD + 244, by + 27, 'B FORTIFY  //  SPACE PAUSE  //  F FOG  //  S SOUND  //  RIGHT-CLICK DESELECT  //  WALK ONTO AIRDROPS TO OPEN THEM', 11, C.textDim);
    this.t.message = this.text(W / 2, by - 20, '', 12, C.accent).setOrigin(0.5);
    this.deployButton = { x: W - PAD - 280, y: by, w: 280, h: 48 };
    this.t.deploy = this.text(W - PAD - 140, by + 24, '', 15, C.bg).setOrigin(0.5);
    this.refreshMap();
  }

  private refreshMap() {
    this.paintPreview();
    const m = MAPS[this.mapIndex];
    const g = this.grids[this.mapIndex];
    const count = (t: TileType) => g.tiles.flat().filter((v) => v === t).length;
    const lz = g.gridRef(g.tileAt(g.lzCenter().x, g.lzCenter().y));
    this.t.mapName.setText(m.name);
    this.t.mapBrief.setText(m.briefing);
    this.t.mapZones.setText(Object.values(m.zones).join('\n'));
    this.t.mapFacts.setText([
      `HOLD ${m.waves} WAVES, THEN EXTRACT`,
      `LANDING ZONE: ${m.lz} (${lz})`,
      `${count('window')} WINDOWS  //  ${count('door')} DOOR TILES`,
      `${['crate', 'desk', 'sandbags', 'lowwall'].reduce((a, t) => a + count(t as TileType), 0)} COVER OBJECTS  //  ${count('vehicle')} VEHICLE TILES`,
    ].join('\n'));
  }

  private drawScanlines() {
    const g = this.add.graphics().setDepth(10);
    for (let y = 0; y < H; y += 3) g.fillStyle(0x000000, 0.18).fillRect(0, y, W, 1);
  }

  // ───────────────────────────── per frame ─────────────────────────────

  update(time: number, delta: number) {
    const g = this.gfx;
    const now = time / 1000;
    g.clear();
    g.fillStyle(C.panel).fillRect(0, 0, W, 46);
    g.lineStyle(1, C.panelEdge).lineBetween(0, 45.5, W, 45.5);

    // operations list
    MAPS.forEach((_, i) => {
      const r = this.rows[i];
      const sel = i === this.mapIndex, hov = this.hover === `row${i}`;
      g.fillStyle(sel ? 0x111417 : C.panel).fillRect(r.x, r.y, r.w, r.h);
      g.lineStyle(1, sel ? C.accent : hov ? C.textDim : C.panelEdge).strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
      if (sel) g.fillStyle(C.accent).fillRect(r.x, r.y, 3, r.h);
      this.t.rowName[i].setColor(hex(sel ? C.accent : C.text));
    });
    this.drawMiniMap(g, this.mapIndex, PREVIEW_X, OPS_Y, now);

    // roster
    this.t.squadCount.setText(`SQUAD  //  ${this.squad.length} OF ${SQUAD_SIZE} ASSIGNED`);
    ROSTER.forEach((d, i) => {
      const r = this.cards[i];
      const slot = this.squad.indexOf(d.id);
      const inSquad = slot >= 0;
      const hov = this.hover === `card${i}` || this.hover === `auto${i}`;
      g.fillStyle(inSquad ? 0x111417 : C.panel).fillRect(r.x, r.y, r.w, r.h);
      g.lineStyle(inSquad ? 1.5 : 1, inSquad ? C.accent : hov ? C.textDim : C.panelEdge).strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
      if (inSquad) corners(g, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 8, C.accent);
      g.lineStyle(1.25, inSquad ? C.accent : C.friendly).strokeRect(r.x + 10.5, r.y + 12.5, 36, 16);
      this.t.cardName[i].setColor(hex(inSquad ? C.accent : C.text));
      this.t.cardState[i].setText(inSquad ? `IN SQUAD  //  KEY ${slot + 1}` : 'AVAILABLE').setColor(hex(inSquad ? C.accent : C.textFaint));

      const chip = this.autoChips[i];
      const autoable = d.skill.autoable !== false;
      const on = autoable && (this.auto[d.id] ?? true);
      g.lineStyle(1, this.hover === `auto${i}` ? C.text : C.panelEdge).strokeRect(chip.x + 0.5, chip.y + 0.5, chip.w, chip.h);
      if (on) g.fillStyle(C.accent, 0.15).fillRect(chip.x + 1, chip.y + 1, chip.w - 1, chip.h - 1);
      this.t.cardAuto[i].setText(!autoable ? 'MANUAL ONLY' : on ? 'AUTO SKILL: ON' : 'AUTO SKILL: OFF').setColor(hex(on ? C.accent : C.textDim));
    });

    // footer
    const fb = this.fogButton;
    g.lineStyle(1, this.hover === 'fog' ? C.text : C.panelEdge).strokeRect(fb.x + 0.5, fb.y + 0.5, fb.w, fb.h);
    this.t.fog.setText(`F  FOG OF WAR: ${this.fog ? 'ON' : 'OFF'}`).setColor(hex(this.fog ? C.text : C.textDim));
    const db = this.deployButton;
    const ready = this.squad.length > 0;
    const pulse = 0.85 + 0.15 * Math.sin(now * 3);
    g.fillStyle(ready ? C.accent : C.textFaint, this.hover === 'deploy' ? 1 : pulse).fillRect(db.x, db.y, db.w, db.h);
    this.t.deploy.setText(ready ? `DEPLOY TO ${MAPS[this.mapIndex].name}  ▸` : 'PICK A SQUAD');

    this.messageTimer -= delta / 1000;
    this.t.message.setText(this.messageTimer > 0 ? this.message : '');
  }

  /** Paint the chosen map's terrain into the preview texture (only when the choice changes). */
  private paintPreview() {
    const grid = this.grids[this.mapIndex];
    const k = Math.min(PREVIEW_W / grid.width, PREVIEW_H / grid.height);
    const g = this.make.graphics({}, false);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const t = grid.get(x, y), surface = grid.surface[y][x];
        const c = t === 'ground' && surface === 'road' ? 0x1d2124 : t === 'ground' && surface === 'grass' ? 0x121815 : MINI_COLORS[t] ?? 0x0a0c0d;
        g.fillStyle(c).fillRect(x * k, y * k, Math.ceil(k), Math.ceil(k));
      }
    }
    this.preview.clear().draw(g, 0, 0);
    g.destroy();
  }

  private drawMiniMap(g: Phaser.GameObjects.Graphics, i: number, x0: number, y0: number, now: number) {
    const grid = this.grids[i];
    const MINI = Math.min(PREVIEW_W / grid.width, PREVIEW_H / grid.height);
    const a = 0.6 + 0.4 * Math.sin(now * 4);
    for (const tiles of grid.zones.values()) for (const t of tiles) g.fillStyle(C.danger, a).fillRect(x0 + t.x * MINI + 2, y0 + t.y * MINI + 2, MINI - 4, MINI - 4);
    for (const t of grid.lz) g.fillStyle(C.accent, 0.8).fillRect(x0 + t.x * MINI + 1, y0 + t.y * MINI + 1, MINI - 2, MINI - 2);
    for (const t of grid.starts) g.fillStyle(C.friendly).fillRect(x0 + t.x * MINI + 2, y0 + t.y * MINI + 2, MINI - 4, MINI - 4);
    g.lineStyle(1, C.panelEdge).strokeRect(x0 - 0.5, y0 - 0.5, grid.width * MINI + 1, grid.height * MINI + 1);
    // legend swatches
    const ly = y0 + PREVIEW_H + 10;
    g.fillStyle(C.friendly).fillRect(x0, ly, 8, 8);
    g.fillStyle(C.danger).fillRect(x0 + 112, ly, 8, 8);
    g.fillStyle(C.accent).fillRect(x0 + 230, ly, 8, 8);
  }
}

function corners(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, len: number, color: number) {
  g.lineStyle(1.5, color, 1);
  g.lineBetween(x, y, x + len, y).lineBetween(x, y, x, y + len);
  g.lineBetween(x + w, y, x + w - len, y).lineBetween(x + w, y, x + w, y + len);
  g.lineBetween(x, y + h, x + len, y + h).lineBetween(x, y + h, x, y + h - len);
  g.lineBetween(x + w, y + h, x + w - len, y + h).lineBetween(x + w, y + h, x + w, y + h - len);
}
