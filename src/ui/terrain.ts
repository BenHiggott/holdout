// Static terrain drawing: textured walls, floors, ground, furniture, vehicles and the landing pad.
// Everything is procedural (no image files) and deterministic, so a tile always looks the same.

import type Phaser from 'phaser';
import { TILE, type Grid, type Point, type TileType } from '../core/grid';
import type { FloorStyle } from '../data/map';
import { C } from './theme';

type Gfx = Phaser.GameObjects.Graphics;

/** Deterministic pseudo-random 0..1 from integer inputs. */
export function hash(a: number, b: number, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const SOLID = new Set<TileType>(['wall', 'window', 'broken', 'boarded']);

/** Draws the whole map into `g`. Returns the tiles holding destructible structures. */
export function drawTerrain(g: Gfx, grid: Grid, floor: FloorStyle): Point[] {
  g.clear();
  const structures: Point[] = [];
  const wallStyle = floor === 'tile' ? 'brick' : floor === 'wood' ? 'stone' : 'block';
  const under = (x: number, y: number) => (grid.isIndoors(x, y) ? 'floor' : 'ground');

  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const t = grid.get(x, y);
      const px = x * TILE, py = y * TILE;
      if (grid.isDestructible(x, y)) structures.push({ x, y });
      switch (t) {
        case 'ground': drawGround(g, grid, x, y); break;
        case 'water': drawWater(g, grid, x, y); break;
        case 'tree': case 'rock': drawGround(g, grid, x, y); break; // drawn on top below
        case 'floor': drawFloor(g, x, y, floor); break;
        case 'door': drawFloor(g, x, y, floor); drawDoor(g, grid, x, y); break;
        case 'wall': drawWall(g, grid, x, y, wallStyle); break;
        case 'crate':
          under(x, y) === 'floor' ? drawFloor(g, x, y, floor) : drawGround(g, grid, x, y);
          drawCrate(g, px, py);
          break;
        case 'desk': drawFloor(g, x, y, floor); drawDesk(g, x, y); break;
        case 'lowwall': drawGround(g, grid, x, y); drawLowWall(g, x, y); break;
        case 'sandbags':
          under(x, y) === 'floor' ? drawFloor(g, x, y, floor) : drawGround(g, grid, x, y);
          drawSandbags(g, px, py);
          break;
        case 'vehicle':
          under(x, y) === 'floor' ? drawFloor(g, x, y, floor) : drawGround(g, grid, x, y);
          break; // bodies are drawn below, one per vehicle
        case 'window': case 'broken': case 'boarded':
          drawWindow(g, grid, x, y, t, wallStyle);
          break;
      }
    }
  }
  drawShadows(g, grid);
  drawLandingPad(g, grid);
  for (const v of vehicleBlocks(grid)) drawVehicle(g, v);
  // trees and rocks last, so canopies can spill over neighbouring tiles
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    const t = grid.get(x, y);
    if (t === 'tree') drawTree(g, x, y);
    else if (t === 'rock') drawRock(g, x, y);
  }
  return structures;
}

// ───────────────────────────── ground & floors ─────────────────────────────

function drawGround(g: Gfx, grid: Grid, x: number, y: number) {
  const px = x * TILE, py = y * TILE;
  const surface = grid.surface[y]?.[x] ?? 'dirt';
  if (surface === 'road') { drawRoad(g, grid, x, y); return; }
  const grass = surface === 'grass';
  g.fillStyle(grass ? C.grass : C.ground).fillRect(px, py, TILE, TILE);
  if (grass) {
    // tufts of grass
    g.lineStyle(1, C.grassBlade, 0.9);
    for (let k = 0; k < 6; k++) {
      const gx = px + 3 + hash(x, y, k) * 26, gy = py + 4 + hash(y, x, k + 3) * 24;
      g.lineBetween(gx, gy, gx - 1, gy - 3).lineBetween(gx + 2, gy, gx + 3, gy - 3);
    }
  } else {
    // grit and scrub
    for (let k = 0; k < 7; k++) {
      const hx = hash(x, y, k), hy = hash(y, x, k + 9);
      g.fillStyle(k % 3 ? C.groundSpeck : C.groundDot, 0.9).fillRect(px + hx * 30, py + hy * 30, k % 4 ? 1 : 2, k % 4 ? 1 : 2);
    }
  }
  g.fillStyle(C.groundDot, 0.6).fillRect(px, py, 1, 1); // faint survey grid
}

function drawRoad(g: Gfx, grid: Grid, x: number, y: number) {
  const px = x * TILE, py = y * TILE;
  const road = (xx: number, yy: number) => grid.surface[yy]?.[xx] === 'road' || (!grid.inBounds(xx, yy));
  g.fillStyle(C.road).fillRect(px, py, TILE, TILE);
  for (let k = 0; k < 5; k++) g.fillStyle(C.groundSpeck).fillRect(px + hash(x, y, k + 20) * 30, py + hash(y, x, k + 21) * 30, 1, 1);
  // kerbs where the road meets anything else
  g.lineStyle(1.5, C.roadEdge);
  if (!road(x - 1, y)) g.lineBetween(px + 0.5, py, px + 0.5, py + TILE);
  if (!road(x + 1, y)) g.lineBetween(px + TILE - 0.5, py, px + TILE - 0.5, py + TILE);
  if (!road(x, y - 1)) g.lineBetween(px, py + 0.5, px + TILE, py + 0.5);
  if (!road(x, y + 1)) g.lineBetween(px, py + TILE - 0.5, px + TILE, py + TILE - 0.5);
  // faint tyre tracks along the road's direction
  g.lineStyle(1, C.roadTrack, 0.6);
  if (road(x - 1, y) && road(x + 1, y)) g.lineBetween(px, py + 10.5, px + TILE, py + 10.5).lineBetween(px, py + 21.5, px + TILE, py + 21.5);
  else if (road(x, y - 1) && road(x, y + 1)) g.lineBetween(px + 10.5, py, px + 10.5, py + TILE).lineBetween(px + 21.5, py, px + 21.5, py + TILE);
}

function drawWater(g: Gfx, grid: Grid, x: number, y: number) {
  const px = x * TILE, py = y * TILE;
  g.fillStyle(C.water).fillRect(px, py, TILE, TILE);
  g.lineStyle(1, C.waterRipple, 0.9);
  for (let k = 0; k < 3; k++) {
    const rx = px + 4 + hash(x, y, k + 30) * 18, ry = py + 6 + hash(y, x, k + 31) * 20;
    g.lineBetween(rx, ry, rx + 4, ry - 1).lineBetween(rx + 4, ry - 1, rx + 8, ry);
  }
  // muddy bank where the water meets land
  const wet = (xx: number, yy: number) => grid.get(xx, yy) === 'water' || !grid.inBounds(xx, yy);
  g.fillStyle(C.bank);
  if (!wet(x - 1, y)) g.fillRect(px, py, 3, TILE);
  if (!wet(x + 1, y)) g.fillRect(px + TILE - 3, py, 3, TILE);
  if (!wet(x, y - 1)) g.fillRect(px, py, TILE, 3);
  if (!wet(x, y + 1)) g.fillRect(px, py + TILE - 3, TILE, 3);
}

function drawTree(g: Gfx, x: number, y: number) {
  const cx = x * TILE + TILE / 2 + (hash(x, y, 40) - 0.5) * 6, cy = y * TILE + TILE / 2 + (hash(x, y, 41) - 0.5) * 6;
  const r = 13 + hash(x, y, 42) * 5;
  g.fillStyle(0x000000, 0.35).fillCircle(cx + 5, cy + 5, r);
  g.fillStyle(C.treeDark).fillCircle(cx, cy, r);
  // clumps of leaves catching the light from the top left
  for (let k = 0; k < 4; k++) {
    const a = hash(x, y, 43 + k) * Math.PI * 2, d = r * 0.45;
    g.fillStyle(k % 2 ? C.treeLight : C.treeMid).fillCircle(cx + Math.cos(a) * d - 2, cy + Math.sin(a) * d - 2, r * 0.42);
  }
  g.lineStyle(1, C.treeEdge, 0.8).strokeCircle(cx, cy, r);
}

function drawRock(g: Gfx, x: number, y: number) {
  const cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2;
  const pts: { x: number; y: number }[] = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + hash(x, y, 50), r = 10 + hash(x, y, 51 + k) * 5;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  g.fillStyle(0x000000, 0.35).fillPoints(pts.map((p) => ({ x: p.x + 4, y: p.y + 4 })), true);
  g.fillStyle(C.rock).fillPoints(pts, true);
  g.fillStyle(C.rockLight).fillPoints(pts.map((p) => ({ x: cx + (p.x - cx) * 0.55 - 2, y: cy + (p.y - cy) * 0.55 - 2 })), true);
  g.lineStyle(1.25, C.wallEdge, 0.9).strokePoints(pts, true);
}

function drawFloor(g: Gfx, x: number, y: number, style: FloorStyle) {
  const px = x * TILE, py = y * TILE;
  if (style === 'tile') {
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      g.fillStyle((x * 2 + i + y * 2 + j) % 2 ? C.floor : C.floorAlt).fillRect(px + i * 16, py + j * 16, 16, 16);
    }
    g.lineStyle(1, C.floorSeam, 0.8);
    g.lineBetween(px, py + 0.5, px + TILE, py + 0.5).lineBetween(px, py + 16.5, px + TILE, py + 16.5);
    g.lineBetween(px + 0.5, py, px + 0.5, py + TILE).lineBetween(px + 16.5, py, px + 16.5, py + TILE);
  } else if (style === 'wood') {
    for (let k = 0; k < 4; k++) {
      const row = y * 4 + k;
      const shade = hash(row, Math.floor((x + hash(row, 3) * 3) / 3)) < 0.5 ? C.floor : C.floorAlt;
      g.fillStyle(shade).fillRect(px, py + k * 8, TILE, 8);
      g.lineStyle(1, C.floorSeam, 0.9).lineBetween(px, py + k * 8 + 0.5, px + TILE, py + k * 8 + 0.5);
      if (hash(row, x, 5) < 0.3) { // board end
        const jx = px + 4 + hash(row, x, 6) * 24;
        g.lineBetween(jx, py + k * 8, jx, py + k * 8 + 8);
      }
    }
  } else {
    g.fillStyle(C.floor).fillRect(px, py, TILE, TILE);
    for (let k = 0; k < 6; k++) g.fillStyle(C.floorGrid).fillRect(px + hash(x, y, k) * 31, py + hash(y, x, k + 4) * 31, 1, 1);
    g.lineStyle(1, C.floorSeam, 0.7);
    if (x % 4 === 0) g.lineBetween(px + 0.5, py, px + 0.5, py + TILE);
    if (y % 4 === 0) g.lineBetween(px, py + 0.5, px + TILE, py + 0.5);
  }
}

function drawDoor(g: Gfx, grid: Grid, x: number, y: number) {
  const px = x * TILE, py = y * TILE;
  const s = (xx: number, yy: number) => SOLID.has(grid.get(xx, yy));
  g.fillStyle(C.door);
  if (s(x - 1, y)) g.fillRect(px, py + 3, 3, TILE - 6);
  if (s(x + 1, y)) g.fillRect(px + TILE - 3, py + 3, 3, TILE - 6);
  if (s(x, y - 1)) g.fillRect(px + 3, py, TILE - 6, 3);
  if (s(x, y + 1)) g.fillRect(px + 3, py + TILE - 3, TILE - 6, 3);
  // worn threshold
  g.fillStyle(C.floorSeam, 0.5);
  if (s(x - 1, y) || s(x + 1, y)) g.fillRect(px + 3, py + 14, TILE - 6, 4);
  else g.fillRect(px + 14, py + 3, 4, TILE - 6);
}

// ───────────────────────────── walls ─────────────────────────────

function drawWall(g: Gfx, grid: Grid, x: number, y: number, style: 'brick' | 'block' | 'stone') {
  const px = x * TILE, py = y * TILE;
  wallTexture(g, x, y, px, py, TILE, TILE, style);
  wallEdges(g, grid, x, y);
}

function wallTexture(g: Gfx, x: number, y: number, px: number, py: number, w: number, h: number, style: 'brick' | 'block' | 'stone') {
  const shades = [C.wall, C.wallLight, C.wallDark];
  g.fillStyle(C.mortar).fillRect(px, py, w, h);
  if (style === 'brick') {
    // running bond, aligned across the whole map so courses line up between tiles
    for (let k = 0; k < h / 8; k++) {
      const course = (py + k * 8) / 8;
      const offset = course % 2 ? 8 : 0;
      for (let bx = -offset; bx < w; bx += 16) {
        const gx = Math.floor((px + bx) / 16);
        const shade = shades[Math.floor(hash(gx, course, 1) * 3)];
        const x0 = Math.max(px, px + bx + 1), x1 = Math.min(px + w, px + bx + 16);
        if (x1 > x0) g.fillStyle(shade).fillRect(x0, py + k * 8 + 1, x1 - x0, 7);
      }
    }
  } else if (style === 'block') {
    // large cast-concrete blocks with a little surface grit
    for (let j = 0; j < h / 16; j++) for (let i = 0; i < w / 16; i++) {
      const gx = (px + i * 16) / 16, gy = (py + j * 16) / 16;
      g.fillStyle(shades[Math.floor(hash(gx, gy, 2) * 3)]).fillRect(px + i * 16 + 1, py + j * 16 + 1, 15, 15);
      g.fillStyle(C.mortar, 0.6).fillRect(px + i * 16 + 2 + hash(gx, gy, 3) * 11, py + j * 16 + 2 + hash(gx, gy, 4) * 11, 2, 1);
    }
  } else {
    // rough stone: three uneven courses, two or three stones each
    const rows = [11, 10, 11];
    let yy = py;
    rows.forEach((rh, r) => {
      let xx = px;
      const n = 2 + Math.floor(hash(x, y, r) * 2);
      for (let k = 0; k < n; k++) {
        const sw = k === n - 1 ? px + w - xx : Math.floor(w / n + (hash(x, y, r * 7 + k) - 0.5) * 8);
        g.fillStyle(shades[Math.floor(hash(x, y, r * 5 + k + 11) * 3)]).fillRect(xx + 1, yy + 1, sw - 1, rh - 1);
        xx += sw;
      }
      yy += rh;
    });
  }
}

function wallEdges(g: Gfx, grid: Grid, x: number, y: number) {
  const px = x * TILE, py = y * TILE;
  const s = (xx: number, yy: number) => SOLID.has(grid.get(xx, yy));
  g.lineStyle(1.5, C.wallEdge);
  if (!s(x - 1, y)) g.lineBetween(px + 0.5, py, px + 0.5, py + TILE);
  if (!s(x + 1, y)) g.lineBetween(px + TILE - 0.5, py, px + TILE - 0.5, py + TILE);
  if (!s(x, y - 1)) g.lineBetween(px, py + 0.5, px + TILE, py + 0.5);
  if (!s(x, y + 1)) g.lineBetween(px, py + TILE - 0.5, px + TILE, py + TILE - 0.5);
}

function drawWindow(g: Gfx, grid: Grid, x: number, y: number, t: 'window' | 'broken' | 'boarded', wallStyle: 'brick' | 'block' | 'stone') {
  const px = x * TILE, py = y * TILE;
  const s = (xx: number, yy: number) => SOLID.has(grid.get(xx, yy));
  const horizontal = s(x - 1, y) || s(x + 1, y);
  g.fillStyle(t === 'broken' ? C.floor : C.wall).fillRect(px, py, TILE, TILE);
  // jambs in the wall's own texture
  if (horizontal) { wallTexture(g, x, y, px, py, 5, TILE, wallStyle); wallTexture(g, x, y, px + TILE - 5, py, 5, TILE, wallStyle); }
  else { wallTexture(g, x, y, px, py, TILE, 5, wallStyle); wallTexture(g, x, y, px, py + TILE - 5, TILE, 5, wallStyle); }

  if (t === 'window') {
    g.fillStyle(C.bg);
    g.lineStyle(1, C.glass);
    if (horizontal) {
      g.fillRect(px + 5, py + 11, TILE - 10, 10);
      g.lineBetween(px + 5, py + 11.5, px + TILE - 5, py + 11.5).lineBetween(px + 5, py + 20.5, px + TILE - 5, py + 20.5);
      g.lineStyle(1, C.glass, 0.35).lineBetween(px + 9, py + 19, px + 15, py + 13);
    } else {
      g.fillRect(px + 11, py + 5, 10, TILE - 10);
      g.lineBetween(px + 11.5, py + 5, px + 11.5, py + TILE - 5).lineBetween(px + 20.5, py + 5, px + 20.5, py + TILE - 5);
      g.lineStyle(1, C.glass, 0.35).lineBetween(px + 13, py + 15, px + 19, py + 9);
    }
  } else if (t === 'broken') {
    g.fillStyle(C.glass, 0.5);
    for (let k = 0; k < 6; k++) g.fillRect(px + 6 + hash(x, y, k) * 20, py + 6 + hash(y, x, k) * 20, 2, 2);
  } else {
    // boards nailed across the opening
    for (let k = 0; k < 3; k++) {
      const shade = k % 2 ? C.plank : C.sandbag;
      g.fillStyle(shade);
      g.lineStyle(1, C.bg);
      if (horizontal) { g.fillRect(px + 2, py + 6 + k * 7, TILE - 4, 5); g.strokeRect(px + 2.5, py + 6.5 + k * 7, TILE - 5, 5); }
      else { g.fillRect(px + 6 + k * 7, py + 2, 5, TILE - 4); g.strokeRect(px + 6.5 + k * 7, py + 2.5, 5, TILE - 5); }
      g.fillStyle(C.bg);
      if (horizontal) g.fillRect(px + 6, py + 8 + k * 7, 1, 1).fillRect(px + TILE - 7, py + 8 + k * 7, 1, 1);
      else g.fillRect(px + 8 + k * 7, py + 6, 1, 1).fillRect(px + 8 + k * 7, py + TILE - 7, 1, 1);
    }
  }
  wallEdges(g, grid, x, y);
}

/** Soft shadows cast by walls and vehicles onto the tiles south and east of them. */
function drawShadows(g: Gfx, grid: Grid) {
  const casts = (x: number, y: number) => ['wall', 'vehicle', 'boarded'].includes(grid.get(x, y));
  const open = (x: number, y: number) => !casts(x, y) && !SOLID.has(grid.get(x, y));
  g.fillStyle(0x000000, 0.28);
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (!open(x, y)) continue;
    const px = x * TILE, py = y * TILE;
    if (casts(x, y - 1)) g.fillRect(px, py, TILE, 5);
    if (casts(x - 1, y)) g.fillRect(px, py, 4, TILE);
  }
}

// ───────────────────────────── objects ─────────────────────────────

function drawCrate(g: Gfx, px: number, py: number) {
  g.fillStyle(0x000000, 0.3).fillRect(px + 6, py + 6, TILE - 8, TILE - 8);
  g.fillStyle(C.crate).fillRect(px + 4, py + 4, TILE - 8, TILE - 8);
  g.lineStyle(1, C.crateEdge).strokeRect(px + 4.5, py + 4.5, TILE - 9, TILE - 9);
  g.lineStyle(1, C.crateEdge, 0.6);
  g.lineBetween(px + 4, py + 11, px + TILE - 4, py + 11).lineBetween(px + 4, py + 21, px + TILE - 4, py + 21);
  g.lineBetween(px + 5, py + TILE - 5, px + TILE - 5, py + 5);
}

function drawDesk(g: Gfx, x: number, y: number) {
  const px = x * TILE, py = y * TILE;
  g.fillStyle(0x000000, 0.3).fillRect(px + 5, py + 9, TILE - 6, TILE - 14);
  g.fillStyle(C.crate).fillRect(px + 3, py + 7, TILE - 6, TILE - 14);
  g.lineStyle(1, C.crateEdge).strokeRect(px + 3.5, py + 7.5, TILE - 7, TILE - 15);
  // clutter on top: a screen or a stack of papers
  if (hash(x, y, 1) < 0.5) g.fillStyle(C.vehicleDark).fillRect(px + 8 + hash(x, y, 2) * 8, py + 10, 9, 5);
  else g.fillStyle(C.plank).fillRect(px + 7 + hash(x, y, 3) * 10, py + 11, 7, 6);
}

function drawLowWall(g: Gfx, x: number, y: number) {
  const px = x * TILE, py = y * TILE;
  g.fillStyle(0x000000, 0.3).fillRect(px + 4, py + 4, TILE - 4, TILE - 4);
  const shades = [C.lowwall, C.wallDark, C.wall];
  for (let k = 0; k < 4; k++) {
    const sx = px + 2 + (k % 2) * 14, sy = py + 2 + Math.floor(k / 2) * 14;
    g.fillStyle(shades[Math.floor(hash(x, y, k) * 3)]).fillRoundedRect(sx, sy, 13, 13, 3);
  }
  g.lineStyle(1, C.crateEdge, 0.7).strokeRect(px + 1.5, py + 1.5, TILE - 3, TILE - 3);
}

export function drawSandbags(g: Gfx, px: number, py: number) {
  g.fillStyle(0x000000, 0.3).fillEllipse(px + 18, py + 19, 30, 24);
  g.lineStyle(1, C.crateEdge);
  for (const [cx, cy] of [[9, 11], [23, 11], [16, 20], [5, 23], [27, 23]]) {
    g.fillStyle(C.sandbag).fillEllipse(px + cx, py + cy, 14, 9).strokeEllipse(px + cx, py + cy, 14, 9);
    g.fillStyle(C.plank, 0.6).fillEllipse(px + cx - 2, py + cy - 2, 6, 3);
  }
}

// ───────────────────────────── vehicles ─────────────────────────────

interface Block { x: number; y: number; w: number; h: number }

/** Group touching vehicle tiles into rectangles, one per vehicle. */
function vehicleBlocks(grid: Grid): Block[] {
  const seen = new Set<number>();
  const out: Block[] = [];
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (grid.get(x, y) !== 'vehicle' || seen.has(y * grid.width + x)) continue;
    let w = 0; while (grid.get(x + w, y) === 'vehicle') w++;
    let h = 0; while (grid.get(x, y + h) === 'vehicle') h++;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) seen.add((y + j) * grid.width + x + i);
    out.push({ x, y, w, h });
  }
  return out;
}

function drawVehicle(g: Gfx, b: Block) {
  const horizontal = b.w >= b.h;
  const len = Math.max(b.w, b.h), wid = Math.min(b.w, b.h);
  const px = b.x * TILE + 2, py = b.y * TILE + 2, pw = b.w * TILE - 4, ph = b.h * TILE - 4;
  g.fillStyle(0x000000, 0.35).fillRoundedRect(px + 4, py + 4, pw, ph, 5);

  if (len <= 2 && wid === 1) {
    // car: wheels, body, windscreens, roof
    g.fillStyle(C.vehicleDark);
    const wheels = horizontal
      ? [[px + 8, py - 2], [px + pw - 16, py - 2], [px + 8, py + ph - 3], [px + pw - 16, py + ph - 3]]
      : [[px - 2, py + 8], [px + pw - 3, py + 8], [px - 2, py + ph - 16], [px + pw - 3, py + ph - 16]];
    for (const [wx, wy] of wheels) g.fillRect(wx, wy, horizontal ? 8 : 5, horizontal ? 5 : 8);
    g.fillStyle(C.vehicle).fillRoundedRect(px, py + (horizontal ? 3 : 0), pw, ph - (horizontal ? 6 : 0), 7);
    g.lineStyle(1.25, C.wallEdge).strokeRoundedRect(px, py + (horizontal ? 3 : 0), pw, ph - (horizontal ? 6 : 0), 7);
    g.fillStyle(C.vehicleDark);
    if (horizontal) { g.fillRect(px + 14, py + 6, 6, ph - 12); g.fillRect(px + pw - 18, py + 6, 5, ph - 12); g.fillStyle(C.vehicleRoof).fillRect(px + 21, py + 7, pw - 40, ph - 14); }
    else { g.fillRect(px + 6, py + 14, pw - 12, 6); g.fillRect(px + 6, py + ph - 18, pw - 12, 5); g.fillStyle(C.vehicleRoof).fillRect(px + 7, py + 21, pw - 14, ph - 40); }
    return;
  }

  // long vehicles: rail carriages, containers, trucks
  g.fillStyle(C.vehicle).fillRoundedRect(px, py, pw, ph, 4);
  g.lineStyle(1.25, C.wallEdge).strokeRoundedRect(px, py, pw, ph, 4);
  g.lineStyle(1, C.vehicleDark, 0.8);
  const ribs = Math.floor((len * TILE) / 7);
  for (let k = 1; k < ribs; k++) {
    if (horizontal) g.lineBetween(px + k * 7, py + 3, px + k * 7, py + ph - 3);
    else g.lineBetween(px + 3, py + k * 7, px + pw - 3, py + k * 7);
  }
  g.fillStyle(C.vehicleRoof);
  if (horizontal) g.fillRect(px + 4, py + ph / 2 - 3, pw - 8, 6); else g.fillRect(px + pw / 2 - 3, py + 4, 6, ph - 8);
  if (len >= 6) {
    // carriage windows down both sides
    g.fillStyle(C.vehicleDark);
    for (let k = 10; k < len * TILE - 14; k += 18) {
      if (horizontal) { g.fillRect(px + k, py + 2, 9, 4); g.fillRect(px + k, py + ph - 6, 9, 4); }
      else { g.fillRect(px + 2, py + k, 4, 9); g.fillRect(px + pw - 6, py + k, 4, 9); }
    }
  } else if (len === 3) {
    // truck cab at one end
    g.fillStyle(C.vehicleDark);
    if (horizontal) g.fillRect(px + pw - 22, py + 3, 19, ph - 6); else g.fillRect(px + 3, py + ph - 22, pw - 6, 19);
  }
}

// ───────────────────────────── landing zone ─────────────────────────────

function drawLandingPad(g: Gfx, grid: Grid) {
  if (!grid.lz.length) return;
  const xs = grid.lz.map((p) => p.x), ys = grid.lz.map((p) => p.y);
  const x0 = Math.min(...xs) * TILE, y0 = Math.min(...ys) * TILE;
  const w = (Math.max(...xs) + 1) * TILE - x0, h = (Math.max(...ys) + 1) * TILE - y0;
  g.fillStyle(C.lzPad).fillRect(x0 + 2, y0 + 2, w - 4, h - 4);
  g.lineStyle(2, C.lzPaint).strokeRect(x0 + 5, y0 + 5, w - 10, h - 10);
  // a big painted H
  const cx = x0 + w / 2, cy = y0 + h / 2, s = Math.min(w, h) * 0.28;
  g.fillStyle(C.lzPaint);
  g.fillRect(cx - s, cy - s, 5, s * 2).fillRect(cx + s - 5, cy - s, 5, s * 2).fillRect(cx - s, cy - 2.5, s * 2, 5);
}
