/**
 * The wing brief's Route Overview: what goes on the map, worked out before
 * anything is drawn (captureRoute.ts paints it).
 *
 * The slide used to draw a track and a name for every group in the mission,
 * so a 600-group mission printed 600 names over one another. A mass brief
 * needs three things from this picture: the lanes, who goes where, and which
 * SAMs reach them.
 *
 *   lanes   player flights only. A leg flown by several flights is one line.
 *   who     the callsigns stand at the point each flight is going to, once.
 *   SAMs    the sites that reach a route, as one merged outline.
 *
 * Pure functions over mission data and pixels: no DOM, no OpenLayers.
 */
import type { Airbase, MissionGroup, ThreatRing } from '../types/mission';
import { lookupAirDefense } from '../data/airDefense';
import { isCarrierGroup, isPlayerGroup } from '../utils/groups';
import { haversineDistance } from '../utils/navmath';

const NM = 1852;
/** Waypoints this close are the same place (a gate typed in twice). */
const SAME_PLACE_NM = 1.5;
/** A start or landing this close to a field or a ship is at it. */
const AT_BASE_NM = 5;
/** A SAM that comes within this of a route is drawn. */
const RING_MARGIN_NM = 10;
/** Guns and shoulder missiles: a dot at this scale, and the threat slide's job. */
const MIN_RING_NM = 4;
const STRATEGIC_RING_NM = 60;

const PALETTE = ['#5aa9ff', '#5fd068', '#f0a04b', '#d99bf0', '#5fd8cc', '#f2d45c', '#ff8fb0'];

export interface OverviewLeg {
  a: number;
  b: number;
  families: string[];
  /** Every flight that uses it goes a to b. */
  oneWay: boolean;
}

export interface OverviewNode {
  lat: number;
  lon: number;
  name: string;
  kind: 'base' | 'station' | 'gate';
  /** Who goes there, one entry per squadron. */
  flights: { family: string; text: string }[];
  /** Base: player flights that start here with no route drawn. */
  noRoute: number;
}

export interface OverviewRing { lat: number; lon: number; rangeM: number; label: string; strategic: boolean }

export interface Overview {
  families: { name: string; color: string }[];
  nodes: OverviewNode[];
  legs: OverviewLeg[];
  rings: OverviewRing[];
}

interface LatLon { lat: number; lon: number }

const distNm = (a: LatLon, b: LatLon) => haversineDistance(a.lat, a.lon, b.lat, b.lon) / NM;

/** "Victory-2" -> ["Victory", "2"]; a name with no number is its own family. */
export function splitCallsign(name: string): [string, string] {
  const m = /^(.*\D)[-\s](\d+)$/.exec((name || '').trim());
  return m ? [m[1].trim(), m[2]] : [(name || '').trim(), ''];
}

/** A name the editor gave the point, not the mission maker. */
function isGenericName(name: string): boolean {
  return !name || /^(WP|WPT|POINT|WAYPOINT|TURNING POINT|STEERPOINT)?\s*#?\d*$/i.test(name.trim());
}

/** How far a point is from a leg, in nm. Flat-earth over one leg: good to a
 *  mile at these distances, and a ring is drawn from 10 nm out anyway. */
export function legDistanceNm(p: LatLon, a: LatLon, b: LatLon): number {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const x = (q: LatLon) => (q.lon - p.lon) * 60 * k;
  const y = (q: LatLon) => (q.lat - p.lat) * 60;
  const [ax, ay, bx, by] = [x(a), y(a), x(b), y(b)];
  const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = len2 ? Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / len2)) : 0;
  return Math.hypot(ax + t * (bx - ax), ay + t * (by - ay));
}

export function buildOverview(
  groups: MissionGroup[],
  threats: ThreatRing[],
  airbases: Airbase[] = [],
): Overview {
  const nodes: OverviewNode[] = [];
  const visits: { name: string; family: string; number: string; path: number[]; first: number; last: number }[] = [];

  const places = [
    ...groups.filter(isCarrierGroup).map((g) => ({
      name: splitCallsign(g.groupName)[0], lat: g.waypoints[0]?.lat, lon: g.waypoints[0]?.lon,
    })),
    ...airbases.map((b) => ({ name: b.name, lat: b.lat, lon: b.lon })),
  ].filter((p): p is { name: string; lat: number; lon: number } => p.lat != null && p.lon != null);

  const baseAt = (p: LatLon) => {
    let best: (typeof places)[number] | null = null;
    let d = AT_BASE_NM;
    for (const q of places) {
      const x = distNm(p, q);
      if (x < d) { d = x; best = q; }
    }
    return best;
  };

  const fieldNode = new Map<string, number>();
  const nodeFor = (p: LatLon, name: string, end: boolean): number => {
    const near = baseAt(p);
    // A last gate near some helipad is not a landing. The field is meant when
    // the flight starts or lands there, or the point carries its name.
    const named = !!name.trim() && !!near?.name.toLowerCase().includes(name.trim().toLowerCase());
    const base = end || named ? near : null;
    const at = base ?? p;
    let i = base ? fieldNode.get(base.name) ?? -1 : nodes.findIndex((n) => distNm(n, at) < SAME_PLACE_NM);
    if (i < 0) {
      i = nodes.length;
      nodes.push({ lat: at.lat, lon: at.lon, name: base?.name ?? (end && isGenericName(name) ? '' : name),
        kind: 'gate', flights: [], noRoute: 0 });
      if (base) fieldNode.set(base.name, i);
    } else if (!nodes[i].name && !isGenericName(name)) nodes[i].name = name;
    // A field someone only flies to is a point like any other.
    if (end) nodes[i].kind = 'base';
    return i;
  };

  for (const g of groups) {
    if (!isPlayerGroup(g) || g.coalition === 'red') continue;
    const wps = g.waypoints.filter((w) => w.lat != null && w.lon != null);
    if (!wps.length) continue;
    const [family, number] = splitCallsign(g.groupName);
    const path: number[] = [];
    wps.forEach((w, k) => {
      const here = { lat: w.lat!, lon: w.lon! };
      const i = nodeFor(here, w.waypoint_name || '', k === 0 || w.waypoint_type === 'Land');
      if (path[path.length - 1] !== i) path.push(i);
    });
    if (path.length < 2) { nodes[path[0]].noRoute++; continue; }
    visits.push({ name: g.groupName, family, number, path, first: path[0], last: path[path.length - 1] });
  }

  // One line per leg, whoever flies it and whichever way.
  const legs = new Map<string, { a: number; b: number; families: Set<string>; back: boolean }>();
  for (const v of visits) {
    for (let k = 1; k < v.path.length; k++) {
      const [a, b] = [v.path[k - 1], v.path[k]];
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const leg = legs.get(key);
      if (!leg) legs.set(key, { a, b, families: new Set([v.family]), back: false });
      else {
        leg.families.add(v.family);
        if (leg.a !== a) leg.back = true;
      }
    }
  }

  visits.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));

  // Where each flight is going. A point any flight passes out and back is a
  // gate on the way, not a destination. Of what is left, inside its own
  // turn-round if it has one: the point fewest flights share, then the
  // farthest.
  const gates = new Set<number>();
  const users = new Map<number, number>();
  for (const v of visits) for (const i of new Set(v.path)) users.set(i, (users.get(i) ?? 0) + 1);
  for (const v of visits) {
    const seen = new Set<number>();
    for (const i of v.path) { if (seen.has(i)) gates.add(i); seen.add(i); }
  }
  for (const v of visits) {
    const inner = v.path.filter((i) => i !== v.first && !(i === v.last && nodes[i].kind === 'base'));
    const again = v.path.map((i, k) => [v.path.indexOf(i), k]).filter(([a, b]) => a !== b && v.path[a] !== v.first);
    const turn = again.length ? v.path.slice(Math.min(...again.map(([a]) => a)), Math.max(...again.map(([, b]) => b))) : inner;
    const own = inner.filter((i) => !gates.has(i) && turn.includes(i));
    const reach = (i: number) => distNm(nodes[i], nodes[v.first]) + distNm(nodes[i], nodes[v.last]);
    const to = (own.length ? own : inner)
      .sort((a, b) => users.get(a)! - users.get(b)! || reach(b) - reach(a))[0];
    if (to == null) continue;
    if (nodes[to].kind === 'gate') nodes[to].kind = 'station';
    const row = nodes[to].flights.find((f) => f.family === v.family);
    if (row) row.text += v.number ? `, ${v.number}` : '';
    else nodes[to].flights.push({ family: v.family, text: v.number ? `${v.family} ${v.number}` : v.family });
  }
  for (const n of nodes) if (n.kind !== 'base' && isGenericName(n.name)) n.name = '';

  const outLegs = [...legs.values()].map((l) => ({ a: l.a, b: l.b, families: [...l.families], oneWay: !l.back }));
  const rings: OverviewRing[] = [];
  for (const t of threats) {
    if (t.coalition !== 'red' || t.role === 'ew' || t.lat == null || t.lon == null) continue;
    const nm = t.range / NM;
    if (nm < MIN_RING_NM) continue;
    const at = { lat: t.lat, lon: t.lon };
    if (!outLegs.some((l) => legDistanceNm(at, nodes[l.a], nodes[l.b]) <= nm + RING_MARGIN_NM)) continue;
    rings.push({ ...at, rangeM: t.range, label: lookupAirDefense(t.type)?.nato ?? '', strategic: nm >= STRATEGIC_RING_NM });
  }

  const families = [...new Set(visits.map((v) => v.family))].sort()
    .map((name, i) => ({ name, color: PALETTE[i % PALETTE.length] }));
  return { families, nodes, legs: outLegs, rings };
}

export interface Circle { x: number; y: number; r: number }

/** The outer edge of a set of overlapping circles, as polylines: each circle
 *  without the parts that lie inside another one. */
export function unionOutline(circles: Circle[], steps = 120): [number, number][][] {
  const out: [number, number][][] = [];
  circles.forEach((c, i) => {
    const hidden = (x: number, y: number) => circles.some((d, j) => {
      if (i === j) return false;
      const gap = d.r - Math.hypot(x - d.x, y - d.y);
      // Two sites on one spot: the first one keeps the edge.
      return gap > 0.5 || (Math.abs(gap) <= 0.5 && j < i && Math.abs(d.r - c.r) < 0.5);
    });
    let run: [number, number][] = [];
    for (let k = 0; k <= steps; k++) {
      const t = (k / steps) * 2 * Math.PI;
      const p: [number, number] = [c.x + c.r * Math.cos(t), c.y + c.r * Math.sin(t)];
      if (hidden(p[0], p[1])) { if (run.length > 1) out.push(run); run = []; } else run.push(p);
    }
    if (run.length > 1) out.push(run);
  });
  return out;
}

export interface LabelBox { x: number; y: number; w: number; h: number }
export interface LabelRequest {
  /** The point it names. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Placed even when no clear spot is left. Others are left out. */
  must: boolean;
  /** Sits on the point itself (a ring's name) instead of beside it. */
  centred?: boolean;
}

const overlap = (a: LabelBox, b: LabelBox) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

function crossesBox(s: [number, number, number, number], b: LabelBox): boolean {
  let [t0, t1] = [0, 1];
  const [dx, dy] = [s[2] - s[0], s[3] - s[1]];
  for (const [p, q] of [[-dx, s[0] - b.x], [dx, b.x + b.w - s[0]], [-dy, s[1] - b.y], [dy, b.y + b.h - s[1]]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** A spot for each label, in the order given (most important first): clear of
 *  the labels already down and of every point, crossing as few lines as it
 *  can, inside the picture. Null: no room, leave it out. */
export function placeLabels(
  labels: LabelRequest[],
  lines: [number, number, number, number][],
  points: { x: number; y: number }[],
  width: number,
  height: number,
  taken: LabelBox[] = [],
): (LabelBox | null)[] {
  const down = [...taken];
  return labels.map((l) => {
    let best: LabelBox | null = null;
    let bestCost = Infinity;
    for (const gap of l.centred ? [0] : [9, 22, 40, 62, 90, 125]) {
      const spots: [number, number][] = l.centred ? [[-l.w / 2, -l.h / 2]] : [
        [gap, -l.h / 2], [-gap - l.w, -l.h / 2], [-l.w / 2, -gap - l.h], [-l.w / 2, gap],
        [gap * 0.8, -gap * 0.8 - l.h], [gap * 0.8, gap * 0.8], [-gap * 0.8 - l.w, -gap * 0.8 - l.h], [-gap * 0.8 - l.w, gap * 0.8],
      ];
      spots.forEach(([ox, oy], k) => {
        const b = { x: l.x + ox, y: l.y + oy, w: l.w, h: l.h };
        if (b.x < 4 || b.y < 4 || b.x + b.w > width - 4 || b.y + b.h > height - 4) return;
        const hit = down.reduce((a, d) => a + overlap(b, { x: d.x - 3, y: d.y - 2, w: d.w + 6, h: d.h + 4 }), 0);
        const dots = points.filter((p) => p.x > b.x - 4 && p.x < b.x + b.w + 4 && p.y > b.y - 4 && p.y < b.y + b.h + 4).length;
        if ((hit > 0 || (dots > 0 && !l.centred)) && !l.must) return;
        const cost = hit * 5 + dots * 1500 + (l.centred ? 0 : lines.filter((s) => crossesBox(s, b)).length * 60) + gap * 2 + k * 0.5;
        if (cost < bestCost) { bestCost = cost; best = b; }
      });
    }
    if (best) down.push(best);
    return best;
  });
}
