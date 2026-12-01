# Holdout: Design Notes

## Vision
A 2D top-down tactical survival shooter. The player is a **commander**, not a shooter: they pick a squad, position soldiers within a building or area, use each soldier's skills to hold back escalating waves, and then get the survivors out.

- **Influences:** tower defence (placement and choke points), Call of Duty survival mode (escalating waves), XCOM 2 (distinct soldiers, skills, cover, attachment to your squad).
- **Pacing:** real-time with pause. Soldiers fire automatically and the player can pause at any moment to issue orders.
- **Core tension:** hunkering down is safe, but the game keeps pulling you outside.
  - Airdrops land on open ground.
  - Enemies dig in around the landing zone over time.
  - Every mission ends with a run to the extraction helicopter.
- **Target platform:** PC on Steam eventually. It is browser-first while prototyping.
- **Art direction:** a greyscale military command console.
  - DOS-terminal type, scanlines, map grid references. Amber is the single accent for selection and warnings. (This replaced an earlier 16-bit pixel-art idea.)
  - FLIR thermal imaging: enemies are white-hot human figures, and their weapons read dark (cold metal).
  - Soldiers are top-down figures with NATO-style friendly tags and an IFF strobe.
  - Walls, floors and vehicles are procedurally textured: brick, concrete block or stone; tile, concrete or plank.
  - Colours live in `src/ui/theme.ts`. Drawing lives in `src/ui/` (Renderer, terrain, figures).

## Current prototype (v0.8)
- **Mission setup:**
  - An operations list with a large map preview showing the squad start, enemy entries and landing zone.
  - Squad selection: 4 from a roster of 8, each with stats, skill, trait and a line of background.
  - A per-soldier AUTO skill toggle, a fog of war toggle, and Deploy.
- **Seven maps,** each a text layout in `src/data/map.ts` with four named entry zones, a wave count (8–10), a named landing zone (X tiles), a floor style and a briefing.
  - Every map is 64×38 tiles, much bigger than the 40×22 screen. The buildings sit in a lot of outdoor space: grass, roads, trees and rocks (full cover, block sight) and water (blocks movement, not sight).
  - BLOCKHOUSE: the original block, furnished, by a crossroads. Woods to the north-west, fields and the LZ to the east.
  - OFFICES: small rooms off two crossing corridors, in a city grid with a car park to the south.
  - WAREHOUSE: an open hall with shelving aisles and loading bays, a container yard and a rail spur.
  - FARMSTEAD: a farmhouse and a barn among fields, hedgerows, an orchard and a pond.
  - COMPOUND: a walled yard with firing slits, a central HQ, two guard huts and four gates, on open rocky ground.
  - RAIL DEPOT: a station hall above two lines of track. Parked carriages form long walls of cover with gaps.
  - VILLAGE: a high street of weak cottages around a stone church. A stream crosses the map with two bridges.
- **Getting around a big map:** the camera scrolls (arrow keys, middle-drag, minimap). A minimap, arrows at the screen edge (soldiers, crates, entry zones, the LZ with its countdown) and grid references along the edges keep you oriented.
- **Commanding a group:** drag a box, Shift-click, or press G for the whole squad. A group move spreads the soldiers over separate tiles around the point clicked, each going to the nearest free spot, and the preview shows where each will stand.
- **Mission structure:**
  - Setup, then a fixed number of waves, then extraction.
  - Each wave has a type (Mixed, Assault, Firefight, Heavy, All Sides) and named entry zones, announced in advance.
- **Extraction:**
  - After the final wave, the helicopter is called. A banner announces it, and a countdown panel shows the time to arrival (45s), then the time left on the ground (30s).
  - Soldiers who step onto the LZ while it is down go **on board**. Their cards say ON BOARD until it is safely away.
  - It takes off when time runs out or everyone is aboard. The camera follows it, and the mission ends only when it is off the screen. Anyone still on the ground shouts after it and is **captured**.
  - Fresh enemies keep arriving throughout.
  - The result is Mission Complete (with how many got out and how many were captured), Extraction Failed (nobody made it aboard), or Squad Lost.
- **Digging in:** from wave 3, one or more Gunmen per wave head for the landing zone instead of the squad.
  - They take positions with cover, or build sandbags where there is none, and wait.
  - They don't count towards clearing a wave, so they accumulate.
  - Clearing them early means sallying out; leaving them means a harder extraction.
  - At most 8 are dug in at once (`DIG_IN.maxAlive`); beyond that, gunmen attack instead.
- **Airdrops:**
  - One crate per break between waves. The Radio Operator can call in more.
  - Crates land on open ground outside, away from enemy entries, 5–14 tiles' walk from the squad.
  - The contents are shown. A soldier must stand on the crate briefly to open it, and the opener gets personal upgrades.
  - Contents: weapon (+25% damage), armour (+30 HP) and optics (+range and accuracy), plus squad-wide medkits, supplies and skill recharges.
  - **Satellite uplink:** for the rest of the mission, enemies out in the open show through the fog as satellite track boxes. Enemies inside buildings stay hidden, so buildings become the enemy's cover from orbit. Only dropped with fog on, once a mission.
  - Unopened crates are lost after two minutes.
- **Roster (8):**
  - Hale (Rifleman): Frag Grenade
  - Brick (Machine Gunner): Suppressing Fire
  - Vega (Sniper): Piercing Round
  - Doc (Medic): Patch Up
  - Kowalski (Engineer): Claymore. Builds 2× faster, and fortifications cost 1 less.
  - Ortiz (Breacher): Flashbang (stun). Shotgun.
  - Reyes (Scout): Recon Flare (lights the fog). Fast, with +5 vision.
  - Sparks (Radio Operator): Call Supply Drop. Manual only.

  The skills are first drafts and still need a proper design pass.
  - **Auto skills** (on by default, A toggles): soldiers use their own skill when a good opportunity appears among the enemies they can see. Thresholds are in `AUTO_SKILL`.
- **Three enemy types:**
  - Rusher: fast, melee
  - Gunman: ranged. Pushes forward periodically, or digs in by the landing zone.
  - Heavy: slow tank

  Enemies are less predictable than a straight rush:
  - Some swing out to one side before closing in: 45% of Rushers, 30% of Gunmen, 15% of Heavies. They come from 50–110° off the direct approach, through open ground 6–12 tiles from the squad.
  - Some hesitate for a moment after arriving, so a wave arrives staggered.
  - The numbers are in `FLANK`.
- **Sound:** synthesised in the browser (`src/ui/Sound.ts`) by watching the mission: gunfire (friendly, hostile, sniper), explosions, flashbangs, breaching, building, radio squelch on every spoken line, a klaxon at each wave, and helicopter rotors. Panned and quietened by distance from the view. S mutes it.
- **Radio chatter:** soldiers call out contacts with a compass direction, Heavies, kills, being hit, a squadmate going down, crates, fortifications and the helicopter.
  - Each line shows in a speech bubble over the soldier and in the comms log.
  - Each kind of line has its own cooldown, and there is a short gap between any two lines. Urgent lines (skills, man down, extraction) skip the gap.
  - Every soldier has some personal lines alongside the shared ones (`src/data/chatter.ts`, `lines` in the roster).
- **Fortify:** a soldier spends supplies and a few seconds of work to place sandbags or board up a window. Supplies start at 8, with +4 per wave cleared.
- **Fog of war:** only what the squad (and flares) can see is shown, with muzzle-flash reveals, noise pings and last-known-position markers. F toggles it.

### Combat rules
- **Line of fire and leaning:** a unit can fire from its own tile, or lean half a tile out to any open side. A soldier tucked into a doorway can therefore shoot down a corridor while the doorframe protects them. Enemies can hit a leaning soldier, but cover still applies.
- **Cover:** comes only from obstacles directly beside a unit (not diagonal), on the side the shot comes from (within 60 degrees).
  - Walls, doorframes, vehicles and boarded windows give **full cover**: the attacker's hit chance ×0.4.
  - Windows, crates, desks, sandbags and low walls give **half cover**: ×0.65.
  - Cover applies to enemies too.
- **Flanked:** a soldier being shot at with no cover on that side. The HUD shows it in red.
- **Destructible structures:** windows, boarded windows and sandbags have health. Enemies path through one when going round would cost more than a set number of extra tiles, and smash it on the way. The thresholds are about 6 tiles for windows, 8 for sandbags and 12 for boards.
  - A broken window stays open, gives half cover, can be seen through, and is slow to vault.
  - Destroyed sandbags leave bare floor.
  - Boarded windows block sight both ways. This is the trade-off: a boarded window is safe, but nobody can shoot through it.
- **Range:** no soldier is outranged by enemy rifles, so you can always shoot back.
- Soldiers don't shoot while moving, building or opening a crate.

## Roadmap ideas (rough order)
1. **Balance and feel.**
   - Playtest wave counts, dig-in rates, airdrop frequency and the extraction timer on each map.
   - Damage numbers. Proper recorded sound to replace the synthesised effects.
   - A proper design pass on every skill.
2. **More tactics.**
   - Soldier stances: hold fire to stay hidden, overwatch.
   - Closable doors, more fortification types (wire, firing slits), repairing structures.
   - Friendly fire on grenades, enemies that seek cover, enemy specialists (grenadiers, snipers).
3. **Campaign layer.**
   - Persistent soldiers who gain experience and carry upgrades between missions.
   - Wounded and killed soldiers who stay gone, and recruiting replacements.
   - Loadouts on the setup screen.
4. **More intel.** Satellite coverage is in, as an airdrop. Next ideas: a UAV sweep that briefly shows indoors too, motion sensors on entry routes, and making intel a loadout choice in a campaign.
5. **Characters:** expand the roster bios and chatter into backstories and dialogue, and a story mode.
6. **Art and audio:** more figure detail and animation, ambient audio and music.
7. **Steam:** desktop packaging, saves, settings, achievements.

## Conventions
- Balance numbers belong in `src/data/units.ts`, not inline in game logic.
- Game rules belong in `src/sim/` and must not import Phaser or touch the browser. Anything the display needs to react to, such as screen shake, goes out through `Mission.events`.
- All randomness in the simulation goes through `mission.rng`, never `Math.random`, so seeded runs repeat exactly.
- Levels are text maps with the legend at the top of `map.ts`. They are 64×38 at the moment, but any size works. Run `npm run check-maps` after editing a map.
- The tests use their own small map (`tests/fixtures.ts`), so editing the real maps doesn't break them.
- Before committing, run `npm run build` (it type-checks first) and `npm test`.
- After a balance change, run `npm run simulate` and compare against the baseline below.
- Automated browser tests can fast-forward a mission by setting `scene.speed` (1–8 simulation steps per frame) on the Game scene.

## Balance baseline

These are hands-off results: the default squad holds its start positions with AUTO skills, then runs for the landing zone as soon as the helicopter is called. They are from `npm run simulate -- --runs 20`, seeds 1–20, which takes under a minute. A real player who fortifies, repositions, collects airdrops and clears dug-in enemies should beat them comfortably.

| Map | Waves held | Extracted | Wiped | Dug in at exfil |
| --- | --- | --- | --- | --- |
| Blockhouse | 7.0 / 8 | 30% | 70% | 8.0 |
| Offices | 9.8 / 10 | 90% | 10% | 8.0 |
| Warehouse | 9.8 / 10 | 85% | 15% | 8.0 |
| Farmstead | 6.3 / 8 | 10% | 90% | 8.0 |
| Compound | 7.1 / 8 | 20% | 80% | 8.0 |
| Rail Depot | 9.1 / 10 | 30% | 70% | 8.0 |
| Village | 7.4 / 8 | 45% | 55% | 8.0 |

Nobody was captured in these runs: the hands-off squad heads for the pad the moment the helicopter is called, so it either all gets aboard or dies on the way.

History: v0.7 had no cap on dug-in enemies (8–18 by extraction), and extraction rates ran from 0% to 100%. v0.8 capped them at 8, gave Offices and Rail Depot 10 waves (they were too easy), and cut Compound to 8 (it was never extracted).

What the numbers suggest:
- Farmstead is now the harshest, and it is mostly lost while holding (6.3 of 8 waves on average), not at extraction.
- Offices and Warehouse remain the most forgiving.
