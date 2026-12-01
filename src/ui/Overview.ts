// Finding your way around a map bigger than the screen: the minimap, arrows at the screen edge
// pointing to things out of view, and grid-reference labels that follow the scroll.

import Phaser from 'phaser';
import { Grid, TILE, type Point, type TileType } from '../core/grid';
import { clock, pad2 } from '../core/format';
import type { GameScene } from '../scenes/GameScene';
import type { Mission } from '../sim/Mission';
import { makeText, type Gfx, type Text } from './draw';
import { TOP_H, VIEW_H, VIEW_W } from './layout';
import { C, hex } from './theme';

const MINI_COLORS: Partial<Record<TileType, number>> = {
  ground: 0x101315, floor: 0x24292d, door: 0x34393d, wall: 0x7a8187, vehicle: 0x50575c, window: 0xa9b2b8,
  crate: 0x41474c, desk: 0x41474c, sandbags: 0x4a5055, lowwall: 0x41474c, tree: 0x26302b, rock: 0x4a4f54, water: 0x0b1418,
};
const MARKER_TEXTS = 16;

export class Overview {
  /** Minimap position and scale on screen. */
  readonly mini: { x: number; y: number; w: number; h: number; scale: number };
  private miniTerrain: Phaser.GameObjects.RenderTexture;
  private miniG: Gfx;
  private markG: Gfx;
  private markTexts: Text[];
  private colLabels: Text[] = [];
  private rowLabels: Text[] = [];
  private m: Mission;

  constructor(private s: GameScene) {
    this.m = s.mission;
    const { grid } = this.m;
    const scale = Math.max(1, Math.floor(Math.min(200 / grid.width, 120 / grid.height)));
    const w = grid.width * scale, h = grid.height * scale;
    this.mini = { x: VIEW_W - w - 10, y: TOP_H + 10, w, h, scale };

    // grid references along the top and left edges of the map window
    const strip = s.add.graphics().setScrollFactor(0).setDepth(14);
    strip.fillStyle(C.bg, 0.55).fillRect(0, TOP_H, VIEW_W, 13).fillRect(0, TOP_H + 13, 20, VIEW_H - 13);
    for (let i = 0; i <= VIEW_W / TILE + 1; i++) this.colLabels.push(makeText(s, 0, TOP_H + 2, '', 9, C.gridLabel).setOrigin(0.5, 0).setScrollFactor(0).setDepth(15));
    for (let j = 0; j <= VIEW_H / TILE + 1; j++) this.rowLabels.push(makeText(s, 3, 0, '', 9, C.gridLabel).setOrigin(0, 0.5).setScrollFactor(0).setDepth(15));

    this.miniTerrain = s.add.renderTexture(this.mini.x, this.mini.y, w, h).setOrigin(0, 0).setScrollFactor(0).setDepth(22);
    this.miniG = s.add.graphics().setScrollFactor(0).setDepth(23);
    this.markG = s.add.graphics().setScrollFactor(0).setDepth(24);
    this.markTexts = Array.from({ length: MARKER_TEXTS }, () => makeText(s, 0, 0, '', 9, C.text).setOrigin(0.5).setScrollFactor(0).setDepth(25));
  }

  minimapContains(sx: number, sy: number) {
    const k = this.mini;
    return sx >= k.x && sx <= k.x + k.w && sy >= k.y && sy <= k.y + k.h;
  }

  /** The world point under a screen point on the minimap (or null if it isn't on it). */
  minimapToWorld(sx: number, sy: number): Point | null {
    const k = this.mini;
    const x = Phaser.Math.Clamp(sx, k.x, k.x + k.w), y = Phaser.Math.Clamp(sy, k.y, k.y + k.h);
    return { x: ((x - k.x) / k.scale) * TILE, y: ((y - k.y) / k.scale) * TILE };
  }

  /** Repaint the minimap's terrain (when something is built or destroyed). */
  redrawTerrain() {
    const { grid } = this.m;
    const k = this.mini;
    const g = this.s.make.graphics({}, false);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const t = grid.get(x, y);
        const surface = grid.surface[y][x];
        const c = t === 'ground' && surface === 'road' ? 0x1d2124 : t === 'ground' && surface === 'grass' ? 0x121815 : MINI_COLORS[t] ?? 0x101315;
        g.fillStyle(c).fillRect(x * k.scale, y * k.scale, k.scale, k.scale);
      }
    }
    for (const t of grid.lz) g.fillStyle(C.lzPaint).fillRect(t.x * k.scale, t.y * k.scale, k.scale, k.scale);
    this.miniTerrain.clear().draw(g, 0, 0);
    g.destroy();
  }

  draw(now: number) {
    this.drawGridLabels();
    this.drawMinimap(now);
    this.drawMarkers(now);
  }

  private drawGridLabels() {
    const cam = this.s.cameras.main;
    const { grid } = this.m;
    const firstCol = Math.floor(cam.scrollX / TILE);
    this.colLabels.forEach((t, i) => {
      const col = firstCol + i;
      const sx = col * TILE + TILE / 2 - cam.scrollX;
      const show = col >= 0 && col < grid.width && sx > 22 && sx < VIEW_W - 4;
      t.setVisible(show);
      if (show) t.setText(Grid.columnName(col)).setX(sx);
    });
    const firstRow = Math.floor((cam.scrollY + TOP_H) / TILE);
    this.rowLabels.forEach((t, j) => {
      const row = firstRow + j;
      const sy = row * TILE + TILE / 2 - cam.scrollY;
      const show = row >= 0 && row < grid.height && sy > TOP_H + 16 && sy < TOP_H + VIEW_H - 4;
      t.setVisible(show);
      if (show) t.setText(pad2(row + 1)).setY(sy);
    });
  }

  private drawMinimap(now: number) {
    const m = this.m, k = this.mini, g = this.miniG;
    const at = (p: Point) => ({ x: k.x + (p.x / TILE) * k.scale, y: k.y + (p.y / TILE) * k.scale });
    g.clear();
    g.lineStyle(1, C.panelEdge).strokeRect(k.x - 1.5, k.y - 1.5, k.w + 3, k.h + 3);

    // where the next (or current) wave comes from, and the landing zone when it's time to go
    const pulse = 0.5 + 0.5 * Math.sin(now * 5);
    if (m.active && m.phase !== 'extract') {
      for (const id of m.plan.zones) for (const t of m.grid.zones.get(id) ?? []) {
        g.fillStyle(C.danger, pulse).fillRect(k.x + t.x * k.scale - 1, k.y + t.y * k.scale - 1, k.scale + 2, k.scale + 2);
      }
    }
    if (m.phase === 'extract') {
      const c = at(m.grid.lzCenter());
      g.lineStyle(1.5, C.accent, pulse).strokeRect(c.x - 6, c.y - 6, 12, 12);
    }
    for (const d of m.drops) { const p = at(d); g.fillStyle(C.accent).fillRect(p.x - 1.5, p.y - 1.5, 3, 3); }
    for (const e of m.enemies) {
      if (!m.enemyVisible(e)) continue;
      const p = at(e);
      g.fillStyle(e.role === 'dugin' ? C.accent : C.hostileHot).fillRect(p.x - 1, p.y - 1, 2, 2);
    }
    m.soldiers.forEach((so, i) => {
      if (!so.alive) return;
      const p = at(so);
      g.fillStyle(this.s.isSelected(i) ? C.accent : C.friendly).fillRect(p.x - 2, p.y - 2, 4, 4);
    });

    // the part of the map on screen
    const cam = this.s.cameras.main;
    const vx = k.x + (cam.scrollX / TILE) * k.scale, vy = k.y + ((cam.scrollY + TOP_H) / TILE) * k.scale;
    g.lineStyle(1, C.text, 0.8).strokeRect(vx, vy, (VIEW_W / TILE) * k.scale, (VIEW_H / TILE) * k.scale);
  }

  /** Arrows at the edge of the map window pointing at important things that are out of view. */
  private drawMarkers(now: number) {
    const m = this.m, g = this.markG;
    const cam = this.s.cameras.main;
    const cx = VIEW_W / 2, cy = TOP_H + VIEW_H / 2;
    const marks: { px: number; py: number; dx: number; dy: number; color: number; label: string; size: number }[] = [];
    const mark = (p: Point, color: number, label: string, size: number) => {
      const sx = p.x - cam.scrollX, sy = p.y - cam.scrollY;
      if (sx > 10 && sx < VIEW_W - 10 && sy > TOP_H + 10 && sy < TOP_H + VIEW_H - 10) return; // already on screen
      const dx = sx - cx, dy = sy - cy;
      const inset = 24;
      const k = Math.min((VIEW_W / 2 - inset) / Math.max(Math.abs(dx), 1e-6), (VIEW_H / 2 - inset) / Math.max(Math.abs(dy), 1e-6));
      let px = cx + dx * k;
      let py = cy + dy * k;
      // keep clear of the minimap in the top-right corner
      if (this.minimapContains(px, py) || this.minimapContains(px + 10, py - 10)) py = this.mini.y + this.mini.h + 16;
      // things of the same kind off-screen in the same direction share one arrow ("SNP MED")
      const near = marks.find((q) => q.color === color && Math.abs(q.px - px) < 20 && Math.abs(q.py - py) < 20);
      if (near) { near.label += ` ${label}`; return; }
      // different kinds sit side by side along the edge instead of on top of each other
      const side = Math.abs(dx) / (VIEW_W / 2) > Math.abs(dy) / (VIEW_H / 2);
      const clash = (x: number, y: number) => marks.some((q) => Math.abs(q.px - x) < (side ? 20 : 80) && Math.abs(q.py - y) < 20);
      for (const shift of [0, 20, -20, 40, -40]) {
        const x = side ? px : px + shift * 4, y = side ? py + shift : py;
        if (!clash(x, y)) { px = x; py = y; break; }
      }
      marks.push({ px, py, dx, dy, color, label, size });
    };

    if (m.phase === 'extract') {
      const time = m.chopper === 'inbound' ? ` ${clock(m.chopperEta)}` : m.chopper === 'landed' ? ` ${clock(m.chopperGround)}` : '';
      mark(m.grid.lzCenter(), m.chopper === 'landed' ? C.danger : C.accent, `${m.map.lz}${time}`, 10 + Math.sin(now * 6) * 1.5);
    } else if (m.active && (m.phase === 'setup' || m.phase === 'intermission' || m.phase === 'wave')) {
      for (const id of m.plan.zones) {
        const tiles = m.grid.zones.get(id) ?? [];
        if (!tiles.length) continue;
        const c = { x: (tiles.reduce((a, t) => a + t.x, 0) / tiles.length + 0.5) * TILE, y: (tiles.reduce((a, t) => a + t.y, 0) / tiles.length + 0.5) * TILE };
        mark(c, C.danger, m.zoneName(id), 7);
      }
    }
    for (const d of m.drops) mark(d, C.accent, 'CRATE', 6);
    for (const so of m.soldiers) if (so.alive) mark(so, C.friendly, so.def.code, 6);

    g.clear();
    const shown = Math.min(marks.length, MARKER_TEXTS);
    for (let i = 0; i < shown; i++) {
      const { px, py, dx, dy, color, label, size } = marks[i];
      const a = Math.atan2(dy, dx);
      const tip = { x: px + Math.cos(a) * size, y: py + Math.sin(a) * size };
      const l = { x: px + Math.cos(a + 2.4) * size, y: py + Math.sin(a + 2.4) * size };
      const r = { x: px + Math.cos(a - 2.4) * size, y: py + Math.sin(a - 2.4) * size };
      g.fillStyle(C.panel, 0.8).fillCircle(px, py, size + 4);
      g.fillStyle(color).fillTriangle(tip.x, tip.y, l.x, l.y, r.x, r.y);
      // label sits inward from the arrow: beside it at the side edges, above/below it at the top and bottom
      const t = this.markTexts[i];
      t.setVisible(true).setText(label).setColor(hex(color));
      const side = Math.abs(dx) / (VIEW_W / 2) > Math.abs(dy) / (VIEW_H / 2);
      if (side) t.setOrigin(dx > 0 ? 1 : 0, 0.5).setPosition(px + (dx > 0 ? -(size + 8) : size + 8), py);
      else t.setOrigin(0.5, dy > 0 ? 1 : 0).setPosition(px, py + (dy > 0 ? -(size + 7) : size + 7));
    }
    for (let i = shown; i < MARKER_TEXTS; i++) this.markTexts[i].setVisible(false);
  }
}
