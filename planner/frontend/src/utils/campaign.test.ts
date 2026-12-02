import { describe, it, expect } from 'vitest';
import { bumpVersion, changeIsEmpty, planEdits, uniqueNames, type CampaignChange } from './campaign';
import { makePreset } from './forcedOptionPresets';
import type { UploadResponse } from '../types/mission';

const NONE: CampaignChange = { preset: null, sop: null, find: '', replace: '', useRegex: false, stripModules: false, bump: true };

function upload(forced: Record<string, unknown>): UploadResponse {
  return { sessionId: 's', filename: 'm.miz', groups: [], clientUnits: [], forcedOptionsRaw: forced } as unknown as UploadResponse;
}

describe('bumpVersion', () => {
  it('raises the last number of the version', () => {
    expect(bumpVersion('SandCastle_CAUC-1_Arrival_v1.14.miz')).toEqual({ name: 'SandCastle_CAUC-1_Arrival_v1.15.miz', bumped: true });
    expect(bumpVersion('M2_v1.9.miz').name).toBe('M2_v1.10.miz');
    expect(bumpVersion('Mission v2.miz').name).toBe('Mission v3.miz');
    expect(bumpVersion('Op-V3.2.9 final.miz').name).toBe('Op-V3.2.10 final.miz');
    expect(bumpVersion('Thing (v1.04).miz').name).toBe('Thing (v1.05).miz');
  });

  it('uses the last version when a name has two', () => {
    expect(bumpVersion('Template_v2.04_Mission_v1.3.miz').name).toBe('Template_v2.04_Mission_v1.4.miz');
  });

  it('leaves a name without a version alone', () => {
    expect(bumpVersion('simple.miz')).toEqual({ name: 'simple.miz', bumped: false });
    // not versions: part of a word, or a bare number
    expect(bumpVersion('nav1.miz').bumped).toBe(false);
    expect(bumpVersion('Cav2Brigade.miz').bumped).toBe(false);
    expect(bumpVersion('Mission 3.miz').bumped).toBe(false);
  });
});

describe('uniqueNames', () => {
  it('numbers later duplicates before the extension', () => {
    expect(uniqueNames(['a.miz', 'b.miz', 'A.miz', 'a.miz'])).toEqual(['a.miz', 'b.miz', 'A (2).miz', 'a (3).miz']);
  });
});

describe('planEdits', () => {
  const preset = makePreset('Standard', { fuel: false, labels: 3 });

  it('an empty change plans nothing', () => {
    expect(changeIsEmpty(NONE)).toBe(true);
    expect(planEdits(NONE, upload({}))).toEqual({ edits: [], notes: [] });
  });

  it('a preset becomes one exact forced-options edit, counted', () => {
    const { edits, notes } = planEdits({ ...NONE, preset }, upload({ fuel: true, easyRadar: false }));
    expect(edits).toEqual([{ field: 'forcedOptionsExact', value: { fuel: false, labels: 3 } }]);
    expect(notes).toEqual(['Forced options: 3 set to “Standard”']);
  });

  it('a mission that already matches the preset gets no edit', () => {
    const { edits, notes } = planEdits({ ...NONE, preset }, upload({ labels: 3, fuel: false }));
    expect(edits).toEqual([]);
    expect(notes[0]).toContain('already match');
  });

  it('find and replace carries the pattern flag the backend reads', () => {
    const { edits } = planEdits({ ...NONE, find: 'Enfield', replace: 'Colt', useRegex: true }, upload({}));
    expect(edits).toEqual([{ field: 'findReplace', value: { find: 'Enfield', replace: 'Colt', useRegex: true } }]);
  });

  it('strip modules is its own edit, after the others', () => {
    const { edits } = planEdits({ ...NONE, preset, stripModules: true }, upload({}));
    expect(edits.map((e) => e.field)).toEqual(['forcedOptionsExact', 'stripRequiredModules']);
  });

  it('an SOP with nothing to apply says so and plans nothing', () => {
    const sop = { id: 's', name: 'Wing', updatedAt: 0, flights: [], comms: [], tacans: [] };
    const { edits, notes } = planEdits({ ...NONE, sop }, upload({}));
    expect(edits).toEqual([]);
    expect(notes).toEqual(['SOP “Wing”: nothing to apply']);
  });
});
