# Holdout (working title)

A real-time-with-pause tactical survival game. You command a small squad defending a building against ever-growing waves of enemies.
Influences: tower defence, Call of Duty's survival mode, and XCOM 2.

Built with [Phaser 3](https://phaser.io) and TypeScript. It runs in the browser now and can later be packaged as a desktop game for Steam.

## Playing

The game opens on the **mission setup screen**. Pick a map, check your squad, set fog of war, and **Deploy**. Clicking a soldier there decides whether their skill starts on AUTO.

| Action | Control |
| --- | --- |
| Select soldier | Click them, click their card, or press 1–4 |
| Move selected soldier | Click a floor tile |
| Use selected soldier's skill | Q, or click the selected soldier's card again |
| Switch selected soldier's skill between AUTO and manual | A |
| Fortify (sandbags, or board up a window) | B, then click a floor tile or a window |
| Cancel a skill or fortify order, then deselect | Right-click or ESC (once cancels, twice deselects) |
| Pause / resume (you can still give orders while paused) | SPACE |
| Start the next wave now | ENTER |
| Back to mission setup (before wave 1, or after defeat) | M |
| Fog of war on / off | F |
| Redeploy on the same map after defeat | R or click |

**Maps:** Blockhouse, Offices, Warehouse and Farmstead. Each has four named enemy entry zones.

**Waves:** before each wave, an intel report (top bar and comms log) says what's coming and from where, for example "WAVE 03: ASSAULT FROM NORTH ROAD + EAST FIELD". The active entry zones pulse amber on the map.

| Wave type | What it is |
| --- | --- |
| Mixed | Half Rushers, half Gunmen |
| Assault | Mostly Rushers |
| Firefight | Mostly Gunmen |
| Heavy | Extra Heavies, every 4th wave |
| All Sides | Every entry zone at once, every 5th wave |

**Tactics**
- Walls and vehicles block movement and sight.
- Windows, crates, desks, sandbags and low walls block movement, but you can see and shoot over them.
- Soldiers **lean out** of cover to fire, so a soldier in a doorway can cover a corridor while the doorframe protects them.
- Hover over a tile to see its cover. A solid amber bar is **full cover** (walls, vehicles, boarded windows). A broken bar is **half cover** (windows, crates, desks, sandbags, low walls).
- A soldier being shot at shows their cover on their unit card. **FLANKED** means no cover from that side.
- Enemies will **smash through** windows, boards and sandbags when that's quicker than walking round. Broken windows stay open.
- Soldiers don't shoot while moving or building.

**Auto skills:** with AUTO on (the default), each soldier uses their skill when it's worth it, and only on enemies they can see.
- Sniper: fires the Piercing Round when the shot passes through 2+ enemies or hits a Heavy.
- Machine Gunner: opens Suppressing Fire when 3+ enemies, or a Heavy, are in range.
- Rifleman: throws a grenade at a cluster of 3+ enemies, but never with a friendly soldier near the blast.
- Medic: uses Patch Up when someone nearby is below half health, or the group is missing 70+ HP between them.

You can still use any skill yourself at any time. The thresholds are in `AUTO_SKILL` in `src/data/units.ts`.

**Fortify:** each costs 2 supplies. You start with 8 and earn 4 more each wave.
- **Sandbags** take 3 seconds to build and give half cover.
- **Boarding up a window** takes 2.5 seconds. It turns the window into full cover that blocks sight both ways and takes enemies much longer to smash.

The soldier walks over and works, so building mid-wave is a risk. Cancelling an order (by giving the soldier a move order) refunds the supplies.

**Fog of war:** you only see what your soldiers can see.
- Enemy gunfire gives away the shooter's position for a moment.
- An amber ping marks something smashing a window or barricade out of sight.
- A fading diamond marks an enemy's last known position.

## Running it yourself

You need [Node.js](https://nodejs.org) (version 20 or newer).

```bash
npm install
npm run dev         # starts a local server, open the link it prints
npm run build       # produces a playable build in dist/
npm run check-maps  # checks every map is valid and every entry zone can reach the squad
```

## Running it yourself

You need [Node.js](https://nodejs.org) (version 20 or newer).

```bash
npm install
npm run dev      # starts a local server, open the link it prints
npm run build    # produces a playable build in dist/
```

## Where things live

| File | What it holds |
| --- | --- |
| `src/data/map.ts` | Every level as text, one character per tile, with zone names and briefings. Run `npm run check-maps` after editing. |
| `src/data/units.ts` | Every balance number: soldiers, enemies, skills, cover, structures, fortify costs, supplies, fog, and wave planning. |
| `src/core/grid.ts` | Tiles, line of sight, cover, destructible structures, pathfinding. |
| `src/core/entities.ts` | Soldier and enemy state. |
| `src/scenes/MenuScene.ts` | The mission setup screen: map choice, squad, options. |
| `src/scenes/GameScene.ts` | The game rules, controls and soldier skill AI. |
| `src/ui/Renderer.ts` | Everything drawn on screen: map, units, effects, HUD. |
| `src/ui/theme.ts` | Every colour and the font. Change the look here. |
| `DESIGN.md` | The design vision and roadmap. |
