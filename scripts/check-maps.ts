// Sanity-checks every level in src/data/map.ts. Run with: npm run check-maps
// - every row the same width, only known characters (the Grid constructor enforces this)
// - exactly four soldier start positions, all reachable from each other
// - every enemy entry zone can reach the squad (possibly by smashing through windows)
// - reports cover tiles and window counts so layouts can be compared

import { Grid } from '../src/core/grid';
import { MAPS } from '../src/data/map';

let failed = false;
for (const map of MAPS) {
  const problems: string[] = [];
  let grid: Grid;
  try { grid = new Grid(map); } catch (e) { console.log(`✗ ${map.name}: ${(e as Error).message}`); failed = true; continue; }

  if (grid.starts.length !== 4) problems.push(`has ${grid.starts.length} soldier starts (P), expected 4`);
  const fromStart = grid.distanceField([grid.starts[0]], 'soldier');
  for (const s of grid.starts) if (fromStart[s.y * grid.width + s.x] === Infinity) problems.push(`start ${grid.gridRef(s)} is cut off from the others`);

  const toSquad = grid.distanceField(grid.starts, 'enemy');
  for (const [id, tiles] of grid.zones) {
    if (!map.zones[id]) problems.push(`zone ${id} has no name`);
    for (const t of tiles) if (toSquad[t.y * grid.width + t.x] === Infinity) problems.push(`zone ${id} tile ${grid.gridRef(t)} can't reach the squad`);
  }
  for (const id of Object.keys(map.zones)) if (!grid.zones.has(id)) problems.push(`zone ${id} (${map.zones[id]}) isn't on the map`);

  if (!grid.lz.length) problems.push('has no extraction landing zone (X)');
  for (const t of grid.lz) if (fromStart[t.y * grid.width + t.x] === Infinity) problems.push(`landing zone tile ${grid.gridRef(t)} can't be reached by the squad`);
  if (!map.waves || map.waves < 1) problems.push('needs a wave count');

  // soldier-walkable tiles nobody can reach (e.g. a sealed room)
  let sealed = 0;
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (grid.isWalkable(x, y) && fromStart[y * grid.width + x] === Infinity) sealed++;
  }
  if (sealed) problems.push(`${sealed} walkable tiles can't be reached by the squad`);

  const count = (t: string) => grid.tiles.flat().filter((x) => x === t).length;
  const half = ['crate', 'desk', 'sandbags', 'lowwall'].reduce((a, t) => a + count(t), 0);
  const stats = `${count('window')} windows, ${count('door')} door tiles, ${half} half-cover objects, ${count('vehicle')} vehicle tiles, ${grid.zones.size} entry zones, ${map.waves} waves, ${map.lz}`;
  if (problems.length) { failed = true; console.log(`✗ ${map.name}: ${stats}`); for (const p of problems) console.log(`    - ${p}`); }
  else console.log(`✓ ${map.name}: ${stats}`);
}
process.exit(failed ? 1 : 0);
