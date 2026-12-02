import { describe, it, expect } from 'vitest';
import { checkForcedOptions, checkRadioPresets, reportText, stagedRadioPresets } from './complianceChecks';
import type { ClientUnit, MissionGroup, RadioPresetChannel } from '../types/mission';
import type { SOP } from './types';

const HORNET = 'FA-18C_hornet';

function sop(): SOP {
  return {
    id: 's', name: 'Wing SOP', updatedAt: 0, flights: [], comms: [], tacans: [],
    commPlan: {
      nets: [
        { id: 'twr', name: 'Tower', kind: 'radio', frequency: 228.5, modulation: 'AM' },
        { id: 'tex', name: 'Texaco', kind: 'radio', frequency: 332.1, modulation: 'AM' },
        { id: 'fm', name: 'JTAC', kind: 'radio', frequency: 40.5, modulation: 'FM' },
        { id: 'mids', name: 'MIDS A', kind: 'midsA', midsChannel: 3 },
      ],
      maps: [
        { aircraft: HORNET, radio: 1, buttons: { 1: 'twr', 11: 'tex', 12: 'mids' } },
        { aircraft: HORNET, radio: 2, buttons: { 5: 'fm' } },
      ],
    },
  };
}

function ch(n: number, mhz: number, modulation = 0): RadioPresetChannel {
  return { ch: n, freq_mhz: mhz, modulation, name: '' };
}

function unit(groupName: string, r1: RadioPresetChannel[], r2: RadioPresetChannel[], type = HORNET): ClientUnit {
  return {
    unitId: 1, name: `${groupName}-1`, type, groupName, coalition: 'blue',
    voiceCallsignLabel: '', voiceCallsignNumber: '', stnL16: '', donors: [], teamMembers: [], hasDatalinks: false,
    pylons: [], laserCode: null, fuel: 0, flare: 0, chaff: 0, gun: 0,
    radioPresets: [{ radio: 1, channels: r1 }, { radio: 2, channels: r2 }],
  };
}

const GOOD_R1 = [ch(1, 228.5), ch(11, 332.1)];
const GOOD_R2 = [ch(5, 40.5, 1)];

describe('checkRadioPresets', () => {
  it('says nothing when every planned button is right', () => {
    expect(checkRadioPresets([unit('Enfield 1', GOOD_R1, GOOD_R2)], sop())).toEqual([]);
  });

  it('says nothing without a comm plan, or for an airframe the plan does not map', () => {
    expect(checkRadioPresets([unit('Enfield 1', [], [])], { ...sop(), commPlan: undefined })).toEqual([]);
    expect(checkRadioPresets([unit('Dodge 1', [ch(1, 300)], [], 'F-14B')], sop())).toEqual([]);
  });

  it('reports a wrong button once, with the flights that share it', () => {
    const bad = [ch(1, 305), ch(11, 332.1)];
    const rows = checkRadioPresets([
      unit('Enfield 1', bad, GOOD_R2), unit('Enfield 1', bad, GOOD_R2), unit('Enfield 2', bad, GOOD_R2),
      unit('Colt 1', GOOD_R1, GOOD_R2),
    ], sop());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      category: 'Radio presets', field: `${HORNET} · Radio 1 · button 1 (Tower)`,
      missionValue: '305.000 AM', sopValue: '228.500 AM', severity: 'red',
    });
    expect(rows[0].reason).toBe('2 flights: Enfield 1, Enfield 2');
  });

  it('flags a missing button, a wrong modulation, and a radio with no presets', () => {
    const rows = checkRadioPresets([
      unit('Enfield 1', [ch(1, 228.5)], [ch(5, 40.5, 0)]),
      unit('Colt 1', GOOD_R1, []),
    ], sop());
    expect(rows.map((r) => [r.field, r.missionValue, r.sopValue])).toEqual([
      [`${HORNET} · Radio 1 · button 11 (Texaco)`, 'not set', '332.100 AM'],
      [`${HORNET} · Radio 2`, 'no presets set', '1 button in the comm plan'],
      [`${HORNET} · Radio 2 · button 5 (JTAC)`, '40.500 AM', '40.500 FM'],
    ]);
  });

  it('ignores buttons the plan does not define and MIDS nets', () => {
    const rows = checkRadioPresets([unit('Enfield 1', [...GOOD_R1, ch(2, 999), ch(12, 123)], GOOD_R2)], sop());
    expect(rows).toEqual([]);
  });

  it('a staged preset edit counts as the mission', () => {
    const groups = [{ groupId: 7, groupName: 'Enfield 1' }] as MissionGroup[];
    const staged = stagedRadioPresets([
      { groupId: 7, field: 'radioPresets', value: { radio: 1, channels: GOOD_R1 } },
      { field: 'briefing', value: 'x' },
      { type: 'waypointMove', groupId: 7, wpIndex: 0, x: 0, y: 0 },
    ], groups);
    const u = unit('Enfield 1', [ch(1, 305)], GOOD_R2);
    expect(checkRadioPresets([u], sop())).toHaveLength(2);
    expect(checkRadioPresets([u], sop(), staged)).toEqual([]);
  });
});

describe('checkForcedOptions', () => {
  it('lists each departure from the standard in DCS’s words', () => {
    const rows = checkForcedOptions(
      { labels: 0, fuel: false, easyRadar: false },
      'Squadron standard',
      { labels: 3, fuel: false, geffect: 'realistic' },
    );
    expect(rows.map((r) => [r.field, r.missionValue, r.sopValue, r.severity])).toEqual([
      ['easyRadar', 'false', 'player’s choice', 'yellow'],
      ['G-effect (geffect)', 'player’s choice', 'Realistic', 'yellow'],
      ['Labels (labels)', 'No labels', 'Symbol only', 'yellow'],
    ]);
    expect(rows[0].category).toBe('Forced options (standard: Squadron standard)');
  });

  it('is empty when the mission forces exactly the standard', () => {
    expect(checkForcedOptions({ fuel: false, birds: 0 }, 'S', { birds: 0, fuel: false })).toEqual([]);
  });
});

describe('reportText', () => {
  it('writes the report in screen order', () => {
    const text = reportText([
      { category: 'Radio presets', field: 'Radio 1 · button 1', missionValue: '305.000 AM', sopValue: '228.500 AM', severity: 'red', reason: '2 flights: A, B' },
      { category: 'Radio presets', field: 'Radio 1 · button 2', missionValue: 'not set', sopValue: '250.000 AM', severity: 'red' },
      { category: 'Forced options (standard: S)', field: 'Labels (labels)', missionValue: 'No labels', sopValue: 'Symbol only', severity: 'yellow' },
    ], 'M2.miz', 'Wing SOP');
    expect(text.split('\n')).toEqual([
      '**SOP check: M2.miz against Wing SOP**',
      '2 issues, 1 warning, 0 info',
      '',
      '**Radio presets**',
      '- [ISSUE] Radio 1 · button 1: mission has 305.000 AM, should be 228.500 AM (2 flights: A, B)',
      '- [ISSUE] Radio 1 · button 2: mission has not set, should be 250.000 AM',
      '',
      '**Forced options (standard: S)**',
      '- [WARN] Labels (labels): mission has No labels, should be Symbol only',
    ]);
  });

  it('says so when there is nothing to report', () => {
    expect(reportText([], 'M2.miz', 'Wing SOP')).toBe('**SOP check: M2.miz against Wing SOP**\nNo discrepancies.');
  });
});
