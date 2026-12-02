/**
 * SOP Check, second set of checks (v1.19.177). Same row shape as
 * discrepancy.ts, kept in their own file so that one stays about the comm
 * and callsign plan:
 *
 *   checkRadioPresets   every preset button the comm plan defines for an
 *                       airframe, against what the mission's aircraft
 *                       actually carry on that button
 *   checkForcedOptions  the mission's forced options against a preset the
 *                       user names as the standard
 *   reportText          the whole report as text, to paste into Discord
 *
 * Pure functions: no DOM, no React, no stores.
 */

import { channelsFromCommPlan, type ChannelSpec } from './commPlanMatch';
import { fmtFreq, freqsMatch, type DiscrepancyRow, type Severity } from './discrepancy';
import type { SOP } from './types';
import type { ClientUnit, MissionGroup, RadioPresetChannel, UnitEdit, WaypointEdit } from '../types/mission';
import { OPTION_SPEC, showValue, tableChanges, type ForcedTable } from '../utils/forcedOptions';

export const RADIO_PRESET_CATEGORY = 'Radio presets';

/** Radio presets waiting in the edit list, by group name then radio number.
 *  A staged `radioPresets` edit replaces that radio's buttons for every
 *  aircraft of the group, so the check must look at it, not at the mission:
 *  otherwise "Apply SOP" would seem to have done nothing. */
export function stagedRadioPresets(
  edits: (UnitEdit | WaypointEdit)[],
  groups: MissionGroup[],
): Map<string, Map<number, RadioPresetChannel[]>> {
  const nameById = new Map(groups.map((g) => [g.groupId, g.groupName]));
  const out = new Map<string, Map<number, RadioPresetChannel[]>>();
  for (const e of edits) {
    if ('type' in e || e.field !== 'radioPresets' || e.groupId == null) continue;
    const v = e.value as { radio?: unknown; channels?: unknown } | null;
    const name = nameById.get(e.groupId);
    if (!v || !name || typeof v.radio !== 'number' || !Array.isArray(v.channels)) continue;
    if (!out.has(name)) out.set(name, new Map());
    out.get(name)!.set(v.radio, v.channels as RadioPresetChannel[]);
  }
  return out;
}

function sameChannel(have: RadioPresetChannel | undefined, want: ChannelSpec): boolean {
  return !!have && freqsMatch(have.freq_mhz, want.freq_mhz) && (have.modulation === 1 ? 1 : 0) === want.modulation;
}

function flightList(names: Set<string>): string {
  const list = [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const shown = list.slice(0, 6).join(', ');
  return `${list.length} flight${list.length === 1 ? '' : 's'}: ${shown}${list.length > 6 ? `, and ${list.length - 6} more` : ''}`;
}

/**
 * The comm plan's button maps are what the pilots are briefed ("push 11 for
 * Texaco"). Each button the plan defines for an airframe is compared with
 * the same button in the mission's aircraft. Aircraft that agree with each
 * other are reported once, with the flights listed, so eight Hornet flights
 * with the same wrong button make one row, not eight.
 */
export function checkRadioPresets(
  clientUnits: ClientUnit[],
  sop: SOP,
  staged: Map<string, Map<number, RadioPresetChannel[]>> = new Map(),
): DiscrepancyRow[] {
  const plan = sop.commPlan;
  if (!plan || plan.maps.length === 0) return [];

  interface Found { order: string; row: DiscrepancyRow; flights: Set<string> }
  const found = new Map<string, Found>();
  const add = (key: string, order: string, flight: string, row: () => DiscrepancyRow) => {
    if (!found.has(key)) found.set(key, { order, row: row(), flights: new Set() });
    found.get(key)!.flights.add(flight);
  };

  for (const u of clientUnits) {
    const wanted = channelsFromCommPlan(u.type, plan);
    if (!wanted) continue;
    for (const [radio, channels] of wanted) {
      const have = staged.get(u.groupName)?.get(radio) ?? u.radioPresets?.find((r) => r.radio === radio)?.channels ?? [];
      if (have.length === 0) {
        add(`${u.type}|${radio}|none`, `${u.type}|${radio}|000`, u.groupName, () => ({
          category: RADIO_PRESET_CATEGORY,
          field: `${u.type} · Radio ${radio}`,
          missionValue: 'no presets set',
          sopValue: `${channels.length} button${channels.length === 1 ? '' : 's'} in the comm plan`,
          severity: 'red',
        }));
        continue;
      }
      for (const want of channels) {
        const got = have.find((c) => c.ch === want.ch);
        if (sameChannel(got, want)) continue;
        const gotText = got ? fmtFreq(got.freq_mhz, got.modulation === 1 ? 'FM' : 'AM') : 'not set';
        add(`${u.type}|${radio}|${want.ch}|${gotText}`, `${u.type}|${radio}|${String(want.ch).padStart(3, '0')}`, u.groupName, () => ({
          category: RADIO_PRESET_CATEGORY,
          field: `${u.type} · Radio ${radio} · button ${want.ch} (${want.name})`,
          missionValue: gotText,
          sopValue: fmtFreq(want.freq_mhz, want.modulation === 1 ? 'FM' : 'AM'),
          severity: 'red',
        }));
      }
    }
  }

  return [...found.values()]
    .sort((a, b) => a.order.localeCompare(b.order))
    .map((f) => ({ ...f.row, reason: flightList(f.flights) }));
}

/** Where the mission's forced options depart from the preset named as the
 *  standard. One row per option; nothing when they agree. */
export function checkForcedOptions(table: ForcedTable, presetName: string, preset: ForcedTable): DiscrepancyRow[] {
  const free = 'player’s choice';
  return tableChanges(table, preset).map((c) => ({
    category: `Forced options (standard: ${presetName})`,
    field: OPTION_SPEC[c.key] ? `${OPTION_SPEC[c.key].label} (${c.key})` : c.key,
    missionValue: c.kind === 'added' ? free : showValue(c.key, c.before),
    sopValue: c.kind === 'removed' ? free : showValue(c.key, c.after),
    severity: 'yellow' as Severity,
  }));
}

const WORD: Record<Severity, string> = { red: 'ISSUE', yellow: 'WARN', gray: 'INFO' };

/** The report as plain text with light Markdown, for a Discord post or a
 *  mission log. Same order as the screen. */
export function reportText(rows: DiscrepancyRow[], mission: string, sopName: string): string {
  const n = (s: Severity) => rows.filter((r) => r.severity === s).length;
  const lines = [
    `**SOP check: ${mission} against ${sopName}**`,
    rows.length === 0
      ? 'No discrepancies.'
      : `${n('red')} issue${n('red') === 1 ? '' : 's'}, ${n('yellow')} warning${n('yellow') === 1 ? '' : 's'}, ${n('gray')} info`,
  ];
  let category = '';
  for (const r of rows) {
    if (r.category !== category) {
      category = r.category;
      lines.push('', `**${category}**`);
    }
    lines.push(`- [${WORD[r.severity]}] ${r.field}: mission has ${r.missionValue}, should be ${r.sopValue}${r.reason ? ` (${r.reason})` : ''}`);
  }
  return lines.join('\n');
}
