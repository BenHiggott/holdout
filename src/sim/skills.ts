// Soldier skills: what each one does, and the AI that decides when to use them on AUTO.

import { TILE, type Point } from '../core/grid';
import type { Enemy, Soldier } from '../core/entities';
import { AUTO_SKILL } from '../data/units';
import type { Mission, OrderResult } from './Mission';
import { dist, distToSegment } from './util';

/** Perform a soldier's skill (from a player order or the soldier's own judgement). */
export function executeSkill(m: Mission, s: Soldier, target?: Point): OrderResult {
  const skill = s.def.skill;
  const name = s.def.name.toUpperCase();
  if (s.skillCooldown > 0) return `${skill.name.toUpperCase()} IS NOT READY`;
  if (skill.targeted) {
    if (!target) return 'NEEDS A TARGET';
    if (!m.skillInRange(s, target)) return 'OUT OF RANGE';
  }

  switch (skill.kind) {
    case 'overdrive':
      s.overdrive = skill.duration!;
      m.addLog(`${name}: SUPPRESSING FIRE!`);
      break;
    case 'heal':
      for (const o of m.soldiers) if (o.alive && dist(o, s) <= skill.radius! * TILE) o.hp = Math.min(o.maxHp, o.hp + skill.amount!);
      m.blasts.push({ x: s.x, y: s.y, radius: skill.radius! * TILE, kind: 'heal', life: 0.6, maxLife: 0.6 });
      m.addLog(`${name}: PATCHING YOU UP.`);
      break;
    case 'grenade': {
      const r = skill.radius! * TILE;
      for (const e of m.enemies) if (e.alive && dist(e, target!) <= r + e.def.radius * TILE) m.damageEnemy(e, skill.damage!, s);
      m.blasts.push({ x: target!.x, y: target!.y, radius: r, kind: 'explosion', life: 0.5, maxLife: 0.5 });
      m.shake(120, 0.004);
      m.addLog(`${name}: FRAG OUT!`);
      break;
    }
    case 'piercing': {
      const end = piercingEnd(m, s, target!);
      for (const e of piercingHits(m, s, end)) m.damageEnemy(e, skill.damage!, s);
      m.tracers.push({ x1: s.x, y1: s.y, x2: end.x, y2: end.y, hostile: false, life: 0.4, maxLife: 0.4, width: 4 });
      s.aim = target!;
      m.addLog(`${name}: PIERCING ROUND, SEND IT.`);
      break;
    }
    case 'claymore': {
      const t = m.grid.tileAt(target!.x, target!.y);
      if (!m.grid.isWalkable(t.x, t.y)) return 'PLANT IT ON OPEN FLOOR OR GROUND';
      const c = m.grid.center(t);
      m.mines.push({ x: c.x, y: c.y, arm: 0.6, damage: skill.damage!, radius: skill.radius! * TILE, owner: s });
      s.aim = c;
      m.addLog(`${name}: CLAYMORE SET AT ${m.grid.gridRef(t)}.`);
      break;
    }
    case 'flashbang': {
      const r = skill.radius! * TILE;
      for (const e of m.enemies) if (e.alive && dist(e, target!) <= r) { e.stunned = skill.duration!; e.breaching = null; }
      m.blasts.push({ x: target!.x, y: target!.y, radius: r, kind: 'flash', life: 0.6, maxLife: 0.6 });
      m.addLog(`${name}: FLASHBANG OUT!`);
      break;
    }
    case 'flare':
      m.flares.push({ x: target!.x, y: target!.y, radius: skill.radius! * TILE, life: skill.duration!, maxLife: skill.duration! });
      m.visTimer = 0;
      m.addLog(`${name}: FLARE UP.`);
      break;
    case 'airdrop': {
      const t = m.grid.tileAt(target!.x, target!.y);
      if (!m.dropTileOk(t)) return 'DROPS NEED OPEN GROUND OUTSIDE, AWAY FROM ENEMY ENTRIES';
      m.addLog(`${name}: SUPPLY DROP REQUESTED AT ${m.grid.gridRef(t)}.`);
      m.scheduleDrop(t, 5);
      break;
    }
  }
  s.skillCooldown = skill.cooldown;
  return null;
}

/** Where a piercing round aimed at `target` stops: its maximum range, or the first wall. */
export function piercingEnd(m: Mission, s: Soldier, target: Point): Point {
  const range = (s.def.skill.range ?? 18) * TILE;
  const dx = target.x - s.x, dy = target.y - s.y;
  const len = Math.hypot(dx, dy) || 1;
  const far = { x: s.x + (dx / len) * range, y: s.y + (dy / len) * range };
  return m.grid.firstBlockedPoint(s, far) ?? far;
}

function piercingHits(m: Mission, from: Point, end: Point) {
  return m.enemies.filter((e) => e.alive && distToSegment(e, from, end) <= e.def.radius * TILE + 4);
}

/**
 * Soldier AI for skills set to AUTO: use the skill when there's a worthwhile opportunity.
 * Only enemies this soldier can actually see count. Thresholds live in AUTO_SKILL (units.ts).
 */
export function autoSkill(m: Mission, s: Soldier) {
  if (!s.autoSkill || s.skillCooldown > 0 || s.moving || s.job || s.opening > 0) return;
  if (m.phase !== 'wave' && m.phase !== 'extract') return;
  const skill = s.def.skill;
  const reach = (skill.range ?? s.range) * TILE;
  const seen = m.enemies.filter((e) => e.alive && dist(e, s) <= reach && m.grid.lineOfFire(s, e));
  const isHeavy = (e: Enemy) => e.def.id === 'heavy';

  switch (skill.kind) {
    case 'overdrive': {
      const inRange = seen.filter((e) => dist(e, s) <= s.rangePx);
      if (inRange.length >= AUTO_SKILL.suppressMinEnemies || inRange.some(isHeavy)) executeSkill(m, s);
      break;
    }
    case 'piercing': {
      // pick the shot line that passes through the most enemies (Heavies count double)
      let best: { target: Enemy; score: number; hits: Enemy[] } | null = null;
      for (const e of seen) {
        const hits = piercingHits(m, s, piercingEnd(m, s, e));
        const score = hits.length + hits.filter(isHeavy).length;
        if (!best || score > best.score) best = { target: e, score, hits };
      }
      if (best && (best.hits.length >= AUTO_SKILL.pierceMinEnemies || best.hits.some(isHeavy))) executeSkill(m, s, best.target);
      break;
    }
    case 'grenade': {
      const at = bestCluster(m, seen, skill.radius! * TILE, s, reach, AUTO_SKILL.grenadeSafetyTiles);
      if (at && at.count >= AUTO_SKILL.grenadeMinEnemies) executeSkill(m, s, at.at);
      break;
    }
    case 'flashbang': {
      const at = bestCluster(m, seen.filter((e) => e.stunned <= 0), skill.radius! * TILE, s, reach, 0);
      const close = seen.find((e) => e.stunned <= 0 && !e.def.ranged && m.soldiers.some((o) => o.alive && dist(o, e) < TILE * 2.2));
      if (at && at.count >= AUTO_SKILL.flashMinEnemies) executeSkill(m, s, at.at);
      else if (close) executeSkill(m, s, { x: close.x, y: close.y });
      break;
    }
    case 'heal': {
      const near = m.soldiers.filter((o) => o.alive && dist(o, s) <= skill.radius! * TILE);
      const missing = near.reduce((a, o) => a + (o.maxHp - o.hp), 0);
      if (near.some((o) => o.hp / o.maxHp < AUTO_SKILL.healBelowFraction) || missing >= AUTO_SKILL.healMissingTotal) executeSkill(m, s);
      break;
    }
    case 'claymore': {
      // plant a mine on the route of the nearest approaching enemy
      const threat = seen.filter((e) => e.role !== 'dugin').sort((a, b) => dist(a, s) - dist(b, s))[0];
      if (!threat || dist(threat, s) > AUTO_SKILL.claymoreTriggerTiles * TILE) break;
      const d = dist(threat, s);
      const k = Math.min(2.5 * TILE, d - TILE * 1.5) / d;
      if (k <= 0) break;
      const spot = { x: s.x + (threat.x - s.x) * k, y: s.y + (threat.y - s.y) * k };
      const t = m.grid.tileAt(spot.x, spot.y);
      if (m.grid.isWalkable(t.x, t.y) && !m.mines.some((mine) => dist(mine, spot) < TILE * 1.5)) executeSkill(m, s, spot);
      break;
    }
    case 'flare': {
      // light up where we last saw something, or the landing zone during extraction
      const ghost = [...m.ghosts].reverse().find((g) => dist(g, s) <= reach && !m.flares.some((f) => dist(f, g) < f.radius));
      if (ghost) { executeSkill(m, s, { x: ghost.x, y: ghost.y }); break; }
      const lz = m.grid.lzCenter();
      if (m.phase === 'extract' && !m.isVisibleAt(lz) && dist(lz, s) <= reach) executeSkill(m, s, lz);
      break;
    }
    case 'airdrop':
      break; // always the player's call
  }
}

/** The best blast point among visible enemies, keeping clear of friendly soldiers. */
function bestCluster(m: Mission, seen: Enemy[], r: number, s: Soldier, reach: number, safetyTiles: number) {
  let best: { at: Point; count: number } | null = null;
  for (const e of seen) {
    const near = m.enemies.filter((o) => o.alive && dist(o, e) <= r);
    const at = { x: near.reduce((a, o) => a + o.x, 0) / near.length, y: near.reduce((a, o) => a + o.y, 0) / near.length };
    if (safetyTiles > 0 && m.soldiers.some((o) => o.alive && dist(o, at) <= r + TILE * safetyTiles)) continue;
    const count = m.enemies.filter((o) => o.alive && dist(o, at) <= r).length;
    if (dist(at, s) <= reach && (!best || count > best.count)) best = { at, count };
  }
  return best;
}
