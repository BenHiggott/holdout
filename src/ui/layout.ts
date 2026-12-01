// Screen layout shared by the mission screen and the setup menu (pixels).
// The map itself can be any size; it's seen through a fixed window between the top bar and the
// bottom console, and the camera scrolls it.

import { TILE } from '../core/grid';

/** The map window: 40 x 22 tiles visible at once. */
export const VIEW_W = 40 * TILE;
export const VIEW_H = 22 * TILE;
export const TOP_H = 46;
export const HUD_H = 100;

export const LAYOUT = {
  width: VIEW_W,
  height: TOP_H + VIEW_H + HUD_H,
  topH: TOP_H,
  hudTop: TOP_H + VIEW_H,
  cardX: 8, cardW: 232, cardGap: 8, cardH: 84,
};
