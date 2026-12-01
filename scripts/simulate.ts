// Balance simulator: plays whole missions with no browser and reports how a hands-off squad fares.
//
//   npm run simulate                          every map, 10 runs each
//   npm run simulate -- --map village --runs 30
//   npm run simulate -- --squad engineer,breacher,scout,radio --seed 7
//
// The "player" here is deliberately passive: soldiers hold their start positions and use AUTO
// skills, and when the extraction helicopter is called they all run for the landing zone.
// Anyone who hasn't made it aboard when it takes off is captured.
// That gives a baseline: a real player who fortifies, repositions and collects airdrops should
// do noticeably better.

import { MAPS } from '../src/data/map';
import { DEFAULT_SQUAD } from '../src/data/units';
import { Mission } from '../src/sim/Mission';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '');

const runs = Number(args.get('runs') ?? 10);
const seed0 = Number(args.get('seed') ?? 1);
const squad = args.get('squad')?.split(',') ?? DEFAULT_SQUAD;
const mapIds = !args.get('map') || args.get('map') === 'all' ? MAPS.map((m) => m.id) : args.get('map')!.split(',');
const DT = 1 / 20;
const TIME_LIMIT = 60 * 40; // seconds of game time before a run is abandoned

interface Result { held: number; outcome: string; extracted: number; captured: number; dugInAtExfil: number; minutes: number; kills: number }

function play(mapId: string, seed: number): Result {
  const map = MAPS.find((m) => m.id === mapId);
  if (!map) throw new Error(`No map called ${mapId}. Try: ${MAPS.map((m) => m.id).join(', ')}`);
  const m = new Mission({ map, squad, fog: false, seed });
  let dugInAtExfil = -1;
  m.startNextWave();
  for (let t = 0; t < TIME_LIMIT && m.active; t += DT) {
    m.step(DT);
    if (m.phase === 'extract') {
      if (dugInAtExfil < 0) dugInAtExfil = m.dugInCount;
      m.soldiers.forEach((s, i) => {
        if (s.alive && !s.moving && !m.grid.isLz(m.grid.tileAt(s.x, s.y).x, m.grid.tileAt(s.x, s.y).y)) {
          m.orderMove(s, m.grid.center(m.grid.lz[i % m.grid.lz.length]));
        }
      });
    }
  }
  const reachedExfil = dugInAtExfil >= 0;
  return {
    held: reachedExfil ? m.map.waves : Math.max(0, m.wave - 1),
    outcome: m.outcome ?? 'timeout', extracted: m.extractedCount, captured: m.soldiers.filter((s) => s.captured).length,
    dugInAtExfil: Math.max(0, dugInAtExfil), minutes: m.missionTime / 60, kills: m.kills,
  };
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const pct = (n: number) => `${Math.round(n * 100)}%`.padStart(5);

console.log(`Squad: ${squad.join(', ')}   Runs per map: ${runs}   Seeds: ${seed0}..${seed0 + runs - 1}\n`);
console.log('MAP          WAVES HELD   EXTRACTED  WIPED  CAPTURED   SURVIVORS OUT  LEFT BEHIND  DUG IN AT EXFIL  MINUTES  KILLS');
const started = Date.now();
for (const id of mapIds) {
  const results = Array.from({ length: runs }, (_, i) => play(id, seed0 + i));
  const map = MAPS.find((m) => m.id === id)!;
  const share = (o: string) => results.filter((r) => r.outcome === o).length / runs;
  const exfils = results.filter((r) => r.outcome === 'extracted');
  const reached = results.filter((r) => r.held === map.waves);
  console.log([
    map.name.padEnd(12),
    `${avg(results.map((r) => r.held)).toFixed(1)} / ${map.waves}`.padStart(10),
    pct(share('extracted')).padStart(11),
    pct(share('wiped')).padStart(6),
    pct(share('captured')).padStart(9),
    (exfils.length ? avg(exfils.map((r) => r.extracted)).toFixed(1) : '-').padStart(14),
    (reached.length ? avg(reached.map((r) => r.captured)).toFixed(1) : '-').padStart(11),
    (reached.length ? avg(reached.map((r) => r.dugInAtExfil)).toFixed(1) : '-').padStart(16),
    avg(results.map((r) => r.minutes)).toFixed(1).padStart(8),
    avg(results.map((r) => r.kills)).toFixed(0).padStart(6),
  ].join('  '));
}
console.log(`\n(${((Date.now() - started) / 1000).toFixed(1)}s)`);
