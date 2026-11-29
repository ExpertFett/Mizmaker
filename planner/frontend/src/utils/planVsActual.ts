/**
 * Plan vs actual — compare each planned flight with what it actually flew
 * in a Tacview recording.
 *
 * Flights are matched by DCS group name (Tacview's `Group=`); the lead
 * aircraft (first in the recording) stands for the flight. Waypoints are
 * matched in order: the first pass within `hitNm`, refined to the closest
 * point between samples. A waypoint never passed within `hitNm` is
 * reported as missed, with how close the flight came.
 *
 * Times: planned = seconds since mission start (cumulative_eta); actual =
 * recording seconds + `offsetS` (mission time when the recording began,
 * normally 0 — DCS starts Tacview with the mission).
 */
import type { MissionGroup } from '../types/mission';
import type { AcmiTrack, AcmiTrackPoint } from './acmi';
import { buildTrack } from './routePlayback';
import { haversineDistance } from './navmath';

const NM = 1852;

export interface WaypointResult {
  name: string;
  plannedT: number;
  /** Mission seconds the flight passed closest, null when missed. */
  actualT: number | null;
  /** actual − planned, seconds (+ = late). Null when missed. */
  deltaS: number | null;
  /** Closest approach in nm. */
  missNm: number;
}

export interface FlightResult {
  groupId: number;
  groupName: string;
  /** Aircraft in the recording for this group. */
  aircraft: number;
  lead?: string;
  lost: boolean;
  waypoints: WaypointResult[];
  hit: number;
  /** Mean |delta| over hit waypoints, seconds. */
  meanAbsDeltaS: number | null;
  /** Largest |delta| (signed), seconds. */
  worstDeltaS: number | null;
}

/** Closest approach of segment a→b to point w: [distance m, time]. */
function closestOnSegment(a: AcmiTrackPoint, b: AcmiTrackPoint, wLat: number, wLon: number): [number, number] {
  // Local equirectangular frame around the waypoint (fine over 10 s legs).
  const k = Math.cos((wLat * Math.PI) / 180);
  const ax = (a.lon - wLon) * k, ay = a.lat - wLat;
  const bx = (b.lon - wLon) * k, by = b.lat - wLat;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const f = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  const lat = a.lat + (b.lat - a.lat) * f;
  const lon = a.lon + (b.lon - a.lon) * f;
  return [haversineDistance(lat, lon, wLat, wLon), a.t + (b.t - a.t) * f];
}

export function compareFlight(
  group: MissionGroup, recorded: AcmiTrack[], { offsetS = 0, hitNm = 3 } = {},
): FlightResult | null {
  const plan = buildTrack(group);
  if (!plan) return null;
  const mine = recorded
    .filter((r) => (r.group || '').trim().toLowerCase() === group.groupName.trim().toLowerCase())
    .sort((a, b) => a.points[0].t - b.points[0].t);
  const lead = mine[0];
  const base = { groupId: group.groupId, groupName: group.groupName, aircraft: mine.length };
  if (!lead || lead.points.length === 0) {
    return { ...base, lost: false, waypoints: [], hit: 0, meanAbsDeltaS: null, worstDeltaS: null };
  }

  const pts = lead.points;
  const hitM = hitNm * NM;
  const waypoints: WaypointResult[] = [];
  let cursor = 0;
  for (const wp of plan.points) {
    let best = Infinity;
    let passing = false, passBest = Infinity, passT = 0, passIdx = cursor, done = false;
    for (let i = cursor; i < pts.length && !done; i++) {
      const [d, t] = i + 1 < pts.length
        ? closestOnSegment(pts[i], pts[i + 1], wp.lat, wp.lon)
        : [haversineDistance(pts[i].lat, pts[i].lon, wp.lat, wp.lon), pts[i].t];
      if (d < best) best = d;
      if (d <= hitM) {
        passing = true;
        if (d < passBest) { passBest = d; passT = t; passIdx = i; }
      } else if (passing) {
        done = true;           // first pass is over
      }
    }
    if (passing) {
      const actualT = passT + offsetS;
      waypoints.push({ name: wp.name, plannedT: wp.t, actualT, deltaS: actualT - wp.t, missNm: passBest / NM });
      cursor = passIdx;
    } else {
      waypoints.push({ name: wp.name, plannedT: wp.t, actualT: null, deltaS: null, missNm: best / NM });
    }
  }

  const deltas = waypoints.map((w) => w.deltaS).filter((d): d is number => d != null);
  const worst = deltas.reduce<number | null>((acc, d) => (acc == null || Math.abs(d) > Math.abs(acc) ? d : acc), null);
  return {
    ...base,
    lead: lead.pilot || lead.name,
    lost: lead.destroyed,
    waypoints,
    hit: deltas.length,
    meanAbsDeltaS: deltas.length ? deltas.reduce((s, d) => s + Math.abs(d), 0) / deltas.length : null,
    worstDeltaS: worst,
  };
}

/** Every planned air flight that appears in the recording, plus planned
 *  flights that never showed up (aircraft: 0). */
export function comparePlan(
  groups: MissionGroup[], recorded: AcmiTrack[], opts: { offsetS?: number; hitNm?: number } = {},
): FlightResult[] {
  return groups
    .filter((g) => g.category === 'plane' || g.category === 'helicopter')
    .map((g) => compareFlight(g, recorded, opts))
    .filter((r): r is FlightResult => r != null)
    .sort((a, b) => (b.aircraft > 0 ? 1 : 0) - (a.aircraft > 0 ? 1 : 0) || a.groupName.localeCompare(b.groupName));
}
