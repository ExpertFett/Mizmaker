import { describe, it, expect, beforeEach } from 'vitest';
import {
  OPTION_GROUPS, OPTION_SPEC, optionIssues, isCleanValue, quickFix, fixAll, sameTable, setOption, showValue,
  stagedForcedOptions, tableChanges, withForcedOptions,
} from './forcedOptions';
import {
  cleanTable, loadPresets, makePreset, parsePresetFile, presetFileText, savePresets, upsertPreset,
} from './forcedOptionPresets';
import type { UnitEdit, WaypointEdit } from '../types/mission';

// The suite runs in a node environment with no localStorage: give the preset
// store a Map-backed one (same as session/resume.test.ts).
const backing = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backing.get(k) ?? null,
  setItem: (k: string, v: string) => { backing.set(k, String(v)); },
  removeItem: (k: string) => { backing.delete(k); },
  clear: () => backing.clear(),
  get length() { return backing.size; },
  key: (i: number) => [...backing.keys()][i] ?? null,
};

const STANDARD = {
  Supercarrier: { deck_crew: true }, birds: 0, civTraffic: '', easyCommunication: false, externalViews: true,
  fuel: false, geffect: 'realistic', immortal: false, labels: 3, optionsView: 'optview_onlyallies',
  permitCrash: true, userMarks: true, weapons: false,
};

describe('the option list', () => {
  // The backend has the same list (services/forced_options.py SPEC). When DCS
  // adds an enforceable option, both change, and so does this.
  it('is the set DCS 2.9 can force, with the type of each', () => {
    const kinds = Object.fromEntries(Object.values(OPTION_SPEC).map((o) => [
      o.key, o.kind === 'choice' ? (o.choices ?? []).map((c) => c.value) : o.kind,
    ]));
    expect(kinds).toEqual({
      easyFlight: 'bool', radio: 'bool', permitCrash: 'bool', easyCommunication: 'bool', padlock: 'bool',
      fuel: 'bool', weapons: 'bool', immortal: 'bool', miniHUD: 'bool', cockpitVisualRM: 'bool',
      externalViews: 'bool', gWarmUp: 'bool', userMarks: 'bool', RBDAI: 'bool', cockpitStatusBarAllowed: 'bool',
      wakeTurbulence: 'bool', unrestrictedSATNAV: 'bool', accidental_failures: 'bool',
      birds: 'number',
      labels: [0, 1, 2, 3, 4],
      spottingDot: [0, 3, 1, 2],
      geffect: ['none', 'reduced', 'realistic'],
      civTraffic: ['', 'low', 'medium', 'high'],
      optionsView: ['optview_onlymap', 'optview_myaircraft', 'optview_allies', 'optview_onlyallies', 'optview_all', 'optview_extended'],
      optionsViewExtended: 'table',
      Supercarrier: 'table',
    });
  });

  it('lists every option once', () => {
    const keys = OPTION_GROUPS.flatMap((g) => g.options.map((o) => o.key));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('optionIssues', () => {
  it('finds nothing in a clean table', () => {
    expect(optionIssues(STANDARD)).toEqual([]);
  });

  it('flags wrong types, values outside the list, and keys DCS does not have', () => {
    const issues = Object.fromEntries(optionIssues({
      birds: true, geffect: 2, civTraffic: 'busy', padlock: 1, labels: 7, spottingDot: 'auto',
      easyComms: false, easyRadar: false, madeUp: 1,
    }).map((i) => [i.key, i]));
    expect(issues.birds).toMatchObject({ level: 'warn' });
    expect(issues.birds.text).toContain('a number');
    expect(issues.geffect.text).toContain("'realistic'");
    expect(issues.civTraffic.level).toBe('warn');
    expect(issues.padlock.text).toContain('true / false');
    expect(issues.labels.text).toContain('7');
    expect(issues.spottingDot.level).toBe('warn');
    expect(issues.easyComms).toMatchObject({ level: 'info' });
    expect(issues.easyComms.text).toContain('easyCommunication');
    expect(issues.easyRadar.level).toBe('info');
    expect(issues.madeUp.level).toBe('info');
  });

  it('isCleanValue tells a DCS value from one of the wrong type', () => {
    expect(isCleanValue('birds', 0)).toBe(true);
    expect(isCleanValue('birds', false)).toBe(false);
    expect(isCleanValue('civTraffic', '')).toBe(true);
    expect(isCleanValue('civTraffic', 0)).toBe(false);
  });
});

describe('comparing tables', () => {
  it('a type difference is a difference', () => {
    expect(sameTable({ birds: 0 }, { birds: false })).toBe(false);
    expect(sameTable({ a: 1, b: { c: true } }, { b: { c: true }, a: 1 })).toBe(true);
  });

  it('tableChanges lists what was added, removed and changed', () => {
    expect(tableChanges({ fuel: false, birds: true, easyRadar: false }, { fuel: false, birds: 0, labels: 3 })).toEqual([
      { key: 'birds', kind: 'changed', before: true, after: 0 },
      { key: 'easyRadar', kind: 'removed', before: false },
      { key: 'labels', kind: 'added', after: 3 },
    ]);
    expect(tableChanges(STANDARD, { ...STANDARD })).toEqual([]);
  });

  it('showValue speaks DCS’s names and keeps wrong types visible', () => {
    expect(showValue('fuel', false)).toBe('off');
    expect(showValue('labels', 3)).toBe('Symbol only');
    expect(showValue('geffect', 'realistic')).toBe('Realistic');
    expect(showValue('civTraffic', '')).toBe('Off');
    expect(showValue('birds', 250)).toBe('250');
    expect(showValue('birds', true)).toBe('true');
    expect(showValue('geffect', 2)).toBe('2');
    expect(showValue('Supercarrier', { deck_crew: true })).toBe('{ deck_crew: true }');
    expect(showValue('fuel', undefined)).toBe('player’s choice');
  });
});

describe('editing a table', () => {
  it('setOption sets one key, or leaves it to the player', () => {
    const t = { fuel: false, labels: 3 };
    expect(setOption(t, 'labels', 1)).toEqual({ fuel: false, labels: 1 });
    expect(Object.keys(setOption(t, 'fuel', true))).toEqual(['fuel', 'labels']);
    expect(setOption(t, 'fuel', undefined)).toEqual({ labels: 3 });
    expect(t).toEqual({ fuel: false, labels: 3 });
  });

  it('quickFix renames easyComms in place, removes other strays, and does not guess at values', () => {
    const t = { fuel: false, easyComms: true, easyRadar: false, birds: true };
    const rename = quickFix(t, 'easyComms');
    expect(rename?.label).toBe('Rename to easyCommunication');
    expect(Object.entries(rename!.apply())).toEqual([['fuel', false], ['easyCommunication', true], ['easyRadar', false], ['birds', true]]);
    expect(quickFix(t, 'easyRadar')?.apply()).toEqual({ fuel: false, easyComms: true, birds: true });
    expect(quickFix(t, 'birds')).toBeNull();
    // easyCommunication already there: the stray is just removed
    expect(quickFix({ easyComms: true, easyCommunication: false }, 'easyComms')?.label).toBe('Remove');
  });

  it('fixAll leaves only what needs a decision', () => {
    const fixed = fixAll({ fuel: false, easyComms: true, easyRadar: false, iconsTheme: 'nato', birds: true });
    expect(fixed).toEqual({ fuel: false, easyCommunication: true, birds: true });
    expect(optionIssues(fixed).map((i) => i.key)).toEqual(['birds']);
  });
});

describe('the staged edit', () => {
  const loaded = { fuel: false, birds: 0 };
  const other: (UnitEdit | WaypointEdit)[] = [
    { field: 'briefing', value: 'x' },
    { type: 'waypointMove', groupId: 1, wpIndex: 0, x: 1, y: 2 },
  ];

  it('nothing staged means the mission is left alone', () => {
    expect(stagedForcedOptions(other)).toBeNull();
  });

  it('a change stages exactly one edit and keeps the others', () => {
    const once = withForcedOptions(other, loaded, { fuel: true, birds: 0 });
    const twice = withForcedOptions(once, loaded, { fuel: true, birds: 5 });
    expect(twice.filter((e) => 'field' in e && e.field === 'forcedOptionsExact')).toHaveLength(1);
    expect(twice.slice(0, 2)).toEqual(other);
    expect(stagedForcedOptions(twice)).toEqual({ fuel: true, birds: 5 });
  });

  it('going back to the mission’s own table unstages it', () => {
    const once = withForcedOptions(other, loaded, { fuel: true, birds: 0 });
    expect(withForcedOptions(once, loaded, { birds: 0, fuel: false })).toEqual(other);
  });
});

describe('presets', () => {
  beforeEach(() => localStorage.clear());

  it('are kept and read back', () => {
    const list = upsertPreset([], makePreset('  Squadron   standard ', STANDARD));
    expect(savePresets(list)).toBe(true);
    const back = loadPresets();
    expect(back).toHaveLength(1);
    expect(back[0].name).toBe('Squadron standard');
    expect(sameTable(back[0].table, STANDARD)).toBe(true);
  });

  it('saving under an existing name replaces that preset', () => {
    const first = upsertPreset([], makePreset('Standard', { fuel: false }));
    const second = upsertPreset(first, makePreset('standard', { fuel: true }));
    expect(second).toHaveLength(1);
    expect(second[0].id).toBe(first[0].id);
    expect(second[0].table).toEqual({ fuel: true });
  });

  it('travel as a file', () => {
    const list = [makePreset('A', STANDARD), makePreset('B', { labels: 0 })];
    const back = parsePresetFile(presetFileText(list));
    expect(back.map((p) => p.name)).toEqual(['A', 'B']);
    expect(sameTable(back[0].table, STANDARD)).toBe(true);
    expect(back[0].id).not.toBe(list[0].id);
  });

  it('refuse files that are something else', () => {
    expect(() => parsePresetFile('not json')).toThrow('not JSON');
    expect(() => parsePresetFile('{"presets": []}')).toThrow('not a DCS:OPT');
    expect(() => parsePresetFile('{"dcsoptForcedOptionPresets": 1, "presets": [{"name": "", "table": {}}]}')).toThrow('No usable');
  });

  it('cleanTable accepts only what the backend can write', () => {
    expect(cleanTable(STANDARD)).toEqual(STANDARD);
    expect(cleanTable({ 'bad key': 1 })).toBeNull();
    expect(cleanTable({ a: null })).toBeNull();
    expect(cleanTable({ a: [1] })).toBeNull();
    expect(cleanTable({ a: Number.NaN })).toBeNull();
    expect(cleanTable([])).toBeNull();
    expect(cleanTable('x')).toBeNull();
  });

  it('a damaged store reads as no presets', () => {
    localStorage.setItem('dcsopt.forcedOptionPresets.v1', '{broken');
    expect(loadPresets()).toEqual([]);
  });
});
