// Small drawing helpers shared by the renderer, the HUD and the overview.

import type Phaser from 'phaser';
import { C, FONT, hex } from './theme';

export type Gfx = Phaser.GameObjects.Graphics;
export type Text = Phaser.GameObjects.Text;

export function makeText(scene: Phaser.Scene, x: number, y: number, str: string, size: number, color: number,
  extra: Phaser.Types.GameObjects.Text.TextStyle = {}): Text {
  return scene.add.text(x, y, str, { fontFamily: FONT, fontSize: `${size}px`, color: hex(color), resolution: 2, ...extra });
}

export function diamond(x: number, y: number, d: number) {
  return [{ x, y: y - d }, { x: x + d, y }, { x, y: y + d }, { x: x - d, y }];
}

export function dottedCircle(g: Gfx, x: number, y: number, r: number, color: number, alpha: number) {
  const n = Math.max(24, Math.floor(r / 5));
  g.fillStyle(color, alpha);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    g.fillRect(x + Math.cos(a) * r - 1, y + Math.sin(a) * r - 1, 2, 2);
  }
}

/** Corner brackets around a rectangle, like a targeting reticle. */
export function corners(g: Gfx, x: number, y: number, w: number, h: number, len: number, color: number, alpha: number) {
  g.lineStyle(1.5, color, alpha);
  g.lineBetween(x, y, x + len, y).lineBetween(x, y, x, y + len);
  g.lineBetween(x + w, y, x + w - len, y).lineBetween(x + w, y, x + w, y + len);
  g.lineBetween(x, y + h, x + len, y + h).lineBetween(x, y + h, x, y + h - len);
  g.lineBetween(x + w, y + h, x + w - len, y + h).lineBetween(x + w, y + h, x + w, y + h - len);
}

/** A segmented bar, like an old LED gauge. */
export function segments(g: Gfx, x: number, y: number, w: number, h: number, n: number, frac: number, color: number) {
  const gap = 2;
  const sw = (w - gap * (n - 1)) / n;
  const lit = Math.ceil(Math.max(0, Math.min(1, frac)) * n);
  for (let i = 0; i < n; i++) {
    g.fillStyle(i < lit ? color : C.textFaint, i < lit ? 1 : 0.6).fillRect(x + i * (sw + gap), y, sw, h);
  }
}
