// Top-down figures: soldiers, FLIR enemies, the extraction helicopter and supply crates.
// All shapes are built from a facing angle so units turn to where they are moving or aiming.

import type Phaser from 'phaser';
import { C } from './theme';

type Gfx = Phaser.GameObjects.Graphics;
import type { WeaponLook } from '../data/units';

export type Weapon = WeaponLook;

/** Polygon points for an ellipse with semi-axes a (sideways) and b (forwards), rotated to `facing`. */
function ellipse(x: number, y: number, a: number, b: number, facing: number, n = 14) {
  const fx = Math.cos(facing), fy = Math.sin(facing);
  const rx = -fy, ry = fx;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const u = Math.cos(t) * a, v = Math.sin(t) * b;
    pts.push({ x: x + rx * u + fx * v, y: y + ry * u + fy * v });
  }
  return pts;
}

/** Point offset from (x, y): `f` along the facing direction, `r` to the right of it. */
function at(x: number, y: number, facing: number, f: number, r: number) {
  const fx = Math.cos(facing), fy = Math.sin(facing);
  return { x: x + fx * f - fy * r, y: y + fy * f + fx * r };
}

interface PersonStyle {
  scale: number;
  body: number;
  head: number;
  gear: number; // weapon and pack
  outline: number;
  alpha?: number;
  helmet?: number;
  pack?: boolean;
}

/** A person seen from above: shoulders, head, arms and whatever they are carrying. */
export function drawPerson(g: Gfx, x: number, y: number, facing: number, weapon: Weapon, st: PersonStyle) {
  const s = st.scale, a = st.alpha ?? 1;
  if (st.pack) {
    const p = at(x, y, facing, -4.5 * s, 0);
    g.fillStyle(st.gear, a).fillPoints(ellipse(p.x, p.y, 5 * s, 3 * s, facing, 8), true);
  }
  // arms reach forward to the weapon (or out in front, unarmed)
  const handL = weapon === 'none' ? at(x, y, facing, 9 * s, -4 * s) : at(x, y, facing, 8 * s, -1 * s);
  const handR = weapon === 'none' ? at(x, y, facing, 9 * s, 4 * s) : at(x, y, facing, 4 * s, 3 * s);
  const shL = at(x, y, facing, 0.5 * s, -6.5 * s), shR = at(x, y, facing, 0.5 * s, 6.5 * s);
  g.lineStyle(3.2 * s, st.outline, a).lineBetween(shL.x, shL.y, handL.x, handL.y).lineBetween(shR.x, shR.y, handR.x, handR.y);
  g.lineStyle(2.2 * s, st.body, a).lineBetween(shL.x, shL.y, handL.x, handL.y).lineBetween(shR.x, shR.y, handR.x, handR.y);

  // weapon
  const len = { rifle: 15, sniper: 20, lmg: 16, shotgun: 13, pistol: 9, none: 0 }[weapon] * s;
  if (len) {
    const w0 = at(x, y, facing, 2 * s, 1.5 * s), w1 = at(x, y, facing, len, 1.5 * s);
    const wt = (weapon === 'lmg' ? 3.4 : 2.2) * s;
    g.lineStyle(wt + 2, st.outline, a).lineBetween(w0.x, w0.y, w1.x, w1.y); // outline so it reads on any floor
    g.lineStyle(wt, st.gear, a).lineBetween(w0.x, w0.y, w1.x, w1.y);
  }

  // shoulders and head
  const torso = ellipse(x, y, 8.5 * s, 4.4 * s, facing);
  g.fillStyle(st.body, a).fillPoints(torso, true);
  g.lineStyle(1.5, st.outline, a).strokePoints(torso, true);
  const hp = at(x, y, facing, 1 * s, 0);
  g.fillStyle(st.helmet ?? st.head, a).fillCircle(hp.x, hp.y, 3.6 * s);
  if (st.helmet !== undefined) g.fillStyle(st.head, a).fillCircle(hp.x + Math.cos(facing) * 1.4 * s, hp.y + Math.sin(facing) * 1.4 * s, 1.5 * s);
  g.lineStyle(1.25, st.outline, a).strokeCircle(hp.x, hp.y, 3.6 * s);
}

export const SOLDIER_STYLE: PersonStyle = {
  scale: 1.35, body: C.soldierBody, head: C.friendly, helmet: C.soldierHelmet, gear: C.soldierGear, outline: C.soldierOutline, pack: true,
};

/** White-hot thermal style: bodies glow, cold metal (weapons) reads dark. */
export function thermalStyle(scale: number, flash: boolean): PersonStyle {
  return { scale, body: flash ? C.accent : 0xe9ecee, head: C.hostileHot, gear: C.coldMetal, outline: 0x9aa2a8 };
}

export function thermalGlow(g: Gfx, x: number, y: number, r: number) {
  g.fillStyle(C.hostileHot, 0.045).fillCircle(x, y, r * 2.6);
  g.fillStyle(C.hostileHot, 0.08).fillCircle(x, y, r * 1.7);
}

// ───────────────────────────── helicopter ─────────────────────────────

export function drawChopper(g: Gfx, x: number, y: number, facing: number, rotor: number, height: number) {
  // shadow on the ground, offset by altitude
  const sh = 6 + height * 30;
  g.fillStyle(0x000000, 0.35).fillPoints(ellipse(x + sh, y + sh, 9, 18, facing), true);

  const body = ellipse(x, y, 9, 18, facing);
  const tail0 = at(x, y, facing, -14, 0), tail1 = at(x, y, facing, -40, 0);
  g.lineStyle(4, C.vehicleDark).lineBetween(tail0.x, tail0.y, tail1.x, tail1.y);
  g.lineStyle(2.5, C.vehicleRoof).lineBetween(tail0.x, tail0.y, tail1.x, tail1.y);
  const fin0 = at(x, y, facing, -40, -6), fin1 = at(x, y, facing, -40, 6);
  g.lineStyle(2, C.vehicleRoof).lineBetween(fin0.x, fin0.y, fin1.x, fin1.y);
  g.fillStyle(C.vehicle).fillPoints(body, true);
  g.lineStyle(1.5, C.wallEdge).strokePoints(body, true);
  const nose = at(x, y, facing, 10, 0);
  g.fillStyle(C.vehicleDark).fillPoints(ellipse(nose.x, nose.y, 6, 5, facing, 10), true);
  // hot engine block (it's a thermal display)
  const eng = at(x, y, facing, -6, 0);
  g.fillStyle(C.hostileHot, 0.7).fillCircle(eng.x, eng.y, 3);

  // rotor: a faint disc and four blades
  g.fillStyle(C.friendly, 0.05).fillCircle(x, y, 34);
  g.lineStyle(2, C.friendly, 0.55);
  for (let k = 0; k < 4; k++) {
    const a = rotor + (k * Math.PI) / 2;
    g.lineBetween(x, y, x + Math.cos(a) * 34, y + Math.sin(a) * 34);
  }
  const tr = at(x, y, facing, -40, 0);
  g.lineStyle(1.5, C.friendly, 0.5).lineBetween(tr.x + Math.cos(rotor * 2) * 7, tr.y + Math.sin(rotor * 2) * 7, tr.x - Math.cos(rotor * 2) * 7, tr.y - Math.sin(rotor * 2) * 7);
}

// ───────────────────────────── supply crate ─────────────────────────────

export function drawCrateDrop(g: Gfx, x: number, y: number, fall: number, pulse: number) {
  if (fall > 0) {
    // shadow grows as it descends, canopy above it
    const h = fall * 36;
    g.fillStyle(0x000000, 0.4 - Math.min(0.3, fall * 0.08)).fillEllipse(x + 3, y + 3, 20 - fall * 2, 12 - fall);
    const cy = y - h;
    g.fillStyle(C.friendly, 0.85).slice(x, cy - 14, 15, Math.PI, 0, false).fillPath();
    g.lineStyle(1, C.friendly, 0.7).lineBetween(x - 14, cy - 14, x - 5, cy - 2).lineBetween(x + 14, cy - 14, x + 5, cy - 2);
    g.fillStyle(C.plank).fillRect(x - 6, cy - 3, 12, 10);
    return;
  }
  g.fillStyle(0x000000, 0.4).fillRect(x - 8, y - 6, 18, 16);
  g.fillStyle(C.plank).fillRect(x - 10, y - 9, 20, 18);
  g.lineStyle(1.25, C.accent, pulse).strokeRect(x - 10.5, y - 9.5, 21, 19);
  g.lineStyle(2, C.vehicleDark).lineBetween(x - 10, y, x + 10, y).lineBetween(x, y - 9, x, y + 9);
}
