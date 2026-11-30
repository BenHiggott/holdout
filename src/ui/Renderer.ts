// Draws everything: map, units, effects and the command console HUD.
// Game rules live in GameScene; this file only reads its state, so the look can change freely.

import Phaser from 'phaser';
import { TILE, type Cover, type Point } from '../core/grid';
import type { Soldier, Enemy } from '../core/entities';
import type { GameScene } from '../scenes/GameScene';
import { clock, pad2 } from '../core/format';
import { C, FONT, hex } from './theme';

const MAP_W = 40 * TILE;
const MAP_H = 22 * TILE;
const TOP_H = 28;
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

interface Card { name: Text; status: Text; role: Text; hpLabel: Text; hp: Text; skill: Text; skillVal: Text }

export class Renderer {
  private world: Phaser.GameObjects.Graphics;
  private hud: Phaser.GameObjects.Graphics;
  private fx: Phaser.GameObjects.Graphics;
  private unitTexts: Text[];
  private cards: Card[];
  private status: Text;
  private help: Text;
  private logTexts: Text[];
  private banner: Text;
  private hint: Text;
  private windows: Point[] = [];

  constructor(private s: GameScene) {
    const scene = s;
    scene.cameras.main.setScroll(0, -TOP_H);
    scene.cameras.main.setBackgroundColor(hex(C.bg));

    this.drawStaticMap();
    this.world = scene.add.graphics().setDepth(5);

    this.unitTexts = s.soldiers.map((so) => this.text(0, 0, so.def.code, 10, C.friendly).setOrigin(0.5).setDepth(6));

    this.hud = scene.add.graphics().setDepth(20).setScrollFactor(0);
    this.status = this.text(10, 7, '', 13, C.text).setScrollFactor(0).setDepth(21);
    this.help = this.text(MAP_W - 10, 8, '1-4 SELECT   CLICK MOVE   Q SKILL   SPACE PAUSE   ENTER NEXT WAVE', 11, C.textDim)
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
      };
    });

    this.text(LOG_X + 10, LAYOUT.hudTop + 12, 'COMMS', 10, C.textFaint).setScrollFactor(0).setDepth(21);
    this.logTexts = Array.from({ length: LOG_LINES }, (_, i) =>
      this.text(LOG_X + 10, LAYOUT.hudTop + 26 + i * 15, '', 12, C.text).setScrollFactor(0).setDepth(21));

    this.banner = this.text(MAP_W / 2, 0, '', 18, C.text, { align: 'center', lineSpacing: 6 })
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

  private drawStaticMap() {
    const { grid } = this.s;
    const g = this.s.add.graphics().setDepth(0);
    const isSolid = (x: number, y: number) => ['wall', 'window', 'broken'].includes(grid.get(x, y));

    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const t = grid.get(x, y);
        const px = x * TILE, py = y * TILE;
        if (t === 'ground') {
          g.fillStyle(C.ground).fillRect(px, py, TILE, TILE);
          g.fillStyle(C.groundDot).fillRect(px, py, 2, 2);
        } else if (t === 'floor' || t === 'door') {
          g.fillStyle(C.floor).fillRect(px, py, TILE, TILE);
          g.lineStyle(1, C.floorGrid).strokeRect(px + 0.5, py + 0.5, TILE, TILE);
          if (t === 'door') {
            // door jambs: short blocks on the sides that meet a wall
            g.fillStyle(C.door);
            if (isSolid(x - 1, y)) g.fillRect(px, py + 4, 3, TILE - 8);
            if (isSolid(x + 1, y)) g.fillRect(px + TILE - 3, py + 4, 3, TILE - 8);
            if (isSolid(x, y - 1)) g.fillRect(px + 4, py, TILE - 8, 3);
            if (isSolid(x, y + 1)) g.fillRect(px + 4, py + TILE - 3, TILE - 8, 3);
          }
        } else if (t === 'wall') {
          g.fillStyle(C.wall).fillRect(px, py, TILE, TILE);
          // outline only the faces that meet open space, like a plan drawing
          g.lineStyle(1.5, C.wallEdge);
          if (!isSolid(x - 1, y)) g.lineBetween(px + 0.5, py, px + 0.5, py + TILE);
          if (!isSolid(x + 1, y)) g.lineBetween(px + TILE - 0.5, py, px + TILE - 0.5, py + TILE);
          if (!isSolid(x, y - 1)) g.lineBetween(px, py + 0.5, px + TILE, py + 0.5);
          if (!isSolid(x, y + 1)) g.lineBetween(px, py + TILE - 0.5, px + TILE, py + TILE - 0.5);
        } else if (t === 'crate') {
          const indoors = [grid.get(x - 1, y), grid.get(x + 1, y), grid.get(x, y - 1), grid.get(x, y + 1)].filter((n) => n === 'floor').length >= 2;
          g.fillStyle(indoors ? C.floor : C.ground).fillRect(px, py, TILE, TILE);
          g.fillStyle(C.crate).fillRect(px + 4, py + 4, TILE - 8, TILE - 8);
          g.lineStyle(1, C.crateEdge).strokeRect(px + 4.5, py + 4.5, TILE - 9, TILE - 9);
          for (let k = 0; k < 3; k++) g.lineBetween(px + 5 + k * 8, py + TILE - 5, px + TILE - 5, py + 5 + k * 8);
        } else if (t === 'window') {
          this.windows.push({ x, y });
        }
      }
    }

    // enemy entry points
    for (const sp of grid.spawns) {
      const c = grid.center(sp);
      g.lineStyle(1, C.spawn);
      g.strokePoints([{ x: c.x, y: c.y - 12 }, { x: c.x + 12, y: c.y }, { x: c.x, y: c.y + 12 }, { x: c.x - 12, y: c.y }], true);
    }

    // map grid reference labels
    for (let x = 0; x < grid.width; x++) this.text(x * TILE + TILE / 2, 3, grid.gridRef({ x, y: 0 }).replace(/\d+$/, ''), 9, C.gridLabel).setOrigin(0.5, 0);
    for (let y = 1; y < grid.height; y++) this.text(3, y * TILE + TILE / 2, pad2(y + 1), 9, C.gridLabel).setOrigin(0, 0.5);
  }

  private drawScanlines() {
    const g = this.s.add.graphics().setDepth(99).setScrollFactor(0);
    for (let y = 0; y < LAYOUT.height; y += 3) g.fillStyle(0x000000, 0.18).fillRect(0, y, MAP_W, 1);
  }

  // ───────────────────────────── per frame ─────────────────────────────

  draw() {
    const g = this.world;
    const s = this.s;
    g.clear();
    const sel = s.selectedSoldier;
    const now = s.time.now / 1000;

    for (const w of this.windows) this.drawWindow(g, w);

    // selected soldier: weapon range, path, hovered tile with its cover
    if (sel && s.phase !== 'gameover') {
      dottedCircle(g, sel.x, sel.y, sel.def.range * TILE, C.accent, 0.35);
      if (sel.path.length) {
        g.fillStyle(C.accent, 0.6);
        let prev: Point = sel;
        for (const p of sel.path) {
          const c = s.grid.center(p);
          for (let k = 0.25; k <= 1; k += 0.25) g.fillRect(prev.x + (c.x - prev.x) * k - 1, prev.y + (c.y - prev.y) * k - 1, 2, 2);
          prev = c;
        }
      }
      if (!s.targeting && s.pointer.y >= 0 && s.pointer.y < MAP_H) {
        const t = s.grid.tileAt(s.pointer.x, s.pointer.y);
        const ok = s.grid.isWalkable(t.x, t.y);
        corners(g, t.x * TILE + 1, t.y * TILE + 1, TILE - 2, TILE - 2, 7, ok ? C.text : C.danger, 0.8);
        if (ok) this.drawCoverMarkers(g, t);
      }
    }
    for (const so of s.soldiers) {
      if (so === sel || !so.alive || !so.dest || !so.path.length) continue;
      corners(g, so.dest.x * TILE + 4, so.dest.y * TILE + 4, TILE - 8, TILE - 8, 5, C.friendlyDim, 0.8);
    }

    for (const e of s.enemies) this.drawEnemy(g, e, now);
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
      } else if (b.kind === 'heal') {
        g.lineStyle(2, C.friendly, 1 - k).strokeCircle(b.x, b.y, r);
        g.fillStyle(C.friendly, 1 - k).fillRect(b.x - 6, b.y - 1.5, 12, 3).fillRect(b.x - 1.5, b.y - 6, 3, 12);
      } else {
        g.lineStyle(2, C.accent, 1 - k).strokeCircle(b.x, b.y, r);
      }
    }

    if (s.targeting && sel) this.drawTargeting(g, sel);
    this.drawHud(now);
    this.drawCrtSweep(now);
  }

  private drawWindow(g: Phaser.GameObjects.Graphics, w: Point) {
    const { grid } = this.s;
    const px = w.x * TILE, py = w.y * TILE;
    const solid = (x: number, y: number) => ['wall', 'window', 'broken'].includes(grid.get(x, y));
    const horizontal = solid(w.x - 1, w.y) || solid(w.x + 1, w.y);
    const broken = grid.get(w.x, w.y) === 'broken';

    g.fillStyle(broken ? C.floor : C.wall).fillRect(px, py, TILE, TILE);
    if (horizontal) {
      g.fillStyle(C.wall).fillRect(px, py, 4, TILE).fillRect(px + TILE - 4, py, 4, TILE);
      if (!broken) {
        g.fillStyle(C.bg).fillRect(px + 4, py + 11, TILE - 8, 10);
        g.lineStyle(1, C.glass).lineBetween(px + 4, py + 11.5, px + TILE - 4, py + 11.5).lineBetween(px + 4, py + 20.5, px + TILE - 4, py + 20.5);
      }
    } else {
      g.fillStyle(C.wall).fillRect(px, py, TILE, 4).fillRect(px, py + TILE - 4, TILE, 4);
      if (!broken) {
        g.fillStyle(C.bg).fillRect(px + 11, py + 4, 10, TILE - 8);
        g.lineStyle(1, C.glass).lineBetween(px + 11.5, py + 4, px + 11.5, py + TILE - 4).lineBetween(px + 20.5, py + 4, px + 20.5, py + TILE - 4);
      }
    }
    if (broken) {
      // shattered glass on the sill
      g.fillStyle(C.glass, 0.5);
      for (let k = 0; k < 5; k++) {
        const h = (w.x * 31 + w.y * 17 + k * 13) % 23;
        g.fillRect(px + 6 + h, py + 6 + ((h * 7 + k * 5) % 20), 2, 2);
      }
    } else {
      const damage = 1 - grid.windowHealth(w);
      if (damage > 0) {
        g.lineStyle(1, C.hostileHot, 0.3 + damage * 0.6);
        g.lineBetween(px + 9, py + 9, px + 16, py + 17).lineBetween(px + 16, py + 17, px + 24, py + 12);
        if (damage > 0.5) g.lineBetween(px + 16, py + 17, px + 13, py + 25);
      }
    }
  }

  /** XCOM-style shields on the edges of the hovered tile: solid bar = full cover, broken bar = half. */
  private drawCoverMarkers(g: Phaser.GameObjects.Graphics, t: Point) {
    const px = t.x * TILE, py = t.y * TILE;
    const sides = this.s.grid.coverAround(t); // E, W, S, N
    const edges: [number, number, number, number][] = [
      [px + TILE - 4, py + 6, 3, TILE - 12], [px + 1, py + 6, 3, TILE - 12],
      [px + 6, py + TILE - 4, TILE - 12, 3], [px + 6, py + 1, TILE - 12, 3],
    ];
    sides.forEach((c: Cover, i) => {
      if (c === 'none') return;
      const [x, y, w, h] = edges[i];
      g.fillStyle(C.accent, 0.9);
      if (c === 'full') g.fillRect(x, y, w, h);
      else if (w > h) g.fillRect(x, y, w * 0.4, h).fillRect(x + w * 0.6, y, w * 0.4, h);
      else g.fillRect(x, y, w, h * 0.4).fillRect(x, y + h * 0.6, w, h * 0.4);
    });
  }

  private drawEnemy(g: Phaser.GameObjects.Graphics, e: Enemy, now: number) {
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

  private drawSoldier(g: Phaser.GameObjects.Graphics, so: Soldier, i: number, now: number) {
    const label = this.unitTexts[i];
    if (!so.alive) {
      g.lineStyle(2, C.friendlyDim).lineBetween(so.x - 7, so.y - 7, so.x + 7, so.y + 7).lineBetween(so.x + 7, so.y - 7, so.x - 7, so.y + 7);
      label.setText('KIA').setPosition(so.x, so.y + 14).setColor(hex(C.friendlyDim));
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
    label.setText(so.def.code).setPosition(x, y).setColor(hex(selected ? C.accent : C.friendly));

    // HP strip under the frame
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

  private drawTargeting(g: Phaser.GameObjects.Graphics, sel: Soldier) {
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

    // top status bar
    h.fillStyle(C.panel).fillRect(0, 0, MAP_W, TOP_H);
    h.lineStyle(1, C.panelEdge).lineBetween(0, TOP_H - 0.5, MAP_W, TOP_H - 0.5);
    const parts = ['HOLDOUT', `WAVE ${pad2(s.wave)}`];
    if (s.phase === 'wave') parts.push(`HOSTILES ${s.enemies.length + s.spawnQueue.length}`);
    if (s.phase === 'intermission') parts.push(`NEXT WAVE ${pad2(Math.ceil(s.intermission))}S`);
    parts.push(`KILLS ${s.kills}`, `SCORE ${s.score}`, `T+${clock(s.missionTime)}`);
    if (s.paused) parts.push('PAUSED');
    this.status.setText(parts.join('  //  ')).setColor(hex(s.paused ? C.accent : C.text));

    // bottom console
    h.fillStyle(C.panel).fillRect(0, LAYOUT.hudTop, MAP_W, HUD_H);
    h.lineStyle(1, C.panelEdge).lineBetween(0, LAYOUT.hudTop + 0.5, MAP_W, LAYOUT.hudTop + 0.5);

    s.soldiers.forEach((so, i) => {
      const x = LAYOUT.cardX + i * (LAYOUT.cardW + LAYOUT.cardGap), y = LAYOUT.hudTop + 8;
      const card = this.cards[i];
      const selected = i === s.selected && so.alive;
      h.lineStyle(1, selected ? C.accent : C.panelEdge).strokeRect(x + 0.5, y + 0.5, LAYOUT.cardW, LAYOUT.cardH);
      if (selected) corners(h, x - 2, y - 2, LAYOUT.cardW + 5, LAYOUT.cardH + 5, 8, C.accent, 1);

      card.name.setText(`[${i + 1}] ${so.def.name.toUpperCase()}`).setColor(hex(!so.alive ? C.textFaint : selected ? C.accent : C.text));
      card.role.setText(so.def.role.toUpperCase());
      if (!so.alive) {
        card.status.setText('KIA').setColor(hex(C.danger));
        card.hpLabel.setText(''); card.hp.setText(''); card.skill.setText(''); card.skillVal.setText('');
        return;
      }

      let status = 'STANDBY', statusColor = C.textDim;
      if (so.moving) status = 'MOVING';
      else if (so.threatCover === 'none') { status = 'FLANKED'; statusColor = C.danger; }
      else if (so.threatCover) { status = `${so.threatCover.toUpperCase()} COVER`; statusColor = C.text; }
      else if (so.aim && so.leanTarget) status = 'ENGAGING';
      card.status.setText(status).setColor(hex(statusColor));

      const frac = so.hp / so.def.maxHp;
      card.hpLabel.setText('HP');
      segments(h, x + 32, y + 43, LAYOUT.cardW - 80, 8, 16, frac, frac > 0.35 ? C.friendly : C.danger);
      card.hp.setText(String(Math.ceil(so.hp))).setColor(hex(frac > 0.35 ? C.text : C.danger));

      const ready = so.skillCooldown <= 0;
      card.skill.setText(`Q  ${so.def.skill.name.toUpperCase()}`).setColor(hex(ready ? C.text : C.textDim));
      card.skillVal.setText(ready ? 'READY' : `${pad2(Math.ceil(so.skillCooldown))}S`).setColor(hex(ready ? C.accent : C.textDim));
      segments(h, x + 10, y + 74, LAYOUT.cardW - 20, 3, 24, ready ? 1 : 1 - so.skillCooldown / so.def.skill.cooldown, ready ? C.accent : C.friendlyDim);
    });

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
    let bannerY = TOP_H + 64;
    if (s.phase === 'gameover') {
      const held = Math.max(0, s.wave - 1);
      banner = `SQUAD LOST\n\nHELD ${pad2(held)} WAVE${held === 1 ? '' : 'S'}   ${s.kills} KILLS   SCORE ${s.score}\n\nCLICK OR PRESS R TO REDEPLOY`;
      bannerY = TOP_H + MAP_H / 2;
    } else if (s.paused) {
      banner = 'PAUSED\nISSUE ORDERS, THEN PRESS SPACE TO RESUME';
    } else if (s.phase === 'setup') {
      banner = 'HOLDOUT\nPOSITION YOUR SQUAD, THEN PRESS ENTER TO BEGIN WAVE 01';
    }
    this.banner.setText(banner).setVisible(!!banner).setY(bannerY).setColor(hex(s.phase === 'gameover' ? C.danger : C.text));
    if (banner) {
      const b = this.banner.getBounds();
      h.fillStyle(C.panel, 1).fillRect(b.x - 24, b.y - 14, b.width + 48, b.height + 28);
      h.lineStyle(1, s.phase === 'gameover' ? C.danger : C.accent, 0.9).strokeRect(b.x - 24, b.y - 14, b.width + 48, b.height + 28);
    }

    // hint line (errors, targeting prompt)
    let hint = s.hintTimer > 0 ? s.hint : '';
    if (s.targeting && s.selectedSoldier) hint = `${s.selectedSoldier.def.skill.name.toUpperCase()}: CLICK A TARGET   (RIGHT-CLICK / ESC CANCELS)`;
    this.hint.setText(hint).setVisible(!!hint).setAlpha(s.targeting ? 0.75 + 0.25 * Math.sin(now * 6) : 1);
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

function dottedCircle(g: Phaser.GameObjects.Graphics, x: number, y: number, r: number, color: number, alpha: number) {
  const n = Math.max(24, Math.floor(r / 5));
  g.fillStyle(color, alpha);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    g.fillRect(x + Math.cos(a) * r - 1, y + Math.sin(a) * r - 1, 2, 2);
  }
}

/** Corner brackets around a rectangle, like a targeting reticle. */
function corners(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, len: number, color: number, alpha: number) {
  g.lineStyle(1.5, color, alpha);
  g.lineBetween(x, y, x + len, y).lineBetween(x, y, x, y + len);
  g.lineBetween(x + w, y, x + w - len, y).lineBetween(x + w, y, x + w, y + len);
  g.lineBetween(x, y + h, x + len, y + h).lineBetween(x, y + h, x, y + h - len);
  g.lineBetween(x + w, y + h, x + w - len, y + h).lineBetween(x + w, y + h, x + w, y + h - len);
}

/** A segmented bar, like an old LED gauge. */
function segments(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, n: number, frac: number, color: number) {
  const gap = 2;
  const sw = (w - gap * (n - 1)) / n;
  const lit = Math.ceil(Math.max(0, Math.min(1, frac)) * n);
  for (let i = 0; i < n; i++) {
    g.fillStyle(i < lit ? color : C.textFaint, i < lit ? 1 : 0.6).fillRect(x + i * (sw + gap), y, sw, h);
  }
}
