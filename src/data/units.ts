import type { Rng } from '../core/rng';
import type { ChatterKey } from './chatter';

// UNIT & ENEMY DEFINITIONS
// All balance numbers live here. Distances are in tiles, times in seconds.

export type SkillKind = 'grenade' | 'overdrive' | 'piercing' | 'heal' | 'claymore' | 'flashbang' | 'flare' | 'airdrop';

export interface SkillDef {
  kind: SkillKind;
  name: string;
  description: string;
  cooldown: number;
  targeted: boolean; // needs the player to click a target point
  /** Can the soldier's AI use this skill on their own? (default true) */
  autoable?: boolean;
  range?: number;
  radius?: number;
  damage?: number;
  amount?: number;
  duration?: number;
}

export type WeaponLook = 'rifle' | 'sniper' | 'lmg' | 'shotgun' | 'pistol' | 'none';

export interface SoldierDef {
  id: string;
  name: string;
  role: string;
  /** Short code shown on the unit's map marker. */
  code: string;
  /** One line of background, shown on the squad screen. */
  bio: string;
  maxHp: number;
  speed: number; // tiles per second
  range: number;
  damage: number;
  fireInterval: number;
  accuracy: number; // 0..1 base chance to hit
  skill: SkillDef;
  /** What the soldier carries, for drawing. */
  weapon: WeaponLook;
  /** Passive traits. */
  visionBonus?: number; // extra tiles of sight beyond the usual
  buildSpeed?: number; // fortification work speed multiplier
  fortifyDiscount?: number; // supplies saved per fortification
  trait?: string; // shown on the squad screen
  /** Personal lines, used some of the time instead of the generic ones in chatter.ts. */
  lines?: Partial<Record<ChatterKey, string[]>>;
}

export interface EnemyDef {
  id: string;
  name: string;
  radius: number; // in tiles, for drawing / hit size
  maxHp: number;
  speed: number;
  damage: number;
  attackInterval: number;
  attackRange: number; // tiles; under ~1 means melee
  accuracy: number; // only used by ranged attackers
  ranged: boolean;
  score: number;
}

/** Everyone available for selection. Pick up to SQUAD_SIZE on the mission setup screen. */
export const ROSTER: SoldierDef[] = [
  {
    id: 'rifleman', name: 'Hale', role: 'Rifleman', code: 'RFL', weapon: 'rifle',
    bio: 'Twelve years in. Steady, dependable, never first to panic.',
    lines: { kill: ['STEADY. ONE DOWN.'], hurt: ['JUST A SCRATCH. KEEP GOING.'] },
    maxHp: 100, speed: 3.2, range: 9, damage: 18, fireInterval: 0.5, accuracy: 0.8,
    skill: {
      kind: 'grenade', name: 'Frag Grenade', targeted: true,
      description: 'Throw a grenade that damages every enemy in the blast.',
      cooldown: 12, range: 7, radius: 2, damage: 70,
    },
  },
  {
    id: 'gunner', name: 'Brick', role: 'Machine Gunner', code: 'MG', weapon: 'lmg',
    bio: 'Carries the gun nobody else wants to carry. Likes it that way.',
    lines: { contact: ['KEEP \'EM COMING, {dir}!'], kill: ['NEXT!'] },
    maxHp: 140, speed: 2.4, range: 8, damage: 9, fireInterval: 0.14, accuracy: 0.5,
    skill: {
      kind: 'overdrive', name: 'Suppressing Fire', targeted: false,
      description: 'Fire three times as fast for a few seconds.',
      cooldown: 18, duration: 5,
    },
  },
  {
    id: 'sniper', name: 'Vega', role: 'Sniper', code: 'SNP', weapon: 'sniper',
    bio: 'Patient to a fault. Counts shots, not kills.',
    lines: { kill: ['ONE SHOT.', 'CONFIRMED.'], contact: ['TARGET {dir}. TRACKING.'] },
    maxHp: 70, speed: 3.0, range: 14, damage: 65, fireInterval: 1.6, accuracy: 0.95,
    skill: {
      kind: 'piercing', name: 'Piercing Round', targeted: true,
      description: 'A shot that passes through every enemy in a line until it hits a wall.',
      cooldown: 10, range: 18, damage: 140,
    },
  },
  {
    id: 'medic', name: 'Doc', role: 'Medic', code: 'MED', weapon: 'pistol',
    bio: 'Former paramedic. Never stops talking while working.',
    lines: { manDown: ['{name}! STAY WITH ME!'], hit: ['HEY! I\'M THE MEDIC!'] },
    maxHp: 90, speed: 3.4, range: 7, damage: 12, fireInterval: 0.6, accuracy: 0.7,
    skill: {
      kind: 'heal', name: 'Patch Up', targeted: false,
      description: 'Heal every soldier close to the medic, including the medic.',
      cooldown: 15, radius: 3.5, amount: 45,
    },
  },
  {
    id: 'engineer', name: 'Kowalski', role: 'Combat Engineer', code: 'ENG', weapon: 'rifle',
    bio: 'Can make a wall out of anything. Has done, more than once.',
    lines: { built: ['THAT\'LL HOLD. PROBABLY.', 'BUILT TO LAST. ISH.'] },
    maxHp: 110, speed: 3.0, range: 7, damage: 14, fireInterval: 0.55, accuracy: 0.7,
    buildSpeed: 2, fortifyDiscount: 1, trait: 'Builds twice as fast, and fortifications cost 1 less.',
    skill: {
      kind: 'claymore', name: 'Claymore', targeted: true,
      description: 'Plant a mine that blows when an enemy walks past it.',
      cooldown: 14, range: 5, radius: 2, damage: 100,
    },
  },
  {
    id: 'breacher', name: 'Ortiz', role: 'Breacher', code: 'BRC', weapon: 'shotgun',
    bio: 'First through every door. Shotgun, no subtlety.',
    lines: { contact: ['COME CLOSER, {dir}. CLOSER...'], kill: ['TOO CLOSE, PAL.'] },
    maxHp: 130, speed: 3.3, range: 4.5, damage: 30, fireInterval: 0.85, accuracy: 0.9,
    trait: 'Shotgun: short range, heavy damage.',
    skill: {
      kind: 'flashbang', name: 'Flashbang', targeted: true,
      description: 'Stun every enemy in the blast. They can\'t move or fight for a few seconds.',
      cooldown: 14, range: 6, radius: 2.5, duration: 3.5,
    },
  },
  {
    id: 'scout', name: 'Reyes', role: 'Scout', code: 'SCT', weapon: 'rifle',
    bio: 'Quietest person in any room. Sees everything twice.',
    lines: { contact: ['I SEE THEM. {dir}.'], exfil: ['LZ\'S THIS WAY. FOLLOW ME.'] },
    maxHp: 85, speed: 4.2, range: 9, damage: 15, fireInterval: 0.45, accuracy: 0.8,
    visionBonus: 5, trait: 'Fast, and sees 5 tiles further through the fog.',
    skill: {
      kind: 'flare', name: 'Recon Flare', targeted: true,
      description: 'Fire a flare that lights up an area through the fog of war.',
      cooldown: 12, range: 14, radius: 6, duration: 10,
    },
  },
  {
    id: 'radio', name: 'Sparks', role: 'Radio Operator', code: 'RTO', weapon: 'rifle',
    bio: 'Knows every pilot by voice. They answer when Sparks calls.',
    lines: { exfil: ['THAT\'S DUSTY ON THE NET. CHOPPER\'S COMING!'], aboard: ['GOOD TO SEE YOU, DUSTY!'] },
    maxHp: 95, speed: 3.2, range: 8, damage: 15, fireInterval: 0.5, accuracy: 0.75,
    trait: 'Can call in extra airdrops.',
    skill: {
      kind: 'airdrop', name: 'Call Supply Drop', targeted: true, autoable: false,
      description: 'Call an extra airdrop onto open ground. It lands a few seconds later.',
      cooldown: 60, range: 40,
    },
  },
];

export const SQUAD_SIZE = 4;
export const DEFAULT_SQUAD = ['rifleman', 'gunner', 'sniper', 'medic'];

export const ENEMIES: Record<string, EnemyDef> = {
  rusher: {
    id: 'rusher', name: 'Rusher', radius: 0.28,
    maxHp: 30, speed: 2.6, damage: 9, attackInterval: 0.8, attackRange: 0.75,
    accuracy: 1, ranged: false, score: 10,
  },
  gunman: {
    id: 'gunman', name: 'Gunman', radius: 0.3,
    maxHp: 45, speed: 1.8, damage: 9, attackInterval: 1.3, attackRange: 7,
    accuracy: 0.55, ranged: true, score: 20,
  },
  heavy: {
    id: 'heavy', name: 'Heavy', radius: 0.42,
    maxHp: 240, speed: 1.1, damage: 28, attackInterval: 1.2, attackRange: 0.9,
    accuracy: 1, ranged: false, score: 50,
  },
};

// COVER: multiplies the attacker's chance to hit. Walls and doorframes are full cover;
// windows (intact or broken) and crates are half cover. Applies to soldiers and enemies alike.
export const COVER_HIT_MULTIPLIER = { full: 0.4, half: 0.65, none: 1 } as const;

// DESTRUCTIBLE STRUCTURES: enemies smash through these when that beats walking round.
// breachCost = how many extra tiles of walking an enemy will accept to avoid smashing it.
export type StructureKind = 'window' | 'boarded' | 'sandbags';
export const STRUCTURES: Record<StructureKind, { hp: number; breachCost: number }> = {
  window: { hp: 60, breachCost: 6 },
  boarded: { hp: 180, breachCost: 12 },
  sandbags: { hp: 140, breachCost: 8 },
};
/** Climbing through a broken window is slower than walking. */
export const VAULT_SPEED_MULTIPLIER = 0.45;

// FORTIFY: a soldier spends supplies and a few seconds of work to build cover.
export const FORTIFY = {
  sandbags: { cost: 2, time: 3, name: 'SANDBAGS' },
  board: { cost: 2, time: 2.5, name: 'BOARD UP WINDOW' },
} as const;
export const START_SUPPLIES = 8;
export const SUPPLIES_PER_WAVE = 4;

// AUTO SKILLS: when a soldier's skill is set to AUTO, they use it when one of these is true.
export const AUTO_SKILL = {
  /** Suppressing Fire: this many visible enemies in weapon range (or any Heavy). */
  suppressMinEnemies: 3,
  /** Piercing Round: the shot line passes through this many enemies (or hits a Heavy). */
  pierceMinEnemies: 2,
  /** Frag Grenade: this many enemies inside the blast... */
  grenadeMinEnemies: 3,
  /** ...and no friendly soldier within the blast radius plus this many tiles. */
  grenadeSafetyTiles: 1,
  /** Patch Up: anyone nearby below this fraction of their health... */
  healBelowFraction: 0.5,
  /** ...or this much health missing in total across everyone nearby. */
  healMissingTotal: 70,
  /** Flashbang: this many enemies in the blast, or any melee enemy right next to a soldier. */
  flashMinEnemies: 3,
  /** Claymore: plant one when an attacker comes within this many tiles. */
  claymoreTriggerTiles: 7,
};

// FOG OF WAR: each soldier sees this many tiles further than their weapon reaches.
export const VISION_BEYOND_RANGE = 3;
/** How long an enemy stays visible after giving away its position by firing. */
export const MUZZLE_FLASH_REVEAL = 0.7;
/** How long a "last known position" marker lingers after an enemy slips out of sight. */
export const LAST_KNOWN_FADE = 4;

/** Gunmen fire from one spot for this long, then push forward for ADVANCE_TIME before engaging again. */
export const GUNMAN_HOLD_TIME = 5;
export const GUNMAN_ADVANCE_TIME = 1.6;

export const TIME_BETWEEN_WAVES = 10;
export const HEAL_BETWEEN_WAVES = 20;

// AIRDROPS: supply crates parachute onto open ground outside. A soldier must stand on one
// to open it, and whoever opens it gets the reward.
export const AIRDROP = {
  fallTime: 3, // seconds from "inbound" to landing
  openTime: 1.2, // seconds a soldier must stand on it
  lifetime: 120, // seconds before an unopened crate is lost
  minDistanceFromEntry: 5, // tiles: crates never land right on an enemy entry
  firstAfterWave: 1, // one drop each break between waves, starting after this wave
};

export type UpgradeKind = 'weapon' | 'armour' | 'optics' | 'medkit' | 'supplies' | 'ammo' | 'satellite';

export const UPGRADES: Record<UpgradeKind, { name: string; short: string; weight: number; description: string; max?: number }> = {
  weapon: { name: 'WEAPON UPGRADE', short: 'WPN', weight: 3, max: 3, description: '+25% damage for the soldier who opens it' },
  armour: { name: 'BODY ARMOUR', short: 'ARM', weight: 3, max: 3, description: '+30 max HP (and healed) for the soldier who opens it' },
  optics: { name: 'OPTICS', short: 'OPT', weight: 2, max: 2, description: '+2 range and better accuracy for the soldier who opens it' },
  medkit: { name: 'MEDICAL KIT', short: 'MED', weight: 2, description: 'Fully heals every soldier in the squad' },
  supplies: { name: 'BUILDING SUPPLIES', short: 'SUP', weight: 3, description: '+6 supplies for fortifications' },
  ammo: { name: 'AMMO & CHARGES', short: 'AMO', weight: 2, description: 'Every soldier\'s skill is ready again' },
  // only dropped with fog of war on, and at most once a mission
  satellite: { name: 'SATELLITE UPLINK', short: 'SAT', weight: 2, description: 'Satellite coverage: enemies in the open show through the fog for the rest of the mission' },
};

// EXTRACTION: after the map's last wave, a helicopter is sent to the landing zone (X tiles).
export const EXTRACTION = {
  chopperEta: 45, // seconds until it lands
  groundTime: 30, // seconds it waits on the ground before leaving
  departTime: 6, // seconds from dust off until it is out of sight (the mission ends then)
  trickleInterval: 3.5, // a fresh enemy arrives this often while you're extracting
};

// DIGGING IN: from this wave on, some gunmen head for the landing zone instead of the squad,
// take cover there and wait. They don't count towards clearing a wave, so they build up.
export const DIG_IN = {
  fromWave: 3,
  radius: 7, // tiles from the landing zone they may dig in
  maxAlive: 8, // no more than this many dug in at once; extra gunmen attack instead
};

// UNPREDICTABLE ROUTES: some attackers swing out to a flank instead of taking the shortest
// path, and some hang back for a moment before advancing, so a wave doesn't arrive as one clump.
export const FLANK = {
  /** Chance per enemy type of taking a flanking route. */
  chance: { rusher: 0.45, gunman: 0.3, heavy: 0.15 } as Record<string, number>,
  /** The flanking waypoint is this far round from the direct approach (degrees)... */
  minAngle: 50,
  maxAngle: 110,
  /** ...and this far from the squad (tiles). */
  minDist: 6,
  maxDist: 12,
  /** Chance of hesitating at the start, and for at most how long (seconds). */
  hesitateChance: 0.4,
  hesitateMax: { rusher: 2.5, gunman: 1.5, heavy: 0.6 } as Record<string, number>,
};

export type WaveKind = 'MIXED' | 'ASSAULT' | 'FIREFIGHT' | 'HEAVY' | 'ALL SIDES';

export interface WavePlan {
  number: number;
  kind: WaveKind;
  /** Entry zone ids ('1'-'4') the wave will come from. */
  zones: string[];
  types: string[];
  /** How many of the gunmen will dig in near the landing zone instead of attacking. */
  dugIn: number;
  hpScale: number;
  spawnInterval: number;
}

/** Plan wave n (1-based): where it comes from, what kind of attack it is, and who is in it. */
export function planWave(n: number, zoneIds: string[], rng: Rng): WavePlan {
  const pick = <T>(arr: T[]) => rng.pick(arr);
  const shuffled = rng.shuffle([...zoneIds]);

  let kind: WaveKind;
  let zoneCount: number;
  if (n === 1) { kind = 'MIXED'; zoneCount = 1; }
  else if (n % 5 === 0) { kind = 'ALL SIDES'; zoneCount = zoneIds.length; }
  else if (n % 4 === 0) { kind = 'HEAVY'; zoneCount = 1; }
  else { kind = pick<WaveKind>(['MIXED', 'ASSAULT', 'FIREFIGHT']); zoneCount = n <= 3 ? pick([1, 2]) : 2; }

  const total = 4 + n * 2;
  const rushShare = kind === 'ASSAULT' ? 0.75 : kind === 'FIREFIGHT' ? 0.25 : 0.5;
  const rushers = Math.round(total * rushShare);
  const gunmen = total - rushers;
  const heavies = Math.floor(n / 3) + (kind === 'HEAVY' ? 2 : 0);

  const types: string[] = [];
  for (let i = 0; i < rushers; i++) types.push('rusher');
  for (let i = 0; i < gunmen; i++) types.push('gunman');
  for (let i = 0; i < heavies; i++) types.push('heavy');
  rng.shuffle(types);
  return {
    number: n,
    kind,
    zones: shuffled.slice(0, Math.min(zoneCount, zoneIds.length)).sort(),
    types,
    dugIn: n >= DIG_IN.fromWave ? Math.min(gunmen, 1 + Math.floor((n - DIG_IN.fromWave) / 2)) : 0,
    hpScale: 1 + (n - 1) * 0.08,
    spawnInterval: Math.max(0.25, 0.9 - n * 0.04),
  };
}
