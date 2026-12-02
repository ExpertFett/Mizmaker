/**
 * Data builders for the lean kneeboard set.
 *
 * Everything here is a pure function of the mission, so the cards stay thin
 * and the rules ("hide what is empty", "print each number once") are testable
 * without rendering anything.
 */

import type {
  Airbase, ClientUnit, MissionGroup, MissionOverviewData, MissionWeather,
  RadioPresetRadio, Waypoint,
} from '../../types/mission';
import { buildRadioLadder, applyLadderOrder, type LadderRow } from '../radioLadder';
import { presetLabel } from '../radioPresets';
import { shortTypeOf, tankerUsable, tankerKind, cannotRefuel } from '../supportTypes';
import {
  getAircraftPerf, hasAircraftPerf, computeJokerBingo, computeFuelLegs,
  type FuelLeg, type FuelRuleOptions,
} from '../fuelModel';
import { bearing, distNm, rankFields } from '../fields';
import { metersToFeet, msToKnots } from '../../utils/conversions';
import { formatMissionTime } from '../cardStyles';
import { resolveClouds } from '../../utils/cloudPresets';
import { contrailBand, toFlightLevel } from '../contrails';
import { declination, toMagnetic, type MagModel } from '../../utils/magvar';

/* ------------------------------------------------------------ small text */

/** What a pilot calls the jet, not what DCS calls the module. */
const AIRFRAME_NAMES: [RegExp, string][] = [
  [/^FA-18C/i, 'F/A-18C'],
  [/^F-16C/i, 'F-16C'],
  [/^A-10C_2/i, 'A-10C II'],
  [/^A-10C/i, 'A-10C'],
  [/^F-14A/i, 'F-14A'],
  [/^F-14B/i, 'F-14B'],
  [/^F-15ESE/i, 'F-15E'],
  [/^AV8BNA/i, 'AV-8B'],
  [/^AH-64D/i, 'AH-64D'],
  [/^F-4E/i, 'F-4E'],
  [/^F-5E/i, 'F-5E'],
  [/^Ka-50/i, 'Ka-50'],
  [/^OH58D/i, 'OH-58D'],
  [/^CH-47F/i, 'CH-47F'],
  [/^AJS37/i, 'AJS 37'],
  [/^Mi-8MT/i, 'Mi-8'],
  [/^SA342/i, 'SA342'],
];

export function airframeName(type: string): string {
  for (const [re, label] of AIRFRAME_NAMES) if (re.test(type)) return label;
  return type.replace(/_/g, ' ').trim();
}

/** "4-ship", "2-ship", "single". */
export function sizeLabel(n: number): string {
  return n <= 1 ? 'single' : `${n}-ship`;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "Syria · 10 MAY 2006 · 0600Z" */
export function missionLine(overview?: MissionOverviewData | null): string {
  if (!overview) return '';
  const parts: string[] = [];
  if (overview.theater) parts.push(overview.theater);
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(overview.date || '');
  if (m) parts.push(`${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`);
  else if (overview.date) parts.push(overview.date);
  parts.push(formatMissionTime(overview.start_time));
  return parts.join(' · ');
}

/** Altitudes read as flight levels from here up. */
export const FL_FROM_FT = 18000;

/** "7,000", "FL250", "SFC". Rounds to the nearest hundred: a tanker stored at
 *  5,486 m is at 18,000 ft, not 17,999. */
export function fmtAlt(ft: number): string {
  const r = Math.round(ft / 100) * 100;
  if (r <= 0) return 'SFC';
  if (r >= FL_FROM_FT) return toFlightLevel(r);
  return r.toLocaleString('en-US');
}

/** "4:51" under an hour, "1+05" from an hour up — hours and minutes are
 *  all a pilot uses at that range, and the short form fits a table column. */
export function fmtClock(seconds: number | undefined | null): string {
  if (seconds == null || !(seconds > 0)) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}+${String(m).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Whole-route time for the header: "0+53", "16+33". */
export function fmtEnroute(seconds: number): string {
  const mins = Math.round(seconds / 60);
  return `${Math.floor(mins / 60)}+${String(mins % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ fuel */

/** Same stores estimate the Fuel Ladder folds into gross weight. */
const STORES_EST_LBS = 2000;

export interface FlightFuel {
  startLbs: number;
  /** Null when we carry no empty weight for the airframe. */
  grossLbs: number | null;
  joker: number;
  bingo: number;
  /** False for a flight with no loadout fuel on record. */
  hasFuel: boolean;
  /** False when the burn model has no figures for the airframe, so fuel
   *  along a route would be another aircraft's numbers. */
  modelled: boolean;
}

export function flightFuel(
  group: MissionGroup,
  rep: ClientUnit | undefined,
  fuelOverride: { start?: number; joker?: number; bingo?: number } | undefined,
  fuelOpts: FuelRuleOptions,
): FlightFuel {
  const unitType = group.units[0]?.type || '';
  const modelled = hasAircraftPerf(unitType);
  const perf = getAircraftPerf(unitType);
  // Loadout fuel is KG in the .miz, or a 0–1 fraction of internal — and a
  // fraction of an unknown tank is not a number.
  const raw = rep?.fuel ?? 0;
  const loadoutLbs = raw <= 1
    ? (modelled ? Math.round(raw * perf.maxFuelLbs) : 0)
    : Math.round(raw * 2.20462);
  const startLbs = fuelOverride?.start ?? loadoutLbs;
  const { joker, bingo } = computeJokerBingo(startLbs, fuelOverride, fuelOpts);
  return {
    startLbs,
    grossLbs: modelled ? Math.round(perf.emptyLbs + startLbs + STORES_EST_LBS) : null,
    joker,
    bingo,
    hasFuel: startLbs > 0,
    modelled,
  };
}

/* ------------------------------------------------------------------ crew */

/**
 * What to call one aircraft in the crew table.
 *
 * Link 16 jets carry a voice callsign ("BL 11"). Everything else (a Tomcat,
 * a Huey, a C-130) has none, and the column printed blank. Those fall back
 * to the name the mission maker gave the aircraft, with the group/ship
 * separator tidied: "Victory-1-1" reads "Victory 1-1".
 */
export function crewCallsign(
  cu: Pick<ClientUnit, 'name' | 'voiceCallsignLabel' | 'voiceCallsignNumber'>,
): string {
  const voice = `${cu.voiceCallsignLabel ?? ''} ${cu.voiceCallsignNumber ?? ''}`.trim();
  if (voice) return voice;
  return (cu.name || '').trim().replace(/^(.*\D)[-_ ](\d+)-(\d+)$/, '$1 $2-$3');
}

/* ---------------------------------------------------------------- stores */

export interface StoresSummary {
  /** "2× AIM-120C" — one entry per distinct store. */
  weapons: string[];
  /** "Chaff 60", "Flare 60", "Gun 100%". */
  expendables: string[];
}

export function storesSummary(rep?: ClientUnit): StoresSummary {
  if (!rep) return { weapons: [], expendables: [] };
  const counts = new Map<string, number>();
  for (const p of rep.pylons ?? []) {
    const name = p.shortName || p.name;
    // DCS marks a deliberately bare station "<CLEAN>": a pylon, not a store.
    if (!name || /^<.*>$/.test(name.trim())) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const weapons = [...counts.entries()].map(([name, n]) => `${n}× ${name}`);
  const expendables: string[] = [];
  if (rep.chaff > 0) expendables.push(`Chaff ${rep.chaff}`);
  if (rep.flare > 0) expendables.push(`Flare ${rep.flare}`);
  if (rep.gun > 0) expendables.push(`Gun ${rep.gun}%`);
  return { weapons, expendables };
}

/* ----------------------------------------------------------------- comms */

export interface CommsRow {
  id: string;
  callsign: string;
  /** "331.100", "30.000 FM", or a dash when the mission has no frequency. */
  freq: string;
  /** Preset channel the jet already has this on: "15L". Empty when none. */
  chan: string;
  tcn: string;
  /** Type · altitude · speed for a tanker, VHF for a tower, and so on. */
  note: string;
  /** A tanker this airframe cannot take fuel from. */
  dim: boolean;
}

export interface CommsGroup {
  use: string;
  rows: CommsRow[];
}

const USE_LABEL: Record<string, string> = {
  TACTICAL: 'FLIGHT',
};

interface CommsInput {
  group: MissionGroup;
  allGroups: MissionGroup[];
  coalition: string;
  airbases: Airbase[];
  sopComms?: { role: string; frequency: number }[];
  guardMhz?: number[];
  /** Planner's saved rung order from the Kneeboard tab. */
  order?: string[];
  presets?: RadioPresetRadio[];
  radioLabels?: readonly [string, string];
  /** The flight's waypoints are reference points, not a route (see
   *  classifyRoute) — so the last one is not where it recovers. */
  steerpointList?: boolean;
}

function freqText(mhz: number, modulation: number): string {
  if (!(mhz > 0)) return '—';
  return modulation === 1 ? `${mhz.toFixed(3)} FM` : mhz.toFixed(3);
}

/** "Baghdad International Airport" is most of a table row. */
function shortField(name: string): string {
  return name
    .replace(/\s+International Airport$/i, ' Intl')
    .replace(/\s+(Airport|Airfield)$/i, '')
    .replace(/\s+Air ?base$/i, ' AB');
}

/** Where a support aircraft holds: its first airborne waypoint. */
function orbitOf(g: MissionGroup): Waypoint | undefined {
  return g.waypoints.find((wp) => wp.waypoint_number > 0) || g.waypoints[0];
}

/**
 * Every frequency a flight needs, once, in the order it dials them.
 *
 * Built on the same ladder the Radio Ladder card uses, then folded: ground
 * and tower share a radio in DCS so they share a row, the tower's VHF rides
 * as a note instead of a row of its own, and tankers and AWACS carry the
 * type, altitude and speed that used to live on the Support Assets card.
 */
export function buildCommsGroups(input: CommsInput): CommsGroup[] {
  const { group, allGroups, coalition, airbases } = input;
  // The ladder reads the recovery field off the last waypoint. On a
  // steerpoint list that is just the last name in the list, so hand it the
  // departure point only.
  const ladderGroup = input.steerpointList
    ? { ...group, waypoints: group.waypoints.slice(0, 1) }
    : group;
  const ladder = applyLadderOrder(
    buildRadioLadder({
      group: ladderGroup, allGroups, coalition, airbases,
      sopComms: input.sopComms ?? [], guardMhz: input.guardMhz,
    }),
    input.order,
  );

  // Fold ground into tower when they are the same radio, and the tower's
  // VHF into the tower row.
  const twr = ladder.find((r) => r.id === 'twr');
  const twrV = ladder.find((r) => r.id === 'twr-v');
  const receiver = group.units[0]?.type || '';
  // A Huey or a C-130 cannot take fuel in the air, so its page has no use
  // for the tanker block (dimming five rows would still print five rows).
  const noAar = cannotRefuel(receiver, group.category);
  const folded: LadderRow[] = ladder.filter((r) => {
    if (r.id === 'gnd' && twr && twr.freqMhz === r.freqMhz) return false;
    if (r.id === 'twr-v' && twr) return false;
    if (noAar && r.phase === 'TANKER') return false;
    return true;
  });

  const byId = new Map(allGroups.map((g) => [g.groupId, g]));
  const supportOf = (id: string): MissionGroup | undefined => {
    const m = /^(?:tkr|awacs|rec-cv)-(\d+)/.exec(id);
    return m ? byId.get(Number(m[1])) : undefined;
  };

  const out: CommsGroup[] = [];
  for (const r of folded) {
    const isShip = r.id.startsWith('rec-cv') || r.id.startsWith('cvt-');
    const use = isShip ? 'SHIP' : (USE_LABEL[r.phase] ?? r.phase);
    const src = supportOf(r.id);
    let callsign = r.agency
      .replace(/ \(intra-flight\)$/, '')
      .replace(/ (Tower|Ground)( \(VHF\))?$/, '');
    if (!isShip && (r.phase === 'TOWER' || r.phase === 'GROUND' || r.phase === 'RECOVERY')) {
      callsign = shortField(callsign);
    }
    // The USE column already shouts it.
    if (r.phase === 'GUARD') callsign = callsign.replace(/^GUARD/, 'Guard');
    let tcn = '';
    let note = '';
    let dim = false;

    if (r.phase === 'TOWER' && r.id === 'twr' && twrV) {
      note = `VHF ${twrV.freqMhz.toFixed(3)}`;
    } else if (r.phase === 'TACTICAL') {
      note = 'intra-flight';
    } else if (r.phase === 'TANKER') {
      // The phase column already says what it is.
      callsign = callsign.replace(/^(TKR|TNKR|TANKER)[\s_-]+/i, '');
      tcn = r.note ?? '';
      if (src) {
        const type = src.units[0]?.type || '';
        const usable = tankerUsable(receiver, type);
        const orbit = orbitOf(src);
        if (usable === false) {
          dim = true;
          note = `${shortTypeOf(type)} · ${tankerKind(type) === 'boom' ? 'boom only' : 'drogue only'}`;
        } else {
          const bits = [shortTypeOf(type)];
          if (orbit) {
            bits.push(fmtAlt(metersToFeet(orbit.altitude_m)));
            if (orbit.speed_ms > 0) bits.push(String(Math.round(msToKnots(orbit.speed_ms))));
          }
          note = bits.join(' · ');
        }
      }
    } else if (r.phase === 'AWACS') {
      callsign = callsign.replace(/^(AWX|AWACS)[\s_-]+/i, '');
      if (src) {
        const orbit = orbitOf(src);
        const bits = [shortTypeOf(src.units[0]?.type || '')];
        if (orbit) bits.push(fmtAlt(metersToFeet(orbit.altitude_m)));
        note = bits.join(' · ');
      }
    } else if (isShip && r.note) {
      // The ladder packs a carrier's TACAN as "71X TDR".
      const [chan, ...ident] = r.note.split(' ');
      tcn = chan;
      if (ident.length) note = `ident ${ident.join(' ')}`;
    } else if (r.note) {
      note = r.note;
    }

    const row: CommsRow = {
      id: r.id,
      callsign,
      freq: freqText(r.freqMhz, r.modulation),
      chan: presetLabel(r.freqMhz, input.presets, input.radioLabels).replace(/[()]/g, ''),
      tcn,
      note,
      dim,
    };
    const last = out[out.length - 1];
    if (last && last.use === use) last.rows.push(row);
    else out.push({ use, rows: [row] });
  }

  // One TACAN on the whole page does not earn a column: it rides in that
  // row's notes instead.
  const withTcn = out.flatMap((g) => g.rows).filter((r) => r.tcn);
  if (withTcn.length === 1) {
    const r = withTcn[0];
    r.note = [`TCN ${r.tcn}`, r.note].filter(Boolean).join(' · ');
    r.tcn = '';
  }

  // Tankers the jet can use lead their block — unless the planner has set an
  // order by hand, which wins.
  if (!input.order?.length) {
    for (const g of out) {
      if (g.use === 'TANKER') g.rows.sort((a, b) => Number(a.dim) - Number(b.dim));
    }
  }
  return out;
}

/** The carrier a deck-launched flight belongs to, if any. */
export function homeCarrier(group: MissionGroup, allGroups: MissionGroup[]): MissionGroup | undefined {
  const mother = group.waypoints[0]?.link_unit;
  if (mother == null) return undefined;
  return allGroups.find(
    (g) => g.category === 'ship' && (g.units || []).some((u) => u.unitId === mother));
}

/* ----------------------------------------------------------------- route */

export type RouteKind = 'none' | 'route' | 'list';

function positioned(wps: Waypoint[]): (Waypoint & { lat: number; lon: number })[] {
  return wps.filter((w): w is Waypoint & { lat: number; lon: number } => w.lat != null && w.lon != null);
}

/** Length of the route as flown, and the widest it ever gets. */
export function routeGeometry(wps: Waypoint[]): { pathNm: number; spanNm: number; count: number } {
  const pts = positioned(wps);
  let pathNm = 0;
  for (let i = 1; i < pts.length; i++) pathNm += distNm(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon);
  let spanNm = 0;
  if (pts.length >= 2) {
    const lats = pts.map((p) => p.lat);
    const lons = pts.map((p) => p.lon);
    spanNm = distNm(Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons));
  }
  return { pathNm, spanNm, count: pts.length };
}

/**
 * Is this a route to fly, or a list of reference points?
 *
 * Some missions load a flight with its theatre's steerpoints as "waypoints":
 * thirty-five of them, 4,400 NM end to end, criss-crossing the map. Printed
 * as a route that is a fuel ladder that runs dry at waypoint 8 and leg
 * distances nobody will fly. Printed as a list it is the page the pilot
 * actually wants.
 *
 * The test is deliberately two-sided so a long tanker-supported sortie is
 * not mistaken for a list: it must burn far more than the jet carries AND
 * wander — cover several times the distance between its furthest points.
 */
export function classifyRoute(
  wps: Waypoint[],
  startFuelLbs: number,
  totalBurnLbs: number,
  override?: 'route' | 'list',
): RouteKind {
  const { pathNm, spanNm, count } = routeGeometry(wps);
  if (count < 2) return 'none';
  if (override) return override;
  const wander = spanNm > 0 ? pathNm / spanNm : 0;
  if (startFuelLbs > 0) return totalBurnLbs > startFuelLbs * 1.5 && wander > 3 ? 'list' : 'route';
  // No fuel on record: geometry alone, held to a stricter bar.
  return count >= 12 && wander > 5 ? 'list' : 'route';
}

/** classifyRoute for a flight, working out the burn it needs. */
export function routeKindFor(
  group: MissionGroup,
  rep: ClientUnit | undefined,
  fuelOverride: { start?: number; joker?: number; bingo?: number } | undefined,
  fuelOpts: FuelRuleOptions & { knownCruisePph?: number },
  override?: 'route' | 'list',
): RouteKind {
  const wps = group.waypoints || [];
  const unitType = group.units[0]?.type || '';
  const fuel = flightFuel(group, rep, fuelOverride, fuelOpts);
  // No burn figures for the airframe: judge the route on its shape alone,
  // rather than on what a generic jet would burn flying it.
  if (!fuel.modelled) return classifyRoute(wps, 0, 0, override);
  const legs = computeFuelLegs(wps, {
    startFuelLbs: fuel.startLbs,
    emptyLbs: getAircraftPerf(unitType).emptyLbs,
    unitType,
    knownCruisePph: fuelOpts.knownCruisePph,
  });
  const burn = legs.reduce((n, l) => n + l.burn, 0);
  return classifyRoute(wps, fuel.startLbs, burn, override);
}

/** What the course column is measured from. */
export interface CourseRef {
  /** "MC" when the mission's variation model is known, else "TC". */
  label: 'TC' | 'MC';
  /** Variation where the route starts, east positive. Null for true. */
  variationDeg: number | null;
}

/**
 * Magnetic or true for a route's courses.
 *
 * Magnetic needs the variation model for the mission date (the same IGRF
 * set DCS evaluates, sent with the mission). Without one, or with one that
 * does not evaluate, the courses stay true and say so.
 */
export function routeCourseRef(wps: Waypoint[], magModel?: MagModel | null): CourseRef {
  const start = positioned(wps)[0];
  if (magModel && start) {
    const v = declination(magModel, start.lat, start.lon);
    if (Number.isFinite(v)) return { label: 'MC', variationDeg: v };
  }
  return { label: 'TC', variationDeg: null };
}

export interface RouteRow {
  wp: number;
  name: string;
  /** Course to this waypoint, "181": magnetic when the mission's variation
   *  model is known, true otherwise (see routeCourseRef). */
  crs: string;
  nm: string;
  alt: string;
  msa: string;
  leg: string;
  elapsed: string;
  fuel: string;
  fuelState: 'ok' | 'joker' | 'bingo' | 'none';
}

export function fmtWpAlt(wp: Waypoint): string {
  const ft = metersToFeet(wp.altitude_m);
  if (wp.altitude_type === 'RADIO') {
    const r = Math.round(ft / 10) * 10;
    return r <= 0 ? 'SFC' : `${r.toLocaleString('en-US')} AGL`;
  }
  if (ft >= FL_FROM_FT) return toFlightLevel(ft);
  // The .miz stores metres, so a planned 14,000 ft can come back as 13,999.
  // Round that away — but only above 1,000 ft, so a field elevation of
  // 238 ft stays 238.
  const r = ft >= 1000 ? Math.round(ft / 10) * 10 : Math.round(ft);
  return r <= 0 ? 'SFC' : r.toLocaleString('en-US');
}

export function buildRouteRows(
  wps: Waypoint[],
  legs: FuelLeg[],
  msa: Map<number, number> | null,
  fuel: FlightFuel,
  magModel?: MagModel | null,
): RouteRow[] {
  const magnetic = routeCourseRef(wps, magModel).label === 'MC';
  let posIdx = -1;
  let legStart: { lat: number; lon: number } | null = null;
  return wps.map((wp, i) => {
    // Variation is taken where the leg begins: the course to set leaving
    // the previous waypoint.
    const from: { lat: number; lon: number } | null = legStart;
    if (wp.lat != null && wp.lon != null) {
      posIdx++;
      legStart = { lat: wp.lat, lon: wp.lon };
    }
    const at = from ?? legStart;
    let course = wp.leg_bearing_deg;
    if (course != null && magnetic && at) {
      const m = toMagnetic(course, magModel, at.lat, at.lon);
      if (Number.isFinite(m)) course = m;
    }
    const first = i === 0;
    const prevEta = i > 0 ? (wps[i - 1].cumulative_eta || 0) : 0;
    const legSec = (wp.cumulative_eta || 0) - prevEta;
    const remaining = legs[i]?.remaining;
    // MSA is keyed by leg among the positioned waypoints: leg 0 runs from the
    // first positioned waypoint to the second.
    const legMsa = !first && posIdx >= 1 ? msa?.get(posIdx - 1) : undefined;
    let fuelState: RouteRow['fuelState'] = 'none';
    if (fuel.hasFuel && remaining != null) {
      fuelState = remaining <= fuel.bingo ? 'bingo' : remaining <= fuel.joker ? 'joker' : 'ok';
    }
    return {
      wp: wp.waypoint_number,
      name: (wp.waypoint_name || (first ? 'START' : '—')).slice(0, 9),
      crs: first || course == null ? '—' : String(Math.round(course) % 360).padStart(3, '0'),
      nm: first || !wp.leg_distance_nm ? '—' : wp.leg_distance_nm.toFixed(1),
      alt: fmtWpAlt(wp),
      msa: legMsa != null ? legMsa.toLocaleString('en-US') : '—',
      leg: first ? '—' : fmtClock(legSec),
      elapsed: first ? '0:00' : fmtClock(wp.cumulative_eta),
      fuel: fuel.hasFuel && remaining != null ? Math.round(remaining).toLocaleString('en-US') : '—',
      fuelState,
    };
  });
}

/* --------------------------------------------------------------- weather */

export interface WxSummary {
  category: 'VFR' | 'MVFR' | 'IFR' | 'LIFR';
  /** [label, value, sub] */
  tiles: [string, string, string][];
  /** [label, value] */
  winds: [string, string][];
  /** Rain, fog, dust, turbulence — only what is actually present. */
  hazards: string[];
  qnhInHg: string;
  surfaceWind: string;
}

function fmtWind(layer: { speed: number; dir: number }): string {
  // DCS stores the direction the wind blows TOWARD; a pilot reads where it
  // comes from.
  const from = Math.round((layer.dir + 180) % 360);
  const kts = Math.round(msToKnots(layer.speed));
  if (kts === 0) return 'Calm';
  return `${String(from === 0 ? 360 : from).padStart(3, '0')}° / ${String(kts).padStart(2, '0')}`;
}

export function summariseWeather(
  wx: MissionWeather,
  contrail: { contrailOnsetC?: number; contrailTopC?: number } = {},
): WxSummary {
  const inHg = (wx.qnh_mmhg * 0.03937).toFixed(2);
  const hpa = Math.round(wx.qnh_mmhg * 1.33322);
  const tempF = Math.round(wx.temperature_c * 9 / 5 + 32);
  const visSm = wx.visibility_m / 1609.34;
  const ceilFt = Math.round(metersToFeet(wx.clouds_base_m) / 100) * 100;
  const clouds = resolveClouds(wx.clouds_preset, wx.clouds_density);

  // Ceiling only counts when the layer is broken or overcast (FAA convention).
  const ceil = clouds.cat === 'BKN' || clouds.cat === 'OVC' ? ceilFt : 99999;
  let category: WxSummary['category'] = 'VFR';
  if (ceil < 500 || visSm < 1) category = 'LIFR';
  else if (ceil < 1000 || visSm < 3) category = 'IFR';
  else if (ceil < 3000 || visSm < 5) category = 'MVFR';

  const band = contrailBand(wx.temperature_c, contrail.contrailOnsetC, contrail.contrailTopC);
  const conValue = band.onsetFt == null ? 'NONE' : band.onsetFt === 0 ? 'SFC' : toFlightLevel(band.onsetFt);
  const conSub = band.onsetFt == null ? 'too warm' : band.topFt == null ? 'and above' : `to ${toFlightLevel(band.topFt)}`;

  const hazards: string[] = [];
  if (clouds.storm || (!wx.clouds_preset && wx.clouds_precipitation === 2)) hazards.push('Thunderstorm');
  else if (clouds.rain || (!wx.clouds_preset && wx.clouds_precipitation === 1)) hazards.push('Rain');
  if (wx.fog_enabled) hazards.push(`Fog, vis ${Math.round(wx.fog_visibility).toLocaleString('en-US')} m`);
  if (wx.dust_enabled) hazards.push('Dust');
  if (wx.turbulence > 0) {
    hazards.push(`Turbulence ${wx.turbulence > 50 ? 'moderate to severe' : wx.turbulence > 25 ? 'light to moderate' : 'light'}`);
  }

  const surfaceWind = fmtWind(wx.wind.atGround);
  return {
    category,
    qnhInHg: inHg,
    surfaceWind,
    tiles: [
      ['QNH', inHg, `${hpa} hPa`],
      ['TEMP', `${Math.round(wx.temperature_c)}°C`, `${tempF}°F`],
      ['VIS', visSm >= 10 ? `${Math.round(visSm)} SM` : `${visSm.toFixed(1)} SM`, `${Math.round(wx.visibility_m / 1000)} km`],
      ['CLOUD', clouds.cat === 'CLR' ? 'CLEAR' : clouds.cat, clouds.cat === 'CLR' ? 'no ceiling' : `base ${ceilFt.toLocaleString('en-US')} ft`],
      ['CONTRAILS', conValue, conSub],
    ],
    winds: [
      ['WIND · SFC', surfaceWind],
      ['WIND · 6,600 FT', fmtWind(wx.wind.at2000)],
      ['WIND · FL260', fmtWind(wx.wind.at8000)],
    ],
    hazards,
  };
}

/* ---------------------------------------------------------------- fields */

/** Fields the Diverts page lists, home plate first — so a caller can fetch
 *  elevations for exactly these. */
export function divertFieldsFor(
  group: MissionGroup,
  airbases: Airbase[],
  allGroups: MissionGroup[],
  divertCount: number,
): Airbase[] {
  const { home, diverts } = rankFields(group, airbases, allGroups, divertCount);
  return home ? [home, ...diverts] : diverts;
}

/* -------------------------------------------------------------- bullseye */

export function bullseyeOf(
  overview: MissionOverviewData | null | undefined,
  coalition: string,
): { lat: number; lon: number } | null {
  const side = coalition === 'red' ? overview?.bullseye?.red : overview?.bullseye?.blue;
  return side?.lat != null && side?.lon != null ? { lat: side.lat, lon: side.lon } : null;
}

/** "338/129" — true bearing and range from bullseye. */
export function bullseyeCall(be: { lat: number; lon: number }, lat: number, lon: number): string {
  const brg = Math.round(bearing(be.lat, be.lon, lat, lon)) % 360;
  return `${String(brg).padStart(3, '0')}/${Math.round(distNm(be.lat, be.lon, lat, lon))}`;
}
