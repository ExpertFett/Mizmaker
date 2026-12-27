/**
 * The print-look pack: the cards after Data and Comm.
 *
 * Threat / target, execution, target cards, lineup, carrier and checklist,
 * modelled on a squadron's paper kneeboard pack. Each card prints only when
 * the mission has something to put on it.
 *
 * Everything here is worked out from the mission file. The one exception is
 * the plan (`PackPlan`): the execution text, target choices, jobs and rules
 * an AI writes from the briefing, triggers and scripts (packWriter.ts). The
 * plan names targets by group; where they are always comes from the mission,
 * never from the AI.
 */

import type {
  Airbase, ClientUnit, MissionGroup, MissionOverviewData, MissionWeather, ThreatRing,
} from '../../types/mission';
import { lookupAirDefense } from '../../data/airDefense';
import { toMagnetic, type MagModel } from '../../utils/magvar';
import { metersToNm } from '../../utils/conversions';
import { airframeName, crewCallsign, homeCarrier, storesSummary } from '../lean/leanData';
import { distToRouteNm, hullOf, launchOf, printName, recoveryOf, shipLabel } from './printData';

/* ================================================================== plan */

export type TargetTask = 'SEAD' | 'STRIKE' | 'CAS' | 'ANTI-SHIP' | 'OTHER';

export interface PlanTarget {
  /** What the card calls it: "SITE SAMS". */
  name: string;
  /** Mission group names it covers. */
  groups: string[];
  task: TargetTask;
  /** Player flight it is assigned to (group name). */
  flight?: string;
  /** Kill criteria: "All 4", "2 of 3". */
  kill?: string;
  /** False when the mission makes finding it the players' job: the card then
   *  leaves its points to be written in. */
  known: boolean;
  /** How it is found when it is not known: "MAGIC gives it at T+0:05". */
  where?: string;
  notes?: string;
}

export interface PlanRow { when: string; who: string; action: string }
export interface PlanRed { when: string; what: string; notes: string }
export interface PlanLine { label: string; text: string }

export interface PackPlan {
  version: 1;
  /** ms since epoch. */
  writtenAt: number;
  model: string;
  execution: {
    sequence: PlanRow[];
    red: PlanRed[];
    /** "MAGIC CALLS", "KEY CALLS". */
    callsTitle: string;
    calls: PlanLine[];
    contingencies: PlanLine[];
    note: string;
  };
  targets: PlanTarget[];
  /** known: false when the item sits at a place the players must find. */
  noStrike: { name: string; group?: string; note?: string; known?: boolean }[];
  /** Mission-wide rules of engagement, one line each. */
  rules: string[];
  /** By player group name. */
  jobs: Record<string, { role?: string; job?: string; slots?: string[] }>;
}

/* ================================================================ source */

export interface PackDmpi {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Metres (the DMPI tab stores SRTM metres). 0 = not set. */
  elevation: number;
  description: string;
  weaponDelivery: string;
  notes: string;
}

/** What the pack reads beyond the lean deck's context. */
export interface PackSource {
  threats: ThreatRing[];
  ewRadars: ThreatRing[];
  dmpis: PackDmpi[];
  /** Groups the mission maker hid from flight leads: never printed. */
  hidden: ReadonlySet<number>;
  plan: PackPlan | null;
}

export const EMPTY_PACK: PackSource = { threats: [], ewRadars: [], dmpis: [], hidden: new Set(), plan: null };

/* =============================================================== helpers */

export interface LL { lat: number; lon: number }

const R_NM = 3440.065;
const rad = (d: number) => (d * Math.PI) / 180;

export function distNm(a: LL, b: LL): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial great-circle bearing, degrees true. */
export function bearingDeg(a: LL, b: LL): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat))
    - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const POINTS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function compass16(deg: number): string {
  return POINTS16[Math.floor((((deg % 360) + 360) % 360 + 11.25) / 22.5) % 16];
}

/** "N 34°36'00.00"" / "E 038°10'48.00"": the precise-point entry format. */
export function dms(lat: number, lon: number): [string, string] {
  const one = (v: number, pos: string, neg: string, degW: number) => {
    const h = v < 0 ? neg : pos;
    let a = Math.abs(v);
    let d = Math.floor(a);
    a = (a - d) * 60;
    let m = Math.floor(a);
    let s = Math.round((a - m) * 60 * 100) / 100;
    if (s >= 60) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    return `${h} ${String(d).padStart(degW, '0')}°${String(m).padStart(2, '0')}'${s.toFixed(2).padStart(5, '0')}"`;
  };
  return [one(lat, 'N', 'S', 2), one(lon, 'E', 'W', 3)];
}

/** Key for a point in the terrain lookup the deck fetches. */
export function ptKey(lat: number, lon: number): string {
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
}

function located<T extends { lat?: number; lon?: number }>(xs: T[]): (T & LL)[] {
  return xs.filter((x): x is T & LL => x.lat != null && x.lon != null);
}

export function enemyOf(coalition: string): (c: string) => boolean {
  const own = (coalition || 'blue').toLowerCase();
  return (c) => {
    const k = (c || '').toLowerCase();
    return k !== own && k !== 'neutrals' && k !== 'neutral' && k !== '';
  };
}

/** Find a group by name the way a model writes it: case and spacing loose. */
export function findGroup(groups: MissionGroup[], name: string): MissionGroup | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
  const k = norm(name);
  return groups.find((g) => g.groupName === name) ?? groups.find((g) => norm(g.groupName) === k);
}

/** "Victory-1" → "1": the number the slots print as "1-1", "1-2". */
export function flightNumber(name: string): string {
  const m = /(\d+)\s*$/.exec(name.trim());
  return m ? m[1] : '1';
}

/** "1-3" for slot index 2 of a flight. */
export function slotTag(flight: MissionGroup | undefined, i: number): string {
  const n = flight ? flight.units.length || 1 : 4;
  return `${flight ? flightNumber(flight.groupName) : '1'}-${(i % n) + 1}`;
}

/* ================================================================ threats */

export interface ThreatRow {
  key: string;
  sys: string;
  /** Reach in NM, "" when unknown. */
  nm: string;
  rwr: string;
  count: number;
  notes: string;
  /** Biggest ring first. */
  rangeNm: number;
}

/** What the RWR shows for a system, as near as one character set allows. */
export function rwrSymbol(nato: string, category?: string): string {
  const sa = /^SA-(\d+)/i.exec(nato);
  if (sa) return sa[1];
  if (/patriot/i.test(nato)) return 'P';
  if (/hawk/i.test(nato)) return 'HA';
  if (/roland/i.test(nato)) return 'RO';
  if (/rapier/i.test(nato)) return 'RA';
  if (/nasams/i.test(nato)) return 'NS';
  if (/gepard|vulcan|zsu|shilka|aaa/i.test(nato) || category === 'aaa') return 'A';
  return '—';
}

/** Enemy threats a flight should know about: not hidden, and reaching
 *  within `marginNm` of its route (or anywhere when it has no route). */
/** Where the plan's unbriefed targets are: the points a card must not give
 *  away (their units, and anything else within 2 NM of them). */
export function unbriefedSpots(allGroups: MissionGroup[], plan: PackPlan | null | undefined): LL[] {
  const out: LL[] = [];
  for (const t of plan?.targets ?? []) {
    if (t.known) continue;
    for (const n of t.groups) {
      for (const u of findGroup(allGroups, n)?.units ?? []) {
        if (u.lat != null && u.lon != null) out.push({ lat: u.lat, lon: u.lon });
      }
    }
  }
  return out;
}

export function nearUnbriefed(p: LL, spots: LL[], nm = 2): boolean {
  return spots.some((s) => distNm(p, s) <= nm);
}

export function relevantThreats(
  threats: ThreatRing[], coalition: string, hidden: ReadonlySet<number>, route: LL[], marginNm = 10,
): (ThreatRing & LL)[] {
  const enemy = enemyOf(coalition);
  return located(threats).filter((t) => {
    if (!enemy(t.coalition)) return false;
    if (t.groupId != null && hidden.has(t.groupId)) return false;
    if (route.length === 0) return true;
    return distToRouteNm(t, route) <= metersToNm(t.range || 0) + marginNm;
  });
}

/** One row per system type, biggest reach first. */
export function threatRows(threats: (ThreatRing & LL)[], route: LL[]): ThreatRow[] {
  const by = new Map<string, { sys: string; rwr: string; rangeNm: number; sites: (ThreatRing & LL)[]; category?: string }>();
  for (const t of threats) {
    const ad = lookupAirDefense(t.type);
    const sys = ad?.nato || t.type;
    const key = ad?.id ?? t.type;
    const rangeNm = metersToNm(t.range || 0);
    const cur = by.get(key);
    if (cur) {
      cur.sites.push(t);
      cur.rangeNm = Math.max(cur.rangeNm, rangeNm);
    } else {
      by.set(key, { sys, rwr: rwrSymbol(ad?.nato || t.type, ad?.category), rangeNm, sites: [t], category: ad?.category });
    }
  }
  const rows: ThreatRow[] = [];
  for (const [key, v] of by) {
    const near = route.length ? Math.min(...v.sites.map((s) => distToRouteNm(s, route))) : null;
    const inside = route.length ? v.sites.filter((s) => distToRouteNm(s, route) <= metersToNm(s.range || 0)).length : 0;
    const parts = [`${v.sites.length} site${v.sites.length === 1 ? '' : 's'}`];
    if (near != null) parts.push(inside > 0 ? `${inside} cover${inside === 1 ? 's' : ''} the route` : `closest ${Math.round(near)} NM from the route`);
    rows.push({
      key, sys: v.sys, rwr: v.rwr, count: v.sites.length, rangeNm: v.rangeNm,
      nm: v.rangeNm > 0 ? (v.rangeNm >= 10 ? String(Math.round(v.rangeNm)) : v.rangeNm.toFixed(1)) : '',
      notes: parts.join(', ') + '.',
    });
  }
  return rows.sort((a, b) => b.rangeNm - a.rangeNm || a.sys.localeCompare(b.sys));
}

/* ================================================================ targets */

export interface TargetUnit {
  type: string;
  /** Null when the card leaves the point to be written in. */
  lat: number | null;
  lon: number | null;
  /** Count when identical units are folded into one line. */
  count: number;
}

export interface TargetSection {
  label: string;
  /** "2x SA-8, 1x radar". */
  summary: string;
  units: TargetUnit[];
  /** Where the section sits, for the threat card's target table. */
  center: LL | null;
}

export interface TargetEntry {
  key: string;
  name: string;
  task: TargetTask;
  /** Player group name, when assigned. */
  flight?: string;
  kill?: string;
  known: boolean;
  where?: string;
  notes?: string;
  sections: TargetSection[];
  /** DMPI rows (DMPI-tab targets only). */
  dmpis?: PackDmpi[];
}

function summarise(types: string[]): string {
  const n = new Map<string, number>();
  for (const t of types) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].map(([t, c]) => `${c}x ${t}`).join(', ');
}

/** A unit's type as a card prints it: the NATO name for air defence. */
export function unitLabel(type: string): string {
  const ad = lookupAirDefense(type);
  if (ad) return ad.role === 'ew' ? `${ad.nato} radar` : ad.nato;
  return type.replace(/_/g, ' ');
}

/** Units of one group, folded when there are too many to list one by one. */
function unitsOf(g: MissionGroup, known: boolean, maxRows: number): TargetUnit[] {
  const us = g.units || [];
  if (us.length <= maxRows) {
    return us.map((u) => ({
      type: unitLabel(u.type), count: 1,
      lat: known && u.lat != null ? u.lat : null, lon: known && u.lon != null ? u.lon : null,
    }));
  }
  const by = new Map<string, TargetUnit>();
  for (const u of us) {
    const t = unitLabel(u.type);
    const cur = by.get(t);
    if (cur) cur.count += 1;
    else by.set(t, { type: t, count: 1, lat: known && u.lat != null ? u.lat : null, lon: known && u.lon != null ? u.lon : null });
  }
  return [...by.values()];
}

function centerOf(g: MissionGroup): LL | null {
  const us = located(g.units || []);
  if (us.length === 0) return null;
  return { lat: us.reduce((s, u) => s + u.lat, 0) / us.length, lon: us.reduce((s, u) => s + u.lon, 0) / us.length };
}

/**
 * The target entries for the pack: the plan's targets (resolved against the
 * mission's groups, hidden groups dropped) and the DMPI tab's points.
 */
export function targetEntries(groups: MissionGroup[], src: PackSource, maxRowsPerGroup = 8): TargetEntry[] {
  const out: TargetEntry[] = [];
  const plan = src.plan;
  if (plan) {
    plan.targets.forEach((t, i) => {
      const sections: TargetSection[] = [];
      for (const name of t.groups) {
        const g = findGroup(groups, name);
        if (!g || src.hidden.has(g.groupId)) continue;
        const units = unitsOf(g, t.known, maxRowsPerGroup);
        sections.push({
          label: printName(g.groupName),
          summary: summarise((g.units || []).map((u) => unitLabel(u.type))),
          units,
          center: t.known ? centerOf(g) : null,
        });
      }
      if (sections.length === 0) return;
      out.push({
        key: `plan-${i}`, name: t.name.toUpperCase(), task: t.task, flight: t.flight,
        kill: t.kill, known: t.known, where: t.where, notes: t.notes, sections,
      });
    });
  }
  const dmpis = src.dmpis.filter((d) => Number.isFinite(d.lat) && Number.isFinite(d.lon) && (d.lat !== 0 || d.lon !== 0));
  if (dmpis.length > 0) {
    out.push({
      key: 'dmpi', name: 'DMPIS', task: 'STRIKE', known: true, sections: [], dmpis,
    });
  }
  return out;
}

/** Card title for a target card. */
export function targetCardTitle(task: TargetTask): string {
  switch (task) {
    case 'SEAD': return 'SEAD TARGET CARD';
    case 'CAS': return 'CAS TARGET CARD';
    case 'ANTI-SHIP': return 'ANTI-SHIP TARGET CARD';
    default: return 'STRIKE TARGET CARD';
  }
}

/** One target card per assigned flight and task, own flight first. */
export function targetCards(entries: TargetEntry[], ownGroupName: string): { key: string; title: string; flight?: string; entries: TargetEntry[] }[] {
  const by = new Map<string, { key: string; title: string; flight?: string; entries: TargetEntry[] }>();
  for (const e of entries) {
    const title = targetCardTitle(e.task);
    const key = `${title}|${e.flight ?? ''}`;
    const cur = by.get(key);
    if (cur) cur.entries.push(e);
    else by.set(key, { key, title, flight: e.flight, entries: [e] });
  }
  const cards = [...by.values()];
  const own = (c: { flight?: string }) => (c.flight && c.flight.toLowerCase() === ownGroupName.toLowerCase() ? 0 : 1);
  return cards.sort((a, b) => own(a) - own(b));
}

/* ================================================================= lineup */

const TASK_ROLE: Record<string, string> = {
  CAP: 'CAP', CAS: 'CAS', SEAD: 'SEAD', Escort: 'ESCORT', 'Fighter Sweep': 'SWEEP', Intercept: 'INTCP',
  'Ground Attack': 'STRIKE', 'Pinpoint Strike': 'STRIKE', 'Runway Attack': 'STRIKE', AFAC: 'FAC(A)',
  Reconnaissance: 'RECON', Antiship: 'ANTI-SHIP', 'Antiship Strike': 'ANTI-SHIP', AWACS: 'AWACS',
  Refueling: 'TANKER', Transport: 'LIFT', 'Nothing': '',
};

export function roleOf(task: string): string {
  return TASK_ROLE[task] ?? (task || '').toUpperCase();
}

export interface LineupSlot {
  key: string;
  n: number;
  slot: string;
  type: string;
  from: string;
  role: string;
  job: string;
  modex: string;
  own: boolean;
}

export interface LineupFlight {
  key: string;
  callsign: string;
  type: string;
  from: string;
  jets: number;
  role: string;
  job: string;
  own: boolean;
}

export interface LoadoutLine { key: string; type: string; text: string }

export interface LineupModel {
  slots: LineupSlot[];
  others: LineupFlight[];
  loadouts: LoadoutLine[];
  totalJets: number;
}

function placeLabel(group: MissionGroup, airbases: Airbase[], all: MissionGroup[]): string {
  const p = launchOf(group, airbases, all);
  if (!p) return '';
  if (p.kind === 'ship') return hullOf(p.ship.units[0]?.type || '') || printName(p.ship.groupName, true);
  return p.field.name.toUpperCase();
}

const LB_PER_KG = 2.20462;

/**
 * Every player flight on the side. Slot by slot for the flights that matter
 * most (own flight, then the plan's flights, then mission order) as long as
 * they fit; one line per flight for the rest.
 */
export function lineupModel(input: {
  group: MissionGroup;
  allGroups: MissionGroup[];
  clientUnits: ClientUnit[];
  airbases: Airbase[];
  plan: PackPlan | null;
  maxSlotRows: number;
}): LineupModel {
  const { group, allGroups, clientUnits, airbases, plan, maxSlotRows } = input;
  const players = allGroups.filter((g) => g.coalition === group.coalition
    && clientUnits.some((cu) => cu.groupName === g.groupName));
  const planned = new Set(Object.keys(plan?.jobs ?? {}).map((k) => findGroup(players, k)?.groupName).filter(Boolean) as string[]);
  // Own flight, then its sister flights (same callsign) and the plan's
  // flights, then the rest. The rest get a slot row each only when the
  // whole mission fits; otherwise one line per flight.
  const family = (g: MissionGroup) => g.groupName.replace(/[-_\s]*\d+$/, '').toLowerCase();
  const rank = (g: MissionGroup) => (g.groupName === group.groupName ? 0
    : family(g) === family(group) || planned.has(g.groupName) ? 1 : 2);
  const jetsOf = (g: MissionGroup) => clientUnits.filter((cu) => cu.groupName === g.groupName).length;
  const allFit = players.reduce((n, g) => n + jetsOf(g), 0) <= maxSlotRows;
  const ordered = [...players].sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 2 && !allFit ? a.groupName.localeCompare(b.groupName, undefined, { numeric: true }) : 0));

  const slots: LineupSlot[] = [];
  const others: LineupFlight[] = [];
  let n = 1;
  for (const g of ordered) {
    const units = clientUnits.filter((cu) => cu.groupName === g.groupName);
    const jobKey = Object.keys(plan?.jobs ?? {}).find((k) => findGroup([g], k));
    const job = jobKey ? plan!.jobs[jobKey] : undefined;
    const role = (job?.role || roleOf(g.task)).toUpperCase();
    const type = airframeName(g.units[0]?.type || units[0]?.type || '');
    const from = placeLabel(g, airbases, allGroups);
    const fits = slots.length + units.length <= maxSlotRows && (rank(g) < 2 || allFit);
    if (fits) {
      units.forEach((cu, i) => {
        slots.push({
          key: `${g.groupName}-${cu.unitId}`, n: n++, slot: crewCallsign(cu).toUpperCase(),
          type: i === 0 ? type : '', from: i === 0 ? from : '', role,
          job: job?.slots?.[i] ?? (i === 0 ? job?.job ?? '' : ''),
          modex: cu.onboardNum || '', own: g.groupName === group.groupName,
        });
      });
    } else {
      others.push({
        key: g.groupName, callsign: printName(g.groupName), type, from, jets: units.length,
        role, job: job?.job ?? '', own: false,
      });
    }
  }

  // Loadouts for the jets in the slot rows (the rest have their own cards).
  const slotted = new Set(slots.map((sl) => sl.key.slice(0, sl.key.lastIndexOf('-'))));
  const byType = new Map<string, ClientUnit>();
  for (const g of players.filter((pg) => slotted.has(pg.groupName))) {
    const cu = clientUnits.find((c) => c.groupName === g.groupName);
    if (cu && !byType.has(cu.type)) byType.set(cu.type, cu);
  }
  const loadouts: LoadoutLine[] = [...byType.values()].map((cu) => {
    const st = storesSummary(cu);
    const bits = [
      st.weapons.length > 0 ? st.weapons.join(', ') : 'No stores set: pick them at rearm',
      cu.fuel > 0 ? `internal fuel ${(Math.round((cu.fuel * LB_PER_KG) / 100) * 100).toLocaleString('en-US')} lb` : '',
      cu.chaff || cu.flare ? `chaff / flare ${cu.chaff} / ${cu.flare}` : '',
    ].filter(Boolean);
    return { key: cu.type, type: airframeName(cu.type), text: bits.join('. ') + '.' };
  });

  return { slots, others, loadouts, totalJets: players.reduce((s, g) => s + clientUnits.filter((c) => c.groupName === g.groupName).length, 0) };
}

/* ================================================================ carrier */

export type CarrierCase = 'I' | 'II' | 'III';

/** UTC offset DCS uses for each map (hours). Unknown maps use the longitude. */
const THEATER_UTC: Record<string, number> = {
  Caucasus: 4, PersianGulf: 4, Syria: 3, Nevada: -7, MarianaIslands: 10, Normandy: 1,
  TheChannel: 1, Falklands: -3, SinaiMap: 2, Kola: 3, Afghanistan: 4.5, Iraq: 3, GermanyCW: 1,
};

export function utcOffsetHours(theater: string | undefined, lon: number): number {
  const k = (theater || '').replace(/\s+/g, '');
  if (k in THEATER_UTC) return THEATER_UTC[k];
  return Math.round(lon / 15);
}

/** Sun elevation in degrees (NOAA's short formula: good to a degree). */
export function sunElevationDeg(isoDate: string, localSec: number, lat: number, lon: number, utcOffset: number): number {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(isoDate || '');
  if (!m) return 45;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  const utcMs = Date.UTC(y, mo - 1, d) + (localSec - utcOffset * 3600) * 1000;
  const jd = utcMs / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = rad((357.528 + 0.9856003 * n) % 360);
  const lambda = rad(L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const eps = rad(23.439 - 0.0000004 * n);
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = rad(((gmst * 15 + lon) % 360 + 360) % 360);
  const ha = lst - ra;
  const el = Math.asin(Math.sin(rad(lat)) * Math.sin(decl) + Math.cos(rad(lat)) * Math.cos(decl) * Math.cos(ha));
  return (el * 180) / Math.PI;
}

export interface CaseCall {
  value: CarrierCase;
  day: boolean;
  why: string;
}

const FT_PER_M = 3.28084;

/** The weather the case is judged on: lowest cloud base and visibility. */
export function caseWeather(wx: MissionWeather): { baseFt: number | null; visNm: number; ceiling: boolean; rain: boolean; limit: 'fog' | 'dust' | null } {
  // The editor has no visibility setting of its own (the manual's weather
  // pages list cloud, wind, turbulence, fog and dust); visibility.distance
  // is an old field DCS keeps in the file. Only fog and dust cut it.
  let visM = Infinity;
  let limit: 'fog' | 'dust' | null = null;
  if (wx.fog_enabled && wx.fog_visibility > 0) { visM = wx.fog_visibility; limit = 'fog'; }
  if (wx.dust_enabled && wx.dust_density > 0 && wx.dust_density < visM) { visM = wx.dust_density; limit = 'dust'; }
  const preset = !!wx.clouds_preset;
  // A preset's layers are drawn from its own table; DCS:OPT knows its base
  // but not its cover, so a preset's base counts as a ceiling. Old-style
  // clouds count from 5/10 cover (broken) up.
  const ceiling = preset || (wx.clouds_density ?? 0) >= 5;
  const baseFt = (preset || (wx.clouds_density ?? 0) > 0) && wx.clouds_base_m > 0 ? wx.clouds_base_m * FT_PER_M : null;
  const rain = /rain|storm/i.test(wx.clouds_preset || '') || (!preset && (wx.clouds_precipitation ?? 0) > 0);
  return { baseFt, visNm: Number.isFinite(visM) ? metersToNm(visM) : Infinity, ceiling, rain, limit };
}

/**
 * Case I, II or III by the book: Case I needs day, 3,000 ft and 5 NM; Case
 * II day, 1,000 ft and 5 NM; anything else, and every night, is Case III.
 */
export function caseByBook(wx: MissionWeather | undefined, day: boolean): CaseCall | null {
  if (!wx) return null;
  const { baseFt, visNm, ceiling, rain, limit } = caseWeather(wx);
  const vis = !Number.isFinite(visNm) ? 'no fog or dust' : `${limit} ${visNm >= 10 ? '10+' : visNm.toFixed(1)} NM`;
  const cloud = baseFt == null ? 'no low cloud' : `cloud base ${Math.round(baseFt / 100) * 100} ft`;
  const ceil = ceiling && baseFt != null ? baseFt : Infinity;
  const wet = rain ? ' Rain in the cloud preset: check the deck before the push.' : '';
  if (!day) return { value: 'III', day, why: `Night. ${cloud[0].toUpperCase()}${cloud.slice(1)}, ${vis}.${wet}` };
  if (visNm < 5) return { value: 'III', day, why: `Day, ${cloud}, but ${vis} is under 5 NM. Case I needs 3,000 ft and 5 NM.` };
  if (ceil < 1000) return { value: 'III', day, why: `Day, ${vis}, but the ${cloud} is under 1,000 ft.${wet}` };
  if (ceil < 3000) return { value: 'II', day, why: `Day, ${vis}, ${cloud}: under the 3,000 ft Case I needs.${wet}` };
  return { value: 'I', day, why: `Day, ${cloud}, ${vis}.${wet}` };
}

export interface CarrierRow { label: string; value: string }

export interface CarrierModel {
  ship: MissionGroup;
  label: string;
  /** Left and right columns of the ship-data table. */
  rows: [CarrierRow, CarrierRow | null][];
  caseCall: CaseCall | null;
  brcMag: number | null;
  finalBearing: number | null;
  marshalRadial: number | null;
  courseRef: 'M' | 'T';
  home: string;
  divert: string;
  otherDecks: string[];
}

/** Angled deck: the landing area runs 9° left of the ship's course. */
export const ANGLED_DECK_DEG = 9;

const pad3 = (n: number) => String(Math.round(((n % 360) + 360) % 360) || 360).padStart(3, '0');

/** Carrier groups on a side, deck-capable ones only. */
export function carriersOf(groups: MissionGroup[], coalition: string): MissionGroup[] {
  return groups.filter((g) => g.coalition === coalition && g.category === 'ship'
    && (g.units || []).some((u) => /^CVN|Stennis|Tarawa|KUZNECOW|Forrestal|hermes|invincible|LHA|LHD/i.test(u.type)));
}

/** The deck a flight launches from or recovers to, if either is a ship. */
export function carrierFor(group: MissionGroup, allGroups: MissionGroup[], airbases: Airbase[]): MissionGroup | undefined {
  const mother = homeCarrier(group, allGroups);
  if (mother) return mother;
  const rec = recoveryOf(group, airbases, allGroups);
  return rec?.kind === 'ship' ? rec.ship : undefined;
}

export function carrierModel(input: {
  group: MissionGroup;
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  magModel?: MagModel | null;
  sopComms?: { role: string; frequency: number }[];
}): CarrierModel | null {
  const { group, allGroups, airbases, overview, magModel, sopComms } = input;
  const ship = carrierFor(group, allGroups, airbases);
  if (!ship) return null;
  const lead = ship.units[0];
  const wps = located(ship.waypoints || []);
  let brcTrue: number | null = null;
  if (wps.length >= 2 && distNm(wps[0], wps[1]) > 0.2) brcTrue = bearingDeg(wps[0], wps[1]);
  const at: LL | null = wps[0] ?? (lead?.lat != null && lead?.lon != null ? { lat: lead.lat, lon: lead.lon } : null);
  const courseRef: 'M' | 'T' = magModel && at ? 'M' : 'T';
  const brc = brcTrue == null ? null : (courseRef === 'M' && at ? toMagnetic(brcTrue, magModel, at.lat, at.lon) : brcTrue);
  const finalBearing = brc == null ? null : brc - ANGLED_DECK_DEG;
  const marshalRadial = finalBearing == null ? null : finalBearing + 180;

  const cells: CarrierRow[] = [];
  if (ship.tacan?.channel) cells.push({ label: 'TACAN', value: `${ship.tacan.channel}${ship.tacan.band || 'X'}  ${ship.tacan.callsign || ''}`.trim() });
  if (ship.icls?.channel) cells.push({ label: 'ICLS', value: `CH ${ship.icls.channel}` });
  if (brc != null) cells.push({ label: `BRC (${courseRef})`, value: `${pad3(brc)}  first leg` });
  if (finalBearing != null) cells.push({ label: 'FINAL BEARING', value: pad3(finalBearing) });
  if (marshalRadial != null) cells.push({ label: 'MARSHAL RADIAL', value: pad3(marshalRadial) });
  const radio = (ship.units || []).find((u) => (u.frequency ?? 0) > 0)?.frequency ?? (ship.frequency > 0 ? ship.frequency : 0);
  if (radio > 0) cells.push({ label: 'SHIP RADIO', value: radio.toFixed(3) });
  // Named roles from the SOP, when the planner loaded one.
  for (const want of ['tower', 'marshal', 'approach', 'departure', 'lso']) {
    const c = (sopComms ?? []).find((x) => x.frequency > 0 && new RegExp(`\\b${want}\\b`, 'i').test(x.role));
    if (c) cells.push({ label: want.toUpperCase(), value: c.frequency.toFixed(3) });
  }
  const rows: [CarrierRow, CarrierRow | null][] = [];
  for (let i = 0; i < cells.length; i += 2) rows.push([cells[i], cells[i + 1] ?? null]);

  const wx = overview?.weather;
  let caseCall: CaseCall | null = null;
  if (wx && at) {
    const el = sunElevationDeg(overview?.date || '', overview?.start_time ?? 43200, at.lat, at.lon,
      utcOffsetHours(overview?.theater, at.lon));
    caseCall = caseByBook(wx, el > 0);
  }

  const rec = recoveryOf(group, airbases, allGroups);
  const home = rec ? (rec.kind === 'ship' ? shipLabel(rec.ship) : rec.field.name.toUpperCase()) : shipLabel(ship);
  const others = carriersOf(allGroups, group.coalition).filter((g) => g.groupId !== ship.groupId);
  const otherDecks = others.map((g) => [
    shipLabel(g),
    g.tacan?.channel ? `TACAN ${g.tacan.channel}${g.tacan.band || 'X'} ${g.tacan.callsign || ''}`.trim() : '',
    g.icls?.channel ? `ICLS ${g.icls.channel}` : '',
  ].filter(Boolean).join(', '));
  // Nearest friendly field to the ship: the place to go when the deck is not.
  let divert = '';
  if (at) {
    const own = located(airbases).filter((a) => a.coalition === group.coalition);
    const best = own.map((a) => ({ a, d: distNm(at, a) })).sort((x, y) => x.d - y.d)[0];
    if (best) divert = `${best.a.name.toUpperCase()}  ${pad3(courseRef === 'M' ? toMagnetic(bearingDeg(at, best.a), magModel, at.lat, at.lon) : bearingDeg(at, best.a))}/${Math.round(best.d)} NM from the ship's start`;
  }

  return {
    ship, label: shipLabel(ship), rows, caseCall,
    brcMag: brc, finalBearing, marshalRadial, courseRef, home, divert, otherDecks,
  };
}

/** Procedure lines for each case (DCS Supercarrier manual, pp 58-81). */
export const CASE_TEXT: Record<CarrierCase, { departure: string[]; recovery: string[] }> = {
  I: {
    departure: [
      'Clearing turn, then 500 ft and 300 kt parallel to the BRC to 7 NM, then climb.',
    ],
    recovery: [
      'Inside 50 NM: check in with Marshal. Hold left-hand overhead inside 5 NM, 2,000 ft and up.',
      'Initial 3 NM astern at 800 ft, up the starboard side. Level break at 800 ft, 15-20 s apart.',
      'Downwind 600 ft, 1 1/4 to 1 1/2 NM abeam. Wings level at 3/4 NM: side number, ball, state.',
      'Bolter or wave-off: climb to 600 ft and turn downwind with interval.',
    ],
  },
  II: {
    departure: [
      'Clearing turn, then 500 ft and 300 kt parallel to the BRC to 7 NM.',
      'Then the 10 NM arc below the cloud to the departure radial.',
    ],
    recovery: [
      'Inside 50 NM: check in with Marshal. Hold on the radial at angels + 15 NM, 2 jets at most.',
      'Push on your time, 60 s apart: 250 kt, 4,000 fpm to 5,000 ft, then 2,000 fpm to 1,200 ft.',
      'Platform at 5,000 ft. "See you at 10" at 10 NM, then Tower and the break.',
    ],
  },
  III: {
    departure: [
      '30 s between launches. Straight ahead at 300 kt, 1,500 ft or higher by 5 NM.',
      'At 7 NM, turn for the 10 NM arc to the departure radial.',
    ],
    recovery: [
      'Inside 50 NM: check in with Marshal. Hold on the radial at angels + 15 NM (angels 6 = 21 NM).',
      'Push on your time, 60 s apart: 250 kt, 4,000 fpm to 5,000 ft, then 2,000 fpm to 1,200 ft.',
      'Platform at 5,000 ft. Slow at 10 NM, configure at 8, on speed at 6. Fly the ICLS needles.',
      'Call the ball at 3/4 NM: side number, type, ball, state. Bolter: 1,200 ft, 150 kt, Approach turns you.',
    ],
  },
};
