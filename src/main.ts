import Phaser from 'phaser';
import './ui/textPatch';
import { GameScene } from './scenes/GameScene';
import { MenuScene } from './scenes/MenuScene';
import { LAYOUT } from './ui/layout';

async function start() {
  // Wait (briefly) for the console font so text isn't drawn in a fallback face.
  try {
    await Promise.race([
      document.fonts.load('16px "Share Tech Mono"'),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch { /* fall back to a system monospace font */ }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    width: LAYOUT.width,
    height: LAYOUT.height,
    backgroundColor: '#050607',
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [MenuScene, GameScene],
  });

  // Handy for debugging in the browser console.
  (window as unknown as { __game: Phaser.Game }).__game = game;
}

start();
