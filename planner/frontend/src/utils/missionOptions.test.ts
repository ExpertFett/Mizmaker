import { describe, it, expect } from 'vitest';
import { changedMissionOptionKeys } from './missionOptions';
import type { MissionOptions } from '../types/mission';

// As the server sends it. Strings it has no number for (civTraffic "",
// an optionsView it does not know) arrive as they are in the mission,
// which the MissionOptions field types do not allow for: hence the cast.
const loaded = {
  fuel: false, birds: false, labels: 3, civTraffic: '',
  optionsView: 'optview_onlyallies', Supercarrier: { deck_crew: true, speakers_enabled: true },
} as unknown as MissionOptions;

describe('changedMissionOptionKeys', () => {
  it('is empty for an untouched mission, so no forcedOptions edit is sent', () => {
    expect(changedMissionOptionKeys(loaded, loaded)).toEqual([]);
    expect(changedMissionOptionKeys(loaded, { ...loaded })).toEqual([]);
    expect(changedMissionOptionKeys({}, {})).toEqual([]);
  });

  it('does not care about key order, at any depth', () => {
    const reordered = {
      Supercarrier: { speakers_enabled: true, deck_crew: true },
      optionsView: 'optview_onlyallies', civTraffic: '', labels: 3, birds: false, fuel: false,
    } as unknown as MissionOptions;
    expect(changedMissionOptionKeys(loaded, reordered)).toEqual([]);
  });

  it('names a changed value', () => {
    expect(changedMissionOptionKeys(loaded, { ...loaded, labels: 1 })).toEqual(['labels']);
  });

  it('names a newly forced option and one that is no longer forced', () => {
    const { fuel: _fuel, ...rest } = loaded;
    expect(changedMissionOptionKeys(loaded, { ...rest, padlock: false })).toEqual(['fuel', 'padlock']);
  });

  it('sees a change inside a nested table', () => {
    const next = { ...loaded, Supercarrier: { deck_crew: false, speakers_enabled: true } };
    expect(changedMissionOptionKeys(loaded, next)).toEqual(['Supercarrier']);
  });

  it('tells false from 0 and from a missing key', () => {
    expect(changedMissionOptionKeys({ birds: false }, { birds: 0 } as unknown as MissionOptions)).toEqual(['birds']);
    expect(changedMissionOptionKeys({ birds: false }, {})).toEqual(['birds']);
  });
});
