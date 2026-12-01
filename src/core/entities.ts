import type { EnemyDef, SoldierDef, UpgradeKind } from '../data/units';
import type { Cover, Point } from './grid';
import { TILE } from './grid';

export class Soldier {
  hp: number;
  x: number;
  y: number;
  path: Point[] = [];
  dest: Point | null = null; // tile the soldier is heading to / standing on
  fireTimer = 0;
  skillCooldown = 0;
  overdrive = 0;
  aim: Point | null = null; // where the soldier last aimed, for drawing facing
  hurtFlash = 0;
  /** Where the soldier is leaning out to fire from (drawn as a small step out of cover). */
  leanTarget: Point | null = null;
  lean: Point = { x: 0, y: 0 }; // current drawn offset, eases towards leanTarget
  /** Best cover against the enemies currently able to shoot this soldier; null if nobody can. */
  threatCover: Cover | null = null;
  /** A fortification this soldier has been ordered to build. */
  job: BuildJob | null = null;
  /** Let the soldier use their skill on their own when the moment is right. */
  autoSkill = true;
  autoTimer = 0;
  /** Mission time at which this soldier was killed. */
  diedAt = 0;
  /** On the extraction helicopter: safe, and off the map. */
  extracted = false;
  /** Left behind when the helicopter flew off. */
  captured = false;
  /** What the soldier is saying right now (shown over their head). */
  speech: { text: string; ttl: number } | null = null;
  lastSpoke = -Infinity;
  /** When each kind of chatter line was last used (mission time). */
  chatterAt: Partial<Record<string, number>> = {};
  /** Upgrades picked up from airdrops (count of each). */
  upgrades: Partial<Record<UpgradeKind, number>> = {};
  /** Seconds spent opening the airdrop crate the soldier is standing on. */
  opening = 0;
  /** Direction the soldier is facing, in radians (for drawing). */
  facing = -Math.PI / 2;
  /** Enemies this soldier has killed this mission. */
  kills = 0;

  constructor(public def: SoldierDef, pos: Point, tile: Point) {
    this.hp = def.maxHp;
    this.x = pos.x;
    this.y = pos.y;
    this.dest = tile;
  }

  /** On the map and able to act (not dead, not already extracted). */
  get alive() { return this.hp > 0 && !this.extracted && !this.captured; }
  get dead() { return this.hp <= 0; }
  get moving() { return this.path.length > 0; }

  private up(k: UpgradeKind) { return this.upgrades[k] ?? 0; }
  get maxHp() { return this.def.maxHp + 30 * this.up('armour'); }
  /** Weapon range in tiles, including optics upgrades. */
  get range() { return this.def.range + 2 * this.up('optics'); }
  get rangePx() { return this.range * TILE; }
  get damage() { return this.def.damage * (1 + 0.25 * this.up('weapon')); }
  get accuracy() { return Math.min(0.98, this.def.accuracy + 0.08 * this.up('optics')); }
}

let nextEnemyId = 1;

export class Enemy {
  readonly id = nextEnemyId++;
  hp: number;
  maxHp: number;
  attackTimer = 0;
  hitFlash = 0;
  /** Window tile this enemy is currently smashing, if any. */
  breaching: Point | null = null;
  /** Ranged enemies: seconds spent firing from the current spot, and time left pushing forward. */
  engagedTime = 0;
  advancing = 0;
  /** Fog of war: seconds this enemy stays visible after giving itself away (e.g. by firing). */
  revealed = 0;
  /** Was this enemy visible to the squad last time we checked? */
  seen = false;
  /** Seconds left stunned by a flashbang: can't move or fight. */
  stunned = 0;
  /** 'dugin' enemies head for the landing zone and hold there instead of attacking the squad. */
  role: 'assault' | 'dugin' = 'assault';
  hold: Point | null = null;
  holdPath: Point[] = [];
  /** A detour to a flank before heading for the squad (empty = take the direct route). */
  route: Point[] = [];
  /** Seconds to hang back before advancing. */
  hesitate = 0;
  /** Seconds spent heading for the current waypoint of a route or hold path (to notice being stuck). */
  waypointTime = 0;
  dug = false;
  /** Direction the enemy is facing, in radians (for drawing). */
  facing = 0;

  /** `stagger` (0..1) offsets the first attack so a group doesn't fire in unison. */
  constructor(public def: EnemyDef, public x: number, public y: number, hpScale: number, stagger = 0) {
    this.maxHp = Math.round(def.maxHp * hpScale);
    this.hp = this.maxHp;
    this.attackTimer = stagger * def.attackInterval;
  }

  get alive() { return this.hp > 0; }
}

export interface BuildJob {
  kind: 'sandbags' | 'board';
  target: Point; // tile being fortified
  spot: Point; // tile the soldier works from
  progress: number; // seconds of work done
  time: number; // seconds needed
  cost: number; // supplies already spent (refunded if cancelled)
}

let nextDropId = 1;
/** A supply crate dropped by parachute. */
export class Airdrop {
  readonly id = nextDropId++;
  fall: number; // seconds until it lands
  age = 0; // seconds on the ground
  constructor(public tile: Point, public x: number, public y: number, public kind: UpgradeKind, fallTime: number) {
    this.fall = fallTime;
  }
  get landed() { return this.fall <= 0; }
}

export interface Mine { x: number; y: number; arm: number; damage: number; radius: number; owner?: Soldier }
export interface Flare { x: number; y: number; radius: number; life: number; maxLife: number }
export interface Ghost { x: number; y: number; age: number; heavy: boolean }

export interface Tracer { x1: number; y1: number; x2: number; y2: number; hostile: boolean; life: number; maxLife: number; width: number }
export interface Blast { x: number; y: number; radius: number; kind: 'explosion' | 'heal' | 'breach' | 'ping' | 'built' | 'flash'; life: number; maxLife: number }
export interface LogLine { time: number; text: string; level: 'info' | 'warn' | 'alert' }
