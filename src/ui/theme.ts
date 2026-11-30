// VISUAL THEME: a greyscale tactical command console with FLIR (thermal) imaging.
// Every colour the game draws comes from here, so the whole look can be changed in one place.

export const FONT = '"Share Tech Mono", "Consolas", "Courier New", monospace';

export const C = {
  // terrain
  bg: 0x050607,
  ground: 0x0a0c0d,
  groundDot: 0x1e2326,
  floor: 0x121518,
  floorGrid: 0x1b1f23,
  wall: 0x34393e,
  wallEdge: 0x6d747a,
  glass: 0x9aa2a8,
  door: 0x5d6469,
  crate: 0x23272b,
  crateEdge: 0x5d6469,
  spawn: 0x3c4246,
  vehicle: 0x262b2f,
  lowwall: 0x2a2f33,
  sandbag: 0x3b4044,
  plank: 0x4d5357,
  gridLabel: 0x2e3438,

  // units
  friendly: 0xc9d0d4, // IFF-tagged friendly markers
  friendlyDim: 0x6f787e,
  hostileHot: 0xffffff, // white-hot thermal signature
  hostileWarm: 0x8f979c,

  // UI
  text: 0xd6dcdf,
  textDim: 0x7a848a,
  textFaint: 0x434a4f,
  panel: 0x0b0d0f,
  panelEdge: 0x2b3135,
  accent: 0xf0a640, // amber: selection, targeting, warnings
  danger: 0xff5a3c, // used sparingly: casualties, critical HP
  kiaFill: 0x1c0f0c, // background of a fallen soldier's card
};

export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
