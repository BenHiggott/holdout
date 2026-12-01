// The level as a grid of tiles: what each tile is, line of sight, cover, destructible structures and pathfinding.

import type { MapDef } from '../data/map';
import { STRUCTURES, type StructureKind } from '../data/units';

export const TILE = 32;

export type TileType =
  | 'ground' | 'floor' | 'door'
  | 'wall' | 'vehicle'
  | 'window' | 'broken' | 'boarded'
  | 'crate' | 'desk' | 'sandbags' | 'lowwall'
  | 'tree' | 'rock' | 'water';
/** How open ground looks (it all plays the same). */
export type Surface = 'dirt' | 'grass' | 'road';
export type Cover = 'full' | 'half' | 'none';
/** Soldiers can't pass intact obstacles; enemies can, by smashing them first. */
export type MoveMode = 'soldier' | 'enemy';

export interface Point { x: number; y: number }

const CHAR_TO_TILE: Record<string, TileType> = {
  '.': 'ground', '_': 'floor', '#': 'wall', 'W': 'window', 'D': 'door',
  'C': 'crate', 'T': 'desk', 'B': 'sandbags', 'L': 'lowwall', 'V': 'vehicle',
  'P': 'floor', 'X': 'ground', '1': 'ground', '2': 'ground', '3': 'ground', '4': 'ground',
  ',': 'ground', '=': 'ground', 'Y': 'tree', 'R': 'rock', '~': 'water',
};
const CHAR_TO_SURFACE: Record<string, Surface> = { ',': 'grass', '=': 'road' };

const WALKABLE = new Set<TileType>(['ground', 'floor', 'door', 'broken']);
const BLOCKS_SIGHT = new Set<TileType>(['wall', 'vehicle', 'boarded', 'tree', 'rock']);
const FULL_COVER = new Set<TileType>(['wall', 'vehicle', 'boarded', 'tree', 'rock']);
const HALF_COVER = new Set<TileType>(['window', 'broken', 'crate', 'desk', 'sandbags', 'lowwall']);

export const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
const DX = DIRS.map((d) => d[0]), DY = DIRS.map((d) => d[1]), STEP = DIRS.map((d) => d[2]);

/** Everything pathfinding needs to know about each tile, as flat arrays indexed y * width + x. */
interface MoveTables {
  version: number;
  walk: Record<MoveMode, Uint8Array>;
  /** Broken windows and intact structures: no stepping into or out of these diagonally. */
  awkward: Uint8Array;
  /** Extra cost of stepping into the tile (see enterCost). */
  extra: Float32Array;
}

/** Binary min-heap of (tile index, cost) pairs for Dijkstra. */
class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() { return this.ids.length; }

  push(id: number, key: number) {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id); keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p]; keys[i] = keys[p];
      i = p;
    }
    ids[i] = id; keys[i] = key;
  }

  /** Key of the entry pop() will return next. */
  peekKey() { return this.keys[0]; }

  /** Remove and return the id with the smallest key. */
  pop(): number {
    const { ids, keys } = this;
    const top = ids[0];
    const lastId = ids.pop()!, lastKey = keys.pop()!;
    const n = ids.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = lastKey;
        if (l < n && keys[l] < mk) { m = l; mk = keys[l]; }
        if (r < n && keys[r] < mk) { m = r; }
        if (m === i) break;
        ids[i] = ids[m]; keys[i] = keys[m];
        i = m;
      }
      ids[i] = lastId; keys[i] = lastKey;
    }
    return top;
  }
}

export class Grid {
  readonly width: number;
  readonly height: number;
  readonly tiles: TileType[][];
  /** How each open-ground tile looks: dirt, grass or road. */
  readonly surface: Surface[][];
  /** What a tile turns back into when sandbags on it are destroyed (floor indoors, ground outside). */
  private readonly underlay: TileType[][];
  readonly zones = new Map<string, Point[]>();
  readonly starts: Point[] = [];
  /** Extraction landing zone tiles (X). */
  readonly lz: Point[] = [];
  /** Remaining health of every destructible structure (window, boarded window, sandbags), keyed by tile index. */
  private readonly hp = new Map<number, number>();
  /** Bumped whenever a tile changes, so the renderer knows to redraw and pathfinding rebuilds its tables. */
  version = 0;
  private moveCache: MoveTables | null = null;

  constructor(map: MapDef) {
    const rows = map.rows;
    this.height = rows.length;
    this.width = rows[0].length;
    this.tiles = rows.map((row, y) => {
      if (row.length !== this.width) throw new Error(`${map.name}: row ${y} is ${row.length} wide, expected ${this.width}`);
      return [...row].map((ch, x) => {
        const t = CHAR_TO_TILE[ch];
        if (!t) throw new Error(`${map.name}: unknown map character '${ch}' at ${x},${y}`);
        if (ch >= '1' && ch <= '4') {
          if (!this.zones.has(ch)) this.zones.set(ch, []);
          this.zones.get(ch)!.push({ x, y });
        }
        if (ch === 'P') this.starts.push({ x, y });
        if (ch === 'X') this.lz.push({ x, y });
        return t;
      });
    });
    this.underlay = this.tiles.map((row, y) => row.map((t, x) => (t === 'floor' || t === 'door' ? 'floor' : this.looksIndoors(x, y) ? 'floor' : 'ground')));
    this.surface = rows.map((row) => [...row].map((ch) => CHAR_TO_SURFACE[ch] ?? 'dirt'));
    // entry zones and the landing zone take on the look of the ground around them (e.g. a road)
    for (const p of [...this.lz, ...[...this.zones.values()].flat()]) {
      const around = ORTHO.map(([ox, oy]) => this.surface[p.y + oy]?.[p.x + ox]).filter((v) => v && v !== 'dirt');
      if (around.length >= 2) this.surface[p.y][p.x] = around[0]!;
    }
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const t = this.tiles[y][x];
        if (t in STRUCTURES) this.hp.set(y * this.width + x, STRUCTURES[t as StructureKind].hp);
      }
    }
  }

  private looksIndoors(x: number, y: number) {
    let floor = 0, ground = 0;
    for (const [ox, oy] of ORTHO) {
      const ch = this.get(x + ox, y + oy);
      if (ch === 'floor' || ch === 'door') floor++;
      if (ch === 'ground') ground++;
    }
    return floor > ground;
  }

  inBounds(x: number, y: number) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  get(x: number, y: number): TileType { return this.inBounds(x, y) ? this.tiles[y][x] : 'wall'; }
  isIndoors(x: number, y: number) { return this.inBounds(x, y) && this.underlay[y][x] === 'floor'; }
  isLz(x: number, y: number) { return this.lz.some((p) => p.x === x && p.y === y); }
  /** Pixel centre of the landing zone. */
  lzCenter(): Point {
    const n = this.lz.length || 1;
    return { x: (this.lz.reduce((a, p) => a + p.x, 0) / n + 0.5) * TILE, y: (this.lz.reduce((a, p) => a + p.y, 0) / n + 0.5) * TILE };
  }

  /** Can a unit walk through this tile? Enemies may also path through destructible structures (they smash them). */
  isWalkable(x: number, y: number, mode: MoveMode = 'soldier') {
    const t = this.get(x, y);
    if (WALKABLE.has(t)) return true;
    return mode === 'enemy' && this.isDestructible(x, y);
  }

  isDestructible(x: number, y: number) { return this.inBounds(x, y) && this.hp.has(y * this.width + x); }
  blocksSight(x: number, y: number) { return BLOCKS_SIGHT.has(this.get(x, y)); }

  coverOf(x: number, y: number): Cover {
    const t = this.get(x, y);
    if (FULL_COVER.has(t)) return 'full';
    if (HALF_COVER.has(t)) return 'half';
    return 'none';
  }

  /** Tile coordinate containing a pixel position. */
  tileAt(px: number, py: number): Point { return { x: Math.floor(px / TILE), y: Math.floor(py / TILE) }; }
  /** Pixel centre of a tile. */
  center(t: Point): Point { return { x: t.x * TILE + TILE / 2, y: t.y * TILE + TILE / 2 }; }

  /** Map grid reference for a tile, e.g. "M04". Columns A..Z then AA, AB... */
  gridRef(t: Point): string {
    return Grid.columnName(t.x) + String(t.y + 1).padStart(2, '0');
  }

  /** Spreadsheet-style column letters: A..Z, AA..AZ, BA... */
  static columnName(x: number): string {
    let s = '';
    for (let n = x; n >= 0; n = Math.floor(n / 26) - 1) s = String.fromCharCode(65 + (n % 26)) + s;
    return s;
  }

  // ───────────────────────────── structures ─────────────────────────────

  /** Damage a destructible structure. Returns what it was if this blow destroyed it, otherwise null. */
  damageStructure(t: Point, amount: number): StructureKind | null {
    const key = t.y * this.width + t.x;
    const hp = this.hp.get(key);
    if (hp === undefined) return null;
    if (hp - amount > 0) { this.hp.set(key, hp - amount); return null; }
    const was = this.tiles[t.y][t.x] as StructureKind;
    this.hp.delete(key);
    this.tiles[t.y][t.x] = was === 'sandbags' ? this.underlay[t.y][t.x] : 'broken';
    this.version++;
    return was;
  }

  /** 0..1 health of a structure (1 if it isn't one). */
  structureHealth(t: Point): number {
    const kind = this.get(t.x, t.y);
    const hp = this.hp.get(t.y * this.width + t.x);
    if (hp === undefined || !(kind in STRUCTURES)) return 1;
    return hp / STRUCTURES[kind as StructureKind].hp;
  }

  /** Place a player-built structure (sandbags on open ground/floor, or boards over a window). */
  build(t: Point, kind: 'sandbags' | 'boarded') {
    this.tiles[t.y][t.x] = kind;
    this.hp.set(t.y * this.width + t.x, STRUCTURES[kind].hp);
    this.version++;
  }

  // ───────────────────────────── sight & cover ─────────────────────────────

  /** First pixel point where the line a→b enters a sight-blocking tile, or null if the line is clear. */
  firstBlockedPoint(a: Point, b: Point): Point | null {
    // Walk every tile the line passes through (Amanatides & Woo grid traversal).
    let tx = Math.floor(a.x / TILE), ty = Math.floor(a.y / TILE);
    const ex = Math.floor(b.x / TILE), ey = Math.floor(b.y / TILE);
    const dx = b.x - a.x, dy = b.y - a.y;
    const stepX = Math.sign(dx), stepY = Math.sign(dy);
    const tDeltaX = stepX ? Math.abs(TILE / dx) : Infinity;
    const tDeltaY = stepY ? Math.abs(TILE / dy) : Infinity;
    let tMaxX = stepX > 0 ? ((tx + 1) * TILE - a.x) / dx : stepX < 0 ? (tx * TILE - a.x) / dx : Infinity;
    let tMaxY = stepY > 0 ? ((ty + 1) * TILE - a.y) / dy : stepY < 0 ? (ty * TILE - a.y) / dy : Infinity;
    let t = 0;
    for (let guard = 0; guard < 400; guard++) {
      if (tx === ex && ty === ey) return null;
      if (tMaxX < tMaxY) { t = tMaxX; tMaxX += tDeltaX; tx += stepX; }
      else { t = tMaxY; tMaxY += tDeltaY; ty += stepY; }
      if (t > 1) return null;
      if (tx === ex && ty === ey) return null; // the target's own tile never blocks
      if (this.blocksSight(tx, ty)) return { x: a.x + dx * t, y: a.y + dy * t };
    }
    return null;
  }

  hasLineOfSight(a: Point, b: Point): boolean { return this.firstBlockedPoint(a, b) === null; }

  /**
   * Points a unit standing at `p` can shoot from: its own position, plus just over half a tile out
   * to each open side. This is "leaning out" of cover: a soldier tucked into a doorway can fire down
   * a corridor while the doorframe still protects them.
   */
  leanPoints(p: Point): Point[] {
    const t = this.tileAt(p.x, p.y);
    const pts = [p];
    for (const [ox, oy] of ORTHO) {
      if (this.isWalkable(t.x + ox, t.y + oy)) pts.push({ x: p.x + ox * TILE * 0.6, y: p.y + oy * TILE * 0.6 });
    }
    return pts;
  }

  /**
   * Can a unit at `shooter` (who may lean out) see a target at `target`?
   * Returns the point the shot is fired from, or null if there is no line of fire.
   */
  lineOfFire(shooter: Point, target: Point): Point | null {
    for (const p of this.leanPoints(shooter)) if (this.hasLineOfSight(p, target)) return p;
    return null;
  }

  /**
   * How well is a unit at `at` protected from an attacker at `from`?
   * Only obstacles directly beside the unit (not diagonal) count, and only on the side the
   * attacker is shooting from (within 60 degrees of straight on).
   */
  coverFrom(at: Point, from: Point): Cover {
    const t = this.tileAt(at.x, at.y);
    const ax = from.x - at.x, ay = from.y - at.y;
    const len = Math.hypot(ax, ay) || 1;
    let best: Cover = 'none';
    for (const [ox, oy] of ORTHO) {
      const c = this.coverOf(t.x + ox, t.y + oy);
      if (c === 'none' || (ox * ax + oy * ay) / len < 0.5) continue;
      if (c === 'full') return 'full';
      best = 'half';
    }
    return best;
  }

  /** Cover on each of the four sides of a tile, for drawing shield markers (order: E, W, S, N). */
  coverAround(t: Point): Cover[] {
    return ORTHO.map(([ox, oy]) => this.coverOf(t.x + ox, t.y + oy));
  }

  // ───────────────────────────── pathfinding ─────────────────────────────

  /** Extra cost of stepping into a tile, so enemies prefer doors but will smash through if it's much quicker. */
  private enterCost(x: number, y: number): number {
    const t = this.get(x, y);
    if (t in STRUCTURES && this.isDestructible(x, y)) return STRUCTURES[t as StructureKind].breachCost;
    if (t === 'broken') return 1;
    return 0;
  }

  /** Walkability and step costs for every tile, rebuilt only when the map changes. */
  private moveTables(): MoveTables {
    if (this.moveCache?.version === this.version) return this.moveCache;
    const W = this.width, n = W * this.height;
    const soldier = new Uint8Array(n), enemy = new Uint8Array(n), awkward = new Uint8Array(n), extra = new Float32Array(n);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        soldier[i] = this.isWalkable(x, y, 'soldier') ? 1 : 0;
        enemy[i] = this.isWalkable(x, y, 'enemy') ? 1 : 0;
        awkward[i] = this.get(x, y) === 'broken' || this.isDestructible(x, y) ? 1 : 0;
        extra[i] = this.enterCost(x, y);
      }
    }
    return (this.moveCache = { version: this.version, walk: { soldier, enemy }, awkward, extra });
  }

  private canStep(walk: Uint8Array, awkward: Uint8Array, cx: number, cy: number, ox: number, oy: number) {
    const W = this.width, nx = cx + ox, ny = cy + oy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= this.height || !walk[ny * W + nx]) return false;
    // Diagonal: no cutting corners, and no climbing through windows or barricades at an angle.
    if (ox && oy && (!walk[cy * W + nx] || !walk[ny * W + cx] || awkward[ny * W + nx] || awkward[cy * W + cx])) return false;
    return true;
  }

  /**
   * Cost to travel from every tile to the nearest source tile.
   * Enemies walk "downhill" on this to reach the squad; soldiers use it to walk to an ordered tile.
   * With `stopAt` (a tile index) it stops once that tile's cost is final: every tile cheaper than it
   * is final too, so walking downhill from it gives exactly the path a full field would.
   */
  distanceField(sources: Point[], mode: MoveMode, stopAt = -1): Float32Array {
    const W = this.width, H = this.height;
    const { walk: walks, awkward, extra } = this.moveTables();
    const walk = walks[mode];
    const dist = new Float32Array(W * H).fill(Infinity);
    const open = new MinHeap();
    for (const s of sources) {
      if (!this.inBounds(s.x, s.y)) continue;
      dist[s.y * W + s.x] = 0;
      open.push(s.y * W + s.x, 0);
    }
    while (open.size) {
      const d = open.peekKey();
      const cur = open.pop();
      // stale entry: a shorter route was already found (dist is float32, so allow for rounding)
      if (d > dist[cur] + 1e-3) continue;
      if (cur === stopAt) break;
      const cx = cur % W, cy = (cur / W) | 0;
      // A unit on the neighbour tile would step *into* cur, so cur's entry cost applies.
      const enter = extra[cur];
      for (let k = 0; k < 8; k++) {
        if (!this.canStep(walk, awkward, cx, cy, DX[k], DY[k])) continue;
        const ni = (cy + DY[k]) * W + cx + DX[k];
        const nd = d + STEP[k] + enter;
        if (nd < dist[ni]) { dist[ni] = nd; open.push(ni, nd); }
      }
    }
    return dist;
  }

  /** The neighbouring tile that is closest to the field's source (one step downhill). */
  nextStep(field: Float32Array, from: Point, mode: MoveMode): Point | null {
    const W = this.width;
    const { walk, awkward } = this.moveTables();
    let best: Point | null = null;
    let bestD = field[from.y * W + from.x];
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        if (!this.canStep(walk[mode], awkward, from.x, from.y, ox, oy)) continue;
        const d = field[(from.y + oy) * W + from.x + ox];
        if (d < bestD) { bestD = d; best = { x: from.x + ox, y: from.y + oy }; }
      }
    }
    return best;
  }

  /** Full tile path from `from` to `to` (excluding `from`), or null if unreachable. */
  findPath(from: Point, to: Point, mode: MoveMode = 'soldier'): Point[] | null {
    if (!this.isWalkable(to.x, to.y, mode) || !this.inBounds(from.x, from.y)) return null;
    const field = this.distanceField([to], mode, from.y * this.width + from.x);
    if (field[from.y * this.width + from.x] === Infinity) return null;
    const path: Point[] = [];
    let cur = from;
    while (cur.x !== to.x || cur.y !== to.y) {
      const n = this.nextStep(field, cur, mode);
      if (!n) break;
      path.push(n);
      cur = n;
    }
    return path;
  }
}
