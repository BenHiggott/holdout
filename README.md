# Holdout (working title)

A real-time-with-pause tactical survival game. You command a small squad defending a building against ever-growing waves of enemies.
Influences: tower defence, Call of Duty's survival mode, and XCOM 2.

Built with [Phaser 3](https://phaser.io) and TypeScript. It runs in the browser now and can later be packaged as a desktop game for Steam.

## Playing

| Action | Control |
| --- | --- |
| Select soldier | Click them, click their card, or press 1–4 |
| Move selected soldier | Click (or right-click) a floor tile |
| Use selected soldier's skill | Q, or click the selected soldier's card again |
| Cancel skill targeting | Right-click or ESC |
| Pause / resume (you can still give orders while paused) | SPACE |
| Start the next wave early | ENTER |
| Restart after defeat | R or click |

**Tactics:** walls block movement and line of sight. Windows and crates block movement but can be shot through, and a soldier standing next to one has **cover** that halves enemy hit chances from that side. Doors are the choke points. Soldiers don't shoot while moving.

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
| `src/data/map.ts` | The level layout as text, one character per tile. Edit it to redesign the level. |
| `src/data/units.ts` | Every soldier, enemy, skill and wave number used for balance. |
| `src/core/grid.ts` | Tiles, line of sight, cover, pathfinding. |
| `src/core/entities.ts` | Soldier and enemy state. |
| `src/scenes/GameScene.ts` | The game itself: rules, controls, drawing, HUD. |
| `DESIGN.md` | The design vision and roadmap. |
