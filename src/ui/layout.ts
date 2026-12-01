// Screen layout shared by the mission screen and the setup menu (pixels).

import { TILE } from '../core/grid';

export const MAP_COLS = 40;
export const MAP_ROWS = 22;
export const MAP_W = MAP_COLS * TILE;
export const MAP_H = MAP_ROWS * TILE;
export const TOP_H = 46;
export const HUD_H = 100;

export const LAYOUT = {
  width: MAP_W,
  height: TOP_H + MAP_H + HUD_H,
  topH: TOP_H,
  hudTop: TOP_H + MAP_H,
  cardX: 8, cardW: 232, cardGap: 8, cardH: 84,
};
