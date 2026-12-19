import { describe, it, expect } from 'vitest';
import { isParked, supportGroups } from './groups';
import { buildRadioLadder } from '../kneeboard/radioLadder';
import { runPackageCheck, type LaserUnit } from './packageCheck';
import { applyCommAssetsSop } from '../sop/autoSetup/comms';
import { applyRadioSop } from '../sop/autoSetup/radio';
import { buildReport } from '../sop/discrepancy';
import { isTankerGroup } from '../sop/tankerSpeeds';
import type { SOP } from '../sop/types';
import type { MissionGroup } from '../types/mission';

const grp = (groupId: number, groupName: string, task: string, ...types: string[]) => ({
  groupId, groupName, task, coalition: 'blue', category: 'plane', frequency: 349, modulation: 0, units: [],
  waypoints: types.map((waypoint_type, waypoint_number) => ({ waypoint_type, waypoint_number, lat: 37, lon: 35.4 })),
}) as unknown as MissionGroup;

// The same cases as TestParkedSupport in the backend's test_brief_facts.py.
describe('isParked', () => {
  it('is a group whose only waypoint is its parking spot', () => {
    expect(isParked(grp(1, 'a', '', 'TakeOffParking'))).toBe(true);
    expect(isParked(grp(1, 'a', '', 'TakeOffGround'))).toBe(true);
  });

  it('is never a player slot, which often has no route either', () => {
    const slot = { ...grp(1, 'Hoover-1', 'Refueling', 'TakeOffParking'), units: [{ skill: 'Client' }] };
    expect(isParked(slot as unknown as MissionGroup)).toBe(false);
  });

  it('is not a cold start with a route, one orbit point, or a runway start', () => {
    expect(isParked(grp(1, 'a', '', 'TakeOffParking', 'Turning Point'))).toBe(false);
    expect(isParked(grp(1, 'a', '', 'Turning Point'))).toBe(false);
    expect(isParked(grp(1, 'a', '', 'TakeOff'))).toBe(false);
    expect(isParked(grp(1, 'a', ''))).toBe(false);
  });
});

describe('parked support aircraft', () => {
  const groups = [
    grp(1, 'RAMP-KC-135-1', 'Refueling', 'TakeOffParking'),
    grp(2, 'RAMP-E-3A-1', 'AWACS', 'TakeOffParking'),
    grp(3, 'Texaco-1', 'Refueling', 'TakeOffParkingHot', 'Turning Point'),
    grp(4, 'Magic-1', 'AWACS', 'Turning Point'),
  ];

  it('are not offered as support', () => {
    expect(supportGroups(groups, 'refueling').map((g) => g.groupName)).toEqual(['Texaco-1']);
    expect(supportGroups(groups, 'awacs').map((g) => g.groupName)).toEqual(['Magic-1']);
  });

  it('get no row on the radio ladder the comms cards print', () => {
    const agencies = buildRadioLadder({ allGroups: groups, coalition: 'blue', airbases: [], sopComms: [] })
      .map((r) => r.agency);
    expect(agencies).toContain('Texaco-1');
    expect(agencies).toContain('Magic-1');
    expect(agencies.filter((a) => a.startsWith('RAMP'))).toEqual([]);
  });

  it('give Package Check nothing to report', () => {
    // Two parked aircraft and a tanker in the air, all on 349.000, and a parked
    // jet with a laser code that is not valid.
    const lasers: LaserUnit[] = [{ unitId: 9, name: 'r', groupName: 'RAMP-KC-135-1', coalition: 'blue', laserCode: 9999 }];
    expect(runPackageCheck(groups.slice(0, 3), lasers)).toEqual([]);
    // The two that do fly and share it are still reported.
    const found = runPackageCheck(groups, lasers);
    expect(found).toHaveLength(1);
    expect(found[0].detail).toBe('Texaco-1, Magic-1');
  });

  it('are not written into a jet\'s presets by auto-setup', () => {
    const jet = { ...grp(5, 'Bengal-1', 'CAP', 'TakeOffParking'), frequency: 228.5,
      units: [{ unitId: 50, name: 'Bengal-1-1', skill: 'Client', type: 'FA-18C_hornet' }] } as unknown as MissionGroup;
    const text = JSON.stringify(applyRadioSop([jet, ...groups], { name: 'x', comms: [], flights: [] } as unknown as SOP));
    expect(text).toContain('Texaco-1');
    expect(text).not.toContain('RAMP');
  });

  const sop = {
    name: 'x', comms: [], flights: [], tacans: [],
    tankers: [{ callsign: 'Texaco', frequency: 290.1, modulation: 'AM', tacanChannel: 40 }],
    supportAssets: [{ callsign: 'Sentry', role: 'AWACS', frequency: 262, modulation: 'AM' }],
    commPlan: { maps: [], nets: [
      { id: 'a', name: 'Tanker', kind: 'radio', frequency: 290.1, modulation: 'AM' },
      { id: 'b', name: 'AWACS', kind: 'radio', frequency: 262, modulation: 'AM' },
    ] },
  } as unknown as SOP;

  it('are not held to the SOP', () => {
    const rows = buildReport(groups, sop);
    expect(rows.some((r) => r.field.startsWith('Texaco-1'))).toBe(true);
    expect(rows.some((r) => r.field.includes('Magic-1'))).toBe(true);
    expect(rows.filter((r) => r.field.includes('RAMP'))).toEqual([]);
    expect(groups.map(isTankerGroup)).toEqual([false, false, true, false]);
  });

  it('do not take a comm-plan net from the aircraft that fly', () => {
    // One tanker net: the parked KC-135 comes first by name.
    const edits = applyCommAssetsSop(groups, sop).edits as { groupId?: number }[];
    expect(edits.map((e) => e.groupId).sort()).toEqual([3, 4]);
  });
});
