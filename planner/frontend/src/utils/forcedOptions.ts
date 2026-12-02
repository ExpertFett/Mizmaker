/**
 * Forced options, exactly as DCS stores them (v1.19.177).
 *
 * A mission's `forcedOptions` table lists the options every player gets
 * whatever their own settings say. A key that is absent is the player's own
 * choice. This file knows which keys DCS 2.9 can force, the type of each
 * value and the names DCS's own Mission Options panel gives them
 * (Options/optionsDb.lua and Options/MissionOptionsView.lua in the install).
 *
 * The backend has the same list in services/forced_options.py (SPEC). Keep
 * the two in step: utils/forcedOptions.test.ts pins the keys and types.
 *
 * The Options panel works on a whole table and stages ONE edit,
 * `forcedOptionsExact`, whose value is the table the download should force.
 * The backend writes nothing when the mission already forces exactly that.
 */

import type { UnitEdit, WaypointEdit } from '../types/mission';
import { canon } from './missionOptions';

export type ForcedTable = Record<string, unknown>;
type AnyEdit = UnitEdit | WaypointEdit;

export interface OptionChoice { value: string | number; name: string }

export interface OptionSpec {
  key: string;
  /** The name in DCS's Mission Options panel. */
  label: string;
  kind: 'bool' | 'choice' | 'number' | 'table';
  choices?: OptionChoice[];
  min?: number;
  max?: number;
  hint?: string;
}

const bool = (key: string, label: string, hint?: string): OptionSpec => ({ key, label, kind: 'bool', hint });

export const OPTION_GROUPS: { title: string; options: OptionSpec[] }[] = [
  {
    title: 'Flight and damage',
    options: [
      bool('easyFlight', 'Easy flight'),
      { key: 'geffect', label: 'G-effect', kind: 'choice', choices: [
        { value: 'none', name: 'None' }, { value: 'reduced', name: 'Reduced' }, { value: 'realistic', name: 'Realistic' },
      ] },
      bool('gWarmUp', 'G warm up in air'),
      bool('immortal', 'Immortal'),
      bool('fuel', 'Unlimited fuel'),
      bool('weapons', 'Unlimited weapons'),
      bool('permitCrash', 'Permit crash recovery'),
      bool('wakeTurbulence', 'Wake turbulence'),
      bool('accidental_failures', 'Random system failures'),
      { key: 'birds', label: 'Bird strikes', kind: 'number', min: 0, max: 1000, hint: '0 is off, 1000 is the most' },
    ],
  },
  {
    title: 'Views and aids',
    options: [
      bool('externalViews', 'External views'),
      { key: 'optionsView', label: 'F10 view options', kind: 'choice', choices: [
        { value: 'optview_onlymap', name: 'Map only' }, { value: 'optview_myaircraft', name: 'My aircraft' },
        { value: 'optview_allies', name: 'Fog of war' }, { value: 'optview_onlyallies', name: 'Allies only' },
        { value: 'optview_all', name: 'All' }, { value: 'optview_extended', name: 'Extended' },
      ] },
      { key: 'optionsViewExtended', label: 'Extended F10 view settings', kind: 'table', hint: 'used with F10 view options: Extended' },
      { key: 'labels', label: 'Labels', kind: 'choice', choices: [
        { value: 0, name: 'No labels' }, { value: 1, name: 'Full' }, { value: 2, name: 'Abbreviated' },
        { value: 3, name: 'Symbol only' }, { value: 4, name: 'Dot neutral' },
      ] },
      { key: 'spottingDot', label: 'Spotting dot', kind: 'choice', choices: [
        { value: 0, name: 'Off' }, { value: 3, name: 'Auto' }, { value: 1, name: '1 pixel' }, { value: 2, name: '2 pixels' },
      ] },
      bool('padlock', 'Padlock'),
      bool('miniHUD', 'Mini HUD'),
      bool('cockpitVisualRM', 'Cockpit visual recon mode'),
      bool('cockpitStatusBarAllowed', 'Cockpit status bar'),
      bool('userMarks', 'F10 map user marks'),
      bool('RBDAI', 'Battle damage assessment'),
      bool('unrestrictedSATNAV', 'Unrestricted SATNAV'),
    ],
  },
  {
    title: 'Comms and world',
    options: [
      bool('easyCommunication', 'Easy communication'),
      bool('radio', 'Radio assist'),
      { key: 'civTraffic', label: 'Civilian traffic', kind: 'choice', choices: [
        { value: '', name: 'Off' }, { value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' },
      ] },
      { key: 'Supercarrier', label: 'Supercarrier', kind: 'table', hint: 'module options' },
    ],
  },
];

export const OPTION_SPEC: Record<string, OptionSpec> = Object.fromEntries(
  OPTION_GROUPS.flatMap((g) => g.options).map((o) => [o.key, o]),
);

/** Keys with a known story, so the note can say more than "not listed". */
const KNOWN_STRAYS: Record<string, string> = {
  easyComms: 'written by DCS:OPT downloads before v1.19.173; DCS’s own key is easyCommunication',
  easyRadar: 'an option from older DCS versions; current DCS does not list it',
  spectatorExternalViews: 'not an option DCS lists as enforceable',
  helicopterSimplifiedFlightModel: 'not an option DCS lists as enforceable',
  iconsTheme: 'not an option DCS lists as enforceable',
};

function isTable(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function kindOf(v: unknown): 'bool' | 'number' | 'string' | 'table' | 'nothing' {
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'string') return 'string';
  if (isTable(v)) return 'table';
  return 'nothing';
}

const raw = (v: string | number) => (typeof v === 'string' ? `'${v}'` : String(v));

export interface OptionIssue { key: string; level: 'warn' | 'info'; text: string }

/**
 * Everything in the table DCS would not write itself.
 *  warn: a value of the wrong type or outside the allowed values.
 *  info: a key DCS does not list (it is ignored, not harmful).
 */
export function optionIssues(table: ForcedTable): OptionIssue[] {
  const out: OptionIssue[] = [];
  for (const [key, value] of Object.entries(table)) {
    const spec = OPTION_SPEC[key];
    if (!spec) {
      out.push({ key, level: 'info', text: KNOWN_STRAYS[key] ?? 'not an option DCS 2.9 lists as enforceable; DCS ignores it' });
      continue;
    }
    const got = kindOf(value);
    if (spec.kind === 'choice') {
      const choices = spec.choices ?? [];
      const want = typeof choices[0]?.value === 'string' ? 'string' : 'number';
      const list = choices.map((c) => raw(c.value)).join(', ');
      if (got !== want) {
        out.push({ key, level: 'warn', text: `is a ${got} here; DCS stores ${want === 'string' ? 'a name' : 'a number'} (${list})` });
      } else if (!choices.some((c) => c.value === value)) {
        out.push({ key, level: 'warn', text: `${raw(value as string | number)} is not one of DCS’s values for it (${list})` });
      }
    } else if (got !== spec.kind) {
      const want = { bool: 'true / false', number: 'a number', table: 'a table' }[spec.kind];
      out.push({ key, level: 'warn', text: `is a ${got} here; DCS stores ${want}` });
    }
  }
  return out;
}

/** True when the value is one DCS itself would store for this key. */
export function isCleanValue(key: string, value: unknown): boolean {
  return optionIssues({ [key]: value }).length === 0;
}

/** Two tables force the same thing: same keys, same values, same types. */
export function sameTable(a: ForcedTable, b: ForcedTable): boolean {
  return canon(a) === canon(b);
}

/** A value in words: "on", "Symbol only", "Realistic", 250. Values DCS would
 *  not store are shown as written, so a wrong type stays visible. */
export function showValue(key: string, value: unknown): string {
  if (value === undefined) return 'player’s choice';
  const spec = OPTION_SPEC[key];
  if (spec?.kind === 'bool' && typeof value === 'boolean') return value ? 'on' : 'off';
  if (spec?.kind === 'choice') {
    const c = spec.choices?.find((x) => x.value === value);
    if (c) return c.name;
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return `"${value}"`;
  if (isTable(value)) {
    const parts = Object.entries(value).map(([k, v]) => `${k}: ${isTable(v) ? '{…}' : showValue('', v)}`);
    return parts.length ? `{ ${parts.join(', ')} }` : '{ }';
  }
  return String(value);
}

export interface OptionChange { key: string; kind: 'added' | 'removed' | 'changed'; before?: unknown; after?: unknown }

/** What it takes to get from one table to another, by key. */
export function tableChanges(from: ForcedTable, to: ForcedTable): OptionChange[] {
  const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])].sort((a, b) => a.localeCompare(b));
  const out: OptionChange[] = [];
  for (const key of keys) {
    const had = key in from, has = key in to;
    if (had && !has) out.push({ key, kind: 'removed', before: from[key] });
    else if (!had && has) out.push({ key, kind: 'added', after: to[key] });
    else if (canon(from[key]) !== canon(to[key])) out.push({ key, kind: 'changed', before: from[key], after: to[key] });
  }
  return out;
}

/** The table with one option set, or left to the player (`undefined`).
 *  Keys that stay keep their place. */
export function setOption(table: ForcedTable, key: string, value: unknown): ForcedTable {
  if (value === undefined) {
    const next = { ...table };
    delete next[key];
    return next;
  }
  return { ...table, [key]: value };
}

/** The one quick repair an issue has, if any. Wrong values are not guessed
 *  at: those are set with the option's own control. */
export function quickFix(table: ForcedTable, key: string): { label: string; apply: () => ForcedTable } | null {
  if (OPTION_SPEC[key] || !(key in table)) return null;
  if (key === 'easyComms' && typeof table.easyComms === 'boolean' && !('easyCommunication' in table)) {
    return {
      label: 'Rename to easyCommunication',
      apply: () => {
        // Same place in the table, DCS's own key.
        const next: ForcedTable = {};
        for (const [k, v] of Object.entries(table)) next[k === 'easyComms' ? 'easyCommunication' : k] = v;
        return next;
      },
    };
  }
  return { label: 'Remove', apply: () => setOption(table, key, undefined) };
}

/** Every quick repair applied at once. */
export function fixAll(table: ForcedTable): ForcedTable {
  let next = table;
  for (const key of Object.keys(table)) {
    const fix = quickFix(next, key);
    if (fix) next = fix.apply();
  }
  return next;
}

// ── The staged edit ─────────────────────────────────────────────────────

function isExactEdit(e: AnyEdit): e is UnitEdit {
  return 'field' in e && !('type' in e) && e.field === 'forcedOptionsExact';
}

/** The table the download is set to force, or null when the mission's own
 *  table is being left alone. */
export function stagedForcedOptions(edits: AnyEdit[]): ForcedTable | null {
  for (let i = edits.length - 1; i >= 0; i--) {
    const e = edits[i];
    if (isExactEdit(e) && isTable(e.value)) return e.value as ForcedTable;
  }
  return null;
}

/** The edit list with the forced options set to `next`: at most one
 *  `forcedOptionsExact` edit, and none when `next` is what the mission
 *  already forces. */
export function withForcedOptions(edits: AnyEdit[], loaded: ForcedTable, next: ForcedTable): AnyEdit[] {
  const rest = edits.filter((e) => !isExactEdit(e));
  return sameTable(loaded, next) ? rest : [...rest, { field: 'forcedOptionsExact', value: next }];
}
