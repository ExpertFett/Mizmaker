import { describe, it, expect } from 'vitest';
import {
  TANKER_SPEED_CATEGORY, checkTankerSpeeds, columnsFor, isTankerGroup, parseSpeedTable, speedAt,
  speedTableText, tableAltitudes, tankerFlight, tankersChecked,
} from './tankerSpeeds';
import { makeEmptySop, type SOP, type SopTankerSpeeds } from './types';
import type { MissionGroup, Waypoint } from '../types/mission';
import { feetToMeters, knotsToMs } from '../utils/conversions';

// A few rows in the shape of a group's sheet: the third column is sparse.
const SHEET = [
  'ALT\tFast Boom\tBasket\tSlow Boom',
  '8000\t356\t309\t222',
  '17000\t411\t358\t',
  '18000\t418\t366\t',
  '19000\t424\t370\t',
  '20000\t432\t378\t268',
].join('\n');

const TABLE: SopTankerSpeeds = { columns: parseSpeedTable(SHEET).columns };
const [FAST, BASKET, SLOW] = TABLE.columns;

function sop(table: SopTankerSpeeds = TABLE): SOP {
  return { ...makeEmptySop('Test'), tankerSpeeds: table };
}

function wp(n: number, altFt: number, kt: number, task?: unknown): Waypoint {
  return {
    waypoint_number: n, waypoint_name: `WP${n}`, waypoint_type: 'Turning Point', waypoint_action: 'Turning Point',
    x: 0, y: 0, altitude_m: feetToMeters(altFt), altitude_type: 'BARO', speed_ms: knotsToMs(kt),
    eta_seconds: 0, eta_locked: false, speed_locked: true, task,
  };
}

const combo = (...tasks: unknown[]) => ({ id: 'ComboTask', params: { tasks } });
const orbit = (altFt: number, kt: number, extra: Record<string, unknown> = {}) => ({
  id: 'Orbit', enabled: true, params: { pattern: 'Race-Track', altitude: feetToMeters(altFt), speed: knotsToMs(kt) }, ...extra,
});

let nextId = 1;
function group(name: string, type: string, waypoints: Waypoint[], over: Partial<MissionGroup> = {}, skill = 'High'): MissionGroup {
  const groupId = nextId++;
  return {
    groupId, groupName: name, coalition: 'blue', country: 'USA', category: 'plane', task: 'Refueling',
    frequency: 0, modulation: 0, waypoints,
    units: [{
      unitId: groupId * 10, name: `${name}-1`, type, x: 0, y: 0, skill, category: 'plane',
      coalition: over.coalition ?? 'blue', country: 'USA', groupName: name, groupId,
    }],
    ...over,
  };
}

/** A basket tanker orbiting at an altitude and speed, waypoints agreeing. */
const texaco = (name: string, altFt: number, kt: number) =>
  group(name, 'KC135MPRS', [wp(0, altFt, kt), wp(1, altFt, kt, combo(orbit(altFt, kt)))]);

describe('parseSpeedTable', () => {
  it('reads a table copied from a sheet, empty cells and all', () => {
    const got = parseSpeedTable(SHEET);
    expect(got.problems).toEqual([]);
    expect(got.altitudes).toBe(5);
    expect(got.columns.map((c) => [c.name, c.method])).toEqual([
      ['Fast Boom', 'boom'], ['Basket', 'basket'], ['Slow Boom', 'boom'],
    ]);
    expect(got.columns[1].speeds).toEqual({ 8000: 309, 17000: 358, 18000: 366, 19000: 370, 20000: 378 });
    expect(got.columns[2].speeds).toEqual({ 8000: 222, 20000: 268 });
  });

  it('copes without a header, with flight levels, thousands marks and units', () => {
    const got = parseSpeedTable('FL180\t366 kt\n19,000 ft\t370\n20 000\t378');
    expect(got.problems).toEqual([]);
    expect(got.columns).toHaveLength(1);
    expect(got.columns[0].name).toBe('Speed 1');
    expect(got.columns[0].speeds).toEqual({ 18000: 366, 19000: 370, 20000: 378 });
  });

  it('reads comma and space separated text', () => {
    expect(parseSpeedTable('ALT,Basket,Fast Boom\n18000,366,418').columns.map((c) => [c.name, c.speeds[18000]]))
      .toEqual([['Basket', 366], ['Fast Boom', 418]]);
    const spaced = parseSpeedTable('ALT   Fast Boom   Basket\n18000 418 366\n19000 424 370');
    expect(spaced.columns.map((c) => c.name)).toEqual(['Fast Boom', 'Basket']);
    expect(spaced.columns[1].speeds).toEqual({ 18000: 366, 19000: 370 });
  });

  it('says what it could not read and keeps the rest', () => {
    const got = parseSpeedTable('ALT\tBasket\nhigh\t300\n18000\tfast\n19000\t370\n19000\t371');
    expect(got.columns[0].speeds).toEqual({ 19000: 371 });
    expect(got.problems).toHaveLength(3);
    expect(got.problems[0]).toContain('"high" is not an altitude');
    expect(got.problems[1]).toContain('"fast" is not a speed');
    expect(got.problems[2]).toContain('appears twice');
    expect(parseSpeedTable('  \n').problems).toEqual(['Nothing to read.']);
    expect(parseSpeedTable('ALT\tBasket\n18000\t').columns).toEqual([]);
  });

  it('goes back out as text it can read again', () => {
    const again = parseSpeedTable(speedTableText(TABLE));
    expect(again.columns.map((c) => [c.name, c.method, c.speeds])).toEqual(TABLE.columns.map((c) => [c.name, c.method, c.speeds]));
    expect(tableAltitudes(TABLE)).toEqual([8000, 17000, 18000, 19000, 20000]);
  });
});

describe('speedAt', () => {
  it('gives the row of an altitude, allowing for a mission stored in metres', () => {
    expect(speedAt(BASKET, 18000)).toEqual({ kt: 366 });
    expect(speedAt(BASKET, 16998)).toEqual({ kt: 358 });
  });

  it('works a figure out between two rows, and says so', () => {
    expect(speedAt(BASKET, 18500)).toEqual({ kt: 368, between: [18000, 19000] });
    expect(speedAt(SLOW, 14000)).toEqual({ kt: 245, between: [8000, 20000] });
  });

  it('has nothing outside the altitudes a column covers', () => {
    expect(speedAt(BASKET, 25000)).toBeNull();
    expect(speedAt(SLOW, 5000)).toBeNull();
  });
});

describe('columnsFor', () => {
  it('holds a boom tanker to the boom columns and a basket tanker to the basket ones', () => {
    expect(columnsFor('KC-135', TABLE)).toEqual([FAST, SLOW]);
    expect(columnsFor('KC135MPRS', TABLE)).toEqual([BASKET]);
    expect(columnsFor('S-3B Tanker', TABLE)).toEqual([BASKET]);
    expect(columnsFor('Some_Mod_Tanker', TABLE)).toHaveLength(3);
  });
});

describe('tankerFlight', () => {
  it('reads the Orbit task, not the waypoint it sits on', () => {
    const g = group('Texaco-3', 'KC135MPRS', [wp(0, 18000, 366), wp(1, 18000, 366, combo(orbit(18000, 270)))]);
    const f = tankerFlight(g)!;
    expect(f.source).toBe('orbit');
    expect(f.waypoint).toBe(1);
    expect(Math.round(f.speedKt)).toBe(270);
    expect(Math.round(f.altFt)).toBe(18000);
    expect(Math.round(f.waypointSpeedKt!)).toBe(366);
  });

  it('says nothing about the waypoint when it agrees with the task', () => {
    expect(tankerFlight(texaco('Texaco-1', 17000, 358))!.waypointSpeedKt).toBeUndefined();
  });

  it('finds an orbit in a task list keyed like a Lua table, and inside a start/stop condition', () => {
    const keyed = { id: 'ComboTask', params: { tasks: { 2: orbit(19000, 370), 1: { id: 'Tanker', params: {} } } } };
    expect(Math.round(tankerFlight(group('T', 'KC135MPRS', [wp(0, 19000, 300), wp(1, 19000, 300, keyed)]))!.speedKt)).toBe(370);
    const controlled = combo({ id: 'ControlledTask', enabled: true, params: { task: { id: 'Orbit', params: orbit(19000, 372).params }, stopCondition: { duration: 3600 } } });
    expect(Math.round(tankerFlight(group('T', 'KC135MPRS', [wp(0, 19000, 300), wp(1, 19000, 300, controlled)]))!.speedKt)).toBe(372);
  });

  it('reads a recovery tanker from its own task', () => {
    const task = combo({ id: 'RecoveryTanker', enabled: true, params: { groupId: 2, altitude: feetToMeters(6000), speed: knotsToMs(300) } });
    const f = tankerFlight(group('Arco 1', 'S-3B Tanker', [wp(0, 0, 270), wp(1, 12000, 370, task)]))!;
    expect([f.source, Math.round(f.altFt), Math.round(f.speedKt), Math.round(f.waypointSpeedKt!)]).toEqual(['recovery', 6000, 300, 370]);
  });

  it('falls back to the route: an orbit switched off, an orbit with no speed, no task at all', () => {
    const off = group('T', 'KC135MPRS', [wp(0, 0, 250), wp(1, 20000, 378, combo(orbit(20000, 270, { enabled: false })))]);
    expect([tankerFlight(off)!.source, Math.round(tankerFlight(off)!.speedKt)]).toEqual(['route', 378]);
    const bare = group('T', 'KC135MPRS', [wp(0, 0, 250), wp(1, 20000, 378, combo({ id: 'Orbit', params: { pattern: 'Circle' } }))]);
    expect([tankerFlight(bare)!.source, Math.round(tankerFlight(bare)!.speedKt), Math.round(tankerFlight(bare)!.altFt)]).toEqual(['orbit', 378, 20000]);
    expect(tankerFlight(group('T', 'KC135MPRS', [wp(0, 15000, 340)]))!.waypoint).toBe(0);
    expect(tankerFlight(group('T', 'KC135MPRS', []))).toBeNull();
  });
});

describe('isTankerGroup', () => {
  it('goes by the Refueling task or a Tanker enroute task, never a client aircraft', () => {
    expect(isTankerGroup(texaco('Texaco-1', 17000, 358))).toBe(true);
    const enroute = group('Shell', 'KC-135', [wp(0, 20000, 432, combo({ id: 'Tanker', params: {} }))], { task: 'Nothing' });
    expect(isTankerGroup(enroute)).toBe(true);
    expect(isTankerGroup(group('Cargo', 'KC130', [wp(0, 10000, 250)], { task: 'Transport' }))).toBe(false);
    expect(isTankerGroup(group('Enfield 1', 'FA-18C_hornet', [wp(0, 0, 0)], { task: 'Refueling' }, 'Client'))).toBe(false);
  });
});

describe('checkTankerSpeeds', () => {
  it('says nothing about a tanker on the table, within the editor’s rounding', () => {
    expect(checkTankerSpeeds([texaco('Texaco-1', 16998, 357.6), texaco('Texaco-2', 19000, 369.6)], sop())).toEqual([]);
  });

  it('reports a tanker whose orbit is off, and why the waypoint did not help', () => {
    const g = group('Texaco-3', 'KC135MPRS', [wp(0, 18000, 366), wp(1, 18000, 366, combo(orbit(18000, 270)))]);
    const rows = checkTankerSpeeds([g], sop());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      category: TANKER_SPEED_CATEGORY,
      field: 'Texaco-3 (KC-135M) at 18,000 ft',
      missionValue: '270 kt',
      sopValue: '366 kt (Basket)',
      severity: 'yellow',
    });
    expect(rows[0].reason).toContain('Orbit task on waypoint 1');
    expect(rows[0].reason).toContain('The waypoint itself says 366 kt');
  });

  it('lets a boom tanker match either boom column, and lists both when it matches neither', () => {
    const shell = (kt: number) => group('Shell 1', 'KC-135', [wp(0, 20000, kt), wp(1, 20000, kt, combo(orbit(20000, kt)))]);
    expect(checkTankerSpeeds([shell(432)], sop())).toEqual([]);
    expect(checkTankerSpeeds([shell(268)], sop())).toEqual([]);
    const rows = checkTankerSpeeds([shell(300)], sop());
    expect(rows[0].sopValue).toBe('268 kt (Slow Boom) or 432 kt (Fast Boom)');
    expect(rows[0].field).toBe('Shell 1 (KC-135) at 20,000 ft');
  });

  it('works a speed out between rows and says which', () => {
    const rows = checkTankerSpeeds([texaco('Texaco-4', 18500, 366)], sop());
    expect(rows).toEqual([]); // 368 wanted, 366 flown: inside the tolerance
    const off = checkTankerSpeeds([texaco('Texaco-4', 18500, 350)], sop());
    expect(off[0].sopValue).toBe('368 kt (Basket)');
    expect(off[0].reason).toContain('worked out from the 18,000 ft and 19,000 ft rows');
  });

  it('notes a tanker above or below the table instead of guessing', () => {
    const rows = checkTankerSpeeds([texaco('Texaco-5', 25000, 411)], sop());
    expect(rows[0]).toMatchObject({ severity: 'gray', missionValue: '411 kt', sopValue: 'no speed for this altitude' });
    expect(rows[0].reason).toContain('The table covers 8,000 ft to 20,000 ft');
  });

  it('reads a tanker without an orbit from its route', () => {
    const rows = checkTankerSpeeds([group('Texaco-6', 'KC135MPRS', [wp(0, 19000, 300), wp(1, 19000, 300)])], sop());
    expect(rows[0].reason).toBe('No orbit task: speed of waypoint 1.');
  });

  it('leaves alone the types the SOP exempts, the other side’s tankers, and a mission with no table', () => {
    const arco = group('Arco 3', 'KC130', [wp(0, 18000, 300), wp(1, 18000, 300, combo(orbit(18000, 300)))]);
    expect(checkTankerSpeeds([arco], sop())).toHaveLength(1);
    expect(checkTankerSpeeds([arco], sop({ ...TABLE, exemptTypes: ['kc130'] }))).toEqual([]);

    const client = group('Enfield 1', 'FA-18C_hornet', [wp(0, 0, 0)], { task: 'CAP' }, 'Client');
    const red = group('Red tanker', 'IL-78M', [wp(0, 18000, 250), wp(1, 18000, 250, combo(orbit(18000, 250)))], { coalition: 'red' });
    expect(checkTankerSpeeds([client, red], sop())).toEqual([]);
    expect(checkTankerSpeeds([red], sop())).toHaveLength(1); // nobody flies: every side is checked

    expect(checkTankerSpeeds([arco], makeEmptySop('No table'))).toEqual([]);
    expect(checkTankerSpeeds([arco], sop({ columns: [] }))).toEqual([]);
    expect(checkTankerSpeeds([arco], sop({ columns: [FAST] }))).toEqual([]); // no basket column to hold it to
  });

  it('orders the rows by tanker name and counts the tankers it looked at', () => {
    const groups = [texaco('Texaco-10', 18000, 300), texaco('Texaco-2', 18000, 300), texaco('Texaco-1', 17000, 358)];
    expect(checkTankerSpeeds(groups, sop()).map((r) => r.field.split(' ')[0])).toEqual(['Texaco-2', 'Texaco-10']);
    expect(tankersChecked(groups, sop())).toBe(3);
    expect(tankersChecked(groups, sop({ ...TABLE, exemptTypes: ['KC135MPRS'] }))).toBe(0);
    expect(tankersChecked(groups, makeEmptySop('No table'))).toBe(0);
  });
});
