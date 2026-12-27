/**
 * What the Data card prints, worked out once: the card draws it and the
 * deck builder reads its plan input to count the pages.
 */

import type {
  Airbase, ClientUnit, MissionGroup, MissionOverviewData,
} from '../../types/mission';
import { DEFAULT_OPTIONS, type KneeboardOptions } from '../options';
import type { CoordFormat } from '../coords';
import { computeFuelLegs, getAircraftPerf } from '../fuelModel';
import type { MagModel } from '../../utils/magvar';
import {
  buildCommsGroups, buildRouteRows, flightFuel, storesSummary, summariseWeather, type RouteKind,
} from '../lean/leanData';
import { launchOf, radioTagsFor, recoveryOf, samePlace, tankerRows } from './printData';
import type { DataPlanInput } from './printLayout';

export interface DataCardProps {
  group: MissionGroup;
  clientUnits: ClientUnit[];
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  opts?: KneeboardOptions;
  laserCodeBase?: number;
  sopComms?: { role: string; frequency: number }[];
  ladderOrder?: string[];
  fuelOverride?: { start?: number; joker?: number; bingo?: number };
  notes?: string;
  highlightUnitId?: number;
  coordFormat?: CoordFormat;
  magModel?: MagModel | null;
  routeKind: RouteKind;
  /** 0 = the first Data card, 1.. = route continuation pages. */
  part?: number;
  page?: number;
  pages?: number;
}

export function dataCardModel(p: DataCardProps) {
  const opts = p.opts ?? DEFAULT_OPTIONS;
  const { group, clientUnits, allGroups, airbases, overview } = p;
  const flightUnits = clientUnits.filter((cu) => cu.groupName === group.groupName);
  const rep = flightUnits[0];
  const unitType = group.units[0]?.type || '';
  const wps = group.waypoints || [];

  const comms = buildCommsGroups({
    group, allGroups, coalition: group.coalition, airbases, sopComms: p.sopComms,
    guardMhz: opts.comms.guardMhz, order: p.ladderOrder,
    presets: rep?.radioPresets, radioLabels: radioTagsFor(unitType, opts.comms.radioLabels),
    steerpointList: p.routeKind === 'list',
  });
  const fuel = flightFuel(group, rep, p.fuelOverride, opts.fuel);
  const modelled = fuel.hasFuel && fuel.modelled;
  const legs = p.routeKind === 'route'
    ? computeFuelLegs(wps, {
      startFuelLbs: fuel.startLbs,
      emptyLbs: getAircraftPerf(unitType).emptyLbs,
      unitType,
      knownCruisePph: opts.fuel.knownCruisePph,
    })
    : [];
  const rows = p.routeKind === 'route' ? buildRouteRows(wps, legs, null, fuel, p.magModel) : [];
  const stores = storesSummary(rep);
  const tankers = tankerRows(comms, group, allGroups, p.routeKind === 'route');
  const launch = launchOf(group, airbases, allGroups);
  const recovery = p.routeKind === 'list' ? null : recoveryOf(group, airbases, allGroups);
  const places: { label: string; place: NonNullable<typeof launch> }[] = [];
  if (launch && recovery && samePlace(launch, recovery)) places.push({ label: 'HOME', place: launch });
  else {
    if (launch) places.push({ label: 'LAUNCH', place: launch });
    if (recovery) places.push({ label: 'RECOVER', place: recovery });
  }
  const wx = overview?.weather ? summariseWeather(overview.weather, opts.weather) : null;
  const routeRows = p.routeKind === 'none' ? 0 : wps.length;

  const planInput: DataPlanInput = {
    units: flightUnits.length || group.units.length,
    routeKind: p.routeKind,
    routeRows,
    hasFuel: fuel.hasFuel,
    hasWeapons: stores.weapons.length > 0,
    tankers: tankers.length,
    places: places.length,
    hasWeather: !!wx,
    notesText: p.notes,
  };
  return {
    opts, flightUnits, unitType, wps, comms, fuel, modelled, legs, rows, stores, tankers, places, wx, planInput,
  };
}

