// Per-tick behaviour for soldiers and enemies: moving, shooting, smashing through, digging in.

import { TILE, type Cover, type Point } from '../core/grid';
import type { Enemy, Soldier } from '../core/entities';
import { COVER_HIT_MULTIPLIER, GUNMAN_ADVANCE_TIME, GUNMAN_HOLD_TIME, MUZZLE_FLASH_REVEAL, VAULT_SPEED_MULTIPLIER } from '../data/units';
import type { Mission } from './Mission';
import { compass, dist, moveTowards, nudge, sameTile } from './util';

const COVER_RANK: Record<Cover, number> = { none: 0, half: 1, full: 2 };

// ───────────────────────────── soldiers ─────────────────────────────

export function updateSoldier(m: Mission, s: Soldier, dt: number) {
  const g = m.grid;
  s.skillCooldown = Math.max(0, s.skillCooldown - dt);
  s.overdrive = Math.max(0, s.overdrive - dt);
  s.hurtFlash = Math.max(0, s.hurtFlash - dt);
  s.fireTimer -= dt;

  // moving: soldiers don't shoot while repositioning
  if (s.path.length) {
    const here = g.tileAt(s.x, s.y);
    const vault = g.get(here.x, here.y) === 'broken' ? VAULT_SPEED_MULTIPLIER : 1;
    const next = s.path[0];
    if (!g.isWalkable(next.x, next.y)) { // something was built in the way
      const route = s.dest ? g.findPath(here, s.dest) : null;
      if (route) s.path = route; else { s.path = []; m.cancelJob(s); }
      return;
    }
    const c = g.center(next);
    if (moveTowards(s, c, s.def.speed * TILE * dt * vault)) s.path.shift();
    s.aim = c;
    s.leanTarget = null;
    return;
  }

  // building, or opening a crate: no shooting while hands are full
  if (s.job) { s.leanTarget = null; m.workOnJob(s, dt); return; }
  if (s.opening > 0) { s.leanTarget = null; return; }

  // nearest enemy we have a line of fire to (possibly by leaning out of cover)
  let target: Enemy | null = null;
  let from: Point | null = null;
  let best = s.rangePx;
  for (const e of m.enemies) {
    if (!e.alive) continue;
    const d = dist(e, s);
    if (d >= best) continue;
    const f = g.lineOfFire(s, e);
    if (f) { best = d; target = e; from = f; }
  }
  if (!target || !from) { s.leanTarget = null; return; }

  m.chatter(s, target.def.id === 'heavy' ? 'heavy' : 'contact', { dir: compass(Math.atan2(target.y - s.y, target.x - s.x)) });
  s.aim = { x: target.x, y: target.y };
  s.leanTarget = from === s ? null : from;
  if (s.fireTimer > 0) return;

  s.fireTimer = s.def.fireInterval / (s.overdrive > 0 ? 3 : 1);
  const cover = g.coverFrom(target, from);
  const hitChance = s.accuracy * (1 - 0.3 * (best / s.rangePx)) * COVER_HIT_MULTIPLIER[cover];
  const hit = m.rng.chance(hitChance);
  const end = hit ? { x: target.x, y: target.y } : { x: target.x + m.rng.range(-14, 14), y: target.y + m.rng.range(-14, 14) };
  m.tracers.push({ x1: from.x, y1: from.y, x2: end.x, y2: end.y, hostile: false, life: 0.08, maxLife: 0.08, width: s.def.id === 'sniper' ? 2.5 : 1.25 });
  if (hit) m.damageEnemy(target, s.damage, s);
}

// ───────────────────────────── enemies ─────────────────────────────

export function updateEnemy(m: Mission, e: Enemy, dt: number) {
  e.attackTimer -= dt;
  e.hitFlash = Math.max(0, e.hitFlash - dt);
  e.revealed = Math.max(0, e.revealed - dt);
  if (e.stunned > 0) { e.stunned -= dt; return; }

  if (e.breaching) {
    if (m.grid.isDestructible(e.breaching.x, e.breaching.y)) { smash(m, e); return; }
    e.breaching = null;
  }

  // gunmen don't camp: after holding a spot for a while they push forward before re-engaging
  if (e.advancing > 0 && e.role === 'assault') { e.advancing -= dt; advanceEnemy(m, e, dt); return; }

  if (attack(m, e, dt)) return;
  if (e.role === 'dugin') digIn(m, e, dt);
  else advanceEnemy(m, e, dt);
}

/** Smash through the window, boards or sandbags in the way. */
function smash(m: Mission, e: Enemy) {
  if (e.attackTimer > 0) return;
  e.attackTimer = e.def.attackInterval;
  const t = e.breaching!;
  const c = m.grid.center(t);
  if (!m.isVisibleAt(c)) m.blasts.push({ x: c.x, y: c.y, radius: TILE * 0.7, kind: 'ping', life: 0.6, maxLife: 0.6 });
  const destroyed = m.grid.damageStructure(t, e.def.damage);
  if (!destroyed) return;
  m.blasts.push({ x: c.x, y: c.y, radius: TILE, kind: 'breach', life: 0.5, maxLife: 0.5 });
  const what = destroyed === 'window' ? 'WINDOW BREACHED' : destroyed === 'boarded' ? 'BOARDS TORN DOWN' : 'SANDBAGS DESTROYED';
  m.addLog(`${what} AT ${m.grid.gridRef(t)}`, 'alert');
  e.breaching = null;
  m.mapChanged();
}

/** Shoot or strike the nearest soldier in reach. Returns false if nobody is in reach. */
function attack(m: Mission, e: Enemy, dt: number): boolean {
  const g = m.grid;
  const reach = e.def.attackRange * TILE;
  let target: Soldier | null = null;
  let best = Infinity;
  for (const s of m.soldiers) {
    if (!s.alive) continue;
    const d = dist(s, e);
    if (d > reach + (e.def.ranged ? 0 : TILE * 0.3) || d >= best) continue;
    // ranged enemies can hit a soldier who is leaning out of cover (or busy building); melee needs a clear path
    const exposed = e.def.ranged && !s.moving ? g.lineOfFire(s, e) : g.hasLineOfSight(s, e);
    if (exposed) { best = d; target = s; }
  }
  if (!target) return false;

  e.facing = Math.atan2(target.y - e.y, target.x - e.x);
  if (e.def.ranged && e.role === 'assault') {
    e.engagedTime += dt;
    if (e.engagedTime > GUNMAN_HOLD_TIME + m.rng.next()) { e.engagedTime = 0; e.advancing = GUNMAN_ADVANCE_TIME; }
  }
  const cover = e.def.ranged ? g.coverFrom(target, e) : 'none';
  if (e.def.ranged && (target.threatCover === null || COVER_RANK[cover] < COVER_RANK[target.threatCover])) target.threatCover = cover;
  if (e.attackTimer > 0) return true;

  e.attackTimer = e.def.attackInterval;
  if (!e.def.ranged) { m.damageSoldier(target, e.def.damage); return true; }

  e.revealed = MUZZLE_FLASH_REVEAL;
  const falloff = 1 - 0.3 * (best / reach);
  const hit = m.rng.chance(e.def.accuracy * falloff * COVER_HIT_MULTIPLIER[cover]);
  const aimAt = { x: target.x + target.lean.x, y: target.y + target.lean.y };
  const end = hit ? aimAt : { x: aimAt.x + m.rng.range(-16, 16), y: aimAt.y + m.rng.range(-16, 16) };
  m.tracers.push({ x1: e.x, y1: e.y, x2: end.x, y2: end.y, hostile: true, life: 0.1, maxLife: 0.1, width: 1.25 });
  if (hit) m.damageSoldier(target, e.def.damage);
  return true;
}

/** Seconds without reaching the next waypoint before an enemy gives up on a route or hold path. */
const WAYPOINT_GIVE_UP = 4;

/**
 * Walk an enemy along a tile path. A waypoint counts as reached as soon as the enemy is standing in that
 * tile, since its centre may be taken by someone dug in. Only the last one is walked to the middle of.
 * Returns false (and empties the path) once it's used up, something has been built across it, or the
 * enemy has been stuck for a while: the caller then falls back on its normal behaviour.
 */
function walkPath(m: Mission, e: Enemy, path: Point[], dt: number): boolean {
  const g = m.grid;
  const here = g.tileAt(e.x, e.y);
  if (path.length > 1 && path[0].x === here.x && path[0].y === here.y) { path.shift(); e.waypointTime = 0; }
  const next = path[0];
  e.waypointTime += dt;
  if (!next || !g.isWalkable(next.x, next.y) || e.waypointTime > WAYPOINT_GIVE_UP) {
    path.length = 0;
    e.waypointTime = 0;
    return false;
  }
  const c = g.center(next);
  e.facing = Math.atan2(c.y - e.y, c.x - e.x);
  if (moveTowards(e, c, e.def.speed * TILE * dt)) { path.shift(); e.waypointTime = 0; }
  return true;
}

/** Dug-in enemies walk to their spot near the landing zone, throw up sandbags if exposed, and wait. */
function digIn(m: Mission, e: Enemy, dt: number) {
  if (e.dug) return;
  const g = m.grid;
  if (e.holdPath.length && walkPath(m, e, e.holdPath, dt)) return;
  e.dug = true;
  // face the squad and, with no cover that way, build some
  const here = g.tileAt(e.x, e.y);
  const towards: Point = m.soldiers.find((s) => s.alive) ?? g.center(g.starts[0]);
  e.facing = Math.atan2(towards.y - e.y, towards.x - e.x);
  if (g.coverFrom(e, towards) === 'none') {
    const dx = Math.round(Math.cos(e.facing)), dy = Math.round(Math.sin(e.facing));
    for (const [ox, oy] of [[dx, 0], [0, dy]].filter(([a, b]) => a || b)) {
      const t = { x: here.x + ox, y: here.y + oy };
      const free = g.get(t.x, t.y) === 'ground' && !g.isLz(t.x, t.y)
        && !m.enemies.some((o) => o !== e && sameTile(g, o, t))
        && !m.soldiers.some((s) => s.alive && sameTile(g, s, t))
        && !m.drops.some((d) => d.tile.x === t.x && d.tile.y === t.y);
      if (free) { g.build(t, 'sandbags'); m.mapChanged(); break; }
    }
  }
  m.reportDigIn();
}

/** Walk downhill on the flow field towards the squad, smashing anything destructible in the way. */
function advanceEnemy(m: Mission, e: Enemy, dt: number) {
  const g = m.grid;
  // some hang back for a moment, so a wave doesn't arrive as one clump
  if (e.hesitate > 0) { e.hesitate -= dt; return; }
  // some take a detour to a flank first
  if (e.route.length && walkPath(m, e, e.route, dt)) return;
  const here = g.tileAt(e.x, e.y);
  const next = g.isWalkable(here.x, here.y, 'enemy') ? g.nextStep(m.flowField, here, 'enemy') : null;
  if (next && g.isDestructible(next.x, next.y)) {
    const c = g.center(here);
    e.facing = Math.atan2(next.y - here.y, next.x - here.x);
    if (dist(c, e) < TILE * 0.3) { e.breaching = next; return; }
    moveTowards(e, c, e.def.speed * TILE * dt);
    return;
  }
  let goal: Point;
  if (next) goal = g.center(next);
  else goal = m.soldiers.filter((s) => s.alive).sort((a, b) => dist(a, e) - dist(b, e))[0] ?? g.center(here);
  if (dist(goal, e) > 1) e.facing = Math.atan2(goal.y - e.y, goal.x - e.x);
  const vault = g.get(here.x, here.y) === 'broken' ? VAULT_SPEED_MULTIPLIER : 1;
  moveTowards(e, goal, e.def.speed * TILE * dt * vault);
}

/** Push overlapping enemies apart a little so they spread out instead of stacking. */
export function separateEnemies(m: Mission) {
  const list = m.enemies;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      // anyone dug in stays put and lets others squeeze past, so nobody gets wedged against them
      if (a.dug || b.dug) continue;
      const min = (a.def.radius + b.def.radius) * TILE;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d === 0 || d >= min) continue;
      const push = (min - d) / 2 / d;
      if (!a.breaching) nudge(m.grid, a, -dx * push, -dy * push);
      if (!b.breaching) nudge(m.grid, b, dx * push, dy * push);
    }
  }
}

// ───────────────────────────── mines ─────────────────────────────

export function updateMines(m: Mission, dt: number) {
  for (const mine of m.mines) {
    mine.arm -= dt;
    if (mine.arm > 0) continue;
    if (!m.enemies.some((e) => e.alive && dist(e, mine) <= TILE * 0.9)) continue;
    for (const e of m.enemies) if (e.alive && dist(e, mine) <= mine.radius) m.damageEnemy(e, mine.damage, mine.owner);
    m.blasts.push({ x: mine.x, y: mine.y, radius: mine.radius, kind: 'explosion', life: 0.5, maxLife: 0.5 });
    m.shake(100, 0.003);
    mine.arm = Infinity; // spent
  }
  m.mines = m.mines.filter((mine) => mine.arm !== Infinity);
}
