/**
 * The lean deck — which pages a flight gets, in what order.
 *
 * The classic set builds its card list three times (preview, .zip download,
 * .miz injection) and the three have drifted apart more than once. The lean
 * set builds it here, once, and all three callers take the same entries.
 *
 * Two rules live here rather than in the cards:
 *   - a page with nothing on it is never emitted (no route → no route page);
 *   - pages are numbered in deck order and their filenames sort the same
 *     way, because DCS shows kneeboard pages in filename order.
 */

import { createElement, type ReactElement } from 'react';
import type {
  Airbase, ClientUnit, MissionDrawing, MissionGroup, MissionOverviewData,
} from '../../types/mission';
import { NOTES_FRACTION, type KneeboardOptions } from '../options';
import type { CoordFormat } from '../coords';
import { publishedElevationFt } from '../fields';
import { sampleRoute, fetchRouteTerrain, type RouteSample } from '../../utils/routeProfile';
import { fetchFieldElevations } from '../../utils/fieldElevation';
import type { MagModel } from '../../utils/magvar';
import { FlightCommsCard } from './FlightCommsCard';
import { DivertsWeatherCard } from './DivertsWeatherCard';
import { LeanRouteCard, SteerpointsCard } from './RouteCards';
import {
  buildCommsGroups, divertFieldsFor, flightFuel, homeCarrier, routeKindFor, storesSummary,
  type RouteKind,
} from './leanData';
import { rankFields } from '../fields';
import { flightPagePlan, routePlan, steerPageCount, storeLines } from './leanLayout';

export type RouteMode = 'route' | 'list';

/** Which lean pages are switched on for a flight. */
export interface LeanCardFlags {
  leanFlight: boolean;
  leanRoute: boolean;
  leanDiverts: boolean;
}

export interface LeanDeckCtx {
  groups: MissionGroup[];
  clientUnits: ClientUnit[];
  airbases: Airbase[];
  drawings?: MissionDrawing[];
  overview?: MissionOverviewData;
  opts: KneeboardOptions;
  coordFormat: CoordFormat;
  sopComms?: { role: string; frequency: number }[];
  laserCodeBase?: number;
  cardNotes: Record<string, string>;
  fuelOverrides: Record<string, { start?: number; joker?: number; bingo?: number }>;
  flightDataOverrides: Record<string, { tacan?: string; icls?: string; iffM1?: string; iffM3?: string }>;
  radioLadderOrder: string[];
  /** Per-flight "this is a route" / "this is a list" answers, by group name.
   *  Absent = decide from the route itself. */
  routeModes: Record<string, RouteMode>;
  /** Variation model for the mission date (the store's `magModel`). With it
   *  the Route page prints magnetic courses; without it, true. */
  magModel?: MagModel | null;
}

/** What has to be fetched before a flight's lean pages can be drawn. */
export interface LeanFetched {
  samples?: RouteSample[];
  terrainElevFt?: Record<string, number | null>;
}

export interface LeanEntry {
  /** Card type key, with a `-n` suffix on multi-page cards. */
  key: string;
  label: string;
  /** Download / injection filename. Sorts in deck order. */
  file: string;
  element: ReactElement;
}

function repOf(ctx: LeanDeckCtx, group: MissionGroup): ClientUnit | undefined {
  return ctx.clientUnits.find((cu) => cu.groupName === group.groupName);
}

export function leanRouteKind(ctx: LeanDeckCtx, group: MissionGroup): RouteKind {
  return routeKindFor(
    group, repOf(ctx, group), ctx.fuelOverrides[group.groupName], ctx.opts.fuel,
    ctx.routeModes[group.groupName],
  );
}

/** Does the comms table share the flight page, or need its own? */
function flightLayout(ctx: LeanDeckCtx, group: MissionGroup): 'combined' | 'split' {
  const { opts } = ctx;
  const flightUnits = ctx.clientUnits.filter((cu) => cu.groupName === group.groupName);
  const rep = flightUnits[0];
  const fuel = flightFuel(group, rep, ctx.fuelOverrides[group.groupName], opts.fuel);
  const stores = storesSummary(rep);
  const fd = ctx.flightDataOverrides[group.groupName];
  const comms = buildCommsGroups({
    group, allGroups: ctx.groups, coalition: group.coalition, airbases: ctx.airbases,
    sopComms: ctx.sopComms, guardMhz: opts.comms.guardMhz, order: ctx.radioLadderOrder,
    steerpointList: leanRouteKind(ctx, group) === 'list',
  });
  const { home } = rankFields(group, ctx.airbases, ctx.groups, 0);
  return flightPagePlan({
    units: flightUnits.length || group.units.length,
    hasFuel: fuel.hasFuel,
    hasFlightData: !!(fd?.tacan || fd?.icls || fd?.iffM1 || fd?.iffM3 || group.tacan || group.icls?.channel),
    hasHomeBlock: !!(home || homeCarrier(group, ctx.groups) || ctx.overview?.weather),
    hasStores: stores.weapons.length > 0 || stores.expendables.length > 0,
    weaponLines: storeLines(stores.weapons),
    commsRows: comms.reduce((n, g) => n + g.rows.length, 0),
    notes: ctx.cardNotes.leanFlight,
    notesMax: Math.round(850 * NOTES_FRACTION[opts.layout.notesSize]),
  });
}

/** Fetch the terrain a flight's lean pages need. Never throws: a page
 *  without terrain is a page without an MSA column, not a broken deck. */
export async function fetchLeanData(
  ctx: LeanDeckCtx,
  group: MissionGroup,
  cards: LeanCardFlags,
): Promise<LeanFetched> {
  const out: LeanFetched = {};
  if (cards.leanRoute && leanRouteKind(ctx, group) === 'route') {
    out.samples = await fetchRouteTerrain(sampleRoute(group.waypoints), ctx.opts.nav.msaCorridorNm);
  }
  if (cards.leanDiverts) {
    // Only for fields with no published elevation on file.
    const need = divertFieldsFor(group, ctx.airbases, ctx.groups, ctx.opts.diverts.count)
      .filter((a) => publishedElevationFt(a.name) == null);
    if (need.length) {
      const elevs = await fetchFieldElevations(need);
      out.terrainElevFt = Object.fromEntries(need.map((a, i) => [a.name, elevs[i] ?? null]));
    }
  }
  return out;
}

/**
 * A flight's lean pages, numbered and in order.
 *
 * `fetched` may be empty: the preview draws at once and fills in the MSA
 * column and field elevations when the terrain arrives.
 */
export function buildLeanFlightDeck(
  ctx: LeanDeckCtx,
  group: MissionGroup,
  cards: LeanCardFlags,
  fetched: LeanFetched = {},
  highlightUnitId?: number,
): LeanEntry[] {
  const { opts, overview } = ctx;
  const name = group.groupName;
  const safe = name.replace(/\s+/g, '_');
  // Build first, number after: a page's "n / N" needs the final count.
  const draft: { key: string; label: string; stem: string; make: (page: number, pages: number) => ReactElement }[] = [];

  if (cards.leanFlight) {
    const split = flightLayout(ctx, group) === 'split';
    const common = {
      group, clientUnits: ctx.clientUnits, allGroups: ctx.groups, airbases: ctx.airbases,
      overview, opts, laserCodeBase: ctx.laserCodeBase, sopComms: ctx.sopComms,
      ladderOrder: ctx.radioLadderOrder, fuelOverride: ctx.fuelOverrides[name],
      flightDataOverride: ctx.flightDataOverrides[name], notes: ctx.cardNotes.leanFlight,
      highlightUnitId,
      steerpointList: leanRouteKind(ctx, group) === 'list',
    };
    draft.push({
      key: 'leanFlight', label: split ? 'Flight' : 'Flight + comms', stem: 'Flight',
      make: (page, pages) => createElement(FlightCommsCard, { ...common, part: split ? 'flight' : 'all', page, pages }),
    });
    if (split) {
      draft.push({
        key: 'leanFlight-comms', label: 'Comms', stem: 'Comms',
        make: (page, pages) => createElement(FlightCommsCard, { ...common, part: 'comms', page, pages }),
      });
    }
  }

  if (cards.leanRoute) {
    const kind = leanRouteKind(ctx, group);
    if (kind === 'route') {
      const plan = routePlan((group.waypoints || []).length);
      for (let p = 0; p < plan.pages; p++) {
        const isMap = !plan.combined && p >= plan.tablePages;
        draft.push({
          key: `leanRoute-${p}`,
          label: isMap ? 'Route map' : plan.tablePages > 1 ? `Route (${p + 1}/${plan.tablePages})` : 'Route',
          stem: isMap ? 'RouteMap' : plan.tablePages > 1 ? `Route_${p + 1}` : 'Route',
          make: (page, pages) => createElement(LeanRouteCard, {
            group, clientUnits: ctx.clientUnits, overview, opts,
            fuelOverride: ctx.fuelOverrides[name], samples: fetched.samples,
            drawings: ctx.drawings, notes: ctx.cardNotes.leanRoute,
            magModel: ctx.magModel,
            routePage: p, page, pages,
          }),
        });
      }
    } else if (kind === 'list') {
      const listPages = steerPageCount((group.waypoints || []).length, ctx.coordFormat);
      for (let p = 0; p < listPages; p++) {
        draft.push({
          key: `leanRoute-${p}`,
          label: listPages > 1 ? `Steerpoints (${p + 1}/${listPages})` : 'Steerpoints',
          stem: listPages > 1 ? `Steerpoints_${p + 1}` : 'Steerpoints',
          make: (page, pages) => createElement(SteerpointsCard, {
            group, overview, coordFormat: ctx.coordFormat, listPage: p, page, pages,
          }),
        });
      }
    }
  }

  if (cards.leanDiverts) {
    const fields = divertFieldsFor(group, ctx.airbases, ctx.groups, opts.diverts.count);
    // No fields and no weather would be an empty page.
    if (fields.length > 0 || overview?.weather) {
      draft.push({
        key: 'leanDiverts', label: overview?.weather ? 'Diverts + weather' : 'Diverts', stem: 'Diverts',
        make: (page, pages) => createElement(DivertsWeatherCard, {
          group, airbases: ctx.airbases, allGroups: ctx.groups, overview, opts,
          coordFormat: ctx.coordFormat, terrainElevFt: fetched.terrainElevFt,
          notes: ctx.cardNotes.leanDiverts, page, pages,
        }),
      });
    }
  }

  const total = draft.length;
  return draft.map((d, i) => ({
    key: d.key,
    label: d.label,
    file: `${safe}_${String(i + 1).padStart(2, '0')}_${d.stem}.png`,
    element: d.make(i + 1, total),
  }));
}
