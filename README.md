# Holdout (working title)

A real-time-with-pause tactical survival game. You command a small squad defending a building against waves of enemies, then fight your way out to an extraction helicopter.
Influences: tower defence, Call of Duty's survival mode, and XCOM 2.

Built with [Phaser 3](https://phaser.io) and TypeScript. It runs in the browser now and can later be packaged as a desktop game for Steam.

## A mission, start to finish

1. **Mission setup.**
   - Pick an operation (map).
   - Pick up to four soldiers from a roster of eight.
   - Decide which soldiers use their skill on their own (AUTO).
   - Set fog of war, then **Deploy**.
2. **Hold.** Survive the map's waves (8–10). Each one is announced in advance with its type and the entry zones it will come from.
3. **Take risks for airdrops.** Between waves, supply crates parachute onto open ground outside. A soldier has to walk out and stand on one to open it, and that soldier gets the reward.
4. **Extract.** After the final wave a helicopter heads for the map's landing zone (marked H).
   - Get your soldiers onto it before it leaves.
   - The enemy keeps coming while you run for it.
   - From wave 3, some Gunmen dig in around the landing zone instead of attacking. They build their own sandbags, and they pile up unless you go out and clear them.

## Controls

| Action | Control |
| --- | --- |
| Select soldier | Click them, click their card, or press 1–4 |
| Move selected soldier | Click a floor tile |
| Use selected soldier's skill | Q, or click the selected soldier's card again |
| Switch selected soldier's skill between AUTO and manual | A |
| Fortify (sandbags, or board up a window) | B, then click a floor tile or a window |
| Cancel a skill or fortify order, then deselect | Right-click or ESC (once cancels, twice deselects) |
| Open an airdrop | Move a soldier onto the crate and wait a moment |
| Pause / resume (you can still give orders while paused) | SPACE |
| Start the next wave now | ENTER |
| Back to mission setup (before wave 1, or after the mission) | M |
| Fog of war on / off | F |
| Redeploy on the same map after the mission | R or click |

## The roster

| Soldier | Role | Skill | Notes |
| --- | --- | --- | --- |
| Hale | Rifleman | Frag Grenade | All-rounder |
| Brick | Machine Gunner | Suppressing Fire (triple fire rate) | Tough, slow |
| Vega | Sniper | Piercing Round (hits everything in a line) | Long range, fragile |
| Doc | Medic | Patch Up (heals everyone nearby) | |
| Kowalski | Combat Engineer | Claymore (a mine that blows when an enemy passes) | Builds twice as fast; fortifications cost 1 less |
| Ortiz | Breacher | Flashbang (stuns enemies in the blast) | Shotgun: short range, heavy damage |
| Reyes | Scout | Recon Flare (lights up an area through the fog) | Fast, and sees 5 tiles further |
| Sparks | Radio Operator | Call Supply Drop (an extra airdrop where you choose) | Manual only |

**Auto skills:** with AUTO on (the default), soldiers use their skill when it's worth it, and only on enemies they can see.
- Sniper: shoots through 2+ enemies or a Heavy.
- Machine Gunner: suppresses when 3+ enemies, or a Heavy, are in range.
- Rifleman: throws a grenade at a cluster of 3+, never with a friendly soldier near the blast.
- Breacher: flashbangs a cluster of 3+, or a melee enemy right next to a soldier.
- Engineer: plants a mine in the path of an enemy closing in.
- Scout: fires a flare at the last place an enemy was seen, or over the landing zone during extraction.
- Medic: heals when someone nearby is below half health.

The thresholds are in `AUTO_SKILL` in `src/data/units.ts`.

## Airdrop contents

You can see what a crate holds before you go for it.

| Crate | Effect | Stacks |
| --- | --- | --- |
| Weapon upgrade | +25% damage for whoever opens it | Up to 3 |
| Body armour | +30 max HP for whoever opens it | Up to 3 |
| Optics | +2 range and better accuracy for whoever opens it | Up to 2 |
| Medical kit | Fully heals the whole squad | |
| Building supplies | +6 supplies | |
| Ammo & charges | Every skill is ready again | |

Upgrades show on the soldier's card, e.g. `WPN1 ARM2`. A crate left unopened for two minutes is lost.

## Maps

| Map | Waves | What it's about |
| --- | --- | --- |
| Blockhouse | 8 | A furnished four-room block, two corridors, a lot of glass |
| Offices | 8 | Small rooms off crossing corridors, four entrances |
| Warehouse | 10 | An open hall with shelving aisles and wide loading bays |
| Farmstead | 8 | A farmhouse and a barn across an open yard |
| Compound | 10 | A walled yard with firing slits, a central HQ and guard huts |
| Rail Depot | 8 | A station hall above the tracks, with long carriages as cover |
| Village | 8 | A street of small cottages around a stone church |

## Tactics

- Walls and vehicles block movement and sight.
- Windows, crates, desks, sandbags and low walls block movement, but you can see and shoot over them.
- Soldiers **lean out** of cover to fire, so a soldier in a doorway can cover a corridor while the doorframe protects them.
- Hover over a tile to see its cover. A solid amber bar is **full cover**; a broken bar is **half cover**.
- **FLANKED** on a unit card means the soldier is being shot at from a side with no cover.
- Enemies **smash through** windows, boards and sandbags when that's quicker than walking round. Broken windows stay open.
- Soldiers don't shoot while moving, building or opening a crate.

## Fortify and fog of war

**Fortify:** each costs 2 supplies (1 for the Engineer). You start with 8 and earn 4 more each wave.
- **Sandbags:** 3 seconds to build, half cover.
- **Boarding up a window:** 2.5 seconds. It becomes full cover that blocks sight both ways.

**Fog of war:** you only see what your soldiers (or a flare) can see.
- Enemy gunfire gives away the shooter.
- An amber ping marks something smashing a window out of sight.
- A fading diamond marks an enemy's last known position.

## Running it yourself

You need [Node.js](https://nodejs.org) (version 20 or newer).

```bash
npm install
npm run dev         # starts a local server, open the link it prints
npm run build       # type-checks, then produces a playable build in dist/
npm test            # runs the unit tests (rules, pathfinding, skills, airdrops, extraction)
npm run check-maps  # checks every map: entry zones and the landing zone must be reachable
npm run simulate    # plays hands-off missions on every map and reports how far the squad gets
```

`npm run simulate` takes options:

```bash
npm run simulate -- --map village --runs 30
```

```bash
npm run simulate -- --squad engineer,breacher,scout,radio --seed 7
```

Every mission uses a seeded random number generator, so a given seed always plays out the same way. GitHub runs the build, the tests and the map check on every push (`.github/workflows/ci.yml`).

The game remembers your last mission setup (map, squad, auto skills, fog) in the browser. It pauses itself if the window loses focus mid-mission.

## How the code is organised

The game rules and the display are kept separate. `src/sim/` holds the whole simulation and has no dependency on Phaser or the browser. That is what lets the tests and the simulator play missions without opening a page. The Phaser scenes turn clicks and keys into orders, step the simulation, and draw it.

| File | What it holds |
| --- | --- |
| `src/data/map.ts` | Every level as text, one character per tile, plus zone names, wave count, landing zone and floor style. |
| `src/data/units.ts` | Every balance number: the roster, enemies, skills, cover, structures, fortify costs, airdrops and upgrades, extraction, digging in, fog, and wave planning. |
| `src/data/validateMap.ts` | The map checks used by `check-maps` and the tests. |
| `src/core/grid.ts` | Tiles, line of sight, cover, destructible structures, pathfinding. |
| `src/core/entities.ts` | Soldier, enemy, airdrop, mine and flare state. |
| `src/core/rng.ts` | The seeded random number generator. |
| `src/sim/Mission.ts` | One mission's state and rules: orders, waves, airdrops, fortifying, fog of war, extraction. |
| `src/sim/combat.ts` | Soldiers and enemies each tick: moving, shooting, smashing through, digging in, mines. |
| `src/sim/skills.ts` | What each skill does, and the AI that uses them on AUTO. |
| `src/scenes/MenuScene.ts` | Mission setup: operation list, squad selection, options. |
| `src/scenes/GameScene.ts` | The mission screen: input, selection, pause. It drives a `Mission`. |
| `src/scenes/settings.ts` | Remembering the player's mission setup. |
| `src/ui/Renderer.ts` | Everything drawn during a mission: units, effects, HUD. |
| `src/ui/terrain.ts` | Textured walls, floors, ground, vehicles and the landing pad. |
| `src/ui/figures.ts` | Soldier and enemy figures, the helicopter and supply crates. |
| `src/ui/theme.ts`, `src/ui/layout.ts` | Every colour, the font, and screen layout. |
| `tests/` | Unit tests (vitest). |
| `scripts/` | `check-maps` and `simulate`. |
| `DESIGN.md` | The design vision and roadmap. |
