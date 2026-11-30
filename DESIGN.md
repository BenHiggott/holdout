# Holdout: Design Notes

## Vision
A 2D top-down tactical survival shooter. The player is a **commander**, not a shooter: they position soldiers within a building or area, choose who stands where, and use each soldier's skills to hold back endless, escalating waves.

- **Influences:** tower defence (placement and choke points), Call of Duty survival mode (escalating waves), XCOM 2 (distinct soldiers, skills, cover, attachment to your squad).
- **Pacing:** real-time with pause. Soldiers fire automatically and the player can pause at any moment to issue orders.
- **Target platform:** PC on Steam eventually. It is browser-first while prototyping.
- **Art direction:** 16-bit pixel art in the long run. It uses placeholder shapes for now, and rendering is kept in one place so sprites can replace it.

## Current prototype (v0.1)
- One building level, defined in text (`src/data/map.ts`).
- Four soldiers, each with one active skill:
  - Hale (Rifleman): Frag Grenade
  - Brick (Machine Gunner): Suppressing Fire
  - Vega (Sniper): Piercing Round
  - Doc (Medic): Patch Up
- Three enemy types: Runner (fast melee), Shooter (ranged), Brute (slow tank).
- Endless waves with growing size and toughness, a setup phase before wave 1, and a short break between waves with a small heal.
- Line of sight, directional cover against ranged attacks, and choke points at doors and windows.

## Roadmap ideas (rough order)
1. Feel and clarity: cover indicators, damage numbers, sound effects, a better game-over summary.
2. More tactics: soldier facing and overwatch arcs, friendly fire on grenades, enemies breaching windows and doors, destructible cover.
3. Between-wave choices: spend points on upgrades, new equipment, and recruiting or reviving soldiers.
4. Progression: persistent unlocks between runs, multiple maps.
5. Characters: backstories, barks and dialogue, a story mode.
6. Art and audio: 16-bit sprites, tiles, animation, music.
7. Steam: desktop packaging, saves, settings, achievements.

## Conventions
- Balance numbers belong in `src/data/units.ts`, not inline in game logic.
- Levels are text maps. Every row must be the same width, and the legend is at the top of `map.ts`.
- Run `npm run build` (it type-checks first) before committing.
