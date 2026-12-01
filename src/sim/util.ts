// Small geometry helpers shared by the simulation.

import type { Grid, Point } from '../core/grid';

export function dist(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.y - b.y); }

/** Move `p` towards `goal` by up to `step` pixels. Returns true on arrival. */
export function moveTowards(p: Point, goal: Point, step: number): boolean {
  const dx = goal.x - p.x, dy = goal.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d <= step) { p.x = goal.x; p.y = goal.y; return true; }
  p.x += (dx / d) * step;
  p.y += (dy / d) * step;
  return false;
}

/** Shift a unit, but never into a tile it can't stand on. */
export function nudge(grid: Grid, p: Point, dx: number, dy: number) {
  const t = grid.tileAt(p.x + dx, p.y + dy);
  if (grid.isWalkable(t.x, t.y)) { p.x += dx; p.y += dy; }
}

export function distToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Rotate angle `a` towards `b` by at most `step` radians. */
export function turnTowards(a: number, b: number, step: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d) <= step ? b : a + Math.sign(d) * step;
}

export function compass(angle: number) {
  const names = ['EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST', 'NORTH', 'NORTH-EAST'];
  return names[(Math.round(angle / (Math.PI / 4)) + 8) % 8];
}

export function sameTile(grid: Grid, a: Point, t: Point) {
  const at = grid.tileAt(a.x, a.y);
  return at.x === t.x && at.y === t.y;
}
