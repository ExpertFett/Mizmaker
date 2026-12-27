/**
 * The top-down shapes of the to-scale target print, in metres.
 *
 * Geometry only: each unit is a few filled pieces at its real footprint.
 * unitPhoto.tsx places and colours them.
 */

import { planformFor, type Planform } from './aircraftPlanform';
import type { Footprint, PhotoShape } from './unitFootprints';

export type Tone = 'body' | 'light' | 'dark';

/** One filled piece of a unit, in metres, nose toward -y, centred on 0,0. */
export interface Part {
  d: string;
  tone: Tone;
  opacity?: number;
  /** Left out of the shadow: a rotor blade is too thin to throw one. */
  flat?: boolean;
}

/* ---- Path helpers (metres) ---- */

/** Two decimals: plenty for a path, and it keeps the markup short. */
export const n = (v: number) => Math.round(v * 100) / 100;

const rect = (x: number, y: number, w: number, h: number) =>
  `M${n(x)},${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;

function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.min(r, w / 2, h / 2);
  return `M${n(x + q)},${n(y)}h${n(w - 2 * q)}a${n(q)},${n(q)} 0 0 1 ${n(q)},${n(q)}`
    + `v${n(h - 2 * q)}a${n(q)},${n(q)} 0 0 1 ${n(-q)},${n(q)}`
    + `h${n(-(w - 2 * q))}a${n(q)},${n(q)} 0 0 1 ${n(-q)},${n(-q)}`
    + `v${n(-(h - 2 * q))}a${n(q)},${n(q)} 0 0 1 ${n(q)},${n(-q)}Z`;
}

const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
  `M${n(cx - rx)},${n(cy)}a${n(rx)},${n(ry)} 0 1 0 ${n(2 * rx)},0a${n(rx)},${n(ry)} 0 1 0 ${n(-2 * rx)},0Z`;

const poly = (pts: [number, number][]) =>
  pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)},${n(y)}`).join('') + 'Z';

/** A shape and its mirror image across the centreline. */
const both = (pts: [number, number][]) =>
  [poly(pts), poly(pts.map(([x, y]) => [-x, y] as [number, number]))];

/* ---- Vehicles ---- */

function vehicle(shape: PhotoShape, L: number, W: number, count = 3): Part[] {
  const f = -L / 2;                                 // the front edge
  const hull: Part = { d: roundRect(-W / 2, f, W, L, 0.45), tone: 'body' };
  const cab = (len: number): Part =>
    ({ d: roundRect(-W * 0.46, f, W * 0.92, len, 0.3), tone: 'light' });
  switch (shape) {
    case 'tank': return [
      hull,
      { d: rect(-W / 2, f + 0.25, 0.55, L - 0.5), tone: 'dark', opacity: 0.6 },
      { d: rect(W / 2 - 0.55, f + 0.25, 0.55, L - 0.5), tone: 'dark', opacity: 0.6 },
      { d: rect(-0.14, f - L * 0.3, 0.28, L * 0.56), tone: 'dark' },
      { d: ellipse(0, -L * 0.04, W * 0.31, L * 0.2), tone: 'light' },
    ];
    case 'ifv': return [
      { d: poly([[-W / 2, f + L * 0.14], [-W * 0.3, f], [W * 0.3, f], [W / 2, f + L * 0.14],
                 [W / 2, L / 2], [-W / 2, L / 2]]), tone: 'body' },
      { d: rect(-0.09, f - L * 0.04, 0.18, L * 0.4), tone: 'dark' },
      { d: ellipse(0, -L * 0.08, W * 0.23, W * 0.23), tone: 'light' },
    ];
    case 'spg': return [
      hull,
      { d: rect(-0.17, f - L * 0.36, 0.34, L * 0.7), tone: 'dark' },
      { d: roundRect(-W * 0.42, -L * 0.06, W * 0.84, L * 0.44, 0.35), tone: 'light' },
    ];
    case 'mlrs': return [
      hull, cab(L * 0.24),
      { d: rect(-W * 0.45, -L * 0.08, W * 0.9, L * 0.54), tone: 'dark' },
      { d: rect(-W * 0.45, -L * 0.08, W * 0.9, 0.3), tone: 'light', opacity: 0.7 },
    ];
    case 'tel': {
      // Canisters lie side by side along the back of the truck.
      const k = Math.max(1, Math.min(4, count));
      const gap = 0.18;
      const each = (W * 0.9 - gap * (k - 1)) / k;
      const cans: Part[] = Array.from({ length: k }, (_, i) => ({
        d: rect(-W * 0.45 + i * (each + gap), -L * 0.22, each, L * 0.7), tone: 'light' as Tone,
      }));
      return [hull, cab(L * 0.2), ...cans];
    }
    case 'rail': {
      const k = Math.max(1, Math.min(4, count));
      const w = Math.min(0.55, (W * 0.9) / (k * 1.6));
      const missiles: Part[] = Array.from({ length: k }, (_, i) => {
        const x = k === 1 ? 0 : -W * 0.34 + (i * W * 0.68) / (k - 1);
        return { d: poly([[x, f + L * 0.02], [x + w / 2, f + L * 0.12], [x + w / 2, L * 0.4],
                          [x - w / 2, L * 0.4], [x - w / 2, f + L * 0.12]]), tone: 'light' as Tone };
      });
      return [{ ...hull, d: roundRect(-W / 2, f + L * 0.18, W, L * 0.74, 0.45) }, ...missiles];
    }
    case 'radar': return [
      hull, cab(L * 0.22),
      { d: ellipse(0, L * 0.08, W * 0.2, W * 0.2), tone: 'dark' },
      { d: rect(-W * 0.8, L * 0.03, W * 1.6, Math.max(0.5, L * 0.07)), tone: 'light' },
    ];
    case 'aaa': return [
      hull,
      { d: rect(-W * 0.2 - 0.08, f - L * 0.12, 0.16, L * 0.55), tone: 'dark' },
      { d: rect(W * 0.2 - 0.08, f - L * 0.12, 0.16, L * 0.55), tone: 'dark' },
      { d: ellipse(0, 0, W * 0.36, W * 0.36), tone: 'light' },
    ];
    default: return [                               // truck
      { d: rect(-W / 2, f + L * 0.29, W, L * 0.71), tone: 'body' },
      cab(L * 0.26),
      { d: rect(-0.06, f + L * 0.32, 0.12, L * 0.65), tone: 'light', opacity: 0.45 },
    ];
  }
}

/* ---- Aircraft ---- */

/** Swept-wing bomber, tanker or transport: slim body, long wing, podded
 *  engines. Same 100 x 100 nose-up box as aircraftPlanform.ts. */
const HEAVY: Planform = {
  label: '', stations: [],
  half: [
    [50, 1], [48, 4], [46.6, 10], [46.2, 33],
    [3, 56], [2, 58], [3, 61], [8, 61.5],
    [46.2, 50], [46.6, 80],
    [29, 92], [28.5, 95.5], [33, 96.5], [47.5, 93.5],
    [49, 99], [50, 99],
  ],
  fins: [[[50, 78], [48.6, 86], [48.6, 97], [50, 97]]],
  details: [
    [[33, 34], [31.2, 36], [31.2, 46], [34.8, 46], [34.8, 36]],
    [[19, 42], [17.4, 44], [17.4, 53], [20.6, 53], [20.6, 44]],
  ],
};

/** Straight wing: prop transports, warbirds, drones. */
const PROP: Planform = {
  label: '', stations: [],
  half: [
    [50, 1], [47.5, 4], [45.8, 10], [45.5, 36],
    [3, 38.5], [1.5, 41], [2.5, 46], [45.5, 49.5],
    [46.5, 84],
    [31, 85.5], [30, 88], [31, 92.5], [47.5, 93.5],
    [49, 98], [50, 98],
  ],
  fins: [[[50, 80], [48.8, 86], [48.8, 96], [50, 96]]],
  details: [[[30, 28], [28.4, 30], [28.4, 42], [31.6, 42], [31.6, 30]]],
};

/** A 100-box planform scaled so its outline is L metres long and W wide. */
function planformParts(p: Planform, L: number, W: number): Part[] {
  const xs = p.half.map(([x]) => x);
  const ys = p.half.map(([, y]) => y);
  const half = 50 - Math.min(...xs);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const sx = W / (2 * half), sy = L / (y1 - y0);
  const at = ([x, y]: [number, number]): [number, number] =>
    [(x - 50) * sx, (y - (y0 + y1) / 2) * sy];
  const left = p.half.map(at);
  const outline = [...left, ...[...left].reverse().map(([x, y]) => [-x, y] as [number, number])];
  const sub = (shapes: [number, number][][] | undefined, tone: Tone, opacity: number): Part[] =>
    (shapes ?? []).flatMap((s) => both(s.map(at)).map((d) => ({ d, tone, opacity })));
  return [
    { d: poly(outline), tone: 'body' },
    ...sub(p.details, 'dark', 0.4),
    ...sub(p.fins, 'dark', 0.75),
  ];
}

/** Two crossed blades: a four-blade rotor seen from above. */
function rotor(cy: number, D: number, turn: number): Part[] {
  const c = Math.cos(turn), s = Math.sin(turn);
  const blade = (dx: number, dy: number): Part => {
    const r = D / 2, t = 0.22;
    return { d: poly([[dx * r - dy * t, cy + dy * r + dx * t], [dx * r + dy * t, cy + dy * r - dx * t],
                      [-dx * r + dy * t, cy - dy * r - dx * t], [-dx * r - dy * t, cy - dy * r + dx * t]]),
             tone: 'dark', opacity: 0.7, flat: true };
  };
  return [blade(c, s), blade(-s, c)];
}

function helo(L: number, D: number): Part[] {
  const w = Math.max(1.6, L * 0.16);                // fuselage width
  return [
    { d: rect(-w * 0.14, -L * 0.05, w * 0.28, L * 0.55), tone: 'body' },                 // tail boom
    { d: rect(-w * 0.75, L * 0.42, w * 1.5, Math.max(0.4, L * 0.05)), tone: 'body' },    // stabiliser
    { d: ellipse(0, -L * 0.2, w / 2, L * 0.3), tone: 'body' },
    { d: ellipse(0, -L * 0.36, w * 0.3, L * 0.08), tone: 'dark', opacity: 0.7 },         // canopy
    ...rotor(-L * 0.16, D, 0.5),
  ];
}

function tandem(L: number, D: number): Part[] {
  return [
    { d: roundRect(-1.9, -L / 2, 3.8, L, 1.3), tone: 'body' },
    ...rotor(-L * 0.4, D, 0.35),
    ...rotor(L * 0.4, D, 1.1),
  ];
}

/* ---- Ships ---- */

function ship(shape: PhotoShape, L: number, W: number): Part[] {
  const f = -L / 2, a = L / 2, h = W / 2;
  if (shape === 'sub') return [
    { d: roundRect(-h, f, W, L, h), tone: 'dark' },
    { d: roundRect(-W * 0.2, -L * 0.14, W * 0.4, L * 0.12, W * 0.2), tone: 'body' },
  ];
  if (shape === 'carrier') return [
    // Flight deck, the angled deck swelling out to port (the viewer's left).
    { d: poly([[-W * 0.2, f], [W * 0.2, f], [W * 0.33, f + L * 0.2], [h, f + L * 0.36],
               [h, a - L * 0.22], [W * 0.3, a], [-W * 0.3, a], [-h, a - L * 0.12],
               [-h, f + L * 0.42], [-W * 0.3, f + L * 0.26], [-W * 0.3, f + L * 0.1]]), tone: 'dark' },
    { d: rect(-0.6, f + L * 0.04, 1.2, L * 0.9), tone: 'light', opacity: 0.35 },
    { d: roundRect(W * 0.3, -L * 0.02, W * 0.15, L * 0.11, 2), tone: 'light' },          // island
  ];
  return [
    { d: poly([[0, f], [h * 0.6, f + L * 0.12], [h, f + L * 0.3], [h, a - L * 0.06],
               [h * 0.8, a], [-h * 0.8, a], [-h, a - L * 0.06], [-h, f + L * 0.3],
               [-h * 0.6, f + L * 0.12]]), tone: 'body' },
    { d: roundRect(-W * 0.3, -L * 0.16, W * 0.6, L * 0.4, 1.5), tone: 'light' },
    { d: rect(-W * 0.16, L * 0.0, W * 0.32, L * 0.07), tone: 'dark' },                   // funnel
  ];
}

/** The pieces of one unit, in metres. `type` picks an aircraft outline. */
export function unitParts(fp: Footprint, type = ''): Part[] {
  const { shape, lengthM: L, widthM: W } = fp;
  switch (shape) {
    case 'jet': return planformParts(planformFor(type, 0), L, W);
    case 'heavy': return planformParts(HEAVY, L, W);
    case 'prop': return planformParts(PROP, L, W);
    case 'helo': return helo(L, W);
    case 'tandem': return tandem(L, W);
    case 'ship': case 'carrier': case 'sub': return ship(shape, L, W);
    default: return vehicle(shape, L, W, fp.count);
  }
}

/**
 * Where a shadow falls, as a direction on the page (north up).
 *
 * The satellite pictures are taken mid-morning, with the sun in the
 * south-east north of the equator, so everything real in them throws its
 * shadow to the north-west. South of the equator the sun is in the
 * north-east and shadows fall south-west. The drawn shadows follow suit.
 */
export function shadowDirection(lat: number): [number, number] {
  return lat >= 0 ? [-0.64, -0.77] : [-0.64, 0.77];
}
