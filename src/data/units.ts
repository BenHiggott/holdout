// UNIT & ENEMY DEFINITIONS
// All balance numbers live here. Distances are in tiles, times in seconds.

export type SkillKind = 'grenade' | 'overdrive' | 'piercing' | 'heal';

export interface SkillDef {
  kind: SkillKind;
  name: string;
  description: string;
  cooldown: number;
  targeted: boolean; // needs the player to click a target point
  range?: number;
  radius?: number;
  damage?: number;
  amount?: number;
  duration?: number;
}

export interface SoldierDef {
  id: string;
  name: string;
  role: string;
  color: number;
  maxHp: number;
  speed: number; // tiles per second
  range: number;
  damage: number;
  fireInterval: number;
  accuracy: number; // 0..1 base chance to hit
  skill: SkillDef;
}

export interface EnemyDef {
  id: string;
  name: string;
  color: number;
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

export const SQUAD: SoldierDef[] = [
  {
    id: 'rifleman', name: 'Hale', role: 'Rifleman', color: 0x4fa3ff,
    maxHp: 100, speed: 3.2, range: 8, damage: 18, fireInterval: 0.5, accuracy: 0.8,
    skill: {
      kind: 'grenade', name: 'Frag Grenade', targeted: true,
      description: 'Throw a grenade that damages every enemy in the blast.',
      cooldown: 12, range: 7, radius: 2, damage: 70,
    },
  },
  {
    id: 'gunner', name: 'Brick', role: 'Machine Gunner', color: 0xf2c14e,
    maxHp: 140, speed: 2.4, range: 7, damage: 9, fireInterval: 0.14, accuracy: 0.5,
    skill: {
      kind: 'overdrive', name: 'Suppressing Fire', targeted: false,
      description: 'Fire three times as fast for a few seconds.',
      cooldown: 18, duration: 5,
    },
  },
  {
    id: 'sniper', name: 'Vega', role: 'Sniper', color: 0xb57bff,
    maxHp: 70, speed: 3.0, range: 14, damage: 65, fireInterval: 1.6, accuracy: 0.95,
    skill: {
      kind: 'piercing', name: 'Piercing Round', targeted: true,
      description: 'A shot that passes through every enemy in a line until it hits a wall.',
      cooldown: 10, range: 18, damage: 140,
    },
  },
  {
    id: 'medic', name: 'Doc', role: 'Medic', color: 0x5fd38d,
    maxHp: 90, speed: 3.4, range: 6, damage: 12, fireInterval: 0.6, accuracy: 0.7,
    skill: {
      kind: 'heal', name: 'Patch Up', targeted: false,
      description: 'Heal every soldier close to the medic (including the medic).',
      cooldown: 15, radius: 3.5, amount: 45,
    },
  },
];

export const ENEMIES: Record<string, EnemyDef> = {
  runner: {
    id: 'runner', name: 'Runner', color: 0xe0504a, radius: 0.28,
    maxHp: 30, speed: 2.6, damage: 9, attackInterval: 0.8, attackRange: 0.75,
    accuracy: 1, ranged: false, score: 10,
  },
  shooter: {
    id: 'shooter', name: 'Shooter', color: 0xff9a3c, radius: 0.3,
    maxHp: 45, speed: 1.8, damage: 8, attackInterval: 1.3, attackRange: 7,
    accuracy: 0.5, ranged: true, score: 20,
  },
  brute: {
    id: 'brute', name: 'Brute', color: 0x9b2335, radius: 0.42,
    maxHp: 240, speed: 1.1, damage: 28, attackInterval: 1.2, attackRange: 0.9,
    accuracy: 1, ranged: false, score: 50,
  },
};

// Cover halves the chance of a ranged enemy hitting a soldier.
export const COVER_HIT_MULTIPLIER = 0.5;
export const TIME_BETWEEN_WAVES = 10;
export const HEAL_BETWEEN_WAVES = 20;

/** Which enemies make up wave n (1-based), and how tough they are. */
export function waveComposition(n: number): { types: string[]; hpScale: number; spawnInterval: number } {
  const types: string[] = [];
  const runners = 4 + n * 2;
  const shooters = Math.floor((n - 1) * 1.5);
  const brutes = Math.floor(n / 3);
  for (let i = 0; i < runners; i++) types.push('runner');
  for (let i = 0; i < shooters; i++) types.push('shooter');
  for (let i = 0; i < brutes; i++) types.push('brute');
  // shuffle so the wave arrives mixed
  for (let i = types.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [types[i], types[j]] = [types[j], types[i]];
  }
  return {
    types,
    hpScale: 1 + (n - 1) * 0.08,
    spawnInterval: Math.max(0.25, 0.9 - n * 0.04),
  };
}
