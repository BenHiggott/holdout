// The level as a grid of tiles: what each tile is, line of sight, cover and pathfinding.

export const TILE = 32;

export type TileType = 'ground' | 'floor' | 'wall' | 'window' | 'door' | 'crate';

export interface Point { x: number; y: number }

const CHAR_TO_TILE: Record<string, TileType> = {
  '.': 'ground', '_': 'floor', '#': 'wall', 'W': 'window',
  'D': 'door', 'C': 'crate', 'S': 'ground', 'P': 'floor',
};

export class Grid {
  readonly width: number;
  readonly height: number;
  readonly tiles: TileType[][];
  readonly spawns: Point[] = [];
  readonly starts: Point[] = [];

  constructor(rows: string[]) {
    this.height = rows.length;
    this.width = rows[0].length;
    this.tiles = rows.map((row, y) => {
      if (row.length !== this.width) throw new Error(`Map row ${y} is ${row.length} wide, expected ${this.width}`);
      return [...row].map((ch, x) => {
        const t = CHAR_TO_TILE[ch];
        if (!t) throw new Error(`Unknown map character '${ch}' at ${x},${y}`);
        if (ch === 'S') this.spawns.push({ x, y });
        if (ch === 'P') this.starts.push({ x, y });
        return t;
      });
    });
  }

  inBounds(x: number, y: number) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  get(x: number, y: number): TileType { return this.inBounds(x, y) ? this.tiles[y][x] : 'wall'; }

  isWalkable(x: number, y: number) {
    const t = this.get(x, y);
    return t === 'ground' || t === 'floor' || t === 'door';
  }
  blocksSight(x: number, y: number) { return this.get(x, y) === 'wall'; }
  givesCover(x: number, y: number) {
    const t = this.get(x, y);
    return t === 'wall' || t === 'window' || t === 'crate';
  }

  /** Tile coordinate containing a pixel position. */
  tileAt(px: number, py: number): Point { return { x: Math.floor(px / TILE), y: Math.floor(py / TILE) }; }
  /** Pixel centre of a tile. */
  center(t: Point): Point { return { x: t.x * TILE + TILE / 2, y: t.y * TILE + TILE / 2 }; }

  /** True if nothing blocks sight between two pixel positions. */
  hasLineOfSight(a: Point, b: Point): boolean {
    return this.firstBlockedPoint(a, b) === null;
  }

  /** Walks the line from a to b; returns the pixel point where a wall is hit, or null if clear. */
  firstBlockedPoint(a: Point, b: Point): Point | null {
    const dx = b.x - a.x, dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    const steps = Math.ceil(dist / 4);
    for (let i = 1; i < steps; i++) {
      const px = a.x + (dx * i) / steps, py = a.y + (dy * i) / steps;
      if (this.blocksSight(Math.floor(px / TILE), Math.floor(py / TILE))) return { x: px, y: py };
    }
    return null;
  }

  /**
   * Is a unit standing at `at` protected by cover from an attacker at `from`?
   * Cover counts when a wall, window or crate sits next to the unit on the side facing the attacker.
   */
  isInCover(at: Point, from: Point): boolean {
    const t = this.tileAt(at.x, at.y);
    const ax = from.x - at.x, ay = from.y - at.y;
    const len = Math.hypot(ax, ay) || 1;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        if (!this.givesCover(t.x + ox, t.y + oy)) continue;
        const dot = (ox * ax + oy * ay) / (Math.hypot(ox, oy) * len);
        if (dot > 0.7) return true;
      }
    }
    return false;
  }

  /**
   * Distance (in tiles) from every walkable tile to the nearest source tile.
   * Enemies walk "downhill" on this to reach the squad; soldiers use it to walk to an ordered tile.
   */
  distanceField(sources: Point[]): Float32Array {
    const W = this.width, H = this.height;
    const dist = new Float32Array(W * H).fill(Infinity);
    // Small grid, so a simple Dijkstra with a sorted open list is plenty fast.
    const open: number[] = [];
    for (const s of sources) {
      if (!this.inBounds(s.x, s.y)) continue;
      dist[s.y * W + s.x] = 0;
      open.push(s.y * W + s.x);
    }
    const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
      const cur = open[bi];
      open[bi] = open[open.length - 1];
      open.pop();
      const cx = cur % W, cy = (cur / W) | 0;
      for (const [ox, oy, cost] of DIRS) {
        const nx = cx + ox, ny = cy + oy;
        if (!this.isWalkable(nx, ny)) continue;
        // no cutting corners diagonally past walls
        if (ox && oy && (!this.isWalkable(cx + ox, cy) || !this.isWalkable(cx, cy + oy))) continue;
        const nd = dist[cur] + cost;
        if (nd < dist[ny * W + nx]) {
          if (dist[ny * W + nx] === Infinity) open.push(ny * W + nx);
          dist[ny * W + nx] = nd;
        }
      }
    }
    return dist;
  }

  /** The neighbouring tile that is closest to the field's source (one step downhill). */
  nextStep(field: Float32Array, from: Point): Point | null {
    const W = this.width;
    let best: Point | null = null;
    let bestD = field[from.y * W + from.x];
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const nx = from.x + ox, ny = from.y + oy;
        if (!this.isWalkable(nx, ny)) continue;
        if (ox && oy && (!this.isWalkable(from.x + ox, from.y) || !this.isWalkable(from.x, from.y + oy))) continue;
        const d = field[ny * W + nx];
        if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
      }
    }
    return best;
  }

  /** Full tile path from `from` to `to` (excluding `from`), or null if unreachable. */
  findPath(from: Point, to: Point): Point[] | null {
    if (!this.isWalkable(to.x, to.y)) return null;
    const field = this.distanceField([to]);
    if (field[from.y * this.width + from.x] === Infinity) return null;
    const path: Point[] = [];
    let cur = from;
    while (cur.x !== to.x || cur.y !== to.y) {
      const n = this.nextStep(field, cur);
      if (!n) break;
      path.push(n);
      cur = n;
    }
    return path;
  }
}
