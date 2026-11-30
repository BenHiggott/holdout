# Holdout: Design Notes

## Vision
A 2D top-down tactical survival shooter. The player is a **commander**, not a shooter: they position soldiers within a building or area, choose who stands where, and use each soldier's skills to hold back endless, escalating waves.

- **Influences:** tower defence (placement and choke points), Call of Duty survival mode (escalating waves), XCOM 2 (distinct soldiers, skills, cover, attachment to your squad).
- **Pacing:** real-time with pause. Soldiers fire automatically and the player can pause at any moment to issue orders.
- **Target platform:** PC on Steam eventually. It is browser-first while prototyping.
- **Art direction:** a greyscale military command console: DOS-terminal type, FLIR thermal imaging (enemies are white-hot signatures), NATO-style unit symbols (friendly = rectangle, hostile = diamond), map grid references, scanlines. Amber is the single accent for selection and warnings. (This replaced an earlier 16-bit pixel-art idea.) All colours live in `src/ui/theme.ts`, and all drawing lives in `src/ui/Renderer.ts`.

## Current prototype (v0.4)
- **Mission setup screen:** map cards with mini-map previews, entry zones and stats. The squad panel lists each soldier's stats and skill, and sets whether the skill starts on AUTO. It is laid out to grow into real squad selection and loadouts. There is a fog of war toggle and a Deploy button. After a defeat, R redeploys on the same map and M returns to setup.
- **Four maps,** chosen on the setup screen. Each is a text layout in `src/data/map.ts` with four named entry zones.
  - BLOCKHOUSE: the original block, now furnished. Two corridors and a lot of glass.
  - OFFICES: small rooms off two crossing corridors. Four entrances and short sightlines.
  - WAREHOUSE: an open hall with shelving aisles, wide loading bays, and an office block with an interior window.
  - FARMSTEAD: a farmhouse and a barn across an open yard with low stone walls. Hard to hold both.
- **Directional waves:** each wave has a type (Mixed, Assault, Firefight, Heavy, All Sides) and comes from one or more named entry zones. It is announced during the break before it so the player can redeploy.
- **Four soldiers, each with one active skill:**
  - Hale (Rifleman): Frag Grenade
  - Brick (Machine Gunner): Suppressing Fire
  - Vega (Sniper): Piercing Round
  - Doc (Medic): Patch Up

  The skills are first drafts and need a proper design pass.
  - **Auto skills** (on by default, A toggles): soldiers use their own skill when a good opportunity appears among the enemies they can see. The rules are a pierce through 2+ enemies or a Heavy, suppression on 3+ enemies or a Heavy, a grenade on a cluster of 3+ with no friendly soldiers nearby, and a heal when someone is below half health. Thresholds are in `AUTO_SKILL`. The player can always fire manually, or switch a soldier to manual to save their skill.
- **Three enemy types:**
  - Rusher: fast, melee
  - Gunman: ranged. Holds a spot for a few seconds, then pushes forward.
  - Heavy: slow tank
- **Fortify:** a soldier spends supplies and a few seconds of work to place sandbags or board up a window. Supplies start at 8, with +4 per wave cleared.
- **Fog of war:** only what the squad can see is shown, with muzzle-flash reveals, noise pings and last-known-position markers. F toggles it.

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
- Soldiers don't shoot while moving.

## Roadmap ideas (rough order)
1. Feel and clarity: sound effects (radio static, muffled fire), damage numbers, a better game-over summary. A full redesign of the skills.
   - Soldier stances: hold fire to stay hidden, overwatch.
2. More tactics: closable and lockable doors, more fortification types (wire, mines, firing slits in boards), repairing structures, friendly fire on grenades, enemies that seek cover, scouting and recon skills that work with the fog of war.
3. Between-wave choices: spend points on upgrades, new equipment, and recruiting or reviving soldiers.
   - Squad selection and loadouts on the mission setup screen, from a bigger roster.
4. Progression: persistent unlocks between runs, more maps, bigger multi-building maps with a scrolling camera.
5. Characters: backstories, barks and dialogue, a story mode.
6. Art and audio: refine the console look (unit symbology, thermal effects), ambient audio and music.
7. Steam: desktop packaging, saves, settings, achievements.

## Conventions
- Balance numbers belong in `src/data/units.ts`, not inline in game logic.
- Levels are text maps, 40×22, with the legend at the top of `map.ts`. Run `npm run check-maps` after editing a map.
- Run `npm run build` (it type-checks first) before committing.
