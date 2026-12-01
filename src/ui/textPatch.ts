// Phaser redraws a Text object's whole texture whenever setColor or setFontSize is called, even
// with the value it already has. The HUD and world labels set their colours every frame, which
// adds up to dozens of needless texture redraws per frame. This makes those no-op calls free.
// Imported once from main.ts.

import Phaser from 'phaser';

const proto = Phaser.GameObjects.Text.prototype;

const setColor = proto.setColor;
proto.setColor = function (this: Phaser.GameObjects.Text, color: string | CanvasGradient | CanvasPattern) {
  return this.style.color === color ? this : setColor.call(this, color);
};

const setFontSize = proto.setFontSize;
proto.setFontSize = function (this: Phaser.GameObjects.Text, size: number | string) {
  const css = typeof size === 'number' ? `${size}px` : size;
  return this.style.fontSize === css ? this : setFontSize.call(this, size);
};
