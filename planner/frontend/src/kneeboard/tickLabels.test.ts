/** Type labels on the to-scale target print keep clear of things (v1.19.186). */

import { describe, it, expect } from 'vitest';
import { labelBox, placeTicks, type Box, type TickUnit } from './tickLabels';

const FRAME: Box = { x0: 0, y0: 0, x1: 568, y1: 452 };
const unit = (x: number, y: number, text: string): TickUnit => ({ x, y, reach: 3, text });
const overlap = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

describe('placeTicks', () => {
  it('puts a lone label up and to the right', () => {
    expect(placeTicks([unit(200, 200, 'T-72B')], [], FRAME)).toEqual([{ dx: 1, dy: -1, labelled: true }]);
  });

  it('never lays a label on another label or on a unit', () => {
    const units = Array.from({ length: 12 }, (_, i) =>
      unit(200 + (i % 4) * 19, 200 + Math.floor(i / 4) * 16, i % 2 ? 'Kub 2P25 ln' : 'Ural-375'));
    const places = placeTicks(units, [], FRAME);
    const boxes = places.flatMap((p, i) => (p.labelled ? [labelBox(units[i], p.dx, p.dy)] : []));
    expect(boxes.length).toBeGreaterThan(0);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
    for (const b of boxes) {
      for (const u of units) {
        expect(overlap(b, { x0: u.x - 2, y0: u.y - 2, x1: u.x + 2, y1: u.y + 2 })).toBe(false);
      }
    }
  });

  it('turns a label the other way when its usual corner is taken', () => {
    const taken: Box = { x0: 205, y0: 150, x1: 320, y1: 250 };
    const [p] = placeTicks([unit(200, 200, 'T-72B')], [taken], FRAME);
    expect(p).toMatchObject({ dx: -1, labelled: true });
  });

  it('keeps a label inside the picture', () => {
    const [p] = placeTicks([unit(560, 5, 'Kub 1S91 str')], [], FRAME);
    expect(p).toEqual({ dx: -1, dy: 1, labelled: true });
  });

  it('names one of every type before a second of any', () => {
    // Only a strip above the units is free, and not to the left of the last
    // two: those two want the same spot, and the tank is listed first.
    const taken: Box[] = [
      { x0: 0, y0: 0, x1: 568, y1: 183 }, { x0: 0, y0: 197, x1: 568, y1: 452 },
      { x0: 245, y0: 183, x1: 295, y1: 197 },
    ];
    const units = [unit(200, 200, 'T-72B'), unit(300, 200, 'T-72B'), unit(302, 200, 'Kub 1S91 str')];
    const places = placeTicks(units, taken, FRAME);
    expect(places.map((p) => p.labelled)).toEqual([true, false, true]);
  });

  it('drops a label that fits nowhere and leaves the tick', () => {
    expect(placeTicks([unit(200, 200, 'T-72B')], [FRAME], FRAME))
      .toEqual([{ dx: 1, dy: -1, labelled: false }]);
  });
});
