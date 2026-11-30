// Draws everything: map, units, effects and the command console HUD.
// Game rules live in GameScene; this file only reads its state, so the look can change freely.

import Phaser from 'phaser';
import { TILE, type Cover, type Point } from '../core/grid';
import type { Soldier, Enemy } from '../core/entities';
import type { GameScene } from '../scenes/GameScene';
import { clock, pad2 } from '../core/format';
import { LAST_KNOWN_FADE } from '../data/units';
import { C, FONT, hex } from './theme';

const MAP_W = 40 * TILE;
const MAP_H = 22 * TILE;
const TOP_H = 46;
const HUD_H = 100;

export const LAYOUT = {
  width: MAP_W,
  height: TOP_H + MAP_H + HUD_H,
  topH: TOP_H,
  hudTop: TOP_H + MAP_H,
  cardX: 8, cardW: 232, cardGap: 8, cardH: 84,
};
const LOG_X = LAYOUT.cardX + 4 * (LAYOUT.cardW + LAYOUT.cardGap);
const LOG_W = MAP_W - LOG_X - 8;
const LOG_LINES = 4;

type Text = Phaser.GameObjects.Text;
type Gfx = Phaser.GameObjects.Graphics;

interface Card { name: Text; status: Text; role: Text; hpLabel: Text; hp: Text; skill: Text; skillVal: Text; kia: Text; kiaSub: Text }

export class Renderer {
  private base: Gfx;
  private fogGfx: Gfx;
  private world: Gfx;
  private hud: Gfx;
  private fx: Gfx;
  private unitTexts: Text[];
  private zoneLabels: { id: string; text: Text }[] = [];
  private cards: Card[];
  private status: Text;
  private intel: Text;
  private help: Text;
  private logTexts: Text[];
  private banner: Text;
  private hint: Text;
  private structures: Point[] = [];
  private drawnVersion = -1;
  private drawnVis = -1;

  constructor(private s: GameScene) {
    const scene = s;
    scene.cameras.main.setScroll(0, -TOP_H);
    scene.cameras.main.setBackgroundColor(hex(C.bg));

    this.base = scene.add.graphics().setDepth(0);
    this.drawGridLabels();
    this.fogGfx = scene.add.graphics().setDepth(3);
    this.makeZoneLabels();
    this.world = scene.add.graphics().setDepth(5);

    this.unitTexts = s.soldiers.map((so) => this.text(0, 0, so.def.code, 10, C.friendly).setOrigin(0.5).setDepth(6));

    this.hud = scene.add.graphics().setDepth(20).setScrollFactor(0);
    this.status = this.text(10, 6, '', 13, C.text).setScrollFactor(0).setDepth(21);
    this.intel = this.text(10, 25, '', 12, C.accent).setScrollFactor(0).setDepth(21);
    this.help = this.text(MAP_W - 10, 7, '1-4 SELECT   CLICK MOVE   RIGHT-CLICK DESELECT   Q SKILL   A AUTO   B FORTIFY   SPACE PAUSE   F FOG', 10, C.textDim)
      .setOrigin(1, 0).setScrollFactor(0).setDepth(21);

    this.cards = s.soldiers.map((_, i) => {
      const x = LAYOUT.cardX + i * (LAYOUT.cardW + LAYOUT.cardGap) + 10;
      const y = LAYOUT.hudTop + 8;
      const mk = (dx: number, dy: number, size: number, color: number) => this.text(x + dx, y + dy, '', size, color).setScrollFactor(0).setDepth(21);
      return {
        name: mk(0, 5, 14, C.text),
        status: mk(LAYOUT.cardW - 20, 7, 11, C.textDim).setOrigin(1, 0),
        role: mk(0, 23, 11, C.textDim),
        hpLabel: mk(0, 40, 11, C.textDim),
        hp: mk(LAYOUT.cardW - 20, 40, 11, C.text).setOrigin(1, 0),
        skill: mk(0, 57, 11, C.textDim),
        skillVal: mk(LAYOUT.cardW - 20, 57, 11, C.text).setOrigin(1, 0),
        kia: mk(LAYOUT.cardW / 2 - 10, 44, 20, C.danger).setOrigin(0.5),
        kiaSub: mk(LAYOUT.cardW / 2 - 10, 66, 11, C.danger).setOrigin(0.5),
      };
    });

    this.text(LOG_X + 10, LAYOUT.hudTop + 12, 'COMMS', 10, C.textFaint).setScrollFactor(0).setDepth(21);
    this.logTexts = Array.from({ length: LOG_LINES }, (_, i) =>
      this.text(LOG_X + 10, LAYOUT.hudTop + 26 + i * 15, '', 12, C.text).setScrollFactor(0).setDepth(21));

    this.banner = this.text(MAP_W / 2, 0, '', 15, C.text, { align: 'center', lineSpacing: 7 })
      .setOrigin(0.5).setScrollFactor(0).setDepth(31);
    this.hint = this.text(MAP_W / 2, LAYOUT.hudTop - 22, '', 13, C.accent, { backgroundColor: hex(C.panel), padding: { x: 10, y: 4 } })
      .setOrigin(0.5).setScrollFactor(0).setDepth(31);

    this.fx = scene.add.graphics().setDepth(100).setScrollFactor(0);
    this.drawScanlines();
    scene.cameras.main.postFX?.addVignette(0.5, 0.5, 0.95, 0.35);
  }

  private text(x: number, y: number, str: string, size: number, color: number, extra: Phaser.Types.GameObjects.Text.TextStyle = {}) {
    return this.s.add.text(x, y, str, { fontFamily: FONT, fontSize: `${size}px`, color: hex(color), resolution: 2, ...extra });
  }

  // ───────────────────────────── map layers ─────────────────────────────

  /** Redraws the terrain. Called whenever the grid changes (something built or destroyed). */
  private drawBase() {
    const { grid } = this.s;
    const g = this.base;
    g.clear();
    this.structures = [];
    const isSolid = (x: number, y: number) => ['wall', 'window', 'broken', 'boarded'].includes(grid.get(x, y));
    const under = (x: number, y: number) => (grid.isIndoors(x, y) ? C.floor : C.ground);

    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const t = grid.get(x, y);
        const px = x * TILE, py = y * TILE;
        if (grid.isDestructible(x, y)) this.structures.push({ x, y });
        switch (t) {
          case 'ground':
            g.fillStyle(C.ground).fillRect(px, py, TILE, TILE);
            g.fillStyle(C.groundDot).fillRect(px, py, 2, 2);
            break;
          case 'floor':
          case 'door':
            g.fillStyle(C.floor).fillRect(px, py, TILE, TILE);
            g.lineStyle(1, C.floorGrid).strokeRect(px + 0.5, py + 0.5, TILE, TILE);
            if (t === 'door') {
              g.fillStyle(C.door);
              if (isSolid(x - 1, y)) g.fillRect(px, py + 4, 3, TILE - 8);
              if (isSolid(x + 1, y)) g.fillRect(px + TILE - 3, py + 4, 3, TILE - 8);
              if (isSolid(x, y - 1)) g.fillRect(px + 4, py, TILE - 8, 3);
              if (isSolid(x, y + 1)) g.fillRect(px + 4, py + TILE - 3, TILE - 8, 3);
            }
            break;
          case 'wall':
            g.fillStyle(C.wall).fillRect(px, py, TILE, TILE);
            g.lineStyle(1.5, C.wallEdge);
            if (!isSolid(x - 1, y)) g.lineBetween(px + 0.5, py, px + 0.5, py + TILE);
            if (!isSolid(x + 1, y)) g.lineBetween(px + TILE - 0.5, py, px + TILE - 0.5, py + TILE);
            if (!isSolid(x, y - 1)) g.lineBetween(px, py + 0.5, px + TILE, py + 0.5);
            if (!isSolid(x, y + 1)) g.lineBetween(px, py + TILE - 0.5, px + TILE, py + TILE - 0.5);
            break;
          case 'vehicle': {
            g.fillStyle(under(x, y)).fillRect(px, py, TILE, TILE);
            const v = (xx: number, yy: number) => grid.get(xx, yy) === 'vehicle';
            g.fillStyle(C.vehicle).fillRect(px + (v(x - 1, y) ? 0 : 3), py + (v(x, y - 1) ? 0 : 3),
              TILE - (v(x - 1, y) ? 0 : 3) - (v(x + 1, y) ? 0 : 3), TILE - (v(x, y - 1) ? 0 : 3) - (v(x, y + 1) ? 0 : 3));
            g.lineStyle(1.5, C.wallEdge);
            if (!v(x - 1, y)) g.lineBetween(px + 3, py + (v(x, y - 1) ? 0 : 3), px + 3, py + TILE - (v(x, y + 1) ? 0 : 3));
            if (!v(x + 1, y)) g.lineBetween(px + TILE - 3, py + (v(x, y - 1) ? 0 : 3), px + TILE - 3, py + TILE - (v(x, y + 1) ? 0 : 3));
            if (!v(x, y - 1)) g.lineBetween(px + (v(x - 1, y) ? 0 : 3), py + 3, px + TILE - (v(x + 1, y) ? 0 : 3), py + 3);
            if (!v(x, y + 1)) g.lineBetween(px + (v(x - 1, y) ? 0 : 3), py + TILE - 3, px + TILE - (v(x + 1, y) ? 0 : 3), py + TILE - 3);
            g.lineStyle(1, C.crateEdge, 0.5).lineBetween(px + 8, py + 8, px + TILE - 8, py + TILE - 8);
            break;
          }
          case 'crate':
            g.fillStyle(under(x, y)).fillRect(px, py, TILE, TILE);
            g.fillStyle(C.crate).fillRect(px + 4, py + 4, TILE - 8, TILE - 8);
            g.lineStyle(1, C.crateEdge).strokeRect(px + 4.5, py + 4.5, TILE - 9, TILE - 9);
            for (let k = 0; k < 3; k++) g.lineBetween(px + 5 + k * 8, py + TILE - 5, px + TILE - 5, py + 5 + k * 8);
            break;
          case 'desk':
            g.fillStyle(C.floor).fillRect(px, py, TILE, TILE);
            g.lineStyle(1, C.floorGrid).strokeRect(px + 0.5, py + 0.5, TILE, TILE);
            g.fillStyle(C.crate).fillRect(px + 3, py + 7, TILE - 6, TILE - 14);
            g.lineStyle(1, C.crateEdge).strokeRect(px + 3.5, py + 7.5, TILE - 7, TILE - 15);
            g.lineBetween(px + 3, py + 12, px + TILE - 3, py + 12);
            break;
          case 'lowwall':
            g.fillStyle(C.ground).fillRect(px, py, TILE, TILE);
            g.fillStyle(C.lowwall).fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
            g.lineStyle(1, C.crateEdge, 0.8);
            g.lineBetween(px + 2, py + 16, px + TILE - 2, py + 16);
            g.lineBetween(px + 12, py + 2, px + 12, py + 16).lineBetween(px + 22, py + 16, px + 22, py + TILE - 2);
            break;
          case 'sandbags':
            g.fillStyle(under(x, y)).fillRect(px, py, TILE, TILE);
            g.fillStyle(C.sandbag);
            g.lineStyle(1, C.crateEdge);
            for (const [cx, cy] of [[9, 11], [23, 11], [16, 21], [5, 22], [27, 22]]) {
              g.fillEllipse(px + cx, py + cy, 13, 9);
              g.strokeEllipse(px + cx, py + cy, 13, 9);
            }
            break;
          case 'window':
          case 'broken':
          case 'boarded':
            this.drawWindow(g, x, y, t);
            break;
        }
      }
    }
  }

  private drawWindow(g: Gfx, x: number, y: number, t: 'window' | 'broken' | 'boarded') {
    const { grid } = this.s;
    const px = x * TILE, py = y * TILE;
    const solid = (xx: number, yy: number) => ['wall', 'window', 'broken', 'boarded'].includes(grid.get(xx, yy));
    const horizontal = solid(x - 1, y) || solid(x + 1, y);

    g.fillStyle(t === 'broken' ? C.floor : C.wall).fillRect(px, py, TILE, TILE);
    if (horizontal) g.fillStyle(C.wall).fillRect(px, py, 4, TILE).fillRect(px + TILE - 4, py, 4, TILE);
    else g.fillStyle(C.wall).fillRect(px, py, TILE, 4).fillRect(px, py + TILE - 4, TILE, 4);

    if (t === 'window') {
      g.fillStyle(C.bg);
      g.lineStyle(1, C.glass);
      if (horizontal) {
        g.fillRect(px + 4, py + 11, TILE - 8, 10);
        g.lineBetween(px + 4, py + 11.5, px + TILE - 4, py + 11.5).lineBetween(px + 4, py + 20.5, px + TILE - 4, py + 20.5);
      } else {
        g.fillRect(px + 11, py + 4, 10, TILE - 8);
        g.lineBetween(px + 11.5, py + 4, px + 11.5, py + TILE - 4).lineBetween(px + 20.5, py + 4, px + 20.5, py + TILE - 4);
      }
    } else if (t === 'broken') {
      g.fillStyle(C.glass, 0.5);
      for (let k = 0; k < 5; k++) {
        const h = (x * 31 + y * 17 + k * 13) % 23;
        g.fillRect(px + 6 + h, py + 6 + ((h * 7 + k * 5) % 20), 2, 2);
      }
    } else {
      // boarded up: planks nailed across the opening
      g.fillStyle(C.plank);
      g.lineStyle(1, C.bg);
      for (let k = 0; k < 3; k++) {
        if (horizontal) { g.fillRect(px + 2, py + 6 + k * 7, TILE - 4, 5); g.strokeRect(px + 2.5, py + 6.5 + k * 7, TILE - 5, 5); }
        else { g.fillRect(px + 6 + k * 7, py + 2, 5, TILE - 4); g.strokeRect(px + 6.5 + k * 7, py + 2.5, 5, TILE - 5); }
      }
    }
  }

  private drawGridLabels() {
    const { grid } = this.s;
    for (let x = 0; x < grid.width; x++) this.text(x * TILE + TILE / 2, 3, grid.gridRef({ x, y: 0 }).replace(/\d+$/, ''), 9, C.gridLabel).setOrigin(0.5, 0).setDepth(1);
    for (let y = 1; y < grid.height; y++) this.text(3, y * TILE + TILE / 2, pad2(y + 1), 9, C.gridLabel).setOrigin(0, 0.5).setDepth(1);
  }

  private makeZoneLabels() {
    const { grid } = this.s;
    for (const [id, tiles] of grid.zones) {
      const cx = tiles.reduce((a, t) => a + t.x, 0) / tiles.length;
      const cy = tiles.reduce((a, t) => a + t.y, 0) / tiles.length;
      // push the label inward from whichever map edge the zone sits on
      let lx = cx * TILE + TILE / 2, ly = cy * TILE + TILE / 2, ox = 0.5, oy = 0.5;
      if (cy < 1) { ly += TILE * 0.9; oy = 0; }
      else if (cy > grid.height - 2) { ly -= TILE * 0.9; oy = 1; }
      else if (cx < 1) { lx += TILE * 0.9; ox = 0; }
      else if (cx > grid.width - 2) { lx -= TILE * 0.9; ox = 1; }
      const text = this.text(lx, ly, this.s.zoneName(id), 10, C.textFaint).setOrigin(ox, oy).setDepth(4);
      this.zoneLabels.push({ id, text });
    }
  }

  private drawFog() {
    const s = this.s;
    const g = this.fogGfx;
    g.clear();
    if (!s.fog) return;
    const { grid } = s;
    g.fillStyle(0x000000, 0.62);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (!s.visible[y * grid.width + x]) g.fillRect(x * TILE, y * TILE, TILE, TILE);
      }
    }
  }

  private drawScanlines() {
    const g = this.s.add.graphics().setDepth(99).setScrollFactor(0);
    for (let y = 0; y < LAYOUT.height; y += 3) g.fillStyle(0x000000, 0.18).fillRect(0, y, MAP_W, 1);
  }

  // ───────────────────────────── per frame ─────────────────────────────

  draw() {
    const s = this.s;
    if (s.grid.version !== this.drawnVersion) { this.drawBase(); this.drawnVersion = s.grid.version; }
    if (s.visVersion !== this.drawnVis) { this.drawFog(); this.drawnVis = s.visVersion; }

    const g = this.world;
    g.clear();
    const sel = s.selectedSoldier;
    const now = s.time.now / 1000;

    this.drawZones(g, now);
    for (const t of this.structures) this.drawDamage(g, t);

    // planned and in-progress fortifications
    for (const so of s.soldiers) {
      if (!so.alive || !so.job) continue;
      const { target, progress, time } = so.job;
      const px = target.x * TILE, py = target.y * TILE;
      corners(g, px + 2, py + 2, TILE - 4, TILE - 4, 6, C.accent, 0.5 + 0.3 * Math.sin(now * 6));
      g.fillStyle(C.textFaint).fillRect(px + 4, py + TILE - 6, TILE - 8, 3);
      g.fillStyle(C.accent).fillRect(px + 4, py + TILE - 6, (TILE - 8) * Math.min(1, progress / time), 3);
    }

    // selected soldier: weapon range, path, hovered tile
    if (sel && s.phase !== 'gameover') {
      dottedCircle(g, sel.x, sel.y, sel.def.range * TILE, C.accent, 0.3);
      if (sel.path.length) {
        g.fillStyle(C.accent, 0.6);
        let prev: Point = sel;
        for (const p of sel.path) {
          const c = s.grid.center(p);
          for (let k = 0.25; k <= 1; k += 0.25) g.fillRect(prev.x + (c.x - prev.x) * k - 1, prev.y + (c.y - prev.y) * k - 1, 2, 2);
          prev = c;
        }
      }
    }
    if (s.mode !== 'skill' && s.pointer.y >= 0 && s.pointer.y < MAP_H && s.phase !== 'gameover') {
      const t = s.grid.tileAt(s.pointer.x, s.pointer.y);
      if (s.mode === 'fortify' && sel) this.drawFortifyPreview(g, t);
      else {
        const ok = s.grid.isWalkable(t.x, t.y);
        corners(g, t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2, 7, ok ? C.text : C.danger, sel ? 0.8 : 0.35);
        if (ok) this.drawCoverMarkers(g, t, sel ? 0.9 : 0.5);
      }
    }
    for (const so of s.soldiers) {
      if (so === sel || !so.alive || !so.dest || !so.path.length) continue;
      corners(g, so.dest.x * TILE + 4, so.dest.y * TILE + 4, TILE - 8, TILE - 8, 5, C.friendlyDim, 0.8);
    }

    for (const gh of s.ghosts) {
      const a = 0.6 * (1 - gh.age / LAST_KNOWN_FADE);
      g.lineStyle(1, C.hostileWarm, a).strokePoints(diamond(gh.x, gh.y, gh.heavy ? 14 : 10), true);
      g.fillStyle(C.hostileWarm, a).fillRect(gh.x - 1, gh.y - 1, 2, 2);
    }
    for (const e of s.enemies) if (s.enemyVisible(e)) this.drawEnemy(g, e, now);
    s.soldiers.forEach((so, i) => this.drawSoldier(g, so, i, now));

    for (const t of s.tracers) {
      const a = t.life / t.maxLife;
      g.lineStyle(t.width, t.hostile ? C.hostileHot : C.friendly, t.hostile ? a : a * 0.7).lineBetween(t.x1, t.y1, t.x2, t.y2);
    }
    for (const b of s.blasts) {
      const k = 1 - b.life / b.maxLife;
      const r = b.radius * (0.4 + 0.6 * k);
      if (b.kind === 'explosion') {
        g.fillStyle(C.hostileHot, 0.4 * (1 - k)).fillCircle(b.x, b.y, r);
        g.lineStyle(2, C.hostileHot, 1 - k).strokeCircle(b.x, b.y, r);
      } else if (b.kind === 'heal' || b.kind === 'built') {
        g.lineStyle(2, C.friendly, 1 - k).strokeCircle(b.x, b.y, r);
        if (b.kind === 'heal') g.fillStyle(C.friendly, 1 - k).fillRect(b.x - 6, b.y - 1.5, 12, 3).fillRect(b.x - 1.5, b.y - 6, 3, 12);
      } else {
        // breach, or an unseen noise ping (something smashing at that spot)
        g.lineStyle(b.kind === 'ping' ? 1.5 : 2, C.accent, 1 - k).strokeCircle(b.x, b.y, r);
      }
    }

    if (s.mode === 'skill' && sel) this.drawTargeting(g, sel);
    this.drawHud(now);
    this.drawCrtSweep(now);
  }

  /** Entry zones: dim diamonds, pulsing amber where the next (or current) wave comes from. */
  private drawZones(g: Gfx, now: number) {
    const s = this.s;
    const active = new Set(s.phase === 'gameover' ? [] : s.plan.zones);
    for (const [id, tiles] of s.grid.zones) {
      const on = active.has(id);
      const a = on ? 0.55 + 0.45 * Math.sin(now * 4) : 1;
      g.lineStyle(on ? 1.5 : 1, on ? C.accent : C.spawn, a);
      for (const t of tiles) {
        const c = s.grid.center(t);
        g.strokePoints(diamond(c.x, c.y, 11), true);
        if (on) g.strokePoints(diamond(c.x, c.y, 5), true);
      }
    }
    for (const { id, text } of this.zoneLabels) {
      const on = active.has(id);
      text.setColor(hex(on ? C.accent : C.textFaint)).setAlpha(on ? 0.7 + 0.3 * Math.sin(now * 4) : 1);
    }
  }

  private drawDamage(g: Gfx, t: Point) {
    const damage = 1 - this.s.grid.structureHealth(t);
    if (damage <= 0) return;
    const px = t.x * TILE, py = t.y * TILE;
    g.lineStyle(1, C.hostileHot, 0.3 + damage * 0.6);
    g.lineBetween(px + 9, py + 9, px + 16, py + 17).lineBetween(px + 16, py + 17, px + 24, py + 12);
    if (damage > 0.5) g.lineBetween(px + 16, py + 17, px + 13, py + 25).lineBetween(px + 9, py + 22, px + 16, py + 17);
  }

  private drawFortifyPreview(g: Gfx, t: Point) {
    const opt = this.s.fortifyOption(t);
    const px = t.x * TILE, py = t.y * TILE;
    if ('error' in opt) {
      corners(g, px + 1, py + 1, TILE - 2, TILE - 2, 7, C.danger, 0.8);
      g.lineStyle(1.5, C.danger, 0.7).lineBetween(px + 10, py + 10, px + 22, py + 22).lineBetween(px + 22, py + 10, px + 10, py + 22);
      return;
    }
    corners(g, px + 1, py + 1, TILE - 2, TILE - 2, 7, C.accent, 1);
    g.fillStyle(C.accent, 0.35);
    if (opt.kind === 'sandbags') for (const [cx, cy] of [[9, 11], [23, 11], [16, 21]]) g.fillEllipse(px + cx, py + cy, 13, 9);
    else for (let k = 0; k < 3; k++) g.fillRect(px + 4, py + 6 + k * 7, TILE - 8, 5);
  }

  /** XCOM-style shields on the edges of the hovered tile: solid bar = full cover, broken bar = half. */
  private drawCoverMarkers(g: Gfx, t: Point, alpha: number) {
    const px = t.x * TILE, py = t.y * TILE;
    const sides = this.s.grid.coverAround(t); // E, W, S, N
    const edges: [number, number, number, number][] = [
      [px + TILE - 4, py + 6, 3, TILE - 12], [px + 1, py + 6, 3, TILE - 12],
      [px + 6, py + TILE - 4, TILE - 12, 3], [px + 6, py + 1, TILE - 12, 3],
    ];
    sides.forEach((c: Cover, i) => {
      if (c === 'none') return;
      const [x, y, w, h] = edges[i];
      g.fillStyle(C.accent, alpha);
      if (c === 'full') g.fillRect(x, y, w, h);
      else if (w > h) g.fillRect(x, y, w * 0.4, h).fillRect(x + w * 0.6, y, w * 0.4, h);
      else g.fillRect(x, y, w, h * 0.4).fillRect(x, y + h * 0.6, w, h * 0.4);
    });
  }

  private drawEnemy(g: Gfx, e: Enemy, now: number) {
    const r = e.def.radius * TILE;
    // thermal bloom: white-hot core with a soft halo
    g.fillStyle(C.hostileHot, 0.05).fillCircle(e.x, e.y, r * 2.4);
    g.fillStyle(C.hostileHot, 0.1).fillCircle(e.x, e.y, r * 1.6);
    g.fillStyle(C.hostileHot, 0.95).fillCircle(e.x, e.y, r * 0.8);
    // hostile track marker: a diamond (doubled for heavies, crossed for gunmen)
    const pulse = e.breaching ? 0.5 + 0.5 * Math.sin(now * 14) : 1;
    const color = e.hitFlash > 0 || e.breaching ? C.accent : C.hostileWarm;
    const d = r * 1.7;
    g.lineStyle(1.25, color, pulse);
    g.strokePoints(diamond(e.x, e.y, d), true);
    if (e.def.id === 'heavy') g.strokePoints(diamond(e.x, e.y, d + 5), true);
    if (e.def.id === 'gunman') g.lineBetween(e.x - d, e.y, e.x + d, e.y);
    if (e.hp < e.maxHp) {
      g.fillStyle(C.textFaint).fillRect(e.x - d, e.y - d - 6, d * 2, 2);
      g.fillStyle(C.hostileWarm).fillRect(e.x - d, e.y - d - 6, (d * 2 * e.hp) / e.maxHp, 2);
    }
  }

  private drawSoldier(g: Gfx, so: Soldier, i: number, now: number) {
    const label = this.unitTexts[i];
    if (!so.alive) {
      g.lineStyle(2, C.danger, 0.7).lineBetween(so.x - 8, so.y - 8, so.x + 8, so.y + 8).lineBetween(so.x + 8, so.y - 8, so.x - 8, so.y + 8);
      label.setText(`${so.def.name.toUpperCase()} KIA`).setPosition(so.x, so.y + 16).setColor(hex(C.danger)).setAlpha(0.8);
      return;
    }
    const x = so.x + so.lean.x, y = so.y + so.lean.y;
    const selected = i === this.s.selected;
    const w = 28, h = 18;

    if (so.aim) {
      const a = Math.atan2(so.aim.y - y, so.aim.x - x);
      g.lineStyle(2, C.friendly, 0.8).lineBetween(x + Math.cos(a) * 12, y + Math.sin(a) * 10, x + Math.cos(a) * 20, y + Math.sin(a) * 17);
    }
    // NATO-style friendly frame: a rectangle
    g.fillStyle(C.panel, 0.9).fillRect(x - w / 2, y - h / 2, w, h);
    g.lineStyle(selected ? 2 : 1.25, so.hurtFlash > 0 ? C.danger : selected ? C.accent : C.friendly).strokeRect(x - w / 2, y - h / 2, w, h);
    if (selected) corners(g, x - w / 2 - 5, y - h / 2 - 5, w + 10, h + 10, 5, C.accent, 1);
    if (so.overdrive > 0) g.lineStyle(1, C.accent, 0.5 + 0.5 * Math.sin(now * 20)).strokeRect(x - w / 2 - 3, y - h / 2 - 3, w + 6, h + 6);
    label.setText(so.def.code).setPosition(x, y).setColor(hex(selected ? C.accent : C.friendly)).setAlpha(1);

    const frac = so.hp / so.def.maxHp;
    g.fillStyle(C.textFaint).fillRect(x - w / 2, y + h / 2 + 3, w, 3);
    g.fillStyle(frac > 0.35 ? C.friendly : C.danger).fillRect(x - w / 2, y + h / 2 + 3, w * frac, 3);

    // cover against whoever is shooting at this soldier right now
    if (so.threatCover) {
      const cx = x + w / 2 + 2, cy = y - h / 2 - 8;
      if (so.threatCover === 'none') {
        g.fillStyle(C.danger, 0.6 + 0.4 * Math.sin(now * 12)).fillRect(cx, cy, 6, 6);
      } else {
        g.lineStyle(1, C.friendly).strokeRect(cx + 0.5, cy + 0.5, 6, 6);
        g.fillStyle(C.friendly).fillRect(cx, so.threatCover === 'full' ? cy : cy + 3, 7, so.threatCover === 'full' ? 7 : 4);
      }
    }
  }

  private drawTargeting(g: Gfx, sel: Soldier) {
    const s = this.s;
    const skill = sel.def.skill;
    if (skill.kind === 'grenade') {
      const ok = Math.hypot(s.pointer.x - sel.x, s.pointer.y - sel.y) <= skill.range! * TILE;
      const col = ok ? C.accent : C.danger;
      dottedCircle(g, sel.x, sel.y, skill.range! * TILE, C.accent, 0.5);
      g.fillStyle(col, 0.12).fillCircle(s.pointer.x, s.pointer.y, skill.radius! * TILE);
      g.lineStyle(1.5, col, 0.9).strokeCircle(s.pointer.x, s.pointer.y, skill.radius! * TILE);
      g.lineBetween(s.pointer.x - 6, s.pointer.y, s.pointer.x + 6, s.pointer.y).lineBetween(s.pointer.x, s.pointer.y - 6, s.pointer.x, s.pointer.y + 6);
    } else if (skill.kind === 'piercing') {
      const end = s.piercingEnd(sel, s.pointer);
      g.lineStyle(1.5, C.accent, 0.8).lineBetween(sel.x, sel.y, end.x, end.y);
      g.strokeCircle(end.x, end.y, 4);
    }
  }

  // ───────────────────────────── HUD ─────────────────────────────

  private drawHud(now: number) {
    const s = this.s;
    const h = this.hud;
    h.clear();

    // top status bar: status line + intel line
    h.fillStyle(C.panel).fillRect(0, 0, MAP_W, TOP_H);
    h.lineStyle(1, C.panelEdge).lineBetween(0, TOP_H - 0.5, MAP_W, TOP_H - 0.5);
    const parts = ['HOLDOUT', s.map.name, `WAVE ${pad2(s.wave)}`];
    if (s.phase === 'wave') parts.push(`HOSTILES ${s.enemies.length + s.spawnQueue.length}`);
    parts.push(`KILLS ${s.kills}`, `SUPPLIES ${pad2(s.supplies)}`, `T+${clock(s.missionTime)}`);
    if (s.paused) parts.push('PAUSED');
    if (!s.fog) parts.push('FOG OFF');
    this.status.setText(parts.join('  //  ')).setColor(hex(s.paused ? C.accent : C.text));

    let intel = '';
    if (s.phase === 'setup') intel = `INTEL  WAVE ${pad2(s.plan.number)}: ${s.planText(s.plan)}   //   PRESS ENTER TO BEGIN`;
    else if (s.phase === 'intermission') intel = `INTEL  WAVE ${pad2(s.plan.number)} IN ${pad2(Math.ceil(s.intermission))}S: ${s.planText(s.plan)}   //   ENTER TO START NOW`;
    else if (s.phase === 'wave') intel = `ENGAGED  WAVE ${pad2(s.wave)}: ${s.planText(s.plan)}`;
    this.intel.setText(intel).setColor(hex(s.phase === 'wave' ? C.textDim : C.accent));

    // bottom console
    h.fillStyle(C.panel).fillRect(0, LAYOUT.hudTop, MAP_W, HUD_H);
    h.lineStyle(1, C.panelEdge).lineBetween(0, LAYOUT.hudTop + 0.5, MAP_W, LAYOUT.hudTop + 0.5);
    s.soldiers.forEach((so, i) => this.drawCard(h, so, i));

    // comms log
    h.lineStyle(1, C.panelEdge).strokeRect(LOG_X + 0.5, LAYOUT.hudTop + 8.5, LOG_W, LAYOUT.cardH);
    const recent = s.log.slice(-LOG_LINES);
    this.logTexts.forEach((t, i) => {
      const line = recent[i];
      if (!line) { t.setText(''); return; }
      const newest = i === recent.length - 1;
      const color = line.level === 'alert' ? C.danger : line.level === 'warn' ? C.accent : newest ? C.text : C.textDim;
      const msg = `T+${clock(line.time)} ${line.text}`;
      t.setText(msg.length > 44 ? msg.slice(0, 43) + '…' : msg).setColor(hex(color)).setAlpha(newest ? 1 : 0.55 + i * 0.12);
    });
    this.help.setVisible(s.phase !== 'gameover');

    // banner
    let banner = '';
    let bannerY = TOP_H + 70;
    let edge = C.accent;
    if (s.phase === 'gameover') {
      const held = Math.max(0, s.wave - 1);
      banner = `SQUAD LOST\n\nHELD ${pad2(held)} WAVE${held === 1 ? '' : 'S'}   ${s.kills} KILLS   SCORE ${s.score}\n\nR OR CLICK TO REDEPLOY   //   M MAP SELECT`;
      bannerY = TOP_H + MAP_H / 2;
      edge = C.danger;
    } else if (s.paused) {
      banner = 'PAUSED\nISSUE ORDERS, THEN PRESS SPACE TO RESUME';
    } else if (s.phase === 'setup' && s.briefingOpen) {
      banner = `${s.map.name}\n${s.map.briefing}\nPOSITION YOUR SQUAD   //   B FORTIFY   //   M BACK TO MAP SELECT   //   ENTER BEGIN WAVE 01`;
      bannerY = TOP_H + MAP_H - 62;
    }
    this.banner.setText(banner).setVisible(!!banner).setY(bannerY).setColor(hex(s.phase === 'gameover' ? C.danger : C.text));
    if (banner) {
      const b = this.banner.getBounds();
      const box = new Phaser.Geom.Rectangle(b.x - 24, b.y - 14, b.width + 48, b.height + 28);
      // fade the setup briefing out of the way when the cursor is over it
      const over = s.phase === 'setup' && box.contains(s.pointer.x, s.pointer.y + TOP_H);
      const a = over ? 0.12 : 1;
      this.banner.setAlpha(a);
      h.fillStyle(C.panel, a).fillRect(box.x, box.y, box.width, box.height);
      h.lineStyle(1, edge, 0.9 * a).strokeRect(box.x, box.y, box.width, box.height);
    }

    // hint line (errors, targeting prompts)
    let hint = s.hintTimer > 0 ? s.hint : '';
    const sel = s.selectedSoldier;
    if (s.mode === 'skill' && sel) hint = `${sel.def.skill.name.toUpperCase()}: CLICK A TARGET   (RIGHT-CLICK CANCELS)`;
    if (s.mode === 'fortify' && sel) hint = `FORTIFY: CLICK FLOOR FOR SANDBAGS OR A WINDOW TO BOARD IT UP (2 SUPPLIES)   (RIGHT-CLICK CANCELS)`;
    if (s.hintTimer > 0) hint = s.hint;
    this.hint.setText(hint).setVisible(!!hint).setAlpha(s.mode !== 'move' && s.hintTimer <= 0 ? 0.75 + 0.25 * Math.sin(now * 6) : 1);
  }

  private drawCard(h: Gfx, so: Soldier, i: number) {
    const s = this.s;
    const x = LAYOUT.cardX + i * (LAYOUT.cardW + LAYOUT.cardGap), y = LAYOUT.hudTop + 8;
    const card = this.cards[i];
    const selected = i === s.selected && so.alive;
    const dead = !so.alive;

    if (dead) h.fillStyle(C.kiaFill).fillRect(x + 0.5, y + 0.5, LAYOUT.cardW, LAYOUT.cardH);
    h.lineStyle(dead ? 1.5 : 1, dead ? C.danger : selected ? C.accent : C.panelEdge, dead ? 0.8 : 1).strokeRect(x + 0.5, y + 0.5, LAYOUT.cardW, LAYOUT.cardH);
    if (selected) corners(h, x - 2, y - 2, LAYOUT.cardW + 5, LAYOUT.cardH + 5, 8, C.accent, 1);

    card.name.setText(`[${i + 1}] ${so.def.name.toUpperCase()}`).setColor(hex(dead ? C.textDim : selected ? C.accent : C.text));
    card.kia.setVisible(dead).setText('KILLED IN ACTION');
    card.kiaSub.setVisible(dead).setText(`${so.def.role.toUpperCase()}   //   T+${clock(so.diedAt)}`);
    card.role.setVisible(!dead).setText(so.def.role.toUpperCase());
    for (const t of [card.hpLabel, card.hp, card.skill, card.skillVal]) t.setVisible(!dead);
    if (dead) { card.status.setText('KIA').setColor(hex(C.danger)); return; }

    let status = 'STANDBY', statusColor = C.textDim;
    if (so.job && !so.moving) { status = `BUILDING ${Math.floor((so.job.progress / so.job.time) * 100)}%`; statusColor = C.accent; }
    else if (so.job) { status = 'EN ROUTE TO BUILD'; statusColor = C.accent; }
    else if (so.moving) status = 'MOVING';
    else if (so.threatCover === 'none') { status = 'FLANKED'; statusColor = C.danger; }
    else if (so.threatCover) { status = `${so.threatCover.toUpperCase()} COVER`; statusColor = C.text; }
    else if (so.aim && so.leanTarget) status = 'ENGAGING';
    card.status.setText(status).setColor(hex(statusColor));

    const frac = so.hp / so.def.maxHp;
    card.hpLabel.setText('HP');
    segments(h, x + 32, y + 43, LAYOUT.cardW - 80, 8, 16, frac, frac > 0.35 ? C.friendly : C.danger);
    card.hp.setText(String(Math.ceil(so.hp))).setColor(hex(frac > 0.35 ? C.text : C.danger));

    const ready = so.skillCooldown <= 0;
    card.skill.setText(`Q  ${so.def.skill.name.toUpperCase()}${so.autoSkill ? '  · AUTO' : ''}`).setColor(hex(ready ? C.text : C.textDim));
    card.skillVal.setText(ready ? 'READY' : `${pad2(Math.ceil(so.skillCooldown))}S`).setColor(hex(ready ? C.accent : C.textDim));
    segments(h, x + 10, y + 74, LAYOUT.cardW - 20, 3, 24, ready ? 1 : 1 - so.skillCooldown / so.def.skill.cooldown, ready ? C.accent : C.friendlyDim);
  }

  private drawCrtSweep(now: number) {
    const f = this.fx;
    f.clear();
    const y = ((now * 90) % (LAYOUT.height + 120)) - 60;
    for (let k = 0; k < 6; k++) f.fillStyle(0xffffff, 0.012).fillRect(0, y + k * 8, MAP_W, 8);
  }
}

// ───────────────────────────── drawing helpers ─────────────────────────────

function diamond(x: number, y: number, d: number) {
  return [{ x, y: y - d }, { x: x + d, y }, { x, y: y + d }, { x: x - d, y }];
}

function dottedCircle(g: Gfx, x: number, y: number, r: number, color: number, alpha: number) {
  const n = Math.max(24, Math.floor(r / 5));
  g.fillStyle(color, alpha);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    g.fillRect(x + Math.cos(a) * r - 1, y + Math.sin(a) * r - 1, 2, 2);
  }
}

/** Corner brackets around a rectangle, like a targeting reticle. */
function corners(g: Gfx, x: number, y: number, w: number, h: number, len: number, color: number, alpha: number) {
  g.lineStyle(1.5, color, alpha);
  g.lineBetween(x, y, x + len, y).lineBetween(x, y, x, y + len);
  g.lineBetween(x + w, y, x + w - len, y).lineBetween(x + w, y, x + w, y + len);
  g.lineBetween(x, y + h, x + len, y + h).lineBetween(x, y + h, x, y + h - len);
  g.lineBetween(x + w, y + h, x + w - len, y + h).lineBetween(x + w, y + h, x + w, y + h - len);
}

/** A segmented bar, like an old LED gauge. */
function segments(g: Gfx, x: number, y: number, w: number, h: number, n: number, frac: number, color: number) {
  const gap = 2;
  const sw = (w - gap * (n - 1)) / n;
  const lit = Math.ceil(Math.max(0, Math.min(1, frac)) * n);
  for (let i = 0; i < n; i++) {
    g.fillStyle(i < lit ? color : C.textFaint, i < lit ? 1 : 0.6).fillRect(x + i * (sw + gap), y, sw, h);
  }
}
