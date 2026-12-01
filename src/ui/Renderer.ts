// Draws the mission: the map, units, effects and speech in the world, then hands the screen-fixed
// parts to the Hud (console, banners, exfil panel) and the Overview (minimap, edge arrows).
// Game rules live in src/sim; this only reads them, so the look can change freely.
// Terrain textures live in terrain.ts, unit figures in figures.ts.

import Phaser from 'phaser';
import { TILE, type Cover, type Point } from '../core/grid';
import type { Airdrop, Enemy, Soldier } from '../core/entities';
import { AIRDROP, EXTRACTION, LAST_KNOWN_FADE, UPGRADES } from '../data/units';
import type { GameScene } from '../scenes/GameScene';
import type { Mission } from '../sim/Mission';
import { piercingEnd } from '../sim/skills';
import { corners, diamond, dottedCircle, makeText, type Gfx, type Text } from './draw';
import { SOLDIER_STYLE, drawChopper, drawCrateDrop, drawPerson, thermalGlow, thermalStyle } from './figures';
import { Hud } from './Hud';
import { LAYOUT, VIEW_W } from './layout';
import { Overview } from './Overview';
import { drawTerrain } from './terrain';
import { C, hex } from './theme';

export class Renderer {
  private terrain: Phaser.GameObjects.RenderTexture;
  private terrainG: Gfx;
  private fogGfx: Gfx;
  private world: Gfx;
  private bubbles: Gfx;
  private fx: Gfx;
  private unitTexts: Text[];
  private speechTexts: Text[];
  private zoneLabels: { id: string; text: Text }[] = [];
  private lzLabel: Text;
  private dropLabels = new Map<number, Text>();
  private structures: Point[] = [];
  private drawnVersion = -1;
  private drawnVis = -1;
  private hud: Hud;
  private overview: Overview;
  private m: Mission;

  constructor(private s: GameScene) {
    this.m = s.mission;
    const { grid } = this.m;
    s.cameras.main.setBackgroundColor(hex(C.bg));

    // the terrain is drawn once into a texture, and again only when something is built or destroyed
    this.terrain = s.add.renderTexture(0, 0, grid.width * TILE, grid.height * TILE).setOrigin(0, 0).setDepth(0);
    this.terrainG = s.make.graphics({}, false);
    this.fogGfx = s.add.graphics().setDepth(3);
    this.makeZoneLabels();
    const lz = grid.lzCenter();
    this.lzLabel = makeText(s, lz.x, lz.y + TILE * 1.9, this.m.map.lz, 10, C.textDim).setOrigin(0.5, 0).setDepth(4);
    if (lz.y > (grid.height - 3) * TILE) this.lzLabel.setY(lz.y - TILE * 1.9).setOrigin(0.5, 1);
    this.world = s.add.graphics().setDepth(5);
    this.unitTexts = this.m.soldiers.map((so) => makeText(s, 0, 0, so.def.code, 8, C.friendly).setOrigin(0.5).setDepth(7));
    this.bubbles = s.add.graphics().setDepth(8);
    this.speechTexts = this.m.soldiers.map(() => makeText(s, 0, 0, '', 9, C.text).setOrigin(0.5).setDepth(9));

    this.overview = new Overview(s);
    this.hud = new Hud(s);
    this.fx = s.add.graphics().setDepth(100).setScrollFactor(0);
    this.drawScanlines();
    s.cameras.main.postFX?.addVignette(0.5, 0.5, 0.95, 0.35);
  }

  minimapContains(sx: number, sy: number) { return this.overview.minimapContains(sx, sy); }
  minimapToWorld(sx: number, sy: number) { return this.overview.minimapToWorld(sx, sy); }

  // ───────────────────────────── static layers ─────────────────────────────

  private makeZoneLabels() {
    const { grid } = this.m;
    for (const [id, tiles] of grid.zones) {
      const cx = tiles.reduce((a, t) => a + t.x, 0) / tiles.length;
      const cy = tiles.reduce((a, t) => a + t.y, 0) / tiles.length;
      // push the label inward from whichever map edge the zone sits on
      let lx = cx * TILE + TILE / 2, ly = cy * TILE + TILE / 2, ox = 0.5, oy = 0.5;
      if (cy < 1) { ly += TILE * 0.9; oy = 0; }
      else if (cy > grid.height - 2) { ly -= TILE * 0.9; oy = 1; }
      else if (cx < 1) { lx += TILE * 0.9; ox = 0; }
      else if (cx > grid.width - 2) { lx -= TILE * 0.9; ox = 1; }
      const text = makeText(this.s, lx, ly, this.m.zoneName(id), 10, C.textFaint).setOrigin(ox, oy).setDepth(4);
      this.zoneLabels.push({ id, text });
    }
  }

  private redrawTerrain() {
    this.structures = drawTerrain(this.terrainG, this.m.grid, this.m.map.floor);
    this.terrain.clear().draw(this.terrainG, 0, 0);
    this.terrainG.clear();
    this.overview.redrawTerrain();
  }

  /** Darken every tile the squad can't see. Drawn as runs along each row, not tile by tile. */
  private drawFog() {
    const g = this.fogGfx;
    g.clear();
    if (!this.m.fog) return;
    const { grid, visible } = this.m;
    g.fillStyle(0x000000, 0.62);
    for (let y = 0; y < grid.height; y++) {
      let x = 0;
      while (x < grid.width) {
        if (visible[y * grid.width + x]) { x++; continue; }
        const start = x;
        while (x < grid.width && !visible[y * grid.width + x]) x++;
        g.fillRect(start * TILE, y * TILE, (x - start) * TILE, TILE);
      }
    }
  }

  private drawScanlines() {
    const g = this.s.add.graphics().setDepth(99).setScrollFactor(0);
    for (let y = 0; y < LAYOUT.height; y += 3) g.fillStyle(0x000000, 0.18).fillRect(0, y, VIEW_W, 1);
  }

  // ───────────────────────────── per frame ─────────────────────────────

  draw() {
    const s = this.s, m = this.m;
    if (m.grid.version !== this.drawnVersion) { this.redrawTerrain(); this.drawnVersion = m.grid.version; }
    if (m.visVersion !== this.drawnVis) { this.drawFog(); this.drawnVis = m.visVersion; }

    const g = this.world;
    g.clear();
    const now = s.time.now / 1000;
    const one = s.selectedSoldier;
    const group = s.selectedSoldiers;

    this.drawZones(g, now);
    this.drawLz(g, now);
    for (const t of this.structures) this.drawDamage(g, t);
    for (const f of m.flares) this.drawFlare(g, f.x, f.y, f.radius, f.life / f.maxLife, now);
    this.drawJobs(g, now);
    this.drawOrdersPreview(g, one, group);
    this.drawDrops(g, now);
    for (const mine of m.mines) this.drawMine(g, mine.x, mine.y, mine.arm <= 0, now);
    for (const gh of m.ghosts) {
      const a = 0.6 * (1 - gh.age / LAST_KNOWN_FADE);
      g.lineStyle(1, C.hostileWarm, a).strokePoints(diamond(gh.x, gh.y, gh.heavy ? 12 : 9), true);
      g.fillStyle(C.hostileWarm, a).fillRect(gh.x - 1, gh.y - 1, 2, 2);
    }
    for (const e of m.enemies) if (m.enemyVisible(e)) this.drawEnemy(g, e, now);
    m.soldiers.forEach((so, i) => this.drawSoldier(g, so, i, now));
    this.drawShots(g);
    this.drawChopperIfAny(g, now);
    if (s.mode === 'skill' && one) this.drawTargeting(g, one);
    if (s.dragBox) {
      const b = s.dragBox;
      const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1), w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
      g.fillStyle(C.accent, 0.08).fillRect(x, y, w, h);
      g.lineStyle(1, C.accent, 0.9).strokeRect(x, y, w, h);
    }
    this.drawSpeech();

    this.overview.draw(now);
    this.hud.draw(now);
    this.drawCrtSweep(now);
  }

  private drawJobs(g: Gfx, now: number) {
    for (const so of this.m.soldiers) {
      if (!so.alive || !so.job) continue;
      const { target, progress, time } = so.job;
      const px = target.x * TILE, py = target.y * TILE;
      corners(g, px + 2, py + 2, TILE - 4, TILE - 4, 6, C.accent, 0.5 + 0.3 * Math.sin(now * 6));
      g.fillStyle(C.textFaint).fillRect(px + 4, py + TILE - 6, TILE - 8, 3);
      g.fillStyle(C.accent).fillRect(px + 4, py + TILE - 6, (TILE - 8) * Math.min(1, progress / time), 3);
    }
  }

  /** Range, routes, the hovered tile's cover, and where a group would stand. */
  private drawOrdersPreview(g: Gfx, one: Soldier | null, group: Soldier[]) {
    const s = this.s, m = this.m;
    if (!m.active) return;
    if (one) dottedCircle(g, one.x, one.y, one.rangePx, C.accent, 0.3);
    for (const so of group) {
      if (!so.path.length) continue;
      g.fillStyle(C.accent, 0.6);
      let prev: Point = so;
      for (const p of so.path) {
        const c = m.grid.center(p);
        for (let k = 0.25; k <= 1; k += 0.25) g.fillRect(prev.x + (c.x - prev.x) * k - 1, prev.y + (c.y - prev.y) * k - 1, 2, 2);
        prev = c;
      }
    }
    for (const so of m.soldiers) {
      if (group.includes(so) || !so.alive || !so.dest || !so.path.length) continue;
      corners(g, so.dest.x * TILE + 4, so.dest.y * TILE + 4, TILE - 8, TILE - 8, 5, C.friendlyDim, 0.8);
    }
    if (s.mode === 'skill' || s.dragBox) return;
    const t = m.grid.tileAt(s.pointer.x, s.pointer.y);
    if (!m.grid.inBounds(t.x, t.y)) return;
    if (s.mode === 'fortify' && one) { this.drawFortifyPreview(g, t); return; }
    const ok = m.grid.isWalkable(t.x, t.y);
    corners(g, t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2, 7, ok ? C.text : C.danger, group.length ? 0.8 : 0.35);
    if (!ok) return;
    this.drawCoverMarkers(g, t, group.length ? 0.9 : 0.5);
    if (group.length > 1) {
      // where each of the group would end up
      const busy = (p: Point) => m.soldiers.some((o) => !group.includes(o) && o.alive && o.dest?.x === p.x && o.dest?.y === p.y);
      for (const spot of m.nearbyFreeTiles(t, group.length, busy)) {
        g.lineStyle(1, C.accent, 0.5).strokeRect(spot.x * TILE + 6.5, spot.y * TILE + 6.5, TILE - 13, TILE - 13);
      }
    }
  }

  private drawShots(g: Gfx) {
    for (const t of this.m.tracers) {
      const a = t.life / t.maxLife;
      g.lineStyle(t.width, t.hostile ? C.hostileHot : C.friendly, t.hostile ? a : a * 0.7).lineBetween(t.x1, t.y1, t.x2, t.y2);
    }
    for (const b of this.m.blasts) {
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
  }

  /** Entry zones: dim diamonds, pulsing amber where the next (or current) wave comes from. */
  private drawZones(g: Gfx, now: number) {
    const m = this.m;
    const active = new Set(!m.active || m.phase === 'extract' ? [] : m.plan.zones);
    for (const [id, tiles] of m.grid.zones) {
      const on = active.has(id);
      const a = on ? 0.55 + 0.45 * Math.sin(now * 4) : 1;
      g.lineStyle(on ? 1.5 : 1, on ? C.accent : C.spawn, a);
      for (const t of tiles) {
        const c = m.grid.center(t);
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
    const m = this.m;
    if (!m.grid.lz.length) return;
    const xs = m.grid.lz.map((p) => p.x), ys = m.grid.lz.map((p) => p.y);
    const x0 = Math.min(...xs) * TILE, y0 = Math.min(...ys) * TILE;
    const w = (Math.max(...xs) + 1) * TILE - x0, h = (Math.max(...ys) + 1) * TILE - y0;
    const live = m.phase === 'extract';
    const urgent = m.chopper === 'landed';
    const a = live ? 0.6 + 0.4 * Math.sin(now * (urgent ? 9 : 5)) : 0.5;
    const color = urgent ? C.danger : live ? C.accent : C.textDim;
    corners(g, x0 - 3, y0 - 3, w + 6, h + 6, 10, color, a);
    if (live) corners(g, x0 - 9, y0 - 9, w + 18, h + 18, 14, color, a * 0.6);
    this.lzLabel.setText(live ? `${m.map.lz}  //  EXFIL` : m.map.lz).setColor(hex(color)).setAlpha(live ? a : 0.8);
  }

  /** The helicopter: flying in, on the pad, then lifting off and flying out of sight. */
  private drawChopperIfAny(g: Gfx, now: number) {
    const m = this.m;
    if (m.phase !== 'extract') return;
    const lz = m.grid.lzCenter();
    const worldW = m.grid.width * TILE;
    const fromX = lz.x > worldW / 2 ? worldW + 120 : -120;
    const away = lz.x > worldW / 2 ? 1 : -1; // leaves the way it came
    const rotor = now * 18;
    if (m.chopper === 'inbound') {
      if (m.chopperEta > 7) return;
      const t = 1 - m.chopperEta / 7;
      const ease = 1 - (1 - t) * (1 - t);
      const x = fromX + (lz.x - fromX) * ease, y = lz.y - 60 * (1 - ease);
      drawChopper(g, x, y, Math.atan2(lz.y - y, lz.x - fromX), rotor, 1 - ease);
    } else if (m.chopper === 'landed') {
      drawChopper(g, lz.x, lz.y, away > 0 ? Math.PI : 0, rotor, 0);
    } else if (m.chopper === 'departing') {
      const t = 1 - m.chopperDepart / EXTRACTION.departTime; // 0 → 1
      const lift = Math.min(1, t * 3);
      const fly = Math.max(0, (t - 0.25) / 0.75);
      const x = lz.x + away * fly * fly * 1500, y = lz.y - 50 * lift - 30 * fly;
      drawChopper(g, x, y, away > 0 ? 0 : Math.PI, rotor * 1.3, lift);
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
    const live = new Set<number>();
    for (const d of this.m.drops) {
      live.add(d.id);
      drawCrateDrop(g, d.x, d.y, d.fall, 0.6 + 0.4 * Math.sin(now * 4));
      let label = this.dropLabels.get(d.id);
      if (!label) {
        label = makeText(this.s, d.x, d.y - 24, UPGRADES[d.kind].name, 9, C.accent).setOrigin(0.5, 1).setDepth(7);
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
    const opener = this.m.soldiers.find((so) => so.alive && so.opening > 0 && this.m.grid.tileAt(so.x, so.y).x === d.tile.x && this.m.grid.tileAt(so.x, so.y).y === d.tile.y);
    if (opener) {
      g.fillStyle(C.textFaint).fillRect(d.x - 12, d.y + 13, 24, 3);
      g.fillStyle(C.accent).fillRect(d.x - 12, d.y + 13, 24 * Math.min(1, opener.opening / AIRDROP.openTime), 3);
    }
  }

  private drawDamage(g: Gfx, t: Point) {
    const damage = 1 - this.m.grid.structureHealth(t);
    if (damage <= 0) return;
    const px = t.x * TILE, py = t.y * TILE;
    g.lineStyle(1, C.hostileHot, 0.3 + damage * 0.6);
    g.lineBetween(px + 9, py + 9, px + 16, py + 17).lineBetween(px + 16, py + 17, px + 24, py + 12);
    if (damage > 0.5) g.lineBetween(px + 16, py + 17, px + 13, py + 25).lineBetween(px + 9, py + 22, px + 16, py + 17);
  }

  private drawFortifyPreview(g: Gfx, t: Point) {
    const opt = this.m.fortifyOption(t, this.s.selectedSoldier);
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
    const sides = this.m.grid.coverAround(t); // E, W, S, N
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
    const m = this.m;
    // seen only from orbit: a satellite track box instead of a crisp thermal picture
    if (m.fog && m.satellite && e.revealed <= 0 && !m.isVisibleAt(e)) {
      g.fillStyle(C.hostileWarm, 0.55).fillCircle(e.x, e.y, r * 0.8);
      corners(g, e.x - r - 5, e.y - r - 5, 2 * r + 10, 2 * r + 10, 4, C.hostileWarm, 0.6 + 0.3 * Math.sin(now * 3));
      return;
    }
    thermalGlow(g, e.x, e.y, r);
    drawPerson(g, e.x, e.y, e.facing, e.def.ranged ? 'rifle' : 'none', thermalStyle(scale, e.hitFlash > 0));

    // hostile track marker: a small diamond above the head (doubled for heavies, crossed for gunmen,
    // underlined for enemies dug in by the landing zone)
    const mx = e.x, my = e.y - 15 * scale;
    const pulse = e.breaching ? 0.5 + 0.5 * Math.sin(now * 14) : 1;
    const color = e.hitFlash > 0 || e.breaching || e.role === 'dugin' ? C.accent : C.hostileWarm;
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
    if (so.dead || so.captured) {
      const captured = so.captured;
      drawPerson(g, so.x, so.y, so.facing + (captured ? 0 : 1.2), 'none',
        { ...SOLDIER_STYLE, body: C.friendlyDim, head: C.friendlyDim, helmet: C.soldierOutline, alpha: captured ? 0.9 : 0.7 });
      if (!captured) g.lineStyle(2, C.danger, 0.8).lineBetween(so.x - 8, so.y - 8, so.x + 8, so.y + 8).lineBetween(so.x + 8, so.y - 8, so.x - 8, so.y + 8);
      else g.lineStyle(1.5, C.danger, 0.6 + 0.4 * Math.sin(now * 4)).strokeCircle(so.x, so.y, 16);
      // squadmates who fell (or were left) side by side take turns below and above, so labels don't run together
      let k = 0;
      for (let j = 0; j < i; j++) {
        const o = this.m.soldiers[j];
        if ((o.dead || o.captured) && Math.abs(o.x - so.x) < 80 && Math.abs(o.y - so.y) < 40) k++;
      }
      label.setVisible(true).setText(`${so.def.name.toUpperCase()} ${captured ? 'CAPTURED' : 'KIA'}`)
        .setPosition(so.x, so.y + [20, -24, 31, -35][k % 4])
        .setColor(hex(C.danger)).setAlpha(0.9).setFontSize(9);
      return;
    }
    const x = so.x + so.lean.x, y = so.y + so.lean.y;
    const selected = this.s.isSelected(i);

    if (selected) corners(g, x - 17, y - 17, 34, 34, 7, C.accent, 1);
    if (so.overdrive > 0) g.lineStyle(1, C.accent, 0.5 + 0.5 * Math.sin(now * 20)).strokeCircle(x, y, 18);
    drawPerson(g, x, y, so.facing, so.def.weapon, so.hurtFlash > 0 ? { ...SOLDIER_STYLE, body: C.danger } : SOLDIER_STYLE);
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

  /** What soldiers are saying, in bubbles over their heads (nudged apart when they'd overlap). */
  private drawSpeech() {
    const b = this.bubbles;
    b.clear();
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    this.m.soldiers.forEach((so, i) => {
      const t = this.speechTexts[i];
      const speech = so.speech;
      if (!speech || so.dead) { t.setVisible(false); return; }
      t.setText(speech.text).setVisible(true);
      const w = t.width + 12, h = t.height + 6;
      // aboard the chopper: speak from the landing zone
      const at = so.extracted ? this.m.grid.lzCenter() : { x: so.x + so.lean.x, y: so.y + so.lean.y };
      const x = at.x;
      let y = at.y - 50;
      const hits = (yy: number) => placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 && Math.abs(p.y - yy) < (p.h + h) / 2);
      while (hits(y)) y -= h + 3;
      placed.push({ x, y, w, h });
      const a = Math.min(1, speech.ttl / 0.5);
      const edge = so.captured || (this.m.chopper === 'departing' && so.alive) ? C.danger : C.friendly;
      b.fillStyle(C.panel, 0.92 * a).fillRoundedRect(x - w / 2, y - h / 2, w, h, 3);
      b.lineStyle(1, edge, 0.7 * a).strokeRoundedRect(x - w / 2, y - h / 2, w, h, 3);
      b.fillStyle(C.panel, 0.92 * a).fillTriangle(x - 4, y + h / 2 - 0.5, x + 4, y + h / 2 - 0.5, x, y + h / 2 + 5);
      t.setPosition(x, y).setAlpha(a).setColor(hex(edge === C.danger ? C.danger : C.text));
    });
  }

  private drawTargeting(g: Gfx, sel: Soldier) {
    const s = this.s;
    const skill = sel.def.skill;
    const p = s.pointer;
    const ok = this.m.skillInRange(sel, p);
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
        const t = this.m.grid.tileAt(p.x, p.y);
        const c = this.m.grid.center(t);
        const good = ok && this.m.grid.isWalkable(t.x, t.y);
        g.lineStyle(1, good ? C.accent : C.danger, 0.6).strokeCircle(c.x, c.y, skill.radius! * TILE);
        corners(g, t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2, 7, good ? C.accent : C.danger, 1);
        this.drawMine(g, c.x, c.y, false, 0);
        break;
      }
      case 'piercing': {
        const end = piercingEnd(this.m, sel, p);
        g.lineStyle(1.5, C.accent, 0.8).lineBetween(sel.x, sel.y, end.x, end.y);
        g.strokeCircle(end.x, end.y, 4);
        break;
      }
      case 'airdrop': {
        const t = this.m.grid.tileAt(p.x, p.y);
        const good = this.m.dropTileOk(t);
        corners(g, t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2, 7, good ? C.accent : C.danger, 1);
        if (good) drawCrateDrop(g, t.x * TILE + TILE / 2, t.y * TILE + TILE / 2, 0, 0.5);
        break;
      }
    }
  }

  private drawCrtSweep(now: number) {
    const f = this.fx;
    f.clear();
    const y = ((now * 90) % (LAYOUT.height + 120)) - 60;
    for (let k = 0; k < 6; k++) f.fillStyle(0xffffff, 0.012).fillRect(0, y + k * 8, VIEW_W, 8);
  }
}
