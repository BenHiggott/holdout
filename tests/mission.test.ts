import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { TILE } from '../src/core/grid';
import { MAPS } from '../src/data/map';
import { AIRDROP, DEFAULT_SQUAD, EXTRACTION, FORTIFY, ROSTER, START_SUPPLIES, SUPPLIES_PER_WAVE, planWave } from '../src/data/units';
import { Mission } from '../src/sim/Mission';

const DT = 1 / 30;
const map = (id: string) => MAPS.find((m) => m.id === id)!;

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

  it('after the final wave the chopper comes, and soldiers on the landing zone get out', () => {
    const m = mission();
    m.wave = m.map.waves - 1;
    m.planNextWave();
    m.startNextWave();
    run(m, 1);
    clearWave(m);
    m.step(DT);
    expect(m.phase).toBe('extract');

    // two soldiers make it to the pad; the others stay inside
    const [a, b] = m.soldiers;
    for (const [s, t] of [[a, m.grid.lz[0]], [b, m.grid.lz[1]]] as const) {
      const c = m.grid.center(t);
      s.x = c.x; s.y = c.y; s.path = [];
    }
    run(m, EXTRACTION.chopperEta + 1, () => a.extracted);
    expect(a.extracted && b.extracted).toBe(true);
    run(m, EXTRACTION.groundTime + 1);
    expect(m.active).toBe(false);
    expect(m.outcome).toBe('extracted');
    expect(m.extractedCount).toBe(2);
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
