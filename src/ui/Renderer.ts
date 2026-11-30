// Draws everything: map, units, effects and the command console HUD.
// Game rules live in GameScene; this file only reads its state, so the look can change freely.
// Terrain textures live in terrain.ts, unit figures in figures.ts.

import Phaser from 'phaser';
import { TILE, type Cover, type Point } from '../core/grid';
import type { Soldier, Enemy, Airdrop } from '../core/entities';
import type { GameScene } from '../scenes/GameScene';
import { clock, pad2 } from '../core/format';
import { AIRDROP, LAST_KNOWN_FADE, UPGRADES, type UpgradeKind } from '../data/units';
import { C, FONT, hex } from './theme';
import { drawTerrain } from './terrain';
import { SOLDIER_STYLE, drawChopper, drawCrateDrop, drawPerson, thermalGlow, thermalStyle, type Weapon } from './figures';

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

/** What each role carries, for drawing. */
const WEAPONS: Record<string, Weapon> = {
  rifleman: 'rifle', gunner: 'lmg', sniper: 'sniper', medic: 'pistol', engineer: 'rifle', breacher: 'shotgun', scout: 'rifle', radio: 'rifle',
};

type Text = Phaser.GameObjects.Text;
type Gfx = Phaser.GameObjects.Graphics;

interface Card { name: Text; status: Text; role: Text; hpLabel: Text; hp: Text; skill: Text; skillVal: Text; big: Text; sub: Text }

export class Renderer {
  private base: Gfx;
  private fogGfx: Gfx;
  private world: Gfx;
  private hud: Gfx;
  private fx: Gfx;
  private unitTexts: Text[];
  private zoneLabels: { id: string; text: Text }[] = [];
  private lzLabel: Text;
  private dropLabels = new Map<number, Text>();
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
    const lz = s.grid.lzCenter();
    this.lzLabel = this.text(lz.x, lz.y + TILE * 1.9, s.map.lz, 10, C.textDim).setOrigin(0.5, 0).setDepth(4);
    if (lz.y > (s.grid.height - 3) * TILE) this.lzLabel.setY(lz.y - TILE * 1.9).setOrigin(0.5, 1);
    this.world = scene.add.graphics().setDepth(5);

    this.unitTexts = s.soldiers.map((so) => this.text(0, 0, so.def.code, 8, C.friendly).setOrigin(0.5).setDepth(7));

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
        big: mk(LAYOUT.cardW / 2 - 10, 44, 20, C.danger).setOrigin(0.5),
        sub: mk(LAYOUT.cardW / 2 - 10, 66, 11, C.danger).setOrigin(0.5),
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

  // ───────────────────────────── static layers ─────────────────────────────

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
    if (s.grid.version !== this.drawnVersion) {
      this.structures = drawTerrain(this.base, s.grid, s.map.floor);
      this.drawnVersion = s.grid.version;
    }
    if (s.visVersion !== this.drawnVis) { this.drawFog(); this.drawnVis = s.visVersion; }

    const g = this.world;
    g.clear();
    const sel = s.selectedSoldier;
    const now = s.time.now / 1000;

    this.drawZones(g, now);
    this.drawLz(g, now);
    for (const t of this.structures) this.drawDamage(g, t);
    for (const f of s.flares) this.drawFlare(g, f.x, f.y, f.radius, f.life / f.maxLife, now);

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
      dottedCircle(g, sel.x, sel.y, sel.rangePx, C.accent, 0.3);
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

    this.drawDrops(g, now);
    for (const m of s.mines) this.drawMine(g, m.x, m.y, m.arm <= 0, now);

    for (const gh of s.ghosts) {
      const a = 0.6 * (1 - gh.age / LAST_KNOWN_FADE);
      g.lineStyle(1, C.hostileWarm, a).strokePoints(diamond(gh.x, gh.y, gh.heavy ? 12 : 9), true);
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
      } else if (b.kind === 'flash') {
        g.fillStyle(C.hostileHot, 0.65 * (1 - k)).fillCircle(b.x, b.y, b.radius);
      } else if (b.kind === 'heal' || b.kind === 'built') {
        g.lineStyle(2, C.friendly, 1 - k).strokeCircle(b.x, b.y, r);
        if (b.kind === 'heal') g.fillStyle(C.friendly, 1 - k).fillRect(b.x - 6, b.y - 1.5, 12, 3).fillRect(b.x - 1.5, b.y - 6, 3, 12);
      } else {
        // breach, or an unseen noise ping (something smashing at that spot)
        g.lineStyle(b.kind === 'ping' ? 1.5 : 2, C.accent, 1 - k).strokeCircle(b.x, b.y, r);
      }
    }
    this.drawChopperIfAny(g, now);

    if (s.mode === 'skill' && sel) this.drawTargeting(g, sel);
    this.drawHud(now);
    this.drawCrtSweep(now);
  }

  /** Entry zones: dim diamonds, pulsing amber where the next (or current) wave comes from. */
  private drawZones(g: Gfx, now: number) {
    const s = this.s;
    const active = new Set(s.phase === 'gameover' || s.phase === 'extract' ? [] : s.plan.zones);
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

  /** The extraction landing zone: quiet until it's time to go, then it pulses. */
  private drawLz(g: Gfx, now: number) {
    const s = this.s;
    if (!s.grid.lz.length) return;
    const xs = s.grid.lz.map((p) => p.x), ys = s.grid.lz.map((p) => p.y);
    const x0 = Math.min(...xs) * TILE, y0 = Math.min(...ys) * TILE;
    const w = (Math.max(...xs) + 1) * TILE - x0, h = (Math.max(...ys) + 1) * TILE - y0;
    const live = s.phase === 'extract';
    const a = live ? 0.6 + 0.4 * Math.sin(now * 5) : 0.5;
    corners(g, x0 - 3, y0 - 3, w + 6, h + 6, 10, live ? C.accent : C.textDim, a);
    this.lzLabel.setText(live ? `${s.map.lz}  //  EXFIL` : s.map.lz).setColor(hex(live ? C.accent : C.textDim)).setAlpha(live ? a : 0.8);
  }

  private drawChopperIfAny(g: Gfx, now: number) {
    const s = this.s;
    if (s.phase !== 'extract' && !(s.phase === 'gameover' && s.outcome === 'extracted')) return;
    const lz = s.grid.lzCenter();
    const rotor = now * 18;
    if (s.phase === 'extract' && s.chopperEta > 0) {
      if (s.chopperEta > 7) return;
      // flying in from the nearest side edge
      const fromX = lz.x > MAP_W / 2 ? MAP_W + 80 : -80;
      const t = 1 - s.chopperEta / 7;
      const ease = 1 - (1 - t) * (1 - t);
      const x = fromX + (lz.x - fromX) * ease, y = lz.y - 60 * (1 - ease);
      drawChopper(g, x, y, Math.atan2(lz.y - y, lz.x - fromX), rotor, 1 - ease);
    } else {
      drawChopper(g, lz.x, lz.y, lz.x > MAP_W / 2 ? Math.PI : 0, rotor, 0);
    }
  }

  private drawFlare(g: Gfx, x: number, y: number, r: number, life: number, now: number) {
    const flick = 0.8 + 0.2 * Math.sin(now * 23) * Math.sin(now * 7);
    g.fillStyle(C.hostileHot, 0.05 * life * flick).fillCircle(x, y, r);
    g.lineStyle(1, C.hostileHot, 0.2 * life).strokeCircle(x, y, r);
    g.fillStyle(C.hostileHot, 0.9 * flick).fillCircle(x, y, 3);
    g.fillStyle(C.hostileHot, 0.2 * flick).fillCircle(x, y, 9);
  }

  private drawMine(g: Gfx, x: number, y: number, armed: boolean, now: number) {
    g.fillStyle(C.soldierGear).fillRect(x - 6, y - 3, 12, 6);
    g.lineStyle(1, C.friendlyDim).strokeRect(x - 6, y - 3, 12, 6);
    if (armed && Math.sin(now * 6) > 0) g.fillStyle(C.accent).fillRect(x - 1, y - 1, 2, 2);
  }

  private drawDrops(g: Gfx, now: number) {
    const s = this.s;
    const live = new Set<number>();
    for (const d of s.drops) {
      live.add(d.id);
      drawCrateDrop(g, d.x, d.y, d.fall, 0.6 + 0.4 * Math.sin(now * 4));
      let label = this.dropLabels.get(d.id);
      if (!label) {
        label = this.text(d.x, d.y - 24, UPGRADES[d.kind].name, 9, C.accent).setOrigin(0.5, 1).setDepth(7);
        this.dropLabels.set(d.id, label);
      }
      label.setVisible(d.landed);
      if (d.landed) this.drawDropTimers(g, d);
    }
    for (const [id, t] of this.dropLabels) if (!live.has(id)) { t.destroy(); this.dropLabels.delete(id); }
  }

  private drawDropTimers(g: Gfx, d: Airdrop) {
    // time left before the crate is lost
    const left = 1 - d.age / AIRDROP.lifetime;
    g.lineStyle(1.5, C.accent, 0.5).beginPath().arc(d.x, d.y, 16, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2).strokePath();
    // whoever is opening it
    const opener = this.s.soldiers.find((so) => so.alive && so.opening > 0 && this.s.grid.tileAt(so.x, so.y).x === d.tile.x && this.s.grid.tileAt(so.x, so.y).y === d.tile.y);
    if (opener) {
      g.fillStyle(C.textFaint).fillRect(d.x - 12, d.y + 13, 24, 3);
      g.fillStyle(C.accent).fillRect(d.x - 12, d.y + 13, 24 * Math.min(1, opener.opening / AIRDROP.openTime), 3);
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
    if (opt.kind === 'sandbags') for (const [cx, cy] of [[9, 11], [23, 11], [16, 20], [5, 23], [27, 23]]) g.fillEllipse(px + cx, py + cy, 14, 9);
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
    const heavy = e.def.id === 'heavy';
    const scale = heavy ? 1.75 : e.def.id === 'rusher' ? 1.2 : 1.3;
    const r = e.def.radius * TILE;
    thermalGlow(g, e.x, e.y, r);
    drawPerson(g, e.x, e.y, e.facing, e.def.ranged ? 'rifle' : 'none', thermalStyle(scale, e.hitFlash > 0));

    // hostile track marker: a small diamond above the head (doubled for heavies, crossed for gunmen,
    // underlined for enemies dug in by the landing zone)
    const mx = e.x, my = e.y - 15 * scale;
    const pulse = e.breaching ? 0.5 + 0.5 * Math.sin(now * 14) : 1;
    const color = e.hitFlash > 0 || e.breaching ? C.accent : e.role === 'dugin' ? C.accent : C.hostileWarm;
    g.lineStyle(1.25, color, pulse).strokePoints(diamond(mx, my, 5), true);
    if (heavy) g.strokePoints(diamond(mx, my, 8), true);
    if (e.def.ranged) g.lineBetween(mx - 5, my, mx + 5, my);
    if (e.role === 'dugin') g.lineBetween(mx - 7, my + 8, mx + 7, my + 8);
    if (e.hp < e.maxHp) {
      g.fillStyle(C.textFaint).fillRect(mx - 9, my - 10, 18, 2);
      g.fillStyle(C.hostileWarm).fillRect(mx - 9, my - 10, (18 * e.hp) / e.maxHp, 2);
    }
    if (e.stunned > 0) {
      // dazed: little sparks circling the head
      g.lineStyle(1.25, C.accent, 0.9);
      for (let k = 0; k < 3; k++) {
        const a = now * 8 + (k * Math.PI * 2) / 3;
        const sx = e.x + Math.cos(a) * 9, sy = e.y + Math.sin(a) * 5 - 4;
        g.lineBetween(sx - 2, sy, sx + 2, sy).lineBetween(sx, sy - 2, sx, sy + 2);
      }
    }
  }

  private drawSoldier(g: Gfx, so: Soldier, i: number, now: number) {
    const label = this.unitTexts[i];
    if (so.extracted) { label.setVisible(false); return; }
    if (so.dead) {
      drawPerson(g, so.x, so.y, so.facing + 1.2, 'none', { ...SOLDIER_STYLE, body: C.friendlyDim, head: C.friendlyDim, helmet: C.soldierOutline, alpha: 0.7 });
      g.lineStyle(2, C.danger, 0.8).lineBetween(so.x - 8, so.y - 8, so.x + 8, so.y + 8).lineBetween(so.x + 8, so.y - 8, so.x - 8, so.y + 8);
      label.setVisible(true).setText(`${so.def.name.toUpperCase()} KIA`).setPosition(so.x, so.y + 18).setColor(hex(C.danger)).setAlpha(0.85).setFontSize(9);
      return;
    }
    const x = so.x + so.lean.x, y = so.y + so.lean.y;
    const selected = i === this.s.selected;

    if (selected) corners(g, x - 17, y - 17, 34, 34, 7, C.accent, 1);
    if (so.overdrive > 0) g.lineStyle(1, C.accent, 0.5 + 0.5 * Math.sin(now * 20)).strokeCircle(x, y, 18);
    drawPerson(g, x, y, so.facing, WEAPONS[so.def.id] ?? 'rifle', so.hurtFlash > 0 ? { ...SOLDIER_STYLE, body: C.danger } : SOLDIER_STYLE);
    // IFF strobe: a short blink on the shoulder, as a thermal sight would show it
    if ((now + i * 0.3) % 1.4 < 0.12) g.fillStyle(C.hostileHot).fillRect(x - 1.5, y - 1.5, 3, 3);

    // NATO-style friendly tag above the figure
    const ty = y - 28, tw = 26, th = 12;
    g.fillStyle(C.panel, 0.85).fillRect(x - tw / 2, ty - th / 2, tw, th);
    g.lineStyle(1, selected ? C.accent : C.friendly, 0.95).strokeRect(x - tw / 2, ty - th / 2, tw, th);
    g.lineStyle(1, selected ? C.accent : C.friendly, 0.6).lineBetween(x, ty + th / 2, x, y - 12);
    label.setVisible(true).setText(so.def.code).setPosition(x, ty).setColor(hex(selected ? C.accent : C.friendly)).setAlpha(1).setFontSize(8);

    // HP strip under the figure
    const frac = so.hp / so.maxHp;
    g.fillStyle(C.textFaint).fillRect(x - 12, y + 15, 24, 3);
    g.fillStyle(frac > 0.35 ? C.friendly : C.danger).fillRect(x - 12, y + 15, 24 * frac, 3);

    // cover against whoever is shooting at this soldier right now
    if (so.threatCover) {
      const cx = x + tw / 2 + 3, cy = ty - 4;
      if (so.threatCover === 'none') {
        g.fillStyle(C.danger, 0.6 + 0.4 * Math.sin(now * 12)).fillRect(cx, cy, 7, 7);
      } else {
        g.lineStyle(1, C.friendly).strokeRect(cx + 0.5, cy + 0.5, 7, 7);
        g.fillStyle(C.friendly).fillRect(cx, so.threatCover === 'full' ? cy : cy + 4, 8, so.threatCover === 'full' ? 8 : 4);
      }
    }
  }

  private drawTargeting(g: Gfx, sel: Soldier) {
    const s = this.s;
    const skill = sel.def.skill;
    const p = s.pointer;
    const ok = s.skillInRange(sel, p);
    const col = ok ? C.accent : C.danger;
    if (skill.kind !== 'piercing' && skill.kind !== 'airdrop') dottedCircle(g, sel.x, sel.y, (skill.range ?? 0) * TILE, C.accent, 0.5);
    switch (skill.kind) {
      case 'grenade':
      case 'flashbang':
      case 'flare': {
        const r = skill.radius! * TILE;
        g.fillStyle(col, skill.kind === 'flare' ? 0.06 : 0.12).fillCircle(p.x, p.y, r);
        g.lineStyle(1.5, col, 0.9).strokeCircle(p.x, p.y, r);
        g.lineBetween(p.x - 6, p.y, p.x + 6, p.y).lineBetween(p.x, p.y - 6, p.x, p.y + 6);
        break;
      }
      case 'claymore': {
        const t = s.grid.tileAt(p.x, p.y);
        const c = s.grid.center(t);
        const good = ok && s.grid.isWalkable(t.x, t.y);
        g.lineStyle(1, good ? C.accent : C.danger, 0.6).strokeCircle(c.x, c.y, skill.radius! * TILE);
        corners(g, t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2, 7, good ? C.accent : C.danger, 1);
        this.drawMine(g, c.x, c.y, false, 0);
        break;
      }
      case 'piercing': {
        const end = s.piercingEnd(sel, p);
        g.lineStyle(1.5, C.accent, 0.8).lineBetween(sel.x, sel.y, end.x, end.y);
        g.strokeCircle(end.x, end.y, 4);
        break;
      }
      case 'airdrop': {
        const t = s.grid.tileAt(p.x, p.y);
        const good = s.dropTileOk(t);
        corners(g, t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2, 7, good ? C.accent : C.danger, 1);
        if (good) drawCrateDrop(g, t.x * TILE + TILE / 2, t.y * TILE + TILE / 2, 0, 0.5);
        break;
      }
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
    const parts = ['HOLDOUT', s.map.name, `WAVE ${pad2(s.wave)}/${pad2(s.map.waves)}`];
    if (s.phase === 'wave') parts.push(`HOSTILES ${s.enemies.filter((e) => e.role !== 'dugin').length + s.spawnQueue.length}`);
    if (s.dugInCount) parts.push(`DUG IN ${s.dugInCount}`);
    parts.push(`KILLS ${s.kills}`, `SUPPLIES ${pad2(s.supplies)}`, `T+${clock(s.missionTime)}`);
    if (s.paused) parts.push('PAUSED');
    if (!s.fog) parts.push('FOG OFF');
    this.status.setText(parts.join('  //  ')).setColor(hex(s.paused ? C.accent : C.text));

    let intel = '';
    const final = s.plan.number === s.map.waves ? ' (FINAL)' : '';
    if (s.phase === 'setup') intel = `INTEL  WAVE ${pad2(s.plan.number)}: ${s.planText(s.plan)}   //   PRESS ENTER TO BEGIN`;
    else if (s.phase === 'intermission') intel = `INTEL  WAVE ${pad2(s.plan.number)}${final} IN ${pad2(Math.ceil(s.intermission))}S: ${s.planText(s.plan)}   //   ENTER TO START NOW`;
    else if (s.phase === 'wave') intel = `ENGAGED  WAVE ${pad2(s.wave)}: ${s.planText(s.plan)}`;
    else if (s.phase === 'extract' && s.chopperEta > 0) intel = `EXFIL  CHOPPER ETA ${pad2(Math.ceil(s.chopperEta))}S   //   GET YOUR SQUAD TO ${s.map.lz} (${s.lzRef})`;
    else if (s.phase === 'extract') intel = `EXFIL  CHOPPER ON THE GROUND AT ${s.map.lz}: LEAVING IN ${pad2(Math.ceil(s.chopperGround))}S   //   ${s.extractedCount} ABOARD`;
    this.intel.setText(intel).setColor(hex(s.phase === 'wave' ? C.textDim : s.phase === 'extract' && s.chopperEta <= 0 ? C.danger : C.accent))
      .setAlpha(s.phase === 'extract' ? 0.75 + 0.25 * Math.sin(now * 5) : 1);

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
    let color = C.text;
    if (s.phase === 'gameover') {
      bannerY = TOP_H + MAP_H / 2;
      const tail = `${s.kills} KILLS   //   SCORE ${s.score}\n\nR OR CLICK TO REDEPLOY   //   M MISSION SETUP`;
      if (s.outcome === 'extracted') {
        const left = s.soldiers.filter((so) => so.alive).length;
        const lost = s.soldiers.filter((so) => so.dead).length;
        banner = `MISSION COMPLETE\n\n${s.extractedCount} OF ${s.soldiers.length} EXTRACTED FROM ${s.map.lz}` +
          `${lost ? `   //   ${lost} KIA` : ''}${left ? `   //   ${left} LEFT BEHIND` : ''}\n${s.map.waves} WAVES HELD   //   ${tail}`;
        edge = C.accent; color = C.accent;
      } else if (s.outcome === 'missed') {
        banner = `EXTRACTION FAILED\n\nTHE CHOPPER LEFT WITHOUT YOU\n${tail}`;
        edge = C.danger; color = C.danger;
      } else {
        const held = Math.max(0, s.wave - 1);
        banner = `SQUAD LOST\n\nHELD ${held} OF ${s.map.waves} WAVES   //   ${tail}`;
        edge = C.danger; color = C.danger;
      }
    } else if (s.paused) {
      banner = 'PAUSED\nISSUE ORDERS, THEN PRESS SPACE TO RESUME';
    } else if (s.phase === 'setup' && s.briefingOpen) {
      banner = `${s.map.name}  //  HOLD ${s.map.waves} WAVES, THEN EXTRACT FROM ${s.map.lz}\n${s.map.briefing}\nPOSITION YOUR SQUAD   //   B FORTIFY   //   M BACK TO MISSION SETUP   //   ENTER BEGIN WAVE 01`;
      bannerY = TOP_H + MAP_H - 62;
    }
    this.banner.setText(banner).setVisible(!!banner).setY(bannerY).setColor(hex(color));
    if (banner) {
      const b = this.banner.getBounds();
      const box = new Phaser.Geom.Rectangle(b.x - 24, b.y - 14, b.width + 48, b.height + 28);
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
    if (s.mode === 'fortify' && sel) {
      hint = `FORTIFY: CLICK FLOOR FOR SANDBAGS OR A WINDOW TO BOARD IT UP (${s.fortifyCost(sel, 'sandbags')} SUPPLIES)   (RIGHT-CLICK CANCELS)`;
    }
    if (s.hintTimer > 0) hint = s.hint;
    this.hint.setText(hint).setVisible(!!hint).setAlpha(s.mode !== 'move' && s.hintTimer <= 0 ? 0.75 + 0.25 * Math.sin(now * 6) : 1);
  }

  private drawCard(h: Gfx, so: Soldier, i: number) {
    const s = this.s;
    const x = LAYOUT.cardX + i * (LAYOUT.cardW + LAYOUT.cardGap), y = LAYOUT.hudTop + 8;
    const card = this.cards[i];
    const selected = i === s.selected && so.alive;
    const gone = so.dead || so.extracted;
    const accent = so.extracted ? C.friendly : C.danger;

    if (gone) h.fillStyle(so.extracted ? C.exfilFill : C.kiaFill).fillRect(x + 0.5, y + 0.5, LAYOUT.cardW, LAYOUT.cardH);
    h.lineStyle(gone ? 1.5 : 1, gone ? accent : selected ? C.accent : C.panelEdge, gone ? 0.8 : 1).strokeRect(x + 0.5, y + 0.5, LAYOUT.cardW, LAYOUT.cardH);
    if (selected) corners(h, x - 2, y - 2, LAYOUT.cardW + 5, LAYOUT.cardH + 5, 8, C.accent, 1);

    card.name.setText(`[${i + 1}] ${so.def.name.toUpperCase()}`).setColor(hex(gone ? C.textDim : selected ? C.accent : C.text));
    card.big.setVisible(gone).setText(so.extracted ? 'EXTRACTED' : 'KILLED IN ACTION').setColor(hex(accent));
    card.sub.setVisible(gone).setText(so.extracted ? `${so.def.role.toUpperCase()}   //   SAFE` : `${so.def.role.toUpperCase()}   //   T+${clock(so.diedAt)}`).setColor(hex(accent));
    card.role.setVisible(!gone).setText(`${so.def.role.toUpperCase()}${upgradeTags(so.upgrades)}`);
    for (const t of [card.hpLabel, card.hp, card.skill, card.skillVal]) t.setVisible(!gone);
    if (gone) { card.status.setText(so.extracted ? 'EXFIL' : 'KIA').setColor(hex(accent)); return; }

    let status = 'STANDBY', statusColor = C.textDim;
    if (so.opening > 0) { status = `OPENING CRATE ${Math.floor((so.opening / AIRDROP.openTime) * 100)}%`; statusColor = C.accent; }
    else if (so.job && !so.moving) { status = `BUILDING ${Math.floor((so.job.progress / so.job.time) * 100)}%`; statusColor = C.accent; }
    else if (so.job) { status = 'EN ROUTE TO BUILD'; statusColor = C.accent; }
    else if (so.moving) status = 'MOVING';
    else if (so.threatCover === 'none') { status = 'FLANKED'; statusColor = C.danger; }
    else if (so.threatCover) { status = `${so.threatCover.toUpperCase()} COVER`; statusColor = C.text; }
    else if (so.aim && so.leanTarget) status = 'ENGAGING';
    card.status.setText(status).setColor(hex(statusColor));

    const frac = so.hp / so.maxHp;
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

function upgradeTags(u: Partial<Record<UpgradeKind, number>>) {
  const tags = (['weapon', 'armour', 'optics'] as UpgradeKind[]).filter((k) => u[k]).map((k) => `${UPGRADES[k].short}${u[k]}`);
  return tags.length ? `   ${tags.join(' ')}` : '';
}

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
