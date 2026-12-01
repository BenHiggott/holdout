// Sanity checks for a level layout. Used by `npm run check-maps` and the test suite.

import { Grid } from '../core/grid';
import type { MapDef } from './map';

export interface MapReport { problems: string[]; stats: string }

export function validateMap(map: MapDef): MapReport {
  const problems: string[] = [];
  let grid: Grid;
  try { grid = new Grid(map); } catch (e) { return { problems: [(e as Error).message], stats: '' }; }

  if (grid.starts.length !== 4) problems.push(`has ${grid.starts.length} soldier starts (P), expected 4`);
  const fromStart = grid.distanceField(grid.starts.slice(0, 1), 'soldier');
  const reachable = (t: { x: number; y: number }) => fromStart[t.y * grid.width + t.x] !== Infinity;
  for (const s of grid.starts) if (!reachable(s)) problems.push(`start ${grid.gridRef(s)} is cut off from the others`);

  const toSquad = grid.distanceField(grid.starts, 'enemy');
  for (const [id, tiles] of grid.zones) {
    if (!map.zones[id]) problems.push(`zone ${id} has no name`);
    for (const t of tiles) if (toSquad[t.y * grid.width + t.x] === Infinity) problems.push(`zone ${id} tile ${grid.gridRef(t)} can't reach the squad`);
  }
  for (const id of Object.keys(map.zones)) if (!grid.zones.has(id)) problems.push(`zone ${id} (${map.zones[id]}) isn't on the map`);

  if (!grid.lz.length) problems.push('has no extraction landing zone (X)');
  for (const t of grid.lz) if (!reachable(t)) problems.push(`landing zone tile ${grid.gridRef(t)} can't be reached by the squad`);
  if (!map.waves || map.waves < 1) problems.push('needs a wave count');

  let sealed = 0;
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (grid.isWalkable(x, y) && !reachable({ x, y })) sealed++;
  }
  if (sealed) problems.push(`${sealed} walkable tiles can't be reached by the squad`);

  const count = (t: string) => grid.tiles.flat().filter((x) => x === t).length;
  const half = ['crate', 'desk', 'sandbags', 'lowwall'].reduce((a, t) => a + count(t), 0);
  const stats = `${count('window')} windows, ${count('door')} door tiles, ${half} half-cover objects, `
    + `${count('vehicle')} vehicle tiles, ${grid.zones.size} entry zones, ${map.waves} waves, ${map.lz}`;
  return { problems, stats };
}
