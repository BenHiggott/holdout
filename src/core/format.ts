export function pad2(n: number) { return String(n).padStart(2, '0'); }

/** Seconds as MM:SS, for the mission clock. */
export function clock(t: number) {
  return `${pad2(Math.floor(t / 60))}:${pad2(Math.floor(t % 60))}`;
}
