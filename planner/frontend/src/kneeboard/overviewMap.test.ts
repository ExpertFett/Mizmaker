import { describe, it, expect } from 'vitest';
import type { MissionGroup, ThreatRing } from '../types/mission';
import { buildOverview, legDistanceNm, placeLabels, splitCallsign, unionOutline, type LabelRequest } from './overviewMap';

type Wp = [name: string, lat: number, lon: number, type?: string];

function group(groupName: string, wps: Wp[], over: Record<string, unknown> = {}): MissionGroup {
  return {
    groupName, coalition: 'blue', category: 'plane', units: [{ type: 'FA-18C_hornet', skill: 'Client' }],
    waypoints: wps.map(([waypoint_name, lat, lon, waypoint_type = 'Turning Point']) => ({ waypoint_name, lat, lon, waypoint_type })),
    ...over,
  } as unknown as MissionGroup;
}

const ai = { units: [{ type: 'KC-135', skill: 'High' }] };
const boat = group('Washington', [['', 34, 33]], { category: 'ship', units: [{ type: 'CVN_73', skill: 'High' }] });
const bases = [{ name: 'Incirlik', lat: 37, lon: 35.4 }, { name: 'H_med_07', lat: 34.5, lon: 35.05 }] as never[];
const deck: Wp = ['', 34.01, 33.01, 'TakeOffParking'];
const sam = (lat: number, lon: number, nm: number, over: Partial<ThreatRing> = {}): ThreatRing =>
  ({ name: 'S', type: 'SNR_75V', x: 0, y: 0, lat, lon, range: nm * 1852, coalition: 'red', ...over });

const named = (ov: ReturnType<typeof buildOverview>, name: string) => ov.nodes.find((n) => n.name === name);

describe('buildOverview', () => {
  it('draws player flights only, and says where each one goes', () => {
    const ov = buildOverview([
      boat,
      group('Bengal-2', [deck, ['GATE', 34.5, 35], ['FARM', 34.6, 38], ['GATE', 34.5, 35]]),
      group('Bengal-1', [deck, ['GATE', 34.5, 35], ['FARM', 34.6, 38], ['GATE', 34.5, 35]]),
      group('Winder-1', [deck, ['GATE', 34.5, 35], ['TANF', 33.6, 38.6], ['GATE', 34.5, 35]]),
      group('Arco-1', [['', 36, 33], ['', 36, 34]], ai),
      group('SY-PARK-1', [['', 35, 37, 'TakeOffParking']], { ...ai, coalition: 'red' }),
      group('Red player', [['', 35, 37], ['', 36, 37]], { coalition: 'red' }),
    ], [], bases);
    expect(ov.nodes.map((n) => [n.name, n.kind])).toEqual([
      ['Washington', 'base'], ['GATE', 'gate'], ['FARM', 'station'], ['TANF', 'station']]);
    expect(named(ov, 'FARM')!.flights).toEqual([{ family: 'Bengal', text: 'Bengal 1, 2' }]);
    expect(named(ov, 'TANF')!.flights).toEqual([{ family: 'Winder', text: 'Winder 1' }]);
  });

  it('draws a leg once, whoever flies it and whichever way', () => {
    const ov = buildOverview([
      group('Bengal-1', [['A', 34, 33], ['B', 34.5, 35], ['C', 35, 38]]),
      group('Winder-1', [['A', 34, 33], ['B', 34.5, 35], ['A', 34, 33]]),
    ], []);
    expect(ov.legs).toEqual([
      { a: 0, b: 1, families: ['Bengal', 'Winder'], oneWay: false },
      { a: 1, b: 2, families: ['Bengal'], oneWay: true }]);
  });

  it('sends a flight to its own point, not to the gate every flight passes', () => {
    const ov = buildOverview([
      group('Bengal-1', [['', 37, 35.4], ['NICKEL', 34.2, 36], ['BEAR CAP', 34.1, 34], ['', 34, 33]]),
      group('Bengal-2', [['', 37, 35.4], ['NICKEL', 34.2, 36], ['', 34, 33]]),
      group('Winder-1', [['', 37, 35.4], ['NICKEL', 34.2, 36], ['', 34, 33]]),
    ], [], bases);
    expect(named(ov, 'BEAR CAP')!.flights.map((f) => f.text)).toEqual(['Bengal 1']);
    expect(named(ov, 'NICKEL')!.flights.map((f) => f.text)).toEqual(['Bengal 2', 'Winder 1']);
  });

  it('looks for it inside the turn-round, not at a gate only that flight uses on the way out', () => {
    const ov = buildOverview([
      boat,
      group('Winder-1', [deck, ['ALSUS', 35, 34.7], ['IRON', 36.9, 36.5], ['AL BAB', 36.4, 37.5], ['IRON', 36.9, 36.5],
        ['INCIRLIK', 37, 35.4, 'Land']]),
      group('Camelot-1', [deck, ['IRON', 36.9, 36.5], ['AL BAB', 36.4, 37.5], ['IRON', 36.9, 36.5]]),
    ], [], bases);
    expect(named(ov, 'AL BAB')!.flights.map((f) => f.text)).toEqual(['Camelot 1', 'Winder 1']);
    expect(named(ov, 'ALSUS')!.kind).toBe('gate');
  });

  it('marks a field that is a target as a target', () => {
    const ov = buildOverview([boat, group('Bengal-1', [deck, ['INCIRLIK', 37.02, 35.42], ['GATE', 35, 34]])], [], bases);
    expect(named(ov, 'Incirlik')).toMatchObject({ kind: 'station', flights: [{ text: 'Bengal 1' }] });
  });

  it('counts flights with no route at the field they start from', () => {
    const ov = buildOverview([
      group('Hawg-1', [['', 37.01, 35.41, 'TakeOffParking']]),
      group('Hawg-2', [['', 37.0, 35.42, 'TakeOffParking']]),
    ], [], bases);
    expect(ov.nodes).toHaveLength(1);
    expect(ov.nodes[0]).toMatchObject({ name: 'Incirlik', kind: 'base', noRoute: 2, flights: [] });
  });

  it('does not take a last gate beside a helipad for a landing there', () => {
    const route = (last: Wp) => [boat, group('Bengal-1', [deck, ['FARM', 34.6, 38], last])];
    expect(named(buildOverview(route(['CARMEL', 34.5, 35]), [], bases), 'H_med_07')).toBeUndefined();
    expect(named(buildOverview(route(['', 34.5, 35, 'Land']), [], bases), 'H_med_07')!.kind).toBe('base');
    // A point with the field's name is the field, typed as a landing or not.
    const ov = buildOverview(route(['INCIRLIK', 37.02, 35.42]), [], bases);
    expect(ov.nodes.map((n) => n.name)).toEqual(['Washington', 'FARM', 'Incirlik']);
  });

  it('prints no name for a point the editor numbered', () => {
    const ov = buildOverview([group('Bengal-1', [['', 34, 33], ['WP2', 34.5, 35], ['3', 35, 38]])], []);
    expect(ov.nodes.map((n) => n.name)).toEqual(['', '', '']);
  });

  it('keeps the SAMs that reach a route and leaves the rest to the threat slide', () => {
    const route = [group('Bengal-1', [['A', 34, 33], ['B', 34, 38]])];
    const ov = buildOverview(route, [
      sam(34.4, 36, 24),                         // 24 nm off the line: on it
      sam(35.5, 36, 24),                         // 90 nm off
      sam(35.5, 36, 125, { type: 'RPC_5N62V' }), // same spot, long reach
      sam(34, 36, 1.5),                          // a gun
      sam(34, 36, 24, { coalition: 'blue' }),
      sam(34, 36, 150, { role: 'ew' }),
    ]);
    expect(ov.rings.map((r) => [r.lat, r.strategic])).toEqual([[34.4, false], [35.5, true]]);
    expect(ov.rings[0].label).toContain('SA-2');
  });
});

describe('splitCallsign', () => {
  it.each([['Victory-2', 'Victory', '2'], ['GST-HAWG-1', 'GST-HAWG', '1'], ['Pedro', 'Pedro', ''], ['Devil 9-1', 'Devil 9-1', '']])(
    '%s', (name, family, number) => expect(splitCallsign(name)).toEqual([family, number]));
});

describe('legDistanceNm', () => {
  it('measures to the leg, not to the line it lies on', () => {
    const [a, b] = [{ lat: 34, lon: 33 }, { lat: 34, lon: 34 }];
    expect(legDistanceNm({ lat: 34.5, lon: 33.5 }, a, b)).toBeCloseTo(30, 0);
    expect(legDistanceNm({ lat: 34, lon: 35 }, a, b)).toBeCloseTo(49.7, 0);
  });
});

describe('unionOutline', () => {
  it('drops what lies inside another circle', () => {
    const length = (cs: Parameters<typeof unionOutline>[0]) => unionOutline(cs, 720)
      .reduce((n, run) => n + run.slice(1).reduce((m, p, i) => m + Math.hypot(p[0] - run[i][0], p[1] - run[i][1]), 0), 0);
    const one = { x: 0, y: 0, r: 100 };
    const round = 2 * Math.PI * 100;
    expect(length([one])).toBeCloseTo(round, -1);
    expect(length([one, { x: 10, y: 0, r: 20 }])).toBeCloseTo(round, -1);
    expect(length([one, { ...one }])).toBeCloseTo(round, -1);          // two sites on one spot
    expect(length([one, { x: 100, y: 0, r: 100 }])).toBeCloseTo((round * 4) / 3, -2);
  });
});

describe('placeLabels', () => {
  const at = (x: number, y: number, over: Partial<LabelRequest> = {}): LabelRequest => ({ x, y, w: 60, h: 20, must: false, ...over });

  it('keeps labels off one another and inside the picture', () => {
    const boxes = placeLabels([at(395, 100), at(390, 110), at(385, 120)], [], [], 400, 300);
    for (const [i, a] of boxes.entries()) {
      expect(a!.x >= 4 && a!.x + a!.w <= 396).toBe(true);
      for (const b of boxes.slice(i + 1)) {
        expect(a!.x + a!.w <= b!.x || b!.x + b!.w <= a!.x || a!.y + a!.h <= b!.y || b!.y + b!.h <= a!.y).toBe(true);
      }
    }
  });

  it('leaves out a gate name with no room, but never a flight', () => {
    const full = [{ x: 0, y: 0, w: 400, h: 300 }];
    expect(placeLabels([at(200, 150), at(200, 150, { must: true })], [], [], 400, 300, full)[0]).toBeNull();
    expect(placeLabels([at(200, 150, { must: true })], [], [], 400, 300, full)[0]).not.toBeNull();
  });
});
