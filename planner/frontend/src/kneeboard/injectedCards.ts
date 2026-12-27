/**
 * The kneeboard pages a download puts into the mission, in one place
 * (v1.19.177; the code moved here from ExportPanel unchanged).
 *
 * `forEachInjectedCard` walks every page the current settings produce and
 * hands each one to `add` with the folder it goes to and its file name:
 * an aircraft type for KNEEBOARD/<type>/IMAGES, or SHARED_FOLDER for
 * KNEEBOARD/IMAGES (every aircraft). The download renders what it is
 * handed; the "what each aircraft gets" view only lists it (`list: true`
 * skips the terrain fetches, which do not change which pages exist).
 *
 * Add a new injected card HERE, not in ExportPanel, or the list and the
 * download drift apart.
 */

import { createElement, type ReactElement } from 'react';
import { useMissionStore } from '../store/missionStore';
import { useEditStore } from '../store/editStore';
import { useDmpiStore } from '../store/dmpiStore';
import type { SOP } from '../sop/types';
import { isPlayerGroup } from '../utils/groups';
import { FlightCard } from './FlightCard';
import { StationLoadoutCard } from './StationLoadoutCard';
import { RouteProfileCard } from './RouteProfileCard';
import { sampleRoute, fetchRouteTerrain } from '../utils/routeProfile';
import { AirfieldDiagramCard, airfieldCardCount } from './AirfieldDiagramCard';
import { airfieldsForFlight } from '../utils/airfieldSelect';
import { fetchFieldElevations } from '../utils/fieldElevation';
import { CommsCard } from './CommsCard';
import { RouteDetailCard } from './RouteDetailCard';
import { StripMapCard } from './StripMapCard';
import { RadioPresetCard } from './RadioPresetCard';
import { FuelLadderCard } from './FuelLadderCard';
import { SupportAssetsCard, supportAssetsPageCount } from './SupportAssetsCard';
import { RadioLadderCard } from './RadioLadderCard';
import { WeaponCard } from './WeaponCard';
import { matchWeaponsToLoadout } from './weaponData';
import { PopupAttackCard } from './PopupAttackCard';
import { BullseyeRefCard } from './BullseyeRefCard';
import { WeatherBriefCard } from './WeatherBriefCard';
import { ThreatCard, threatCardPageCount } from './ThreatCard';
import { SopCommsCard, sopCommsPageCount } from './SopCommsCard';
import { presetsForUnits } from './radioPresets';
import { TransponderCard } from './TransponderCard';
import { DmpiCard } from './DmpiCard';
import { TargetImageryCard } from './TargetImageryCard';
import { NotesCard } from './NotesCard';
import type { Weather } from '../utils/atmosphere';
import { resolveOptions } from './options';
import { buildLeanFlightDeck, fetchLeanData, type LeanDeckCtx } from './lean/leanDeck';

type MissionState = ReturnType<typeof useMissionStore.getState>;

/** Folder key for pages every aircraft gets (KNEEBOARD/IMAGES). */
export const SHARED_FOLDER = '_SHARED_';

export interface InjectedCardsEnv {
  groups: MissionState['groups'];
  clientUnits: MissionState['clientUnits'];
  airbases: MissionState['airbases'];
  overview: MissionState['overview'];
  threats: MissionState['threats'];
  drawings: MissionState['drawings'];
  /** Variation model for the mission date: with it route pages print magnetic courses. */
  magModel: MissionState['magModel'];
  kneeboardSettings: ReturnType<typeof useEditStore.getState>['kneeboardSettings'];
  activeSop: SOP | null;
  dmpis: ReturnType<typeof useDmpiStore.getState>['dmpis'];
}

export type AddInjectedCard = (folder: string, filename: string, element: ReactElement) => Promise<void> | void;

export async function forEachInjectedCard(env: InjectedCardsEnv, addCard: AddInjectedCard, list = false): Promise<void> {
  const { groups, clientUnits, airbases, overview, threats, kneeboardSettings, activeSop, dmpis } = env;
  const playerGroups = groups.filter(isPlayerGroup);
  const wx = overview?.weather as Weather | undefined;
  const cards = kneeboardSettings.cards;
  // Same flight lead controls the Kneeboard tab renders with, so the
  // injected .miz matches the preview. (v1.19.126)
  const opts = resolveOptions(kneeboardSettings.options);
  const cardsPerFlight = kneeboardSettings.cardsPerFlight ?? {};
  const cardNotes = kneeboardSettings.cardNotes ?? {};
  const coalition = playerGroups[0]?.coalition || 'blue';
  // Card set (v1.19.170). The lean pages come from the same deck builder
  // the Kneeboard tab previews with, so the injected .miz matches it.
  const lean = (kneeboardSettings.deck ?? 'lean') === 'lean';
  const leanCtx: LeanDeckCtx = {
    groups, clientUnits, airbases,
    drawings: env.drawings,
    overview: overview || undefined,
    opts,
    coordFormat: kneeboardSettings.coordFormat,
    sopComms: activeSop?.comms,
    laserCodeBase: activeSop?.laserCodeBase,
    cardNotes,
    fuelOverrides: kneeboardSettings.fuelOverrides ?? {},
    flightDataOverrides: kneeboardSettings.flightDataOverrides ?? {},
    radioLadderOrder: kneeboardSettings.radioLadderOrder ?? [],
    routeModes: kneeboardSettings.routeModes ?? {},
    magModel: env.magModel,
  };

  // Per-flight cards
  for (const g of playerGroups) {
    // Per-flight card overrides on top of the global set. (v1.19.126)
    const cards = { ...kneeboardSettings.cards, ...(cardsPerFlight[g.groupName] ?? {}) };
    const aircraftType = g.units[0]?.type || 'unknown';
    const safeName = g.groupName.replace(/\s+/g, '_');
    try {
      if (lean) {
        const fetched = list ? {} : await fetchLeanData(leanCtx, g, cards);
        for (const e of buildLeanFlightDeck(leanCtx, g, cards, fetched)) {
          await addCard(aircraftType, e.file, e.element);
        }
      }
      // v1.19.136 — Route Card merged into the Flight Card (one page).
      if (!lean && (cards.flight || cards.lineup))
        await addCard(aircraftType, `${safeName}_Flight.png`,
          createElement(FlightCard, { opts, group: g, clientUnits, notes: cardNotes.flight,
            laserCodeBase: activeSop?.laserCodeBase, weather: wx,
            coordFormat: kneeboardSettings.coordFormat,
            speedRef: kneeboardSettings.speedRef as any,
            machThreshold: kneeboardSettings.machThreshold }));
      if (!lean && cards.stationLoadout)
        await addCard(aircraftType, `${safeName}_Stations.png`,
          createElement(StationLoadoutCard, { opts, group: g, clientUnits,
            notes: cardNotes.stationLoadout, laserCodeBase: activeSop?.laserCodeBase }));
      if (!lean && cards.routeProfile) {
        const samples = list ? [] : await fetchRouteTerrain(sampleRoute(g.waypoints));
        await addCard(aircraftType, `${safeName}_Profile.png`,
          createElement(RouteProfileCard, { opts, group: g, samples,
            notes: cardNotes.routeProfile }));
      }
      if (!lean && cards.airfieldDiagram) {
        const fields = airfieldsForFlight(g, airbases, coalition, opts.diverts.count, opts.diverts.enemyFields);
        const elevs = list ? [] : await fetchFieldElevations(fields);
        const fieldPages = airfieldCardCount(fields.length);
        for (let pg = 0; pg < fieldPages; pg++)
          await addCard(aircraftType,
            fieldPages > 1 ? `${safeName}_Fields_${pg + 1}.png` : `${safeName}_Fields.png`,
            createElement(AirfieldDiagramCard, { opts,
              airbases: fields, elevationFt: elevs, coalition, page: pg,
              coordFormat: kneeboardSettings.coordFormat,
              notes: cardNotes.airfieldDiagram,
            }));
      }
      if (!lean && cards.comms)
        await addCard(aircraftType, `${safeName}_Comms.png`,
          createElement(CommsCard, { group: g, allGroups: groups, notes: cardNotes.comms }));
      if (!lean && cards.routeDetail)
        await addCard(aircraftType, `${safeName}_RouteDetail.png`,
          createElement(RouteDetailCard, { group: g, threats, notes: cardNotes.routeDetail, coordFormat: kneeboardSettings.coordFormat }));
      if (!lean && cards.stripMap)
        await addCard(aircraftType, `${safeName}_StripMap.png`,
          createElement(StripMapCard, { opts, group: g, overview: overview ?? undefined, notes: cardNotes.stripMap, magModel: env.magModel }));
      // v1.19.77 — radio preset card from the SOP comm plan. Per
      // AIRFRAME, not per flight: every flight of the type gets the
      // same card (fixed buttons = wing contract), and the shared
      // filename means duplicate flights just overwrite identical
      // bytes. Skipped when the plan has no map for this airframe.
      if (cards.radioPresets && activeSop?.commPlan?.maps.some((m) => m.aircraft === aircraftType)) {
        await addCard(aircraftType, `RadioPresets_${aircraftType}.png`,
          createElement(RadioPresetCard, { aircraft: aircraftType, plan: activeSop.commPlan, overview: overview ?? undefined }));
      }
      if (!lean && cards.fuelLadder)
        await addCard(aircraftType, `${safeName}_Fuel.png`,
          createElement(FuelLadderCard, { opts, group: g, clientUnits, notes: cardNotes.fuelLadder }));

      // Auto-inject weapon-employment cards per this flight's loadout.
      // Scans the lead unit's pylons (matched via ClientUnit by unitId,
      // since pylons don't live on MissionUnit), matches WeaponSpec.matches
      // patterns, injects one card per matched store into this flight's
      // aircraft folder. Independent of the manual weaponsRef shared card.
      if (cards.weaponsAuto) {
        const leadId = g.units[0]?.unitId;
        const lead = clientUnits.find((c) => c.unitId === leadId);
        const pylonNames = (lead?.pylons || []).map((p) => p.name || '');
        const ids = matchWeaponsToLoadout(pylonNames);
        for (const id of ids) {
          await addCard(aircraftType, `${safeName}_W_${id}.png`,
            createElement(WeaponCard, { weaponIds: [id], page: 0 }));
        }
      }
    } catch (e) {
      console.error(`Kneeboard render failed for ${g.groupName}:`, e);
    }
  }

  // Shared cards — inject into KNEEBOARD/IMAGES/ (no aircraft type subfolder)
  try {
    const sharedType = '_SHARED_';
    if (!lean && cards.supportAssets) {
      const pageCount = supportAssetsPageCount({ groups, coalition });
      for (let p = 0; p < pageCount; p++) {
        const fname = pageCount === 1 ? 'Support_Assets.png' : `Support_Assets_${p + 1}.png`;
        await addCard(sharedType, fname, createElement(SupportAssetsCard, { opts, presets: presetsForUnits(clientUnits), groups, coalition, page: p, notes: cardNotes.supportAssets }));
      }
    }
    if (!lean && cards.radioLadder)
      await addCard(sharedType, 'Radio_Ladder.png', createElement(RadioLadderCard, { opts,
        groups, coalition,
        // Shared card: no flight is "selected" in a bulk export, so
        // anchor the ladder on the first player flight.
        group: playerGroups[0], airbases,
        sopComms: activeSop?.comms, presets: presetsForUnits(clientUnits),
        order: kneeboardSettings.radioLadderOrder,
        notes: cardNotes.radioLadder }));
    // v1.19.136 — Airbase Reference retired (merged into Home Plate).
    if (!lean && cards.bullseyeRef && overview)
      await addCard(sharedType, 'Bullseye_Ref.png', createElement(BullseyeRefCard, { overview, airbases, groups, threats, coalition, notes: cardNotes.bullseyeRef, coordFormat: kneeboardSettings.coordFormat }));
    // Lean: no enemy air defence, no Threats page.
    if (cards.threatCard && (!lean || threats.some((t) => t.coalition !== coalition && t.lat != null && t.lon != null))) {
      const pageCount = threatCardPageCount({ threats, playerCoalition: coalition, opts, fidelity: kneeboardSettings.threatFidelity ?? 'full' });
      for (let p = 0; p < pageCount; p++) {
        const fname = pageCount === 1 ? 'Threat_Card.png' : `Threat_Card_${p + 1}.png`;
        await addCard(sharedType, fname, createElement(ThreatCard, { opts,
          threats, playerCoalition: coalition, overview: overview || undefined, page: p,
          fidelity: kneeboardSettings.threatFidelity ?? 'full',
          mapVisible: kneeboardSettings.threatMapVisible !== false,
          notes: cardNotes.threatCard, coordFormat: kneeboardSettings.coordFormat, lean,
          magModel: env.magModel,
        }));
      }
    }
    if (!lean && cards.weatherBrief && overview)
      await addCard(sharedType, 'Weather_Brief.png', createElement(WeatherBriefCard, { opts, overview, notes: cardNotes.weatherBrief }));
    // SOP Comms — only injected when an SOP is active. The carousel
    // already shows a "select SOP" hint if the toggle is on but no
    // SOP is loaded; here we just silently skip rather than emit an
    // empty card.
    if (cards.sopComms && activeSop) {
      const sopPages = sopCommsPageCount(activeSop);
      for (let p = 0; p < sopPages; p++)
        await addCard(sharedType,
          sopPages > 1 ? `SOP_Comms_${p + 1}.png` : 'SOP_Comms.png',
          createElement(SopCommsCard, { sop: activeSop, overview: overview || undefined, page: p }));
    }
    // Transponder / IFF — same gate as the carousel + standalone-zip
    // paths (KneeboardTab). Without this block the card showed in the
    // preview but never landed in the injected .miz. (v1.19.83)
    if (cards.transponder && activeSop?.transponder?.assignments?.length)
      await addCard(sharedType, 'Transponder.png',
        createElement(TransponderCard, { transponder: activeSop.transponder, squadron: activeSop.squadron, overview: overview || undefined }));
    if (cards.dmpiCard && (!lean || dmpis.length > 0))
      await addCard(sharedType, 'DMPI_List.png',
        createElement(DmpiCard, { dmpis, squadron: activeSop?.squadron, overview: overview || undefined, coordFormat: kneeboardSettings.coordFormat }));
    // Target Imagery: one page per placed DMPI, and the detail page when its
    // ZOOM box is ticked. Same gate as the preview and the zip. Without this
    // block the pages showed in both and never reached the .miz. (v1.19.186)
    if (cards.targetImagery) {
      const targets = dmpis.filter((d) => d.name.trim() && (d.lat !== 0 || d.lon !== 0));
      for (let i = 0; i < targets.length; i++) {
        const d = targets[i];
        // DCS orders pages by file name: 02 keeps its place once there is a 10.
        const no = String(i + 1).padStart(targets.length > 9 ? 2 : 1, '0');
        const base = `Target_${no}_${d.name.trim().replace(/[^\w.-]+/g, '_')}`;
        const props = {
          opts, dmpi: d, index: i + 1, total: targets.length, groups,
          overview: overview || undefined, coordFormat: kneeboardSettings.coordFormat,
          squadron: activeSop?.squadron,
        };
        await addCard(sharedType, `${base}.png`, createElement(TargetImageryCard, props));
        if (d.detailZoom)
          await addCard(sharedType, `${base}_Detail.png`, createElement(TargetImageryCard, { ...props, detail: true }));
      }
    }
    // Mission Notes — free-text planner card (v0.9.69). Emitted
    // when the toggle is on; the card shows an empty-state notice
    // if no text was typed, same as Goals/DMPI.
    if (cards.notesCard && (!lean || (kneeboardSettings.notesText ?? '').trim().length > 0))
      await addCard(sharedType, 'Mission_Notes.png',
        createElement(NotesCard, {
          text: kneeboardSettings.notesText ?? '',
          title: kneeboardSettings.notesTitle ?? '',
          squadron: activeSop?.squadron, overview: overview || undefined,
        }));
    // Popup attack profiles (one card per profile). Lands in the SHARED
    // KNEEBOARD/IMAGES folder — they're mission-level reference, not
    // per-aircraft.
    const popupAttacks = kneeboardSettings.popupAttacks ?? [];
    if (cards.popupAttack && popupAttacks.length > 0) {
      const total = popupAttacks.length;
      for (let i = 0; i < total; i++) {
        const safe = (popupAttacks[i].name || `Attack_${i + 1}`).replace(/\s+/g, '_');
        await addCard(sharedType, `Popup_${i + 1}_${safe}.png`,
          createElement(PopupAttackCard, { input: popupAttacks[i], overview: overview || undefined, index: i + 1, total }));
      }
    }
  } catch (e) {
    console.error('Shared kneeboard render failed:', e);
  }
}
