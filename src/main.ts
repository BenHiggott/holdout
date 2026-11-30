import Phaser from 'phaser';
import { GameScene } from './scenes/GameScene';
import { LEVEL_1 } from './data/map';
import { TILE } from './core/grid';

const HUD_H = 96;

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: LEVEL_1[0].length * TILE,
  height: LEVEL_1.length * TILE + HUD_H,
  backgroundColor: '#0c0d10',
  pixelArt: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [GameScene],
});

// Handy for debugging in the browser console.
(window as unknown as { __game: Phaser.Game }).__game = game;
