// VISUAL THEME: a greyscale tactical command console with FLIR (thermal) imaging.
// Every colour the game draws comes from here, so the whole look can be changed in one place.

export const FONT = '"Share Tech Mono", "Consolas", "Courier New", monospace';

export const C = {
  // terrain
  bg: 0x050607,
  ground: 0x0a0c0d,
  groundDot: 0x1e2326,
  groundSpeck: 0x151a1c,
  floor: 0x121518,
  floorGrid: 0x1b1f23,
  floorAlt: 0x16191c,
  floorSeam: 0x0c0e10,
  wall: 0x34393e,
  wallLight: 0x3c4247,
  wallDark: 0x2c3135,
  mortar: 0x1f2326,
  wallEdge: 0x6d747a,
  glass: 0x9aa2a8,
  door: 0x5d6469,
  crate: 0x23272b,
  crateEdge: 0x5d6469,
  spawn: 0x3c4246,
  vehicle: 0x2b3034,
  vehicleDark: 0x15191c,
  vehicleRoof: 0x3a4045,
  lowwall: 0x2a2f33,
  sandbag: 0x3b4044,
  plank: 0x4d5357,
  gridLabel: 0x2e3438,
  grass: 0x0d100f,
  grassBlade: 0x232a26,
  road: 0x15181a,
  roadEdge: 0x2c3236,
  roadTrack: 0x0f1113,
  water: 0x06090b,
  waterRipple: 0x1d262c,
  bank: 0x1a1d1c,
  treeDark: 0x161c19,
  treeMid: 0x1f2723,
  treeLight: 0x29332e,
  treeEdge: 0x3a4540,
  rock: 0x30353a,
  rockLight: 0x464c52,

  // units
  friendly: 0xc9d0d4, // IFF-tagged friendly markers
  friendlyDim: 0x6f787e,
  hostileHot: 0xffffff, // white-hot thermal signature
  hostileWarm: 0x8f979c,
  coldMetal: 0x2a2d30, // weapons read dark on white-hot thermal
  soldierBody: 0xb4bcc1, // friendly figures: warm grey
  soldierHelmet: 0x58616a,
  soldierGear: 0x8a9399, // rifles and packs
  soldierOutline: 0x0e1113,

  // UI
  text: 0xd6dcdf,
  textDim: 0x7a848a,
  textFaint: 0x434a4f,
  panel: 0x0b0d0f,
  panelEdge: 0x2b3135,
  accent: 0xf0a640, // amber: selection, targeting, warnings
  danger: 0xff5a3c, // used sparingly: casualties, critical HP
  kiaFill: 0x1c0f0c, // background of a fallen soldier's card
  exfilFill: 0x0f1512, // background of an extracted soldier's card
  lzPad: 0x1a1e20,
  lzPaint: 0x3d4347,
};

export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
