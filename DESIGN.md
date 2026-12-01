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

## Current prototype (v0.5)
- **Mission setup:**
  - An operations list with a large map preview showing the squad start, enemy entries and landing zone.
  - Squad selection: 4 from a roster of 8, each with stats, skill, trait and a line of background.
  - A per-soldier AUTO skill toggle, a fog of war toggle, and Deploy.
- **Seven maps,** each a text layout in `src/data/map.ts` with four named entry zones, a wave count (8–10), a named landing zone (X tiles) and a floor style.
  - BLOCKHOUSE: the original block, furnished. Two corridors and a lot of glass.
  - OFFICES: small rooms off two crossing corridors. Four entrances, short sightlines.
  - WAREHOUSE: an open hall with shelving aisles, wide loading bays, and an office block with an interior window.
  - FARMSTEAD: a farmhouse and a barn across an open yard with low stone walls.
  - COMPOUND: a walled yard with firing slits, a central HQ, two guard huts, and four gates.
  - RAIL DEPOT: a station hall above the tracks. Parked carriages form long walls of cover with gaps.
  - VILLAGE: a street of weak cottages around a stone church.
- **Mission structure:**
  - Setup, then a fixed number of waves, then extraction.
  - Each wave has a type (Mixed, Assault, Firefight, Heavy, All Sides) and named entry zones, announced in advance.
  - After the final wave, a helicopter flies to the landing zone (45s), lands, and waits 30s.
  - Soldiers who step onto the LZ while it is down are extracted. Fresh enemies keep arriving throughout.
  - The result is Mission Complete (with how many got out), Extraction Failed, or Squad Lost.
- **Digging in:** from wave 3, one or more Gunmen per wave head for the landing zone instead of the squad.
  - They take positions with cover, or build sandbags where there is none, and wait.
  - They don't count towards clearing a wave, so they accumulate.
  - Clearing them early means sallying out; leaving them means a harder extraction.
- **Airdrops:**
  - One crate per break between waves. The Radio Operator can call in more.
  - Crates land on open ground outside, away from enemy entries, 5–14 tiles' walk from the squad.
  - The contents are shown. A soldier must stand on the crate briefly to open it, and the opener gets personal upgrades.
  - Contents: weapon (+25% damage), armour (+30 HP) and optics (+range and accuracy), plus squad-wide medkits, supplies and skill recharges.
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
   - Sound effects (radio static, muffled fire, rotor wash), damage numbers.
   - A proper design pass on every skill.
2. **More tactics.**
   - Soldier stances: hold fire to stay hidden, overwatch.
   - Closable doors, more fortification types (wire, firing slits), repairing structures.
   - Friendly fire on grenades, enemies that seek cover, enemy specialists (grenadiers, snipers).
3. **Campaign layer.**
   - Persistent soldiers who gain experience and carry upgrades between missions.
   - Wounded and killed soldiers who stay gone, and recruiting replacements.
   - Loadouts on the setup screen.
4. **Bigger maps,** with multi-building layouts and a scrolling camera.
5. **Characters:** expand the roster bios into backstories, barks and dialogue, and a story mode.
6. **Art and audio:** more figure detail and animation, ambient audio and music.
7. **Steam:** desktop packaging, saves, settings, achievements.

## Conventions
- Balance numbers belong in `src/data/units.ts`, not inline in game logic.
- Game rules belong in `src/sim/` and must not import Phaser or touch the browser. Anything the display needs to react to, such as screen shake, goes out through `Mission.events`.
- All randomness in the simulation goes through `mission.rng`, never `Math.random`, so seeded runs repeat exactly.
- Levels are text maps, 40×22, with the legend at the top of `map.ts`. Run `npm run check-maps` after editing a map.
- Before committing, run `npm run build` (it type-checks first) and `npm test`.
- After a balance change, run `npm run simulate` and compare against the baseline below.
- Automated browser tests can fast-forward a mission by setting `scene.speed` (1–8 simulation steps per frame) on the Game scene.

## Balance baseline

These are hands-off results: the default squad holds its start positions with AUTO skills, then runs for the landing zone. They are from `npm run simulate -- --runs 8`, seeds 1–8. A real player who fortifies, repositions and collects airdrops should beat them comfortably.

| Map | Waves held | Extracted | Wiped |
| --- | --- | --- | --- |
| Blockhouse | 5.8 / 8 | 0% | 100% |
| Offices | 8.0 / 8 | 100% | 0% |
| Warehouse | 9.3 / 10 | 50% | 50% |
| Farmstead | 4.3 / 8 | 0% | 100% |
| Compound | 6.3 / 10 | 0% | 100% |
| Rail Depot | 7.5 / 8 | 63% | 38% |
| Village | 6.5 / 8 | 0% | 100% |

What the numbers suggest:
- Offices is too forgiving, because its central crossroads start covers all four corridors.
- Farmstead is the harshest.
- Rail Depot builds up the most dug-in enemies (about 10 by extraction).
