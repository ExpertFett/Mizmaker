/**
 * Package conflict check — one pass over the whole package for the
 * clashes a flight lead finds out about in the air:
 *
 *   radio   two key nets (players, tankers, AWACS, carriers) on one freq
 *   tacan   two beacons on one TACAN channel/band, or one ICLS channel
 *   laser   invalid codes; one code shared by different flights
 *   tanker  AAR point with no tanker on station; a tanker overbooked
 *   midair  two flights inside 2 nm / 1,000 ft at the same moment
 *
 * Pure functions — the tab feeds in effective groups (pending edits
 * applied) and laser units, so findings match what will be downloaded.
 */
import type { MissionGroup } from '../types/mission';
import { getAirRoleLabel, isCarrierGroup, isParked, isPlayerGroup } from './groups';
import { haversineDistance } from './navmath';
import { buildTrack, positionAt, type Track } from './routePlayback';

export type Severity = 'error' | 'warn';
export type CheckCategory = 'radio' | 'tacan' | 'laser' | 'tanker' | 'midair';

export interface Finding {
  id: string;
  severity: Severity;
  category: CheckCategory;
  title: string;
  detail: string;
  /** Mission time (s since start) to show it at, for timed findings. */
  time?: number;
}

export interface LaserUnit {
  unitId: number;
  name: string;
  groupName: string;
  coalition: string;
  laserCode: number | null;
}

const NM = 1852;
const AIR = new Set(['plane', 'helicopter']);

// ── radio ──────────────────────────────────────────────────────────────

function isKeyNet(g: MissionGroup): boolean {
  return isPlayerGroup(g) || getAirRoleLabel(g) != null || isCarrierGroup(g);
}

function callsignRoot(name: string): string {
  return (name.trim().split(/[\s\-_]+/)[0] || name).toLowerCase();
}

function fmtFreq(mhz: number, mod: number): string {
  return `${mhz.toFixed(3)} ${mod === 1 ? 'FM' : 'AM'}`;
}

export function checkRadio(groups: MissionGroup[]): Finding[] {
  const byKey = new Map<string, MissionGroup[]>();
  for (const g of groups) {
    if (!isKeyNet(g) || !(g.frequency > 0)) continue;
    const k = `${g.coalition}|${g.frequency.toFixed(3)}|${g.modulation}`;
    byKey.set(k, [...(byKey.get(k) ?? []), g]);
  }
  const out: Finding[] = [];
  for (const [k, gs] of byKey) {
    if (gs.length < 2) continue;
    // Flights of one callsign (Hawg 1/2/3) sharing their net is normal.
    if (new Set(gs.map((g) => callsignRoot(g.groupName))).size < 2) continue;
    // A tanker / AWACS / carrier sharing someone's net is a real clash;
    // several player callsigns on one freq may be a planned package common.
    const support = gs.some((g) => !isPlayerGroup(g));
    out.push({
      id: `radio:${k}`, severity: support ? 'error' : 'warn', category: 'radio',
      title: `${fmtFreq(gs[0].frequency, gs[0].modulation)} is shared by ${gs.length} nets`,
      detail: gs.map((g) => g.groupName).join(', ')
        + (support ? '' : ' — fine if it is a planned package common, otherwise split them.'),
    });
  }
  return out;
}

// ── TACAN / ICLS ───────────────────────────────────────────────────────

export function checkTacan(groups: MissionGroup[]): Finding[] {
  const tacan = new Map<string, string[]>();
  const icls = new Map<string, string[]>();
  for (const g of groups) {
    if (g.tacan?.channel) {
      const k = `${g.coalition}|${g.tacan.channel}${g.tacan.band || 'X'}`;
      tacan.set(k, [...(tacan.get(k) ?? []), g.groupName]);
    }
    if (g.icls?.channel) {
      const k = `${g.coalition}|${g.icls.channel}`;
      icls.set(k, [...(icls.get(k) ?? []), g.groupName]);
    }
  }
  const out: Finding[] = [];
  for (const [k, names] of tacan) {
    if (names.length > 1) out.push({
      id: `tacan:${k}`, severity: 'error', category: 'tacan',
      title: `TACAN ${k.split('|')[1]} is used by ${names.length} beacons`, detail: names.join(', '),
    });
  }
  for (const [k, names] of icls) {
    if (names.length > 1) out.push({
      id: `icls:${k}`, severity: 'error', category: 'tacan',
      title: `ICLS channel ${k.split('|')[1]} is used by ${names.length} carriers`, detail: names.join(', '),
    });
  }
  return out;
}

// ── laser codes ────────────────────────────────────────────────────────

/** DCS laser (PRF) codes: 4 digits — 1st is 1, 2nd 1–7, 3rd and 4th 1–8
 *  (so 1111..1788, with no 0s or 9s). */
export function isValidLaserCode(code: number): boolean {
  const s = String(code);
  return /^1[1-7][1-8][1-8]$/.test(s);
}

export function checkLaser(units: LaserUnit[]): Finding[] {
  const out: Finding[] = [];
  const byCode = new Map<string, Set<string>>();
  for (const u of units) {
    if (u.laserCode == null) continue;
    if (!isValidLaserCode(u.laserCode)) {
      out.push({
        id: `laser:bad:${u.unitId}`, severity: 'error', category: 'laser',
        title: `${u.name}: laser code ${u.laserCode} is not valid`,
        detail: 'Codes run 1111–1788 (first digit 1, second 1–7, last two 1–8).',
      });
      continue;
    }
    const k = `${u.coalition}|${u.laserCode}`;
    byCode.set(k, (byCode.get(k) ?? new Set()).add(u.groupName));
  }
  for (const [k, flights] of byCode) {
    if (flights.size < 2) continue;
    out.push({
      id: `laser:dup:${k}`, severity: 'warn', category: 'laser',
      title: `Laser code ${k.split('|')[1]} is shared by ${flights.size} flights`,
      detail: `${[...flights].join(', ')} — fine for planned buddy-lasing, otherwise give each flight its own code.`,
    });
  }
  return out;
}

// ── tankers ────────────────────────────────────────────────────────────

const AAR_NAME = /\b(AAR|TANK|TANKER|TKR|REFUEL|AR\d*)\b/i;

function isRefuelWaypoint(name: string, task: unknown): boolean {
  if (AAR_NAME.test(name || '')) return true;
  try { return JSON.stringify(task ?? '').includes('"Refueling"'); } catch { return false; }
}

interface TankerTrack { group: MissionGroup; track: Track | null }

/** Tanker position at t: moving along its route, or holding at its last
 *  point once there (orbiting); absent before it starts. */
function tankerAt(tk: TankerTrack, t: number): { lat: number; lon: number } | null {
  if (!tk.track) {
    const w = tk.group.waypoints.find((p) => p.lat != null && p.lon != null);
    return w ? { lat: w.lat!, lon: w.lon! } : null;
  }
  const p = positionAt(tk.track, t);
  return p.state === 'pending' ? null : { lat: p.lat, lon: p.lon };
}

export function checkTankers(groups: MissionGroup[], { windowS = 900, maxPerWindow = 2, radiusNm = 40 } = {}): Finding[] {
  const tankers: TankerTrack[] = groups
    .filter((g) => getAirRoleLabel(g) === 'REFUEL')
    .map((g) => ({ group: g, track: buildTrack(g) }));
  const out: Finding[] = [];
  const visits = new Map<number, { t: number; flight: string }[]>();

  for (const g of groups) {
    if (!AIR.has(g.category) || getAirRoleLabel(g) === 'REFUEL') continue;
    const track = buildTrack(g);
    if (!track) continue;
    const wps = g.waypoints.filter((w) => w.lat != null && w.lon != null);
    wps.forEach((w, i) => {
      if (i === 0 || !isRefuelWaypoint(w.waypoint_name, w.task)) return;
      const t = track.points[i].t;
      let best: { tk: TankerTrack; d: number } | null = null;
      for (const tk of tankers) {
        if (tk.group.coalition !== g.coalition) continue;
        const pos = tankerAt(tk, t);
        if (!pos) continue;
        const d = haversineDistance(w.lat!, w.lon!, pos.lat, pos.lon) / NM;
        if (d <= radiusNm && (!best || d < best.d)) best = { tk, d };
      }
      if (!best) {
        out.push({
          id: `tanker:none:${g.groupId}:${i}`, severity: 'warn', category: 'tanker', time: t,
          title: `${g.groupName}: no tanker on station at ${w.waypoint_name || `WP${w.waypoint_number}`}`,
          detail: `No ${g.coalition} tanker is airborne within ${radiusNm} nm of that point when the flight gets there.`,
        });
        return;
      }
      const list = visits.get(best.tk.group.groupId) ?? [];
      list.push({ t, flight: g.groupName });
      visits.set(best.tk.group.groupId, list);
    });
  }

  for (const tk of tankers) {
    const list = (visits.get(tk.group.groupId) ?? []).sort((a, b) => a.t - b.t);
    // Report the busiest window once per tanker.
    let worst: typeof list = [];
    for (let i = 0; i < list.length; i++) {
      const win = list.filter((v) => v.t >= list[i].t && v.t < list[i].t + windowS);
      const flights = new Set(win.map((v) => v.flight));
      if (flights.size > maxPerWindow && flights.size > new Set(worst.map((v) => v.flight)).size) worst = win;
    }
    if (worst.length) {
      const flights = [...new Set(worst.map((v) => v.flight))];
      out.push({
        id: `tanker:busy:${tk.group.groupId}`, severity: 'warn', category: 'tanker', time: worst[0].t,
        title: `${tk.group.groupName}: ${flights.length} flights within ${Math.round(windowS / 60)} min`,
        detail: `${flights.join(', ')} all plan to tank there — stagger them or add a tanker.`,
      });
    }
  }
  return out;
}

// ── mid-air ────────────────────────────────────────────────────────────

export function checkMidair(
  groups: MissionGroup[],
  { stepS = 10, horizNm = 2, vertFt = 1000, terminalNm = 5 } = {},
): Finding[] {
  const tracks = groups
    .filter((g) => AIR.has(g.category) && getAirRoleLabel(g) !== 'REFUEL')
    .map((g) => buildTrack(g))
    .filter((t): t is Track => t != null);
  const horizM = horizNm * NM, vertM = vertFt * 0.3048, termM = terminalNm * NM;

  // Sample every track on a shared grid once.
  type Sample = { lat: number; lon: number; alt: number; terminal: boolean } | null;
  const t0 = Math.min(...tracks.map((t) => t.start), Infinity);
  const samples = tracks.map((tr) => {
    const first = tr.points[0], last = tr.points[tr.points.length - 1];
    const arr: Sample[] = [];
    for (let k = 0, t = t0; t <= tr.end; k++, t = t0 + k * stepS) {
      if (t < tr.start) { arr.push(null); continue; }
      const p = positionAt(tr, t);
      const terminal = haversineDistance(p.lat, p.lon, first.lat, first.lon) < termM
        || haversineDistance(p.lat, p.lon, last.lat, last.lon) < termM;
      arr.push({ lat: p.lat, lon: p.lon, alt: p.altM, terminal });
    }
    return arr;
  });

  const out: Finding[] = [];
  for (let i = 0; i < tracks.length; i++) {
    for (let j = i + 1; j < tracks.length; j++) {
      const a = tracks[i], b = tracks[j];
      if (a.coalition !== b.coalition) continue;
      // Sections built as separate groups flying one route together.
      if (sameRoute(a, b)) continue;
      const n = Math.min(samples[i].length, samples[j].length);
      let first = -1, last = -1, closest = Infinity;
      for (let k = 0; k < n; k++) {
        const p = samples[i][k], q = samples[j][k];
        if (!p || !q || p.terminal || q.terminal) continue;
        if (Math.abs(p.alt - q.alt) >= vertM) continue;
        // Cheap reject before the real distance.
        if (Math.abs(p.lat - q.lat) > 0.1 || Math.abs(p.lon - q.lon) > 0.15) continue;
        const d = haversineDistance(p.lat, p.lon, q.lat, q.lon);
        if (d >= horizM) continue;
        if (first < 0) first = k;
        last = k;
        closest = Math.min(closest, d);
      }
      if (first < 0) continue;
      const t = t0 + first * stepS;
      const span = (last - first) * stepS;
      out.push({
        id: `midair:${a.groupId}:${b.groupId}`, severity: 'error', category: 'midair', time: t,
        title: `${a.groupName} and ${b.groupName} within ${horizNm} nm / ${vertFt} ft`,
        detail: `Closest ${(closest / NM).toFixed(1)} nm` + (span > stepS ? `, for about ${Math.round(span / 60)} min` : '')
          + ' — split altitudes or times (formations flown as separate groups show up here too).',
      });
    }
  }
  return out.sort((x, y) => (x.time ?? 0) - (y.time ?? 0));
}

/** Same waypoints (within 1 nm each) and starting within 10 minutes of
 *  each other — a formation split into groups, not a conflict. */
function sameRoute(a: Track, b: Track): boolean {
  if (a.points.length !== b.points.length || Math.abs(a.start - b.start) > 600) return false;
  return a.points.every((p, k) =>
    haversineDistance(p.lat, p.lon, b.points[k].lat, b.points[k].lon) < NM);
}

// ── all ────────────────────────────────────────────────────────────────

export function runPackageCheck(groups: MissionGroup[], lasers: LaserUnit[]): Finding[] {
  // Ramp scenery takes no part: it shares no net, passes no fuel, lases nothing.
  const flying = groups.filter((g) => !isParked(g));
  const parked = new Set(groups.filter(isParked).map((g) => g.groupName));
  return [
    ...checkRadio(flying),
    ...checkTacan(flying),
    ...checkLaser(lasers.filter((u) => !parked.has(u.groupName))),
    ...checkTankers(flying),
    ...checkMidair(flying),
  ];
}
