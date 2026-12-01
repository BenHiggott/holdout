import { describe, expect, it } from 'vitest';
import { Grid, type MoveMode, type Point } from '../src/core/grid';
import { MAPS } from '../src/data/map';
import { Rng } from '../src/core/rng';
import { validateMap } from '../src/data/validateMap';
import { TEST_MAP } from './fixtures';

const blockhouse = () => new Grid(TEST_MAP);

describe('maps', () => {
  for (const map of MAPS) {
    it(`${map.name} is valid`, () => {
      expect(validateMap(map).problems).toEqual([]);
    });
  }

  it('grid references read like map squares', () => {
    const g = blockhouse();
    expect(g.gridRef({ x: 0, y: 0 })).toBe('A01');
    expect(g.gridRef({ x: 12, y: 3 })).toBe('M04');
    expect(g.gridRef({ x: 27, y: 1 })).toBe('AB02');
    expect(Grid.columnName(52)).toBe('BA');
    expect(Grid.columnName(63)).toBe('BL');
  });
});

describe('line of sight and cover', () => {
  const g = blockhouse();
  const c = (x: number, y: number) => g.center({ x, y });
  const doorway = c(13, 9), exteriorDoor = c(8, 10);

  it('a soldier in an interior doorway cannot see the exterior door directly', () => {
    expect(g.hasLineOfSight(doorway, exteriorDoor)).toBe(false);
  });

  it('...but can lean out into the corridor to fire at it', () => {
    expect(g.lineOfFire(doorway, exteriorDoor)).not.toBeNull();
  });

  it('...while the doorframe gives full cover from that side', () => {
    expect(g.coverFrom(doorway, exteriorDoor)).toBe('full');
  });

  it('standing in the open corridor gives no cover (diagonal walls do not count)', () => {
    expect(g.coverFrom(c(16, 10), exteriorDoor)).toBe('none');
  });

  it('a crate gives half cover from the side it is on', () => {
    // crate at (11,10); soldier just east of it, attacker to the west
    expect(g.coverFrom(c(12, 10), c(9, 10))).toBe('half');
    expect(g.coverFrom(c(12, 10), c(16, 10))).toBe('none');
  });

  it('walls block sight; windows do not', () => {
    expect(g.blocksSight(8, 3)).toBe(true);
    expect(g.blocksSight(12, 3)).toBe(false);
  });
});

/** A deliberately simple Dijkstra to check the fast version against. */
function referenceField(g: Grid, sources: Point[], mode: MoveMode): Float32Array {
  const W = g.width;
  const dist = new Float32Array(W * g.height).fill(Infinity);
  const done = new Uint8Array(W * g.height);
  for (const s of sources) dist[s.y * W + s.x] = 0;
  for (;;) {
    let cur = -1;
    for (let i = 0; i < dist.length; i++) if (!done[i] && dist[i] !== Infinity && (cur < 0 || dist[i] < dist[cur])) cur = i;
    if (cur < 0) break;
    done[cur] = 1;
    const cx = cur % W, cy = Math.floor(cur / W);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      if (!ox && !oy) continue;
      // reuse the grid's own step rules via nextStep on a one-tile field is awkward; mirror them here
      const nx = cx + ox, ny = cy + oy;
      if (!g.isWalkable(nx, ny, mode)) continue;
      if (ox && oy) {
        if (!g.isWalkable(cx + ox, cy, mode) || !g.isWalkable(cx, cy + oy, mode)) continue;
        const awkward = (x: number, y: number) => g.get(x, y) === 'broken' || g.isDestructible(x, y);
        if (awkward(nx, ny) || awkward(cx, cy)) continue;
      }
      const t = g.get(cx, cy);
      const extra = g.isDestructible(cx, cy) ? ({ window: 6, boarded: 12, sandbags: 8 } as Record<string, number>)[t] : t === 'broken' ? 1 : 0;
      const nd = dist[cur] + (ox && oy ? Math.SQRT2 : 1) + extra;
      if (nd < dist[ny * W + nx]) dist[ny * W + nx] = nd;
    }
  }
  return dist;
}

describe('pathfinding', () => {
  for (const map of [TEST_MAP, ...MAPS]) {
    it(`${map.name}: fast distance field matches the reference`, () => {
      const g = new Grid(map);
      for (const mode of ['soldier', 'enemy'] as MoveMode[]) {
        const fast = g.distanceField(g.starts, mode);
        const ref = referenceField(g, g.starts, mode);
        for (let i = 0; i < fast.length; i++) {
          if (ref[i] === Infinity) expect(fast[i]).toBe(Infinity);
          else expect(Math.abs(fast[i] - ref[i])).toBeLessThan(1e-3);
        }
      }
    });
  }

  it('a path found with the early stop is the same as one walked on the full field', () => {
    const rng = new Rng(5);
    for (const map of MAPS) {
      const g = new Grid(map);
      for (const mode of ['soldier', 'enemy'] as MoveMode[]) {
        const open: Point[] = [];
        for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) if (g.isWalkable(x, y, mode)) open.push({ x, y });
        for (let k = 0; k < 12; k++) {
          const from = open[rng.int(open.length)], to = open[rng.int(open.length)];
          const full = g.distanceField([to], mode);
          const walked: Point[] = [];
          for (let cur = from, n = g.nextStep(full, cur, mode); n; cur = n, n = g.nextStep(full, cur, mode)) walked.push(n);
          expect(g.findPath(from, to, mode)).toEqual(walked);
        }
      }
    }
  });

  it('paths notice when something is built or knocked down', () => {
    const g = blockhouse();
    const from = { x: 13, y: 10 }, to = { x: 24, y: 10 }; // along the main corridor
    const before = g.findPath(from, to)!;
    const block = before[3];
    g.build(block, 'sandbags');
    const around = g.findPath(from, to)!;
    expect(around.some((p) => p.x === block.x && p.y === block.y)).toBe(false);
    g.damageStructure(block, 1e6); // sandbags destroyed: the tile is open again
    expect(g.findPath(from, to)).toEqual(before);
  });

  it('soldier paths step tile to tile and never cross walls or windows', () => {
    const g = blockhouse();
    const path = g.findPath(g.starts[0], { x: 10, y: 15 })!;
    expect(path).not.toBeNull();
    let prev = g.starts[0];
    for (const p of path) {
      expect(Math.max(Math.abs(p.x - prev.x), Math.abs(p.y - prev.y))).toBe(1);
      expect(g.isWalkable(p.x, p.y)).toBe(true);
      prev = p;
    }
    expect(prev).toEqual({ x: 10, y: 15 });
  });

  it('cannot path into a wall', () => {
    const g = blockhouse();
    expect(g.findPath(g.starts[0], { x: 8, y: 3 })).toBeNull();
  });
});

describe('destructible structures', () => {
  it('a window breaks into an opening that can be walked and seen through', () => {
    const g = blockhouse();
    const w = { x: 12, y: 3 };
    expect(g.isWalkable(w.x, w.y)).toBe(false);
    expect(g.damageStructure(w, 30)).toBeNull();
    expect(g.structureHealth(w)).toBeCloseTo(0.5);
    expect(g.damageStructure(w, 30)).toBe('window');
    expect(g.get(w.x, w.y)).toBe('broken');
    expect(g.isWalkable(w.x, w.y)).toBe(true);
  });

  it('boards block sight and give full cover until torn down', () => {
    const g = blockhouse();
    const w = { x: 12, y: 3 };
    g.build(w, 'boarded');
    expect(g.blocksSight(w.x, w.y)).toBe(true);
    expect(g.coverOf(w.x, w.y)).toBe('full');
    expect(g.damageStructure(w, 1000)).toBe('boarded');
    expect(g.get(w.x, w.y)).toBe('broken');
  });

  it('destroyed sandbags leave the original floor or ground', () => {
    const g = blockhouse();
    g.build({ x: 16, y: 10 }, 'sandbags'); // indoors
    g.build({ x: 4, y: 4 }, 'sandbags'); // outdoors
    g.damageStructure({ x: 16, y: 10 }, 1000);
    g.damageStructure({ x: 4, y: 4 }, 1000);
    expect(g.get(16, 10)).toBe('floor');
    expect(g.get(4, 4)).toBe('ground');
  });
});

describe('outdoor terrain', () => {
  const g = new Grid({ ...TEST_MAP, rows: ['P,=~YR.', '.......'] });

  it('grass and road are ordinary ground with their own look', () => {
    expect(g.get(1, 0)).toBe('ground');
    expect(g.surface[0][1]).toBe('grass');
    expect(g.surface[0][2]).toBe('road');
    expect(g.isWalkable(1, 0) && g.isWalkable(2, 0)).toBe(true);
  });

  it('water blocks movement but not sight, and gives no cover', () => {
    expect(g.isWalkable(3, 0)).toBe(false);
    expect(g.isWalkable(3, 0, 'enemy')).toBe(false);
    expect(g.blocksSight(3, 0)).toBe(false);
    expect(g.coverOf(3, 0)).toBe('none');
  });

  it('trees and rocks block movement and sight, and give full cover', () => {
    for (const x of [4, 5]) {
      expect(g.isWalkable(x, 0)).toBe(false);
      expect(g.blocksSight(x, 0)).toBe(true);
      expect(g.coverOf(x, 0)).toBe('full');
    }
  });
});
