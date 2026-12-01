// Sanity-checks every level in src/data/map.ts. Run with: npm run check-maps

import { MAPS } from '../src/data/map';
import { validateMap } from '../src/data/validateMap';

let failed = false;
for (const map of MAPS) {
  const { problems, stats } = validateMap(map);
  console.log(`${problems.length ? '✗' : '✓'} ${map.name}: ${stats}`);
  for (const p of problems) console.log(`    - ${p}`);
  if (problems.length) failed = true;
}
process.exit(failed ? 1 : 0);
