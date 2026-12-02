/**
 * Threat zones — the "positions withheld" threat picture.
 *
 * In realistic fidelity the Threats page shows no systems, only vague zones:
 * "danger in this region", coloured by the worst class inside. This module
 * is everything about those zones that is not drawing: which sites share a
 * zone, how big it is, what the map must show to frame them, and the
 * bullseye grid that lets a pilot place a bullseye call on the page.
 *
 * Nothing here reads a missile's range. A zone's size comes only from where
 * its sites are, so the picture cannot be worked back to "this is a 120 km
 * zone, must be an S-300".
 */

import { haversineDistance } from '../utils/navmath';

/** Worst first. Drives a zone's colour and the order of the count tiles. */
export const CATEGORY_PRIORITY = ['strategic', 'medium', 'short', 'shorad', 'manpad', 'aaa', 'unknown'];

const RAD = Math.PI / 180;
const NM_M = 1852;
/** Same sphere as utils/navmath (6,371 km). */
const EARTH_NM = 6371000 / NM_M;
const KM_PER_DEG_LAT = 111;

/** Sites this close to a zone's middle join it. */
const CLUSTER_DIST_KM = 25;
/** Added around the outermost site. A fixed figure, whatever is inside. */
const FOG_BUFFER_KM = 15;
/** How far a zone's middle is moved off the true middle of its sites. */
const NUDGE_MIN_NM = 1;
const NUDGE_MAX_NM = 3;

/** The map never shows less than this across, however small the picture. */
const MIN_SPAN_NM = 60;
/** A bullseye this close to the zones is always brought into the map. */
const BULLSEYE_REACH_NM = 100;

export interface ZoneSite {
  lat?: number | null;
  lon?: number | null;
  category: string;
}

export interface ThreatZone {
  /** Middle of the zone as drawn: nudged, so it is not a site's position. */
  lat: number;
  lon: number;
  radiusNm: number;
  /** Sites inside. */
  count: number;
  worstCategory: string;
  /** Fixes the zone's ragged outline, so it does not change between draws. */
  seed: number;
}

/** Small stable random source. Same seed, same numbers, every render. */
export function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where you are after `distNm` along a true bearing. Great circle. */
export function destination(lat: number, lon: number, bearingDeg: number, distNm: number): [number, number] {
  const d = distNm / EARTH_NM;
  const b = bearingDeg * RAD;
  const p1 = lat * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = lon * RAD + Math.atan2(
    Math.sin(b) * Math.sin(d) * Math.cos(p1),
    Math.cos(d) - Math.sin(p1) * Math.sin(p2),
  );
  return [p2 / RAD, l2 / RAD];
}

/**
 * Group sites into zones.
 *
 * A site within 25 km of a zone's running middle joins it, otherwise it
 * starts a new one. The zone's radius is the spread of its sites plus a
 * fixed buffer.
 *
 * The middle is then moved 1 to 3 nm in a fixed direction, and the radius
 * grown by the same amount so every site is still inside. Without that, a
 * zone holding one site is a circle centred exactly on it, and with a
 * bullseye grid on the map the "withheld" position could be read off to a
 * mile.
 */
export function buildThreatZones(sites: ZoneSite[]): ThreatZone[] {
  const clusters: { lats: number[]; lons: number[]; cats: string[] }[] = [];
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

  for (const t of sites) {
    if (t.lat == null || t.lon == null) continue;
    let merged = false;
    for (const c of clusters) {
      const cLat = mean(c.lats);
      const cLon = mean(c.lons);
      const dLat = (t.lat - cLat) * KM_PER_DEG_LAT;
      const dLon = (t.lon - cLon) * KM_PER_DEG_LAT * Math.cos(cLat * RAD);
      if (Math.hypot(dLat, dLon) < CLUSTER_DIST_KM) {
        c.lats.push(t.lat);
        c.lons.push(t.lon);
        c.cats.push(t.category);
        merged = true;
        break;
      }
    }
    if (!merged) clusters.push({ lats: [t.lat], lons: [t.lon], cats: [t.category] });
  }

  return clusters.map((c, i) => {
    const cLat = mean(c.lats);
    const cLon = mean(c.lons);
    const spreadKm = Math.max(0, ...c.lats.map((lat, k) => Math.hypot(
      (lat - cLat) * KM_PER_DEG_LAT,
      (c.lons[k] - cLon) * KM_PER_DEG_LAT * Math.cos(cLat * RAD),
    )));
    const rand = seededRand(i * 104729 + 7);
    const nudgeBearing = rand() * 360;
    const nudgeNm = NUDGE_MIN_NM + rand() * (NUDGE_MAX_NM - NUDGE_MIN_NM);
    const [lat, lon] = destination(cLat, cLon, nudgeBearing, nudgeNm);
    return {
      lat, lon,
      radiusNm: (spreadKm + FOG_BUFFER_KM) / 1.852 + nudgeNm,
      count: c.lats.length,
      worstCategory: CATEGORY_PRIORITY.find((cat) => c.cats.includes(cat)) ?? 'unknown',
      seed: i,
    };
  });
}

export interface ZoneFrame {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  /** The bullseye is inside these bounds, so a grid can be drawn from it. */
  bullseyeInFrame: boolean;
}

/**
 * What the map has to show: the zones, and the bullseye when it is near.
 *
 * Framed on what is drawn. The page used to be framed on each system's full
 * reach, which this fidelity does not draw: two SA-5s put Turkey to Egypt on
 * the page and left the zones as specks in the middle.
 *
 * A bullseye far from every zone is left out rather than shrinking the
 * picture to reach it; the page then gets a scale bar and no grid.
 */
export function zoneFrame(
  zones: ThreatZone[],
  bullseye?: { lat?: number | null; lon?: number | null } | null,
): ZoneFrame | null {
  if (zones.length === 0) return null;
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const z of zones) {
    const dLat = z.radiusNm / 60;
    const dLon = z.radiusNm / (60 * Math.max(Math.cos(z.lat * RAD), 0.01));
    minLat = Math.min(minLat, z.lat - dLat);
    maxLat = Math.max(maxLat, z.lat + dLat);
    minLon = Math.min(minLon, z.lon - dLon);
    maxLon = Math.max(maxLon, z.lon + dLon);
  }

  let bullseyeInFrame = false;
  const bLat = bullseye?.lat, bLon = bullseye?.lon;
  if (bLat != null && bLon != null && Number.isFinite(bLat) && Number.isFinite(bLon)) {
    const cLat = (minLat + maxLat) / 2, cLon = (minLon + maxLon) / 2;
    const halfDiagNm = haversineDistance(cLat, cLon, maxLat, maxLon) / NM_M;
    const awayNm = haversineDistance(cLat, cLon, bLat, bLon) / NM_M;
    if (awayNm <= Math.max(1.25 * halfDiagNm, BULLSEYE_REACH_NM)) {
      minLat = Math.min(minLat, bLat);
      maxLat = Math.max(maxLat, bLat);
      minLon = Math.min(minLon, bLon);
      maxLon = Math.max(maxLon, bLon);
      bullseyeInFrame = true;
    }
  }

  // One small zone must not fill the page.
  const cos = Math.max(Math.cos(((minLat + maxLat) / 2) * RAD), 0.01);
  const shortLat = MIN_SPAN_NM - (maxLat - minLat) * 60;
  if (shortLat > 0) { minLat -= shortLat / 120; maxLat += shortLat / 120; }
  const shortLon = MIN_SPAN_NM - (maxLon - minLon) * 60 * cos;
  if (shortLon > 0) { minLon -= shortLon / (120 * cos); maxLon += shortLon / (120 * cos); }

  const padLat = (maxLat - minLat) * 0.04;
  const padLon = (maxLon - minLon) * 0.04;
  return {
    minLat: minLat - padLat, maxLat: maxLat + padLat,
    minLon: minLon - padLon, maxLon: maxLon + padLon,
    bullseyeInFrame,
  };
}

const RING_STEPS = [2, 5, 10, 20, 50, 100, 200];

/** Ring spacing for a map scale: the closest spacing that still leaves the
 *  rings far enough apart to read. */
export function ringStepNm(pxPerNm: number, minGapPx = 28): number {
  return RING_STEPS.find((s) => s * pxPerNm >= minGapPx) ?? RING_STEPS[RING_STEPS.length - 1];
}

/** Length of the scale bar drawn when there is no grid. */
export function scaleBarNm(pxPerNm: number, minPx = 70): number {
  return RING_STEPS.find((s) => s * pxPerNm >= minPx) ?? RING_STEPS[RING_STEPS.length - 1];
}

export interface BullseyeGrid {
  stepNm: number;
  /** Range rings, as lat/lon points to join. */
  rings: { nm: number; pts: [number, number][] }[];
  /** A bearing every 30 degrees, from the first ring outward. */
  spokes: { bearing: number; label: string; pts: [number, number][] }[];
}

/**
 * Range rings and bearing lines from the bullseye.
 *
 * `variationDeg` (east positive) turns the bearing lines so that the line
 * labelled 090 is magnetic 090: what the aircraft reads. With 0 the lines
 * are true. Rings and lines are great-circle, so a ring is a real distance
 * all the way round.
 */
export function bullseyeGrid(
  bullseye: { lat: number; lon: number },
  stepNm: number,
  reachNm: number,
  variationDeg = 0,
): BullseyeGrid {
  const n = Math.min(60, Math.max(1, Math.ceil(reachNm / stepNm)));
  const rings: BullseyeGrid['rings'] = [];
  for (let k = 1; k <= n; k++) {
    const pts: [number, number][] = [];
    for (let a = 0; a <= 360; a += 4) pts.push(destination(bullseye.lat, bullseye.lon, a, k * stepNm));
    rings.push({ nm: k * stepNm, pts });
  }
  const spokes: BullseyeGrid['spokes'] = [];
  for (let m = 0; m < 360; m += 30) {
    const pts: [number, number][] = [];
    for (let k = 1; k <= n; k++) pts.push(destination(bullseye.lat, bullseye.lon, m + variationDeg, k * stepNm));
    spokes.push({ bearing: m, label: String(m).padStart(3, '0'), pts });
  }
  return { stepNm, rings, spokes };
}

export interface GridLabel { x: number; y: number; text: string }

/**
 * Where the grid's labels go on a map of `w` by `h` pixels.
 *
 * A bearing is labelled where its line leaves the map. Ranges are labelled
 * up the 000 line and down the 180 line, except where that would land on a
 * bearing label.
 */
export function gridLabels(
  grid: BullseyeGrid,
  bullseye: { lat: number; lon: number },
  variationDeg: number,
  project: (lat: number, lon: number) => [number, number],
  w: number,
  h: number,
): { bearings: GridLabel[]; ranges: GridLabel[] } {
  const reachNm = grid.rings.length * grid.stepNm;
  const bearings: GridLabel[] = [];
  for (const s of grid.spokes) {
    let last: [number, number] | null = null;
    for (let d = grid.stepNm; d <= reachNm; d += 1) {
      const [lat, lon] = destination(bullseye.lat, bullseye.lon, s.bearing + variationDeg, d);
      const [x, y] = project(lat, lon);
      if (x < 20 || x > w - 20 || y < 14 || y > h - 28) break;
      last = [x, y];
    }
    if (last) bearings.push({ x: last[0], y: last[1], text: s.label });
  }
  const ranges: GridLabel[] = [];
  for (const ring of grid.rings) {
    for (const m of [0, 180]) {
      const [lat, lon] = destination(bullseye.lat, bullseye.lon, m + variationDeg, ring.nm);
      const [x, y] = project(lat, lon);
      if (x < 14 || x > w - 14 || y < 12 || y > h - 24) continue;
      if (bearings.some((b) => Math.hypot(b.x - x, b.y - y) < 30)) continue;
      ranges.push({ x, y, text: String(ring.nm) });
    }
  }
  return { bearings, ranges };
}

/**
 * A closed, irregular outline around (cx, cy) with mean radius r, as an SVG
 * path. Twelve anchors, each pulled in by up to a quarter, so the zone reads
 * as a rough area and not as an engagement ring. Pulled in only, never
 * pushed out. The seed keeps a zone's shape the same on every draw.
 */
export function blobPath(cx: number, cy: number, r: number, seed: number): string {
  const POINTS = 12;
  const rand = seededRand(seed * 7919 + 13);
  const pts: [number, number][] = [];
  for (let i = 0; i < POINTS; i++) {
    const angle = (i / POINTS) * Math.PI * 2;
    const k = 0.75 + rand() * 0.25;
    pts.push([cx + Math.cos(angle) * r * k, cy + Math.sin(angle) * r * k]);
  }
  const f = (n: number) => n.toFixed(1);
  const last = pts[POINTS - 1];
  const first = pts[0];
  const cmds = [`M ${f((last[0] + first[0]) / 2)} ${f((last[1] + first[1]) / 2)}`];
  for (let i = 0; i < POINTS; i++) {
    const cur = pts[i];
    const next = pts[(i + 1) % POINTS];
    cmds.push(`Q ${f(cur[0])} ${f(cur[1])} ${f((cur[0] + next[0]) / 2)} ${f((cur[1] + next[1]) / 2)}`);
  }
  cmds.push('Z');
  return cmds.join(' ');
}
