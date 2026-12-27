/**
 * What fits on a print-look card, worked out before anything is drawn so
 * the deck builder knows how many pages a flight gets (the header prints
 * "CARD n OF N").
 *
 * Heights are the rendered ones from printStyles.ts. A page never relies on
 * clipping: a route too long for the Data card carries on onto a second
 * Data card, and the Comm card's dial list says how many it left off.
 */

import type { RouteKind } from '../lean/leanData';
import { BODY_H, SECTION_H, TH_ROW_H, ROW_H, BOX_H } from './printStyles';

/** Room the notes text needs, lines of about 95 characters. */
export function notesLines(text: string | undefined): number {
  if (!text?.trim()) return 0;
  return text.trim().split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 95)), 0);
}

const table = (rows: number) => (rows > 0 ? SECTION_H + TH_ROW_H + rows * ROW_H : 0);
/** Loadout line under the fuel boxes: one cell, up to two lines. */
const LOADOUT_H = 40;
const NOTE_LINE_H = 11;
/** Smallest blank notes box worth printing. */
const MIN_NOTES_BOX = 40;
/** Fewest tanker rows kept when a long route needs the room. */
const MIN_TANKERS = 3;
/** Fewest route rows on the first page before the route moves on. */
const MIN_ROUTE_ROWS = 3;
const SLACK = 6;

export interface DataPlanInput {
  units: number;
  routeKind: RouteKind;
  routeRows: number;
  hasFuel: boolean;
  hasWeapons: boolean;
  tankers: number;
  places: number;
  hasWeather: boolean;
  notesText?: string;
}

export interface DataPlan {
  pages: number;
  /** Tanker rows shown (the rest are on the Comm card's lists). */
  tankers: number;
  /** Route rows on page one; the rest go on continuation pages. */
  routeFirst: number;
  routePerPage: number;
  /** Height of the notes box on page one, 0 for none. */
  notesH: number;
}

export function dataCardPlan(i: DataPlanInput): DataPlan {
  const withRoute = i.routeKind !== 'none' && i.routeRows > 0;
  const lines = notesLines(i.notesText);
  const notesTextH = lines ? SECTION_H + 8 + Math.min(lines, 8) * NOTE_LINE_H : 0;
  const fixed = (tankers: number) =>
    table(i.units)
    + SECTION_H + (i.hasFuel ? BOX_H * 2 + 6 : BOX_H) + (i.hasWeapons ? LOADOUT_H : 0)
    + table(tankers)
    + table(i.places)
    + (i.hasWeather ? table(1) : 0)
    + notesTextH
    + SLACK;
  const routeRoom = (tankers: number) =>
    Math.max(0, Math.floor((BODY_H - fixed(tankers) - SECTION_H - TH_ROW_H) / ROW_H));

  let tankers = i.tankers;
  let routeFirst = withRoute ? routeRoom(tankers) : 0;
  if (withRoute && i.routeRows > routeFirst && tankers > MIN_TANKERS) {
    // Give the route the room, but keep every tanker it does not need.
    tankers = MIN_TANKERS;
    while (tankers < i.tankers && routeRoom(tankers + 1) >= i.routeRows) tankers++;
    routeFirst = routeRoom(tankers);
  }
  if (withRoute && routeFirst < MIN_ROUTE_ROWS && i.routeRows > routeFirst) routeFirst = 0;
  routeFirst = Math.min(routeFirst, withRoute ? i.routeRows : 0);

  const routePerPage = Math.floor((BODY_H - SECTION_H - TH_ROW_H - SLACK) / ROW_H);
  const left = withRoute ? i.routeRows - routeFirst : 0;
  const pages = 1 + (left > 0 ? Math.ceil(left / routePerPage) : 0);

  const used = fixed(tankers) - notesTextH + (routeFirst > 0 ? table(routeFirst) : 0);
  let notesH = 0;
  if (lines) notesH = notesTextH - SECTION_H;
  else {
    const spare = BODY_H - used - SECTION_H;
    if (spare >= MIN_NOTES_BOX) notesH = Math.min(spare, 120);
  }
  return { pages, tankers, routeFirst, routePerPage, notesH };
}

/** Guard box with its note under it. */
export const GUARD_H = 52;
/** The footnote under the dial list. */
const FOOTNOTE_H = 16;
/** A radio column never runs past this many channels. */
export const MAX_PRESET_ROWS = 30;
export const MAX_NAVAIDS = 6;

export interface CommPlanInput {
  /** Channels on radio 1 and radio 2 (0 when the jet has no such radio). */
  radio1: number;
  radio2: number;
  navaids: number;
  dial: number;
}

export interface CommPlan {
  radio1: number;
  radio2: number;
  navaids: number;
  /** Dial rows shown; `dial - dialShown` are left off and counted. */
  dialShown: number;
  /** Guard and navaids go under radio 2's column instead of radio 1's. */
  extrasRight: boolean;
}

export function commCardPlan(i: CommPlanInput): CommPlan {
  const radio1 = Math.min(i.radio1, MAX_PRESET_ROWS);
  const radio2 = Math.min(i.radio2, MAX_PRESET_ROWS);
  const col1 = table(radio1);
  const col2 = table(radio2);
  const extrasRight = radio2 === 0 ? radio1 > 0 : col2 < col1;
  const shortCol = extrasRight ? col2 : col1;
  // Guard always prints. Navaids take what is left under the shorter column,
  // keeping room for at least one dial row when there is anything to dial.
  const bottomMin = i.dial > 0 ? SECTION_H + TH_ROW_H + ROW_H + FOOTNOTE_H : FOOTNOTE_H;
  let navaids = Math.min(i.navaids, MAX_NAVAIDS);
  while (navaids > 0 && shortCol + GUARD_H + table(navaids) > BODY_H - bottomMin - SLACK) navaids--;
  const extras = GUARD_H + table(navaids);
  const colH = extrasRight ? Math.max(col1, col2 + extras) : Math.max(col1 + extras, col2);
  const room = Math.floor((BODY_H - colH - SECTION_H - TH_ROW_H - FOOTNOTE_H - SLACK) / ROW_H);
  return { radio1, radio2, navaids, dialShown: Math.max(0, Math.min(i.dial, room)), extrasRight };
}
