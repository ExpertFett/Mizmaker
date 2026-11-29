import { describe, it, expect } from 'vitest';
import type { MissionGroup, Waypoint } from '../types/mission';
import {
  checkLaser, checkMidair, checkRadio, checkTacan, checkTankers, isValidLaserCode,
} from './packageCheck';

let nextId = 1;

function wp(n: number, lat: number, lon: number, eta: number, altM = 6000, name = `WP${n}`): Waypoint {
  return {
    waypoint_number: n, waypoint_name: name, waypoint_type: 'Turning Point', waypoint_action: '',
    x: 0, y: 0, lat, lon, altitude_m: altM, altitude_type: 'BARO', speed_ms: 200,
    eta_seconds: eta, eta_locked: false, speed_locked: false, cumulative_eta: eta,
  };
}

/** player = has a Client unit; task drives tanker/AWACS role detection. */
function group(name: string, over: Partial<MissionGroup> = {}, player = true): MissionGroup {
  const id = nextId++;
  return {
    groupId: id, groupName: name, coalition: 'blue', country: 'USA', category: 'plane',
    task: 'CAS', frequency: 0, modulation: 0,
    units: [{ unitId: id * 10, name: `${name}-1`, type: 'FA-18C_hornet', x: 0, y: 0,
      skill: player ? 'Client' : 'High', category: 'plane', coalition: 'blue', country: 'USA' } as never],
    waypoints: [], ...over,
  };
}

describe('radio', () => {
  it('flags key nets sharing a frequency, ignoring AI flights', () => {
    const f = checkRadio([
      group('Viper 1', { frequency: 251 }), group('Hawg 1', { frequency: 251 }),
      group('Texaco', { frequency: 251, task: 'Refueling' }, false),
      group('AI CAP', { frequency: 251 }, false),
      group('Enfield', { frequency: 252 }),
      group('Red flight', { frequency: 251, coalition: 'red' }),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0].title).toContain('251.000 AM');
    expect(f[0].severity).toBe('error');           // a tanker is on it
    expect(f[0].detail).toBe('Viper 1, Hawg 1, Texaco');
  });

  it('player-only sharing is a warning; one callsign sharing is fine', () => {
    const f = checkRadio([
      group('Hawg 1', { frequency: 250.55 }), group('Hawg 2', { frequency: 250.55 }),
      group('Venom 1', { frequency: 250.55 }),
      group('Bengal 1', { frequency: 228.5 }), group('Bengal 2', { frequency: 228.5 }),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warn');
    expect(f[0].detail).toContain('package common');
  });
});

describe('tacan', () => {
  it('flags duplicate TACAN channel+band and ICLS channel', () => {
    const f = checkTacan([
      group('Texaco', { tacan: { channel: 51, band: 'Y', callsign: 'TEX' } }, false),
      group('Arco', { tacan: { channel: 51, band: 'Y', callsign: 'ARC' } }, false),
      group('Shell', { tacan: { channel: 51, band: 'X', callsign: 'SHL' } }, false),
      group('CVN-71', { category: 'ship', icls: { channel: 11 } }, false),
      group('CVN-73', { category: 'ship', icls: { channel: 11 } }, false),
    ]);
    expect(f.map((x) => x.title)).toEqual([
      'TACAN 51Y is used by 2 beacons',
      'ICLS channel 11 is used by 2 carriers',
    ]);
  });
});

describe('laser', () => {
  it('validates codes', () => {
    expect(isValidLaserCode(1688)).toBe(true);
    expect(isValidLaserCode(1111)).toBe(true);
    expect(isValidLaserCode(1788)).toBe(true);
    expect(isValidLaserCode(1789)).toBe(false);
    expect(isValidLaserCode(1811)).toBe(false);
    expect(isValidLaserCode(1601)).toBe(false);
    expect(isValidLaserCode(2688)).toBe(false);
  });

  it('warns on a code shared by different flights, not within one flight', () => {
    const u = (id: number, groupName: string, laserCode: number | null) =>
      ({ unitId: id, name: `${groupName}-${id}`, groupName, coalition: 'blue', laserCode });
    const f = checkLaser([
      u(1, 'Hawg 1', 1688), u(2, 'Hawg 1', 1688), u(3, 'Viper 1', 1688),
      u(4, 'Enfield', 1511), u(5, 'Enfield', 1511), u(6, 'Uzi', 1999), u(7, 'Colt', null),
    ]);
    expect(f.find((x) => x.severity === 'warn')?.title).toBe('Laser code 1688 is shared by 2 flights');
    expect(f.find((x) => x.severity === 'error')?.title).toContain('1999');
    expect(f).toHaveLength(2);
  });
});

describe('tankers', () => {
  const tanker = (name: string, eta0: number) => group(name, {
    task: 'Refueling',
    waypoints: [wp(0, 33, 43, eta0, 7000), wp(1, 33.2, 43.5, eta0 + 600, 7000)],
  }, false);
  const receiver = (name: string, aarEta: number) => group(name, {
    waypoints: [wp(0, 32.5, 43, aarEta - 900), wp(1, 33.2, 43.5, aarEta, 7000, 'AAR'), wp(2, 33, 44, aarEta + 900)],
  });

  it('warns when no tanker is airborne at the AAR point', () => {
    const f = checkTankers([tanker('Texaco', 3000), receiver('Viper 1', 1200)]);
    expect(f).toHaveLength(1);
    expect(f[0].title).toBe('Viper 1: no tanker on station at AAR');
    expect(f[0].time).toBe(1200);
  });

  it('counts a tanker holding at its last point as on station', () => {
    expect(checkTankers([tanker('Texaco', 0), receiver('Viper 1', 3000)])).toEqual([]);
  });

  it('warns when more than two flights tank inside 15 minutes', () => {
    const f = checkTankers([
      tanker('Texaco', 0), receiver('A', 1200), receiver('B', 1500), receiver('C', 1800),
      receiver('D', 4000),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0].title).toBe('Texaco: 3 flights within 15 min');
    expect(f[0].detail).toContain('A, B, C');
  });
});

describe('midair', () => {
  // Two flights crossing at 33N 44E at T+600, away from either end.
  const ns = (name: string, altM: number, t0 = 0) => group(name, {
    waypoints: [wp(0, 32, 44, t0, altM), wp(1, 34, 44, t0 + 1200, altM)],
  });
  const ew = (name: string, altM: number, t0 = 0) => group(name, {
    waypoints: [wp(0, 33, 43, t0, altM), wp(1, 33, 45, t0 + 1200, altM)],
  });

  it('flags two flights crossing at the same time and level', () => {
    const f = checkMidair([ns('Viper 1', 6000), ew('Hawg 1', 6100)]);
    expect(f).toHaveLength(1);
    expect(f[0].title).toContain('Viper 1 and Hawg 1');
    expect(f[0].time).toBeGreaterThan(540);
    expect(f[0].time).toBeLessThan(620);
  });

  it('is clear with 2,000 ft of separation or ten minutes apart', () => {
    expect(checkMidair([ns('Viper 1', 6000), ew('Hawg 1', 6610)])).toEqual([]);
    expect(checkMidair([ns('Viper 1', 6000), ew('Hawg 1', 6000, 600)])).toEqual([]);
  });

  it('ignores a formation flown as separate groups on one route', () => {
    expect(checkMidair([ns('Hawg 1', 6000), ns('Hawg 2', 6000, 60)])).toEqual([]);
  });

  it('ignores the departure/arrival area and other coalitions', () => {
    const a = group('A', { waypoints: [wp(0, 33, 43, 0, 6000), wp(1, 33, 45, 1200, 6000)] });
    const b = group('B', { waypoints: [wp(0, 33, 43.01, 0, 6000), wp(1, 34, 43, 1200, 6000)] });
    expect(checkMidair([a, b])).toEqual([]);
    expect(checkMidair([ns('Viper 1', 6000), { ...ew('Red 1', 6000), coalition: 'red' }])).toEqual([]);
  });
});
