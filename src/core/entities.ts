import type { EnemyDef, SoldierDef } from '../data/units';
import type { Point } from './grid';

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

  constructor(public def: SoldierDef, pos: Point, tile: Point) {
    this.hp = def.maxHp;
    this.x = pos.x;
    this.y = pos.y;
    this.dest = tile;
  }

  get alive() { return this.hp > 0; }
  get moving() { return this.path.length > 0; }
}

let nextEnemyId = 1;

export class Enemy {
  readonly id = nextEnemyId++;
  hp: number;
  maxHp: number;
  attackTimer = 0;
  hitFlash = 0;

  constructor(public def: EnemyDef, public x: number, public y: number, hpScale: number) {
    this.maxHp = Math.round(def.maxHp * hpScale);
    this.hp = this.maxHp;
    this.attackTimer = Math.random() * def.attackInterval;
  }

  get alive() { return this.hp > 0; }
}

export interface Tracer { x1: number; y1: number; x2: number; y2: number; color: number; life: number; maxLife: number; width: number }
export interface Blast { x: number; y: number; radius: number; color: number; life: number; maxLife: number }
