# Holdout: Design Notes

## Vision
A 2D top-down tactical survival shooter. The player is a **commander**, not a shooter: they position soldiers within a building or area, choose who stands where, and use each soldier's skills to hold back endless, escalating waves.

- **Influences:** tower defence (placement and choke points), Call of Duty survival mode (escalating waves), XCOM 2 (distinct soldiers, skills, cover, attachment to your squad).
- **Pacing:** real-time with pause. Soldiers fire automatically and the player can pause at any moment to issue orders.
- **Target platform:** PC on Steam eventually. It is browser-first while prototyping.
- **Art direction:** a greyscale military command console: DOS-terminal type, FLIR thermal imaging (enemies are white-hot signatures), NATO-style unit symbols (friendly = rectangle, hostile = diamond), map grid references, scanlines. Amber is the single accent for selection and warnings. (This replaced an earlier 16-bit pixel-art idea.) All colours live in `src/ui/theme.ts`, and all drawing lives in `src/ui/Renderer.ts`.

## Current prototype (v0.2)
- One building level, defined in text (`src/data/map.ts`).
- Four soldiers, each with one active skill:
  - Hale (Rifleman): Frag Grenade
  - Brick (Machine Gunner): Suppressing Fire
  - Vega (Sniper): Piercing Round
  - Doc (Medic): Patch Up

  The skills are first drafts and need a proper design pass.
- Three enemy types:
  - Rusher: fast, melee
  - Gunman: ranged. Holds a spot for a few seconds, then pushes forward.
  - Heavy: slow tank
- Endless waves. Each one is about half ranged and half melee, and they grow in size and toughness.

### Combat rules
- **Line of fire and leaning:** a unit can fire from its own tile, or lean half a tile out to any open side. A soldier tucked into a doorway can therefore shoot down a corridor while the doorframe protects them. Enemies can hit a leaning soldier, but cover still applies.
- **Cover:** comes only from walls, windows or crates directly beside a unit (not diagonal), on the side the shot comes from (within 60 degrees).
  - Walls and doorframes give **full cover**: the attacker's hit chance ×0.4.
  - Windows and crates give **half cover**: ×0.65.
  - Cover applies to enemies too.
- **Flanked:** a soldier being shot at with no cover on that side. The HUD shows it in red.
- **Windows:** have health. Enemies path through a window when going round would cost more than about 6 extra tiles, and smash it on the way. A broken window stays open for the rest of the game, gives half cover, can be seen and shot through, and is slow to vault through.
- **Range:** no soldier is outranged by enemy rifles, so you can always shoot back.
- Soldiers don't shoot while moving.

## Roadmap ideas (rough order)
1. Feel and clarity: sound effects (radio static, muffled fire), damage numbers, a better game-over summary. A full redesign of the skills.
   - Possibly fog of war: only enemies your squad can see are shown, like a real sensor feed.
   - Soldier stances: hold fire to stay hidden, overwatch.
2. More tactics: closable and lockable doors, barricading or repairing windows between waves, friendly fire on grenades, destructible cover, enemies that seek cover.
3. Between-wave choices: spend points on upgrades, new equipment, and recruiting or reviving soldiers.
4. Progression: persistent unlocks between runs, multiple maps.
5. Characters: backstories, barks and dialogue, a story mode.
6. Art and audio: refine the console look (unit symbology, thermal effects), ambient audio and music.
7. Steam: desktop packaging, saves, settings, achievements.

## Conventions
- Balance numbers belong in `src/data/units.ts`, not inline in game logic.
- Levels are text maps. Every row must be the same width, and the legend is at the top of `map.ts`.
- Run `npm run build` (it type-checks first) before committing.
