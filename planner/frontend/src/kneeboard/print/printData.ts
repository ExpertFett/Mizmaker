/**
 * Data for the print-look cards (Data card, Comm card).
 *
 * Pure functions of the mission, like leanData.ts, which this builds on: the
 * comms list, fuel and route numbers are the lean set's own, so a print card
 * and a lean page never disagree about a frequency or a bingo.
 */

import type {
  Airbase, MissionGroup, MissionOverviewData, RadioPresetRadio, Waypoint,
} from '../../types/mission';
import { toMhz } from '../../utils/frequency';
import { metersToFeet, msToKnots } from '../../utils/conversions';
import { getAirbaseComms } from '../../data/airbaseComms';
import { distNm, rankFields, allRunwaysLabel, publishedElevationFt } from '../fields';
import { shortTypeOf, tankerKind, tankerUsable } from '../supportTypes';
import { airframeName, fmtAlt, homeCarrier, type CommsGroup, type CommsRow } from '../lean/leanData';

/* ------------------------------------------------------------ small text */

/** "Victory-1" → "VICTORY 1", "Roosevelt-1" (a ship) → "ROOSEVELT". */
export function printName(name: string, dropNumber = false): string {
  const s = (name || '').trim();
  const base = dropNumber ? s.replace(/[-_ ]\d+$/, '') : s;
  return base.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').toUpperCase();
}

/** Hull number for a ship type, "" when DCS gives none we know. */
export function hullOf(type: string): string {
  const cvn = /^CVN_(\d+)/i.exec(type);
  if (cvn) return `CVN-${cvn[1]}`;
  if (/^Stennis$/i.test(type)) return 'CVN-74';
  if (/^LHA_Tarawa$/i.test(type)) return 'LHA-1';
  return '';
}

/** "CVN-71 ROOSEVELT" for a carrier group. */
export function shipLabel(ship: MissionGroup): string {
  const hull = hullOf(ship.units[0]?.type || '');
  return [hull, printName(ship.groupName, true)].filter(Boolean).join(' ');
}

/** The mission's own name: the resolved sortie text, else the map. */
export function missionName(overview?: MissionOverviewData | null): string {
  const sortie = (overview?.sortie || '').trim();
  if (sortie && !sortie.startsWith('DictKey_')) return sortie.toUpperCase();
  return (overview?.theater || '').toUpperCase();
}

/** The line under the title: mission | flight | airframe | where it launches. */
export function titleLine(
  group: MissionGroup,
  overview: MissionOverviewData | undefined,
  airbases: Airbase[],
  allGroups: MissionGroup[],
): string[] {
  const parts = [missionName(overview), printName(group.groupName), airframeName(group.units[0]?.type || '')];
  const launch = launchOf(group, airbases, allGroups);
  if (launch) parts.push(launch.kind === 'ship' ? shipLabel(launch.ship) : launch.field.name.toUpperCase());
  return parts.filter(Boolean);
}

/** "36SVE56403179" as a card prints it: "36S VE 5640 3179". Anything that
 *  is not a whole MGRS reference comes back as it was. */
export function spacedMgrs(ref: string): string {
  const m = /^(\d{1,2}[C-X])([A-Z]{2})(\d*)$/.exec(ref);
  if (!m || m[3].length % 2) return ref;
  const half = m[3].length / 2;
  return [m[1], m[2], m[3].slice(0, half), m[3].slice(half)].filter(Boolean).join(' ');
}

/** "0:27", "1:06" — hours and minutes from mission start. */
export function fmtHm(seconds: number | null | undefined): string {
  if (seconds == null || !(seconds >= 0)) return '—';
  const mins = Math.round(seconds / 60);
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
}

/** Degrees and decimal minutes the way a jet takes them: "N34 36.000",
 *  "E036 24.000". */
export function ddm(lat: number, lon: number): [string, string] {
  const part = (v: number, pos: string, neg: string, degW: number) => {
    const a = Math.abs(v);
    let d = Math.floor(a);
    let m = Math.round((a - d) * 60 * 1000) / 1000;
    if (m >= 60) { d += 1; m = 0; }
    return `${v >= 0 ? pos : neg}${String(d).padStart(degW, '0')} ${m.toFixed(3).padStart(6, '0')}`;
  };
  return [part(lat, 'N', 'S', 2), part(lon, 'E', 'W', 3)];
}

/* ------------------------------------------------------------------ crew */

/** What the back seat is called, for airframes that have one. */
export function secondSeat(type: string): string | null {
  if (/^F-14/i.test(type)) return 'RIO';
  if (/^F-15ESE/i.test(type) || /^F-4E/i.test(type)) return 'WSO';
  if (/^AH-64/i.test(type)) return 'CPG';
  return null;
}

/* ---------------------------------------------------------------- radios */

export interface RadioName {
  /** "FRONT", "COMM 1", "RADIO 1". */
  title: string;
  /** "ARC-159 UHF  (radio 1)" or "". */
  sub: string;
}

/** What each of the jet's two radios is called. Only airframes whose radio
 *  order in the .miz is known get names; the rest are "RADIO 1" / "RADIO 2". */
export function radioNames(type: string): [RadioName, RadioName] {
  if (/^F-14/i.test(type)) {
    return [
      { title: 'FRONT', sub: 'ARC-159 UHF  (radio 1)' },
      { title: 'REAR', sub: 'ARC-182 V/UHF  (radio 2)' },
    ];
  }
  if (/^FA-18C/i.test(type)) {
    return [{ title: 'COMM 1', sub: 'ARC-210' }, { title: 'COMM 2', sub: 'ARC-210' }];
  }
  return [{ title: 'RADIO 1', sub: '' }, { title: 'RADIO 2', sub: '' }];
}

/** Letters on a preset channel tag ("15R"). The planner's own labels win;
 *  left at the Hornet default, a Tomcat reads front / rear instead. */
export function radioTagsFor(type: string, labels: readonly [string, string]): [string, string] {
  if (/^F-14/i.test(type) && labels[0] === 'L' && labels[1] === 'R') return ['F', 'R'];
  return [labels[0], labels[1]];
}

const key = (mhz: number) => mhz.toFixed(3);

/** The frequency in a comms row's text, or null for a dash. */
function rowMhz(r: CommsRow): number | null {
  const v = parseFloat(r.freq);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** "331.100", "30.000 FM". */
export function freqLabel(mhz: number, modulation = 0): string {
  return modulation === 1 ? `${mhz.toFixed(3)} FM` : mhz.toFixed(3);
}

/** What a comms row is called when it names a preset channel. */
function rowName(use: string, r: CommsRow): string {
  const cs = r.callsign.toUpperCase().replace(/-(?=\d)/g, ' ');
  if (use === 'TOWER' || use === 'GROUND') return `${cs} ${use}`;
  if (use === 'RECOVERY' && !/\b(TOWER|MARSHAL)\b/.test(cs) && !r.tcn) return `${cs} TOWER`;
  return cs;
}

/** "WINDER" when every flight on the frequency is a Winder. Several
 *  different flights on one frequency is a common net (a tower, a strike
 *  push), and naming it after one of them would mislead: left blank. */
function flightsLabel(names: string[]): string {
  if (names.length === 1) return printName(names[0]);
  const bases = new Set(names.map((n) => printName(n, true)));
  return bases.size === 1 ? [...bases][0] : '';
}

export interface PresetRow {
  ch: number;
  freq: string;
  name: string;
}

export interface PresetInput {
  presets?: RadioPresetRadio[];
  /** The flight's comms list (buildCommsGroups). */
  comms: CommsGroup[];
  sopComms?: { role: string; frequency: number }[];
  allGroups: MissionGroup[];
  group: MissionGroup;
}

/**
 * Every preset channel on the jet's first two radios, named.
 *
 * A name comes from what the flight's comms list says is on that frequency
 * (AWACS, tankers, the boat, towers, the flight itself), from the active
 * SOP's roles, and failing both from other friendly flights on it. A channel
 * on none of them is left blank rather than guessed.
 */
export function presetTables(input: PresetInput): PresetRow[][] {
  const { presets, comms, sopComms = [], allGroups, group } = input;
  const units = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, mhz: number, name: string) => {
    const k = key(mhz);
    const list = m.get(k) ?? [];
    if (!list.includes(name)) list.push(name);
    m.set(k, list);
  };
  for (const g of comms) {
    if (g.use === 'GUARD') continue;
    for (const r of g.rows) {
      const mhz = rowMhz(r);
      if (mhz != null) add(units, mhz, rowName(g.use, r));
    }
  }
  const roles = new Map<string, string[]>();
  for (const c of sopComms) {
    const mhz = toMhz(c.frequency);
    if (mhz > 0 && c.role.trim()) add(roles, mhz, c.role.trim().toUpperCase());
  }
  const flights = new Map<string, string[]>();
  for (const g of allGroups) {
    if (g.coalition !== group.coalition || g.groupId === group.groupId) continue;
    if (g.category !== 'plane' && g.category !== 'helicopter') continue;
    if (g.frequency > 0) add(flights, g.frequency, g.groupName);
  }

  const nameFor = (mhz: number): string => {
    const k = key(mhz);
    const u = units.get(k) ?? [];
    const role = (roles.get(k) ?? []).join(' / ');
    if (u.length) {
      const unit = u.join(' / ');
      return role && !unit.includes(role) ? `${unit} (${role})` : unit;
    }
    if (role) return role;
    const f = flights.get(k);
    return f?.length ? flightsLabel(f) : '';
  };

  return (presets ?? []).slice(0, 2).map((radio) =>
    [...radio.channels]
      .filter((c) => c.freq_mhz > 0)
      .sort((a, b) => a.ch - b.ch)
      .map((c) => ({ ch: c.ch, freq: freqLabel(c.freq_mhz, c.modulation), name: nameFor(c.freq_mhz) })));
}

export interface DialRow {
  who: string;
  use: string;
  freq: string;
  note: string;
  dim: boolean;
}

/** Frequencies the flight needs that sit on no preset: the ones to dial.
 *  Guard is left out — it has its own box. With no presets on record every
 *  frequency is one to dial. */
export function dialRows(comms: CommsGroup[]): DialRow[] {
  const out: DialRow[] = [];
  for (const g of comms) {
    if (g.use === 'GUARD') continue;
    for (const r of g.rows) {
      if (r.chan || rowMhz(r) == null) continue;
      out.push({
        who: r.callsign.toUpperCase().replace(/-(?=\d)/g, ' '),
        use: g.use,
        freq: r.freq,
        note: [r.tcn ? `TCN ${r.tcn}` : '', r.note].filter(Boolean).join(' · '),
        dim: r.dim,
      });
    }
  }
  return out;
}

/* -------------------------------------------------------------- tankers */

export interface TankerRow {
  callsign: string;
  type: string;
  freq: string;
  chan: string;
  tcn: string;
  alt: string;
  kts: string;
  /** Closest the track comes to the flight's route, NM. Null with no route. */
  offRouteNm: number | null;
  note: string;
  /** This airframe cannot take fuel from it. */
  dim: boolean;
}

type Pt = { lat: number; lon: number };

function positioned(wps: Waypoint[]): Pt[] {
  return wps.filter((w) => w.lat != null && w.lon != null).map((w) => ({ lat: w.lat!, lon: w.lon! }));
}

/** Closest distance from a point to a route, NM, sampled along each leg. */
export function distToRouteNm(p: Pt, route: Pt[]): number {
  if (route.length === 0) return Infinity;
  if (route.length === 1) return distNm(p.lat, p.lon, route[0].lat, route[0].lon);
  let best = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const steps = Math.max(1, Math.ceil(distNm(a.lat, a.lon, b.lat, b.lon) / 2));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      best = Math.min(best, distNm(p.lat, p.lon, a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t));
    }
  }
  return best;
}

/** The tankers on the flight's comms list, with the columns a data card
 *  wants. `withRoute` false (a steerpoint list) leaves the distance out. */
export function tankerRows(
  comms: CommsGroup[],
  group: MissionGroup,
  allGroups: MissionGroup[],
  withRoute: boolean,
): TankerRow[] {
  const byId = new Map(allGroups.map((g) => [g.groupId, g]));
  const receiver = group.units[0]?.type || '';
  const route = withRoute ? positioned(group.waypoints || []) : [];
  const out: TankerRow[] = [];
  for (const g of comms) {
    if (g.use !== 'TANKER') continue;
    for (const r of g.rows) {
      const m = /^tkr-(\d+)/.exec(r.id);
      const src = m ? byId.get(Number(m[1])) : undefined;
      const type = src?.units[0]?.type || '';
      const orbit = src?.waypoints.find((w) => w.waypoint_number > 0) || src?.waypoints[0];
      const track = src ? positioned(src.waypoints.filter((w) => w.waypoint_number > 0)) : [];
      const off = route.length > 1 && track.length
        ? Math.min(...track.map((p) => distToRouteNm(p, route)))
        : null;
      const kind = type ? tankerKind(type) : null;
      const usable = type ? tankerUsable(receiver, type) : null;
      let note = kind === 'both' ? 'boom + drogue' : kind ?? '';
      if (usable === false) note = kind === 'boom' ? 'BOOM - not for probe' : 'DROGUE - not for boom';
      out.push({
        callsign: r.callsign.toUpperCase().replace(/-(?=\d)/g, ' '),
        type: type ? shortTypeOf(type) : '',
        freq: r.freq,
        chan: r.chan,
        tcn: src?.tacan ? `${src.tacan.channel}${src.tacan.band}` : r.tcn,
        alt: orbit ? fmtAlt(metersToFeet(orbit.altitude_m)) : '',
        kts: orbit && orbit.speed_ms > 0 ? String(Math.round(msToKnots(orbit.speed_ms))) : '',
        offRouteNm: off != null && Number.isFinite(off) ? Math.round(off) : null,
        note,
        dim: usable === false,
      });
    }
  }
  // Tankers the jet can use first, then nearest the route.
  return out.sort((a, b) => Number(a.dim) - Number(b.dim)
    || (a.offRouteNm ?? Infinity) - (b.offRouteNm ?? Infinity));
}

/* ---------------------------------------------------- launch / recovery */

export type Place =
  | { kind: 'field'; field: Airbase }
  | { kind: 'ship'; ship: MissionGroup };

export function launchOf(group: MissionGroup, airbases: Airbase[], allGroups: MissionGroup[]): Place | null {
  const { home } = rankFields(group, airbases, allGroups, 0);
  if (home) return { kind: 'field', field: home };
  const ship = homeCarrier(group, allGroups);
  return ship ? { kind: 'ship', ship } : null;
}

/** Where the flight lands: its last waypoint, when that is a landing. */
export function recoveryOf(group: MissionGroup, airbases: Airbase[], allGroups: MissionGroup[]): Place | null {
  const wps = group.waypoints || [];
  const last = wps[wps.length - 1];
  if (!last || wps.length < 2 || !/land/i.test(last.waypoint_type || '')) return null;
  if (last.airdrome_id != null) {
    const field = airbases.find((a) => a.id === last.airdrome_id);
    if (field) return { kind: 'field', field };
  }
  if (last.link_unit != null) {
    const ship = allGroups.find((g) => g.category === 'ship' && g.units.some((u) => u.unitId === last.link_unit));
    if (ship) return { kind: 'ship', ship };
  }
  if (last.lat != null && last.lon != null) {
    const near = airbases
      .filter((a) => a.lat != null && a.lon != null && (a.runways?.length ?? 0) > 0)
      .map((a) => ({ a, d: distNm(last.lat!, last.lon!, a.lat!, a.lon!) }))
      .sort((x, y) => x.d - y.d)[0];
    if (near && near.d <= 3) return { kind: 'field', field: near.a };
  }
  return null;
}

export interface PlaceRow {
  name: string;
  rwy: string;
  tower: string;
  tcn: string;
  approach: string;
  elev: string;
}

export function placeRow(place: Place, comms: CommsGroup[]): PlaceRow {
  if (place.kind === 'field') {
    const f = place.field;
    const curated = getAirbaseComms(f.name);
    const r = f.atc_radio;
    const tower = [r?.uhf_mhz, r?.vhf_high_mhz].filter((v): v is number => !!v && v > 0)
      .map((v) => v.toFixed(3)).join(' / ');
    const elev = publishedElevationFt(f.name);
    return {
      name: f.name.toUpperCase(),
      rwy: allRunwaysLabel(f),
      tower,
      tcn: curated?.tacan ?? '',
      approach: curated?.ils ? `ILS ${curated.ils.replace(' / ', ' ')}` : '',
      elev: elev != null ? elev.toLocaleString('en-US') : '',
    };
  }
  const s = place.ship;
  const row = comms.flatMap((g) => g.rows).find((r) => r.id === `rec-cv-${s.groupId}`);
  const deck = s.units.find((u) => (u.frequency ?? 0) > 0);
  const mhz = row ? rowMhz(row) : null;
  return {
    name: shipLabel(s),
    rwy: '',
    tower: mhz != null ? mhz.toFixed(3) : deck?.frequency ? deck.frequency.toFixed(3) : '',
    tcn: s.tacan ? `${s.tacan.channel}${s.tacan.band}${s.tacan.callsign ? ` ${s.tacan.callsign}` : ''}` : '',
    approach: s.icls?.channel ? `ICLS ${s.icls.channel}` : '',
    elev: '',
  };
}

/** Same place twice (launch and land at one field) collapses to one row. */
export function samePlace(a: Place | null, b: Place | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'field' ? a.field.id === (b as { field: Airbase }).field.id
    : a.ship.groupId === (b as { ship: MissionGroup }).ship.groupId;
}

export interface NavaidRow {
  station: string;
  tcn: string;
  approach: string;
  note: string;
}

/** TACAN / ICLS stations for the Comm card: friendly ships that carry one,
 *  then the launch and recovery fields when the curated data knows theirs. */
export function navaidRows(
  group: MissionGroup,
  allGroups: MissionGroup[],
  launch: Place | null,
  recovery: Place | null,
): NavaidRow[] {
  const out: NavaidRow[] = [];
  const ships = allGroups.filter((g) => g.coalition === group.coalition && g.category === 'ship'
    && (g.tacan || g.icls?.channel));
  const noteFor = (p: Place | null, label: string, match: (p: Place) => boolean) =>
    p && match(p) ? label : '';
  for (const s of ships) {
    const isShip = (p: Place) => p.kind === 'ship' && p.ship.groupId === s.groupId;
    out.push({
      station: shipLabel(s),
      tcn: s.tacan ? `${s.tacan.channel}${s.tacan.band}${s.tacan.callsign ? ` ${s.tacan.callsign}` : ''}` : '',
      approach: s.icls?.channel ? String(s.icls.channel) : '',
      note: [noteFor(launch, 'launch', isShip), noteFor(recovery, 'recover', isShip)].filter(Boolean).join(' / '),
    });
  }
  for (const [p, label] of [[launch, 'launch'], [recovery, 'recover']] as [Place | null, string][]) {
    if (!p || p.kind !== 'field') continue;
    const curated = getAirbaseComms(p.field.name);
    if (!curated?.tacan && !curated?.ils) continue;
    if (out.some((o) => o.station === p.field.name.toUpperCase())) continue;
    out.push({
      station: p.field.name.toUpperCase(),
      tcn: curated.tacan ?? '',
      approach: curated.ils ? curated.ils.split(' / ')[0] : '',
      note: label,
    });
  }
  return out;
}
