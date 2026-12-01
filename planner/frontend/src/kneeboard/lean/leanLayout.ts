/**
 * Page-fit rules for the lean set.
 *
 * A lean page packs several blocks, so something has to decide when a block
 * no longer fits and needs a page of its own. These are pixel budgets for the
 * shared styles in leanStyles.ts, kept in one place so the deck builder and
 * the cards cannot disagree about how many pages a flight gets.
 */

import { BODY_H } from './leanStyles';

/** A table row at the 18px body size (20 line + 6 padding + 1 border). */
export const ROW_H = 27;
/** A table header row. */
export const TH_H = 23;
/** A section label with its margins. */
export const SEC_H = 30;
/** A value tile. */
export const TILE_H = 62;

/** Crew table plus fuel tiles. Tiles sit beside the table for three or four
 *  jets and under it for one or two, where there is no height to share. */
export function crewBlockH(units: number, hasFuel: boolean): number {
  const table = SEC_H + TH_H + units * ROW_H;
  if (!hasFuel) return table;
  return units >= 3 ? Math.max(table, SEC_H + TILE_H * 2 + 6) : table + 6 + TILE_H;
}

/** Height the notes block will take, capped the way the box itself is. */
export function notesH(text: string | undefined, maxBox: number): number {
  const t = text?.trim();
  if (!t) return 0;
  const lines = t.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 58)), 0);
  return SEC_H + Math.min(maxBox, lines * 23 + 14);
}

/** Lines a wrapped list of stores needs at the 17px size. */
export function storeLines(weapons: string[]): number {
  if (weapons.length === 0) return 0;
  const width = weapons.reduce((n, w) => n + w.length * 9.2 + 22, 0);
  return Math.max(1, Math.ceil(width / 560));
}

export interface FlightPageInput {
  units: number;
  hasFuel: boolean;
  hasFlightData: boolean;
  hasHomeBlock: boolean;
  hasStores: boolean;
  weaponLines: number;
  commsRows: number;
  notes?: string;
  notesMax: number;
}

/** Height of everything on the flight page except the comms table. */
export function flightBlocksH(i: FlightPageInput): number {
  let h = crewBlockH(i.units, i.hasFuel);
  if (i.hasFlightData) h += 8 + TH_H + ROW_H;
  if (i.hasHomeBlock) h += SEC_H + TH_H + ROW_H;
  if (i.hasStores) h += SEC_H + i.weaponLines * 24;
  h += notesH(i.notes, i.notesMax);
  return h;
}

export function commsBlockH(rows: number): number {
  return rows > 0 ? SEC_H + TH_H + rows * ROW_H : 0;
}

/** Comms shares the flight page when it fits, and takes its own when not. */
export function flightPagePlan(i: FlightPageInput): 'combined' | 'split' {
  return flightBlocksH(i) + commsBlockH(i.commsRows) <= BODY_H - 6 ? 'combined' : 'split';
}

/** Rows a comms-only page holds. */
export const COMMS_PAGE_ROWS = Math.floor((BODY_H - SEC_H - TH_H) / ROW_H);

/* ----------------------------------------------------------------- route */

/** Fuel summary tiles under the route table. */
const ROUTE_SUMMARY_H = TILE_H + 8 + 20;
const ROUTE_MAP_MIN = 220;
const ROUTE_MAP_MAX = 400;
/** Rows on a table-only route page. */
export const ROUTE_ROWS_PER_PAGE = Math.floor((BODY_H - TH_H - ROUTE_SUMMARY_H - 8) / ROW_H);

export interface RoutePlan {
  /** Total pages, including a trailing map page when the table needs the room. */
  pages: number;
  tablePages: number;
  /** True when map and table share page one. */
  combined: boolean;
  mapH: number;
}

export function routePlan(rows: number): RoutePlan {
  const tableH = TH_H + rows * ROW_H + ROUTE_SUMMARY_H;
  const room = BODY_H - 8 - tableH - 8;  // gaps above the map and above the table
  if (room >= ROUTE_MAP_MIN) {
    return { pages: 1, tablePages: 1, combined: true, mapH: Math.min(ROUTE_MAP_MAX, room - 10) };
  }
  const tablePages = Math.max(1, Math.ceil(rows / ROUTE_ROWS_PER_PAGE));
  return { pages: tablePages + 1, tablePages, combined: false, mapH: BODY_H - 20 };
}

/* ------------------------------------------------------------ steerpoints */

/** Row height on the steerpoint list (17px text, 5px padding). */
export const STEER_ROW_H = 31;
export const STEER_ROWS_PER_COL = Math.floor((BODY_H - 8 - TH_H) / STEER_ROW_H);

/** MGRS fits two columns to a page; lat/lon is too wide and gets one. */
export function steerPerPage(coordFormat: 'mgrs' | 'latlon'): number {
  return coordFormat === 'mgrs' ? STEER_ROWS_PER_COL * 2 : STEER_ROWS_PER_COL;
}

export function steerPageCount(points: number, coordFormat: 'mgrs' | 'latlon'): number {
  return Math.max(1, Math.ceil(points / steerPerPage(coordFormat)));
}

/* --------------------------------------------------------------- diverts */

/** One field block on the diverts page: two lines plus padding. */
export const FIELD_ROW_H = 51;
/** Weather block: label, tiles, winds, and room for one hazard line. */
export const WEATHER_H = SEC_H + TILE_H + 6 + TH_H + ROW_H + 26;

/** How many fields (home plate included) fit above the weather block. */
export function fieldRowsThatFit(hasWeather: boolean, notesHeight: number): number {
  const room = BODY_H - 8 - 20 - 24 - (hasWeather ? WEATHER_H : 0) - notesHeight;
  return Math.max(1, Math.floor(room / FIELD_ROW_H));
}
