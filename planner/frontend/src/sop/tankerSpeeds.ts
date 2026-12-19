/**
 * Tanker speeds (v1.19.177): the SOP's speed-by-altitude table, and the SOP
 * Check that holds the mission's tankers to it.
 *
 * Which speed does a DCS tanker give gas at?
 *
 *   Orbit task           the speed and altitude INSIDE the task. The
 *                        waypoint's own speed only gets the tanker to the
 *                        track. The Mission Editor copies the waypoint's
 *                        speed into the task only while the task's panel is
 *                        open and nobody typed a speed there
 *                        (me_action_param_panels.lua: `speedEdited and speed
 *                        or wpt.speed`), so a mission can carry a waypoint
 *                        that says 366 kt and an orbit that flies 270.
 *   RecoveryTanker task  (overhead the carrier) that task's speed and
 *                        altitude, same reasoning.
 *   neither              the tanker just flies its route: the first waypoint
 *                        after the start is used.
 *
 * Pure functions: no DOM, no React, no stores.
 */

import { isParked, isPlayerGroup } from '../utils/groups';
import { metersToFeet, msToKnots } from '../utils/conversions';
import { shortTypeOf, tankerKind } from '../kneeboard/supportTypes';
import type { MissionGroup } from '../types/mission';
import type { DiscrepancyRow } from './discrepancy';
import { makeId, type SOP, type SopTankerSpeedColumn, type SopTankerSpeeds, type TankerSpeedMethod } from './types';

export const TANKER_SPEED_CATEGORY = 'Tanker speed';

/** The Mission Editor does not store a typed speed exactly (370 kt comes
 *  back as 369.6), and a sheet is in whole knots: closer than this is a match.
 *  Smaller than the step between two rows of a real table. */
export const TANKER_SPEED_TOLERANCE_KT = 3;

/** A mission stores metres, so "17,000 ft" comes back as 16,998. Within this
 *  of a row, the altitude IS that row. */
const SNAP_FT = 50;

/** DCS tanker types, for the "not for these" list in the SOP editor. */
export const KNOWN_TANKER_TYPES: { type: string; label: string }[] = [
  { type: 'KC-135', label: 'KC-135 (boom)' },
  { type: 'KC135MPRS', label: 'KC-135 MPRS (basket)' },
  { type: 'KC130', label: 'KC-130' },
  { type: 'KC130J', label: 'KC-130J' },
  { type: 'S-3B Tanker', label: 'S-3B' },
  { type: 'IL-78M', label: 'IL-78M' },
];

/* ------------------------------------------------------------------ */
/* Reading the mission                                                 */
/* ------------------------------------------------------------------ */

type Lua = Record<string, unknown>;

const isObj = (v: unknown): v is Lua => !!v && typeof v === 'object' && !Array.isArray(v);

/** A Lua list arrives as an array, or as an object keyed "1", "2", ... */
function listOf(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (isObj(v)) return Object.keys(v).sort((a, b) => Number(a) - Number(b)).map((k) => v[k]);
  return [];
}

/** Every task on a route point, with ComboTask and ControlledTask unwrapped.
 *  Tasks switched off in the editor are left out. */
function tasksOf(task: unknown): { id: string; params: Lua }[] {
  if (!isObj(task) || task.enabled === false) return [];
  const params = isObj(task.params) ? task.params : {};
  if (task.id === 'ComboTask') return listOf(params.tasks).flatMap(tasksOf);
  if (task.id === 'ControlledTask') return tasksOf(params.task);
  return typeof task.id === 'string' ? [{ id: task.id, params }] : [];
}

const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

export function isTankerGroup(g: MissionGroup): boolean {
  if (g.category !== 'plane' || isPlayerGroup(g) || isParked(g)) return false;
  if ((g.task || '').toLowerCase() === 'refueling') return true;
  return g.waypoints.some((wp) => tasksOf(wp.task).some((t) => t.id === 'Tanker'));
}

export interface TankerFlight {
  /** Where the speed was read. */
  source: 'orbit' | 'recovery' | 'route';
  /** Waypoint number, as DCS counts them (the start is 0). */
  waypoint: number;
  speedKt: number;
  altFt: number;
  /** The waypoint's own speed, when a task carries a different one. */
  waypointSpeedKt?: number;
}

/** The speed and altitude a tanker gives gas at. Null when the route says
 *  nothing usable (no waypoints, no speed). */
export function tankerFlight(g: MissionGroup): TankerFlight | null {
  for (const wp of g.waypoints) {
    for (const t of tasksOf(wp.task)) {
      if (t.id !== 'Orbit' && t.id !== 'RecoveryTanker') continue;
      const speedMs = positive(t.params.speed) ?? positive(wp.speed_ms);
      if (speedMs === null) continue;
      const altM = positive(t.params.altitude) ?? wp.altitude_m;
      const speedKt = msToKnots(speedMs);
      const wpKt = msToKnots(wp.speed_ms);
      return {
        source: t.id === 'Orbit' ? 'orbit' : 'recovery',
        waypoint: wp.waypoint_number,
        speedKt,
        altFt: metersToFeet(altM),
        ...(wp.speed_ms > 0 && Math.abs(wpKt - speedKt) > TANKER_SPEED_TOLERANCE_KT ? { waypointSpeedKt: wpKt } : {}),
      };
    }
  }
  const wp = g.waypoints.find((w) => w.waypoint_number > 0) ?? g.waypoints[0];
  if (!wp || !(wp.speed_ms > 0)) return null;
  return { source: 'route', waypoint: wp.waypoint_number, speedKt: msToKnots(wp.speed_ms), altFt: metersToFeet(wp.altitude_m) };
}

/* ------------------------------------------------------------------ */
/* Reading the table                                                   */
/* ------------------------------------------------------------------ */

function rowsOf(col: SopTankerSpeedColumn): [number, number][] {
  return Object.entries(col.speeds)
    .map(([a, s]) => [Number(a), Number(s)] as [number, number])
    .filter(([a, s]) => Number.isFinite(a) && Number.isFinite(s) && s > 0)
    .sort((x, y) => x[0] - y[0]);
}

/** Every altitude any column has a speed for, low to high. */
export function tableAltitudes(table: SopTankerSpeeds | undefined): number[] {
  const all = new Set<number>();
  for (const c of table?.columns ?? []) for (const [a] of rowsOf(c)) all.add(a);
  return [...all].sort((a, b) => a - b);
}

export interface SpeedAt {
  kt: number;
  /** Set when the altitude has no row of its own: the two rows the figure
   *  was worked out from. */
  between?: [number, number];
}

/** A column's speed at an altitude: the row's own, or a straight line between
 *  the rows either side. Null outside the altitudes the column covers. */
export function speedAt(col: SopTankerSpeedColumn, altFt: number): SpeedAt | null {
  const rows = rowsOf(col);
  const own = rows.find(([a]) => Math.abs(a - altFt) <= SNAP_FT);
  if (own) return { kt: own[1] };
  for (let i = 0; i < rows.length - 1; i++) {
    const [a0, s0] = rows[i];
    const [a1, s1] = rows[i + 1];
    if (altFt > a0 && altFt < a1) return { kt: s0 + ((s1 - s0) * (altFt - a0)) / (a1 - a0), between: [a0, a1] };
  }
  return null;
}

/** The columns a tanker type is held to. A boom tanker may serve fast jets or
 *  A-10s, so every boom column counts and matching one of them is enough. */
export function columnsFor(type: string, table: SopTankerSpeeds): SopTankerSpeedColumn[] {
  const kind = tankerKind(type);
  if (kind === null || kind === 'both') return table.columns;
  const method: TankerSpeedMethod = kind === 'boom' ? 'boom' : 'basket';
  return table.columns.filter((c) => c.method === method);
}

/* ------------------------------------------------------------------ */
/* The check                                                           */
/* ------------------------------------------------------------------ */

const feet = (ft: number): string => `${(Math.round(ft / 100) * 100).toLocaleString('en-US')} ft`;
const knots = (kt: number): string => `${Math.round(kt)} kt`;

function whereRead(f: TankerFlight): string {
  if (f.source === 'route') return `No orbit task: speed of waypoint ${f.waypoint}.`;
  const task = f.source === 'orbit' ? 'Orbit' : 'Recovery Tanker';
  const stale = f.waypointSpeedKt === undefined
    ? ''
    : ` The waypoint itself says ${knots(f.waypointSpeedKt)}, but DCS flies the task's speed: set it in the task (waypoint actions).`;
  return `Speed of the ${task} task on waypoint ${f.waypoint}.${stale}`;
}

/**
 * Each tanker's speed against the SOP's table at the altitude it works at.
 * One row per tanker that is off; nothing for a tanker that matches. Tankers
 * of a coalition no client flies for are left alone, and so are the types the
 * SOP says the table is not for.
 */
export function checkTankerSpeeds(groups: MissionGroup[], sop: SOP): DiscrepancyRow[] {
  const table = sop.tankerSpeeds;
  if (!table || table.columns.length === 0) return [];
  const exempt = new Set((table.exemptTypes ?? []).map((t) => t.toLowerCase()));
  const sides = new Set(groups.filter(isPlayerGroup).map((g) => g.coalition));

  const tankers = groups
    .filter((g) => isTankerGroup(g) && (sides.size === 0 || sides.has(g.coalition)))
    .sort((a, b) => a.groupName.localeCompare(b.groupName, undefined, { numeric: true }));

  const out: DiscrepancyRow[] = [];
  for (const g of tankers) {
    const type = g.units[0]?.type ?? '';
    if (exempt.has(type.toLowerCase())) continue;
    const cols = columnsFor(type, table);
    const f = tankerFlight(g);
    if (cols.length === 0 || !f) continue;

    const field = `${g.groupName} (${shortTypeOf(type)}) at ${feet(f.altFt)}`;
    const wanted = cols
      .map((col) => ({ col, at: speedAt(col, f.altFt) }))
      .filter((w): w is { col: SopTankerSpeedColumn; at: SpeedAt } => w.at !== null);

    if (wanted.length === 0) {
      const covered = tableAltitudes({ columns: cols });
      out.push({
        category: TANKER_SPEED_CATEGORY,
        field,
        missionValue: knots(f.speedKt),
        sopValue: 'no speed for this altitude',
        severity: 'gray',
        reason: covered.length > 0
          ? `${whereRead(f)} The table covers ${feet(covered[0])} to ${feet(covered[covered.length - 1])} for this tanker.`
          : whereRead(f),
      });
      continue;
    }
    if (wanted.some((w) => Math.abs(w.at.kt - f.speedKt) <= TANKER_SPEED_TOLERANCE_KT)) continue;

    wanted.sort((a, b) => Math.abs(a.at.kt - f.speedKt) - Math.abs(b.at.kt - f.speedKt));
    const between = wanted[0].at.between;
    out.push({
      category: TANKER_SPEED_CATEGORY,
      field,
      missionValue: knots(f.speedKt),
      sopValue: wanted.map((w) => `${knots(w.at.kt)} (${w.col.name})`).join(' or '),
      severity: 'yellow',
      reason: whereRead(f) + (between ? ` No row for this altitude: worked out from the ${feet(between[0])} and ${feet(between[1])} rows.` : ''),
    });
  }
  return out;
}

/** How many of the mission's tankers the table is held against (for the
 *  status line on the SOP Check tab). */
export function tankersChecked(groups: MissionGroup[], sop: SOP): number {
  const table = sop.tankerSpeeds;
  if (!table || table.columns.length === 0) return 0;
  const exempt = new Set((table.exemptTypes ?? []).map((t) => t.toLowerCase()));
  const sides = new Set(groups.filter(isPlayerGroup).map((g) => g.coalition));
  return groups.filter((g) => {
    if (!isTankerGroup(g) || (sides.size > 0 && !sides.has(g.coalition))) return false;
    const type = g.units[0]?.type ?? '';
    return !exempt.has(type.toLowerCase()) && columnsFor(type, table).length > 0 && tankerFlight(g) !== null;
  }).length;
}

/* ------------------------------------------------------------------ */
/* Pasting a table from a spreadsheet                                  */
/* ------------------------------------------------------------------ */

export interface ParsedSpeedTable {
  columns: SopTankerSpeedColumn[];
  /** Number of altitude rows read. */
  altitudes: number;
  /** What could not be read, in the user's terms. */
  problems: string[];
}

function splitter(lines: string[]): (line: string) => string[] {
  if (lines.some((l) => l.includes('\t'))) return (l) => l.split('\t');
  if (lines.some((l) => l.includes(';'))) return (l) => l.split(';');
  if (lines.some((l) => l.includes(','))) return (l) => l.split(',');
  return (l) => l.trim().split(/\s+/);
}

/** "18000", "18,000", "18 000 ft", "FL180" → 18000. Null when it is not an altitude. */
function altitudeOf(cell: string): number | null {
  const s = cell.trim();
  const fl = /^FL\s*(\d{2,3})$/i.exec(s);
  if (fl) return Number(fl[1]) * 100;
  const digits = s.replace(/ft\.?$|feet$|'$/i, '').replace(/[\s,.]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const n = Number(digits);
  return n > 0 ? n : null;
}

/**
 * A speed table copied out of a spreadsheet: first column the altitude in
 * feet, one column per speed, a header row with the column names (optional).
 * Cells may be empty. Columns named "...boom" are boom columns, the rest
 * basket: the editor lets the user change that afterwards.
 */
export function parseSpeedTable(text: string): ParsedSpeedTable {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const problems: string[] = [];
  if (lines.length === 0) return { columns: [], altitudes: 0, problems: ['Nothing to read.'] };

  const split = splitter(lines);
  let rows = lines.map((l) => split(l).map((c) => c.trim()));
  let names: string[] = [];
  if (altitudeOf(rows[0][0] ?? '') === null) {
    // Spaces as the separator cannot tell "Fast Boom" from two names: try
    // two or more spaces for the header before giving the columns numbers.
    const header = lines[0].includes('\t') || /[;,]/.test(lines[0]) ? rows[0] : lines[0].trim().split(/\s{2,}/);
    names = header.slice(1);
    rows = rows.slice(1);
  }

  const width = Math.max(0, ...rows.map((r) => r.length - 1));
  const speeds: Record<number, number>[] = Array.from({ length: width }, () => ({}));
  const seen = new Set<number>();
  rows.forEach((r, i) => {
    const alt = altitudeOf(r[0] ?? '');
    if (alt === null) {
      problems.push(`Line ${i + 1 + (names.length ? 1 : 0)}: "${r[0] ?? ''}" is not an altitude.`);
      return;
    }
    if (seen.has(alt)) problems.push(`${alt.toLocaleString('en-US')} ft appears twice: the later line is used.`);
    seen.add(alt);
    for (let c = 0; c < width; c++) {
      const cell = (r[c + 1] ?? '').replace(/\s*(kts?|kn)$/i, '');
      if (cell === '') { delete speeds[c][alt]; continue; }
      const kt = Number(cell.replace(',', '.'));
      if (!Number.isFinite(kt) || kt <= 0) {
        problems.push(`${alt.toLocaleString('en-US')} ft: "${r[c + 1]}" is not a speed.`);
        continue;
      }
      speeds[c][alt] = kt;
    }
  });

  const columns: SopTankerSpeedColumn[] = [];
  speeds.forEach((s, c) => {
    if (Object.keys(s).length === 0) return;
    const name = (names[c] ?? '').trim() || `Speed ${c + 1}`;
    columns.push({ id: makeId(), name, method: /boom/i.test(name) ? 'boom' : 'basket', speeds: s });
  });
  if (columns.length === 0 && problems.length === 0) problems.push('No speeds found: the first column is the altitude, the others the speeds.');
  return { columns, altitudes: seen.size, problems };
}

/** The table as tab-separated text, the shape `parseSpeedTable` reads: for
 *  copying it back out to a sheet. */
export function speedTableText(table: SopTankerSpeeds): string {
  const lines = [['ALT', ...table.columns.map((c) => c.name)].join('\t')];
  for (const alt of tableAltitudes(table)) {
    lines.push([String(alt), ...table.columns.map((c) => (c.speeds[alt] ? String(c.speeds[alt]) : ''))].join('\t'));
  }
  return lines.join('\n');
}
