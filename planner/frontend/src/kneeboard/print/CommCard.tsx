/**
 * Comm card — page two of the print-look set.
 *
 * The jet's presets exactly as the mission loads them, one column per radio,
 * each channel named from the flight's comms list and the active SOP. Then
 * guard, the TACAN / ICLS stations, and the frequencies the flight needs
 * that are on no preset, so the pilot knows which ones to dial.
 */

import type {
  Airbase, ClientUnit, MissionGroup, MissionOverviewData,
} from '../../types/mission';
import { DEFAULT_OPTIONS, type KneeboardOptions } from '../options';
import { buildCommsGroups, crewCallsign, type RouteKind } from '../lean/leanData';
import {
  dialRows, launchOf, navaidRows, presetTables, radioNames, radioTagsFor, recoveryOf, titleLine,
  type PresetRow,
} from './printData';
import { commCardPlan } from './printLayout';
import { PrintPage, PrintSection, PTable, PrintNote, type PCol } from './PrintParts';
import { INK, MONO } from './printStyles';

export interface CommCardProps {
  group: MissionGroup;
  clientUnits: ClientUnit[];
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  opts?: KneeboardOptions;
  sopComms?: { role: string; frequency: number }[];
  ladderOrder?: string[];
  routeKind: RouteKind;
  page?: number;
  pages?: number;
}

const PRESET_COLS: PCol[] = [
  { head: 'CH', width: 22, align: 'center', bold: true, mono: true },
  { head: 'FREQ', width: 60, mono: true },
  { head: 'NAME' },
];

function PresetColumn({ title, sub, rows }: { title: string; sub: string; rows: PresetRow[] }) {
  return (
    <>
      <PrintSection title={title} note={sub || undefined} />
      <PTable
        cols={PRESET_COLS}
        rows={rows.map((r) => ({ key: `ch${r.ch}`, cells: [String(r.ch), r.freq, r.name] }))}
      />
    </>
  );
}

export function CommCard({
  group, clientUnits, allGroups, airbases, overview, opts = DEFAULT_OPTIONS,
  sopComms, ladderOrder, routeKind, page = 1, pages = 1,
}: CommCardProps) {
  const flightUnits = clientUnits.filter((cu) => cu.groupName === group.groupName);
  const rep = flightUnits[0];
  const unitType = group.units[0]?.type || '';
  const comms = buildCommsGroups({
    group, allGroups, coalition: group.coalition, airbases, sopComms,
    guardMhz: opts.comms.guardMhz, order: ladderOrder,
    presets: rep?.radioPresets, radioLabels: radioTagsFor(unitType, opts.comms.radioLabels),
    steerpointList: routeKind === 'list',
  });
  const tables = presetTables({ presets: rep?.radioPresets, comms, sopComms, allGroups, group });
  const names = radioNames(unitType);
  const launch = launchOf(group, airbases, allGroups);
  const recovery = routeKind === 'list' ? null : recoveryOf(group, airbases, allGroups);
  const navaids = navaidRows(group, allGroups, launch, recovery);
  const dial = dialRows(comms);
  const plan = commCardPlan({
    radio1: tables[0]?.length ?? 0,
    radio2: tables[1]?.length ?? 0,
    navaids: navaids.length,
    dial: dial.length,
  });
  const hasPresets = plan.radio1 + plan.radio2 > 0;

  const guard = opts.comms.guardMhz.filter((f) => f > 0);
  const extras = (
    <>
      {guard.length > 0 && (
        <>
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            border: `2.2px solid ${INK}`, padding: '4px 8px', marginTop: 7, flexShrink: 0,
          }}>
            <b style={{ fontSize: 10 }}>GUARD</b>
            <span style={{ fontFamily: MONO, fontSize: 15, fontWeight: 'bold', letterSpacing: 0.5 }}>
              {guard.map((f) => f.toFixed(3)).join('  /  ')}
            </span>
          </div>
          <PrintNote>Monitor guard on every radio that has it.</PrintNote>
        </>
      )}
      {plan.navaids > 0 && (
        <>
          <PrintSection title="NAVAIDS" />
          <PTable
            cols={[
              { head: 'STATION', bold: true },
              { head: 'TCN', width: 52, mono: true, align: 'center' },
              { head: 'ICLS/ILS', width: 52, mono: true, align: 'center' },
              { head: 'NOTES', width: 44 },
            ]}
            rows={navaids.slice(0, plan.navaids).map((n, i) => ({
              key: `nav${i}`, cells: [n.station, n.tcn || '—', n.approach || '—', n.note],
            }))}
          />
        </>
      )}
    </>
  );

  const hidden = dial.length - plan.dialShown;
  const dialTitle = hasPresets ? 'NOT ON A PRESET' : 'FREQUENCIES';
  const dialNote = hasPresets ? '(dial these)' : '(no presets loaded in the mission for this jet)';
  const who = rep ? crewCallsign(rep).toUpperCase() : group.groupName.toUpperCase();
  const sources = ['mission units', sopComms?.length ? 'the active SOP' : ''].filter(Boolean).join(' and ');

  return (
    <PrintPage
      title="COMM CARD"
      line={titleLine(group, overview, airbases, allGroups)}
      page={page}
      pages={pages}
      scope="UHF AM UNLESS NOTED"
    >
      {hasPresets && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexShrink: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {plan.radio1 > 0 && <PresetColumn title={names[0].title} sub={names[0].sub} rows={tables[0].slice(0, plan.radio1)} />}
            {!plan.extrasRight && extras}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {plan.radio2 > 0 && <PresetColumn title={names[1].title} sub={names[1].sub} rows={tables[1].slice(0, plan.radio2)} />}
            {plan.extrasRight && extras}
          </div>
        </div>
      )}

      {plan.dialShown > 0 && (
        <>
          <PrintSection title={dialTitle} note={dialNote} />
          <PTable
            cols={[
              { head: 'WHO', width: 118, bold: true },
              { head: 'USE', width: 70 },
              { head: 'FREQ', width: 72, mono: true },
              { head: 'NOTES' },
            ]}
            rows={dial.slice(0, plan.dialShown).map((d, i) => ({
              key: `d${i}`, dim: d.dim, cells: [d.who, d.use, d.freq, d.note],
            }))}
          />
        </>
      )}
      {!hasPresets && extras}
      <PrintNote>
        {hasPresets
          ? `Presets as loaded in the mission for ${who}. Names: ${sources}. Blank: on neither.`
          : 'The mission loads no presets for this jet: every frequency is a dial-in.'}
        {hidden > 0 ? `  ${hidden} more frequenc${hidden > 1 ? 'ies' : 'y'} not shown.` : ''}
      </PrintNote>
    </PrintPage>
  );
}
