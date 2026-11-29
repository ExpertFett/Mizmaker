/**
 * Route rehearsal — where is every flight at mission time t?
 *
 * Pure functions (no store / map access) so the timeline maths is unit
 * tested on its own. Times are seconds since mission start, the same clock
 * as Waypoint.cumulative_eta (the backend fills it from the mission's own
 * ETAs when they describe a real schedule, else from distance / planned
 * speed).
 */
import type { MissionGroup, ThreatRing, Waypoint } from '../types/mission';
import { haversineDistance, bearing } from './navmath';

export interface TrackPoint {
  t: number;
  lat: number;
  lon: number;
  altM: number;
  name: string;
}

export interface Track {
  groupId: number;
  groupName: string;
  coalition: string;
  category: string;
  points: TrackPoint[];
  /** Mission time the flight starts moving (its first waypoint). */
  start: number;
  /** Mission time it reaches its last waypoint. */
  end: number;
}

export type TrackState = 'pending' | 'active' | 'done';

export interface TrackPosition {
  lat: number;
  lon: number;
  altM: number;
  /** True course in degrees on the current leg. */
  heading: number;
  state: TrackState;
  /** Index of the waypoint the flight is heading for (or sitting at). */
  nextIndex: number;
}

/**
 * Seconds-since-start for each waypoint. Uses cumulative_eta when it is a
 * usable, non-decreasing schedule; otherwise derives it from leg distance
 * and the planned speed (speed of the leg's departure waypoint, as the
 * route layer does).
 */
function waypointTimes(wps: Waypoint[]): number[] {
  const given = wps.map((w) => w.cumulative_eta);
  const usable = given.every((t) => typeof t === 'number' && Number.isFinite(t))
    && given.every((t, i) => i === 0 || (t as number) >= (given[i - 1] as number))
    && (given[given.length - 1] as number) > (given[0] as number);
  if (usable) return given as number[];

  const out = [typeof given[0] === 'number' && Number.isFinite(given[0]) ? given[0] as number : 0];
  for (let i = 1; i < wps.length; i++) {
    const a = wps[i - 1], b = wps[i];
    const dist = haversineDistance(a.lat!, a.lon!, b.lat!, b.lon!);
    const spd = a.speed_ms || b.speed_ms || 0;
    out.push(out[i - 1] + (spd > 0 ? dist / spd : 0));
  }
  return out;
}

/** A playable track, or null when the group doesn't move (statics, single
 *  waypoint, or no timing at all). */
export function buildTrack(group: MissionGroup): Track | null {
  const wps = group.waypoints.filter((w) => w.lat != null && w.lon != null);
  if (wps.length < 2) return null;
  const times = waypointTimes(wps);
  const points = wps.map((w, i) => ({
    t: times[i], lat: w.lat!, lon: w.lon!, altM: w.altitude_m || 0,
    name: w.waypoint_name || `WP${w.waypoint_number}`,
  }));
  const start = points[0].t;
  const end = points[points.length - 1].t;
  if (!(end > start)) return null;
  return {
    groupId: group.groupId, groupName: group.groupName,
    coalition: group.coalition, category: group.category,
    points, start, end,
  };
}

export function positionAt(track: Track, t: number): TrackPosition {
  const p = track.points;
  const headingOf = (i: number) => bearing(p[i].lat, p[i].lon, p[i + 1].lat, p[i + 1].lon);
  if (t <= track.start) {
    return { lat: p[0].lat, lon: p[0].lon, altM: p[0].altM, heading: headingOf(0), state: 'pending', nextIndex: 1 };
  }
  if (t >= track.end) {
    const n = p.length - 1;
    return { lat: p[n].lat, lon: p[n].lon, altM: p[n].altM, heading: headingOf(n - 1), state: 'done', nextIndex: n };
  }
  // First waypoint at or after t.
  let i = 1;
  while (i < p.length - 1 && p[i].t < t) i++;
  const a = p[i - 1], b = p[i];
  const span = b.t - a.t;
  // Zero-length time leg (two waypoints at the same ETA): sit at b.
  const f = span > 0 ? (t - a.t) / span : 1;
  return {
    lat: a.lat + (b.lat - a.lat) * f,
    lon: a.lon + (b.lon - a.lon) * f,
    altM: a.altM + (b.altM - a.altM) * f,
    heading: headingOf(i - 1),
    state: 'active',
    nextIndex: i,
  };
}

/** Earliest start and latest end across tracks ([0, 0] when none). */
export function timeRange(tracks: Track[]): [number, number] {
  if (tracks.length === 0) return [0, 0];
  return [Math.min(...tracks.map((t) => t.start)), Math.max(...tracks.map((t) => t.end))];
}

function isHostile(threat: ThreatRing, coalition: string): boolean {
  return threat.role !== 'ew' && threat.lat != null && threat.lon != null
    && threat.range > 0 && threat.coalition !== coalition && threat.coalition !== 'neutrals';
}

/** Enemy weapon rings (not EW radars) that cover a position. */
export function threatsCovering(
  lat: number, lon: number, coalition: string, threats: ThreatRing[],
): ThreatRing[] {
  return threats.filter((th) => isHostile(th, coalition)
    && haversineDistance(lat, lon, th.lat!, th.lon!) <= th.range);
}

export interface ThreatEntry {
  groupId: number;
  groupName: string;
  threat: string;
  /** Mission time the flight enters the ring. */
  enter: number;
  /** Mission time it leaves (track end if it never does). */
  exit: number;
}

/**
 * Every time a flight is inside an enemy ring, sampled along its track.
 * `stepS` trades accuracy for speed — 10 s at 450 kt is ~1.2 nm.
 */
export function threatEntries(track: Track, threats: ThreatRing[], stepS = 10): ThreatEntry[] {
  const hostile = threats.filter((th) => isHostile(th, track.coalition));
  if (hostile.length === 0) return [];
  const open = new Map<ThreatRing, number>();
  const out: ThreatEntry[] = [];
  const close = (th: ThreatRing, exit: number) => {
    out.push({
      groupId: track.groupId, groupName: track.groupName,
      threat: th.name || th.type, enter: open.get(th)!, exit,
    });
    open.delete(th);
  };
  for (let t = track.start; ; t = Math.min(t + stepS, track.end)) {
    const pos = positionAt(track, t);
    for (const th of hostile) {
      const inside = haversineDistance(pos.lat, pos.lon, th.lat!, th.lon!) <= th.range;
      if (inside && !open.has(th)) open.set(th, t);
      else if (!inside && open.has(th)) close(th, t);
    }
    if (t >= track.end) break;
  }
  for (const th of [...open.keys()]) close(th, track.end);
  return out.sort((a, b) => a.enter - b.enter);
}

/** "2134Z" from mission start (seconds since midnight) + mission time. */
export function zulu(missionStartS: number, t: number): string {
  const total = Math.floor(missionStartS + t);
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  return `${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}Z`;
}
