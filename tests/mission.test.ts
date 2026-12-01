import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { TILE } from '../src/core/grid';
import { MAPS } from '../src/data/map';
import { AIRDROP, DEFAULT_SQUAD, DIG_IN, EXTRACTION, FLANK, FORTIFY, ROSTER, START_SUPPLIES, SUPPLIES_PER_WAVE, planWave } from '../src/data/units';
import { SPEECH_TIME } from '../src/data/chatter';
import { Mission } from '../src/sim/Mission';
import { TEST_MAP } from './fixtures';

const DT = 1 / 30;
const map = (id: string) => (id === 'blockhouse' ? TEST_MAP : MAPS.find((m) => m.id === id)!);

function mission(opts: { squad?: string[]; seed?: number; mapId?: string } = {}) {
  return new Mission({ map: map(opts.mapId ?? 'blockhouse'), squad: opts.squad ?? DEFAULT_SQUAD, fog: false, seed: opts.seed ?? 1 });
}

function run(m: Mission, seconds: number, until?: () => boolean) {
  for (let t = 0; t < seconds && m.active; t += DT) {
    m.step(DT);
    if (until?.()) return true;
  }
  return false;
}

/** Remove every attacker on the map and in the queue (as if the squad shot them all). */
function clearWave(m: Mission) {
  m.spawnQueue = [];
  for (const e of m.enemies) if (e.role !== 'dugin') m.damageEnemy(e, 1e6);
}

describe('wave planning', () => {
  const zones = ['1', '2', '3', '4'];

  it('is repeatable for the same seed', () => {
    expect(planWave(5, zones, new Rng(42))).toEqual(planWave(5, zones, new Rng(42)));
  });

  it('opens with a single mixed wave from one direction', () => {
    const p = planWave(1, zones, new Rng(7));
    expect(p.kind).toBe('MIXED');
    expect(p.zones).toHaveLength(1);
    expect(p.dugIn).toBe(0);
  });

  it('every fifth wave comes from all sides', () => {
    const p = planWave(5, zones, new Rng(3));
    expect(p.kind).toBe('ALL SIDES');
    expect(p.zones).toEqual(zones);
  });

  it('enemies start digging in from wave 3', () => {
    expect(planWave(2, zones, new Rng(1)).dugIn).toBe(0);
    expect(planWave(3, zones, new Rng(1)).dugIn).toBeGreaterThan(0);
  });

  it('waves grow', () => {
    const size = (n: number) => planWave(n, zones, new Rng(9)).types.length;
    expect(size(6)).toBeGreaterThan(size(2));
  });
});

describe('mission flow', () => {
  it('deploys the chosen squad at the start positions and plans wave 1', () => {
    const m = mission({ squad: ['engineer', 'scout'] });
    expect(m.soldiers.map((s) => s.def.id)).toEqual(['engineer', 'scout']);
    expect(m.phase).toBe('setup');
    expect(m.plan.number).toBe(1);
    expect(m.supplies).toBe(START_SUPPLIES);
  });

  it('is fully repeatable with the same seed', () => {
    const play = () => {
      const m = mission({ seed: 123 });
      m.startNextWave();
      run(m, 40);
      return JSON.stringify([m.kills, m.wave, m.phase, m.soldiers.map((s) => [Math.round(s.hp), s.kills])]);
    };
    expect(play()).toEqual(play());
  });

  it('clearing a wave gives a break, supplies and an airdrop, then plans the next wave', () => {
    const m = mission();
    m.startNextWave();
    run(m, 2);
    clearWave(m);
    m.step(DT);
    expect(m.phase).toBe('intermission');
    expect(m.supplies).toBe(START_SUPPLIES + SUPPLIES_PER_WAVE);
    expect(m.drops).toHaveLength(1);
    expect(m.plan.number).toBe(2);
  });

  it('dug-in enemies do not hold up the end of a wave, and they stay', () => {
    const m = mission();
    m.wave = 2;
    m.planNextWave();
    m.startNextWave(); // wave 3
    run(m, 60, () => m.spawnQueue.length === 0);
    const dug = m.enemies.filter((e) => e.role === 'dugin');
    expect(dug.length).toBeGreaterThan(0);
    clearWave(m);
    m.step(DT);
    expect(m.phase).toBe('intermission');
    expect(m.dugInCount).toBe(dug.length);
  });

  it('dug-in enemies head for the landing zone', () => {
    const m = mission();
    m.wave = 4;
    m.planNextWave();
    m.startNextWave();
    run(m, 120, () => m.enemies.some((e) => e.role === 'dugin' && e.dug));
    const e = m.enemies.find((x) => x.role === 'dugin' && x.dug)!;
    expect(e).toBeDefined();
    const lz = m.grid.lzCenter();
    expect(Math.hypot(e.x - lz.x, e.y - lz.y) / TILE).toBeLessThanOrEqual(8);
  });

  it('losing every soldier ends the mission', () => {
    const m = mission();
    for (const s of m.soldiers) m.damageSoldier(s, 1e6);
    m.step(DT);
    expect(m.outcome).toBe('wiped');
  });
});

describe('orders', () => {
  it('rejects moves into walls', () => {
    const m = mission();
    expect(m.orderMove(m.soldiers[0], m.grid.center({ x: 8, y: 3 }))).toBe('CANNOT MOVE THERE');
  });

  it('fortifying spends supplies, takes time, and builds sandbags', () => {
    const m = mission();
    const s = m.soldiers[0];
    const tile = { x: 16, y: 11 };
    expect(m.orderFortify(s, tile)).toBeNull();
    expect(m.supplies).toBe(START_SUPPLIES - FORTIFY.sandbags.cost);
    run(m, 10, () => m.grid.get(tile.x, tile.y) === 'sandbags');
    expect(m.grid.get(tile.x, tile.y)).toBe('sandbags');
  });

  it('the engineer builds cheaper and faster', () => {
    const m = mission({ squad: ['engineer'] });
    const s = m.soldiers[0];
    expect(m.orderFortify(s, { x: 12, y: 3 })).toBeNull(); // board up a window
    expect(m.supplies).toBe(START_SUPPLIES - (FORTIFY.board.cost - 1));
    expect(s.job!.time).toBeCloseTo(FORTIFY.board.time / 2);
  });

  it('cancelling a build with a move order refunds the supplies', () => {
    const m = mission();
    const s = m.soldiers[0];
    m.orderFortify(s, { x: 16, y: 11 });
    m.orderMove(s, m.grid.center({ x: 20, y: 10 }));
    expect(m.supplies).toBe(START_SUPPLIES);
  });

  it('skills respect cooldown and range', () => {
    const m = mission();
    const hale = m.soldiers[0];
    expect(m.useSkill(hale, { x: hale.x + 30 * TILE, y: hale.y })).toBe('OUT OF RANGE');
    expect(m.useSkill(hale, { x: hale.x + 2 * TILE, y: hale.y })).toBeNull();
    expect(m.useSkill(hale, { x: hale.x + 2 * TILE, y: hale.y })).toMatch(/READY IN/);
  });
});

describe('skills', () => {
  it('a flashbang stuns enemies in the blast, and stunned enemies do nothing', () => {
    const m = mission({ squad: ['breacher'] });
    const s = m.soldiers[0];
    const e = m.spawnEnemy('rusher', ['4'], 1);
    e.x = s.x + 3 * TILE; e.y = s.y;
    expect(m.useSkill(s, { x: e.x, y: e.y })).toBeNull();
    expect(e.stunned).toBeGreaterThan(0);
    const before = { x: e.x, y: e.y };
    m.step(DT);
    expect({ x: e.x, y: e.y }).toEqual(before);
  });

  it('a claymore blows when an enemy walks onto it, and credits the engineer', () => {
    const m = mission({ squad: ['engineer'] });
    const s = m.soldiers[0];
    s.autoSkill = false;
    const spot = m.grid.center({ x: 14, y: 11 }); // 3 tiles from the start, inside claymore range
    expect(m.useSkill(s, spot)).toBeNull();
    m.step(1);
    const e = m.spawnEnemy('rusher', ['4'], 1);
    e.x = spot.x; e.y = spot.y;
    m.step(DT);
    expect(m.mines).toHaveLength(0);
    expect(e.alive).toBe(false);
    expect(s.kills).toBe(1);
  });

  it('patch up heals nearby soldiers', () => {
    const m = mission();
    const doc = m.soldiers.find((s) => s.def.id === 'medic')!;
    const hale = m.soldiers[0];
    hale.x = doc.x + TILE; hale.y = doc.y;
    hale.hp = 20;
    expect(m.useSkill(doc)).toBeNull();
    expect(hale.hp).toBeGreaterThan(20);
  });

  it('a recon flare lights up an area through the fog', () => {
    const m = new Mission({ map: map('blockhouse'), squad: ['scout'], fog: true, seed: 1 });
    const far = m.grid.center({ x: 3, y: 19 });
    expect(m.isVisibleAt(far)).toBe(false);
    const s = m.soldiers[0];
    s.x = m.grid.center({ x: 8, y: 11 }).x; s.y = m.grid.center({ x: 8, y: 11 }).y;
    expect(m.useSkill(s, far)).toBeNull();
    m.step(DT);
    expect(m.isVisibleAt(far)).toBe(true);
  });

  it('every roster skill can be used', () => {
    for (const def of ROSTER) {
      const m = mission({ squad: [def.id] });
      const s = m.soldiers[0];
      const target = def.skill.kind === 'airdrop' ? m.grid.center({ x: 3, y: 2 }) : { x: s.x + TILE, y: s.y };
      expect(m.useSkill(s, def.skill.targeted ? target : undefined), def.id).toBeNull();
    }
  });
});

describe('airdrops and upgrades', () => {
  it('crates land on open ground outside', () => {
    const m = mission();
    for (let i = 0; i < 20; i++) {
      const d = m.scheduleDrop()!;
      expect(m.grid.get(d.tile.x, d.tile.y)).toBe('ground');
      expect(m.grid.isIndoors(d.tile.x, d.tile.y)).toBe(false);
      m.drops = [];
    }
  });

  it('the soldier who opens a crate gets the upgrade', () => {
    const m = mission();
    const d = m.scheduleDrop()!;
    d.kind = 'weapon';
    const s = m.soldiers[0];
    const base = s.damage;
    s.x = d.x; s.y = d.y; s.path = [];
    run(m, AIRDROP.fallTime + AIRDROP.openTime + 0.5, () => m.drops.length === 0);
    expect(m.drops).toHaveLength(0);
    expect(s.upgrades.weapon).toBe(1);
    expect(s.damage).toBeCloseTo(base * 1.25);
  });

  it('upgrades stop stacking at their maximum and pay out supplies instead', () => {
    const m = mission();
    const s = m.soldiers[0];
    for (let i = 0; i < 3; i++) m.applyUpgrade(s, 'optics');
    expect(s.upgrades.optics).toBe(2);
    expect(m.supplies).toBe(START_SUPPLIES + 3);
  });

  it('unopened crates are lost after a while', () => {
    const m = mission();
    m.scheduleDrop();
    run(m, AIRDROP.fallTime + AIRDROP.lifetime + 1);
    expect(m.drops).toHaveLength(0);
  });
});

describe('extraction', () => {
  /** Clear the final wave so the chopper is called. Everyone is made very tough so tests aren't about survival. */
  function toExtraction(seed = 1) {
    const m = mission({ seed });
    m.wave = m.map.waves - 1;
    m.planNextWave();
    m.startNextWave();
    run(m, 1);
    clearWave(m);
    m.step(DT);
    for (const s of m.soldiers) s.hp = 1e6;
    return m;
  }
  const onPad = (m: Mission, i: number) => {
    const s = m.soldiers[i], c = m.grid.center(m.grid.lz[i]);
    s.x = c.x; s.y = c.y; s.path = [];
  };

  it('the chopper flies in, lands, waits, then flies away, and only then does the mission end', () => {
    const m = toExtraction();
    expect(m.phase).toBe('extract');
    expect(m.chopper).toBe('inbound');
    run(m, EXTRACTION.chopperEta + 0.5, () => m.chopper === 'landed');
    expect(m.chopper).toBe('landed');
    run(m, EXTRACTION.groundTime + 0.5, () => m.chopper === 'departing');
    expect(m.chopper).toBe('departing');
    expect(m.active).toBe(true); // still watching it go
    run(m, EXTRACTION.departTime + 0.5, () => !m.active);
    expect(m.active).toBe(false);
  });

  it('soldiers on the pad go aboard; anyone left on the ground when it leaves is captured', () => {
    const m = toExtraction();
    onPad(m, 0); onPad(m, 1);
    run(m, EXTRACTION.chopperEta + 1, () => m.soldiers[0].extracted);
    expect(m.soldiers[0].extracted && m.soldiers[1].extracted).toBe(true);
    expect(m.soldiers[0].alive).toBe(false); // aboard, off the map
    run(m, EXTRACTION.groundTime + EXTRACTION.departTime + 2, () => !m.active);
    expect(m.outcome).toBe('extracted');
    expect(m.extractedCount).toBe(2);
    expect(m.soldiers[2].captured && m.soldiers[3].captured).toBe(true);
    // the ones left behind shouted as it lifted off
    expect(m.log.some((l) => l.text.startsWith(m.soldiers[2].def.name.toUpperCase() + ':'))).toBe(true);
  });

  it('once everyone is aboard the chopper leaves straight away', () => {
    const m = toExtraction();
    m.soldiers.forEach((_, i) => onPad(m, i));
    run(m, EXTRACTION.chopperEta + 1, () => m.chopper === 'departing');
    expect(m.chopper).toBe('departing');
    expect(m.chopperGround).toBeGreaterThan(EXTRACTION.groundTime - 1);
  });

  it('if nobody makes it aboard, the squad is captured', () => {
    const m = toExtraction();
    run(m, EXTRACTION.chopperEta + EXTRACTION.groundTime + EXTRACTION.departTime + 2, () => !m.active);
    expect(m.outcome).toBe('captured');
    expect(m.soldiers.every((s) => s.captured)).toBe(true);
  });
});

describe('group orders', () => {
  it('a group spreads over separate tiles around the point clicked', () => {
    const m = mission();
    expect(m.orderGroupMove(m.soldiers, m.grid.center({ x: 14, y: 10 }))).toBeNull();
    const dests = m.soldiers.map((s) => `${s.dest!.x},${s.dest!.y}`);
    expect(new Set(dests).size).toBe(4);
    expect(dests).toContain('14,10');
    for (const s of m.soldiers) expect(Math.abs(s.dest!.x - 14) + Math.abs(s.dest!.y - 10)).toBeLessThanOrEqual(3);
  });

  it('a group keeps off tiles that other soldiers are heading for', () => {
    const m = mission();
    const [first, ...rest] = m.soldiers;
    m.orderMove(first, m.grid.center({ x: 14, y: 10 }));
    expect(m.orderGroupMove(rest, m.grid.center({ x: 14, y: 10 }))).toBeNull();
    expect(rest.some((s) => s.dest!.x === 14 && s.dest!.y === 10)).toBe(false);
  });

  it('refuses a group move into a wall', () => {
    const m = mission();
    expect(m.orderGroupMove(m.soldiers, m.grid.center({ x: 8, y: 3 }))).toBe('CANNOT MOVE THERE');
  });
});

describe('radio chatter', () => {
  it('a line appears over the speaker and in the comms log, then fades', () => {
    const m = mission();
    const s = m.soldiers[0];
    m.say(s, 'TESTING.', true);
    expect(s.speech?.text).toBe('TESTING.');
    expect(m.log.at(-1)?.text).toBe(`${s.def.name.toUpperCase()}: TESTING.`);
    run(m, SPEECH_TIME + 0.2);
    expect(s.speech).toBeNull();
  });

  it('the same kind of line is not repeated straight away, unless it is urgent', () => {
    const m = mission();
    const s = m.soldiers[0];
    const lines = () => m.log.filter((l) => l.text.startsWith(s.def.name.toUpperCase() + ':')).length;
    m.chatter(s, 'contact', { dir: 'NORTH' });
    m.chatter(s, 'contact', { dir: 'NORTH' });
    expect(lines()).toBe(1);
    m.chatter(s, 'contact', { dir: 'NORTH' }, true);
    expect(lines()).toBe(2);
  });

  it('when a soldier goes down, the nearest squadmate calls it', () => {
    const m = mission();
    const [down, ...others] = m.soldiers;
    m.damageSoldier(down, 1e6);
    expect(others.some((o) => o.speech?.text.includes(down.def.name.toUpperCase()))).toBe(true);
  });
});

describe('unpredictable routes', () => {
  it('flanking attackers detour well off to one side of the squad', () => {
    const saved = { ...FLANK.chance };
    FLANK.chance.rusher = 1;
    try {
      const m = mission();
      const c = { x: m.soldiers.reduce((a, s) => a + s.x, 0) / 4, y: m.soldiers.reduce((a, s) => a + s.y, 0) / 4 };
      let flanked = 0;
      for (let i = 0; i < 10; i++) {
        const e = m.spawnEnemy('rusher', ['4'], 1);
        if (!e.route.length) continue;
        flanked++;
        const end = m.grid.center(e.route[e.route.length - 1]);
        let diff = Math.abs(Math.atan2(end.y - c.y, end.x - c.x) - Math.atan2(e.y - c.y, e.x - c.x)) * (180 / Math.PI);
        if (diff > 180) diff = 360 - diff;
        expect(diff).toBeGreaterThan(30);
      }
      expect(flanked).toBeGreaterThan(5);
    } finally {
      Object.assign(FLANK.chance, saved);
    }
  });

  it('nobody gets wedged behind an enemy dug in on their route', () => {
    const m = mission();
    m.startNextWave();
    m.spawnQueue = [];
    for (const s of m.soldiers) { Object.assign(s, m.grid.center({ x: 10, y: 5 })); s.path = []; } // out of the way
    const dug = m.spawnEnemy('gunman', ['4'], 1);
    Object.assign(dug, m.grid.center({ x: 20, y: 10 }), { role: 'dugin', dug: true, route: [], hesitate: 0 });
    const e = m.spawnEnemy('rusher', ['4'], 1);
    Object.assign(e, m.grid.center({ x: 16, y: 10 }), { hesitate: 0 });
    e.route = [17, 18, 19, 20, 21, 22].map((x) => ({ x, y: 10 }));
    run(m, 6, () => e.route.length === 0);
    expect(e.route.length).toBe(0);
    expect(m.grid.tileAt(e.x, e.y)).toEqual({ x: 22, y: 10 }); // walked the whole route, past the dug-in gunman
  });

  it('a hesitating attacker holds still before advancing', () => {
    const saved = FLANK.hesitateChance;
    FLANK.hesitateChance = 1;
    try {
      const m = mission();
      m.startNextWave();
      m.spawnQueue = [];
      const e = m.spawnEnemy('rusher', ['4'], 1);
      e.route = [];
      e.hesitate = 1;
      const at = { x: e.x, y: e.y };
      run(m, 0.5);
      expect({ x: e.x, y: e.y }).toEqual(at);
      run(m, 1.5);
      expect(e.x !== at.x || e.y !== at.y).toBe(true);
    } finally {
      FLANK.hesitateChance = saved;
    }
  });
});

describe('satellite coverage', () => {
  it('shows enemies out in the open through the fog, but not those inside buildings', () => {
    const m = mission();
    m.setFog(true);
    m.startNextWave();
    m.spawnQueue = [];
    const outside = m.spawnEnemy('rusher', ['4'], 1);
    const inside = m.spawnEnemy('rusher', ['4'], 1);
    Object.assign(outside, m.grid.center({ x: 1, y: 21 })); // far corner of the yard
    Object.assign(inside, m.grid.center({ x: 30, y: 16 })); // a back room
    m.updateVisibility();
    expect(m.enemyVisible(outside)).toBe(false);
    m.applyUpgrade(m.soldiers[0], 'satellite');
    expect(m.enemyVisible(outside)).toBe(true);
    expect(m.enemyVisible(inside)).toBe(false); // indoors, and out of the squad's sight
  });

  it('is never dropped when fog of war is off, and only once a mission', () => {
    const m = mission();
    for (let i = 0; i < 60; i++) expect(m.scheduleDrop()?.kind).not.toBe('satellite');
    const f = mission({ seed: 2 });
    f.setFog(true);
    const kinds = Array.from({ length: 60 }, () => f.scheduleDrop()?.kind);
    expect(kinds.filter((k) => k === 'satellite').length).toBeLessThanOrEqual(1);
  });
});

describe('digging in', () => {
  it('stops at the cap: extra gunmen attack instead', () => {
    const m = mission();
    m.wave = 6;
    m.planNextWave();
    m.startNextWave();
    m.spawnQueue = [];
    (m as unknown as { dugInLeft: number }).dugInLeft = 50;
    for (let i = 0; i < DIG_IN.maxAlive + 5; i++) m.spawnEnemy('gunman', ['1'], 1);
    expect(m.dugInCount).toBe(DIG_IN.maxAlive);
  });
});
