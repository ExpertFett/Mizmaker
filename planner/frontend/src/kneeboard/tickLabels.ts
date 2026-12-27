/**
 * Where each to-scale unit's tick and type label go on the detail print.
 *
 * Units in a site stand 20 to 50 m apart, which is closer than a label is
 * wide, so labels printed at a fixed offset lie on top of each other and on
 * the units. Here a label takes the first of four corners where it covers
 * nothing. One that fits nowhere is left off, and the unit keeps its tick.
 * One unit of every type gets its turn before a second unit of any type, so
 * what is dropped is the third "T-72B", not the only radar.
 */

export interface Box { x0: number; y0: number; x1: number; y1: number }

export interface TickUnit {
  x: number;
  y: number;
  /** How far the shape reaches from its centre, pixels. */
  reach: number;
  text: string;
}

export interface TickPlace {
  /** Which corner the tick points from: right (1) or left (-1), down (1) or up (-1). */
  dx: 1 | -1;
  dy: 1 | -1;
  /** False: no free corner, draw the tick alone. */
  labelled: boolean;
}

/** Label type size, pixels, and the width of one bold character at it. */
export const TICK_FONT = 10;
const CHAR_W = 6;

/** Distance from the unit's centre to the near end of its label. */
export const tickEnd = (reach: number) => reach * 0.7 + 9;

const CORNERS: [1 | -1, 1 | -1][] = [[1, -1], [1, 1], [-1, -1], [-1, 1]];

const overlap = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

export function labelBox(u: TickUnit, dx: 1 | -1, dy: 1 | -1): Box {
  const end = tickEnd(u.reach);
  const near = u.x + dx * end;
  const far = near + dx * u.text.length * CHAR_W;
  const mid = u.y + dy * (end - 1);
  return {
    x0: Math.min(near, far) - 1, x1: Math.max(near, far) + 1,
    y0: mid - TICK_FONT * 0.55, y1: mid + TICK_FONT * 0.55,
  };
}

/**
 * Places for `units`, in the order given.
 *
 * `taken` is what a label must not cover besides the units themselves: the
 * crosshair, the target's name, the close-up box. `frame` is the picture.
 */
export function placeTicks(units: TickUnit[], taken: Box[], frame: Box): TickPlace[] {
  const bodies = units.map((u): Box => {
    const r = u.reach * 0.75 + 1;
    return { x0: u.x - r, y0: u.y - r, x1: u.x + r, y1: u.y + r };
  });
  const placed: Box[] = [];
  const out: TickPlace[] = units.map(() => ({ dx: 1, dy: -1, labelled: false }));
  const named = new Set<string>();
  const tryPlace = (i: number) => {
    const u = units[i];
    for (const [dx, dy] of CORNERS) {
      const b = labelBox(u, dx, dy);
      const inside = b.x0 >= frame.x0 && b.x1 <= frame.x1 && b.y0 >= frame.y0 && b.y1 <= frame.y1;
      if (!inside) continue;
      if (taken.some((t) => overlap(b, t)) || placed.some((p) => overlap(b, p))) continue;
      if (bodies.some((t, j) => j !== i && overlap(b, t))) continue;
      placed.push(b);
      named.add(u.text);
      out[i] = { dx, dy, labelled: true };
      return;
    }
  };
  units.forEach((u, i) => { if (!named.has(u.text)) tryPlace(i); });
  units.forEach((_, i) => { if (!out[i].labelled) tryPlace(i); });
  return out;
}
