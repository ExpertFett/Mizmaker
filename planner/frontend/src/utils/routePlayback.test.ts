import { describe, it, expect } from 'vitest';
import type { MissionGroup, ThreatRing, Waypoint } from '../types/mission';
import { buildTrack, positionAt, threatEntries, threatsCovering, timeRange, zulu } from './routePlayback';

function wp(n: number, lat: number, lon: number, eta: number | undefined, speed = 200): Waypoint {
  return {
    waypoint_number: n, waypoint_name: `WP${n}`, waypoint_type: 'Turning Point', waypoint_action: '',
    x: 0, y: 0, lat, lon, altitude_m: 1000 * n, altitude_type: 'BARO',
    speed_ms: speed, eta_seconds: eta ?? 0, eta_locked: false, speed_locked: false,
    cumulative_eta: eta,
  };
}

function group(wps: Waypoint[], over: Partial<MissionGroup> = {}): MissionGroup {
  return {
    groupId: 7, groupName: 'Viper 1', coalition: 'blue', country: 'USA', category: 'plane',
    task: 'CAP', frequency: 251, modulation: 0, units: [], waypoints: wps, ...over,
  };
}

const ring = (over: Partial<ThreatRing> = {}): ThreatRing => ({
  name: 'SA-6', type: 'Kub', x: 0, y: 0, lat: 42, lon: 43, range: 25000, coalition: 'red', ...over,
});

describe('buildTrack', () => {
  it('uses cumulative_eta when it is a real schedule', () => {
    const tr = buildTrack(group([wp(0, 42, 41, 120), wp(1, 42, 42, 720), wp(2, 42, 43, 1320)]))!;
    expect(tr.points.map((p) => p.t)).toEqual([120, 720, 1320]);
    expect([tr.start, tr.end]).toEqual([120, 1320]);
  });

  it('derives times from speed when ETAs go backwards', () => {
    const tr = buildTrack(group([wp(0, 42, 41, 500), wp(1, 42, 42, 100)]))!;
    expect(tr.start).toBe(500);
    // ~82.6 km at 200 m/s
    expect(tr.end - tr.start).toBeGreaterThan(400);
    expect(tr.end - tr.start).toBeLessThan(420);
  });

  it('skips groups that do not move', () => {
    expect(buildTrack(group([wp(0, 42, 41, 0)]))).toBeNull();
    expect(buildTrack(group([wp(0, 42, 41, 0, 0), wp(1, 42, 42, 0, 0)]))).toBeNull();
  });
});

describe('positionAt', () => {
  const tr = buildTrack(group([wp(0, 42, 41, 100), wp(1, 42, 42, 700), wp(2, 43, 42, 1300)]))!;

  it('sits at the first waypoint before the flight starts', () => {
    const p = positionAt(tr, 0);
    expect(p.state).toBe('pending');
    expect([p.lat, p.lon]).toEqual([42, 41]);
  });

  it('interpolates along the current leg', () => {
    const p = positionAt(tr, 400);
    expect(p.state).toBe('active');
    expect(p.lon).toBeCloseTo(41.5);
    expect(p.altM).toBeCloseTo(500);
    expect(p.heading).toBeGreaterThan(85);
    expect(p.heading).toBeLessThan(95);
    expect(positionAt(tr, 1000).nextIndex).toBe(2);
  });

  it('stops at the last waypoint when done', () => {
    const p = positionAt(tr, 5000);
    expect(p.state).toBe('done');
    expect([p.lat, p.lon]).toEqual([43, 42]);
  });
});

describe('threats', () => {
  it('only counts enemy weapon rings', () => {
    const th = [ring(), ring({ coalition: 'blue', name: 'own' }), ring({ role: 'ew', name: 'EWR' })];
    expect(threatsCovering(42, 43, 'blue', th).map((t) => t.name)).toEqual(['SA-6']);
    expect(threatsCovering(42, 43, 'red', th).map((t) => t.name)).toEqual(['own']);
  });

  it('reports entry and exit times along the route', () => {
    // 41 -> 45 E along 42 N at a steady 400 s per degree; the 25 km ring
    // around 43 E spans roughly 42.70..43.30 E.
    const tr = buildTrack(group([wp(0, 42, 41, 0), wp(1, 42, 45, 1600)]))!;
    const [e] = threatEntries(tr, [ring()], 5);
    expect(e.threat).toBe('SA-6');
    expect(e.enter).toBeGreaterThan(660);
    expect(e.enter).toBeLessThan(700);
    expect(e.exit).toBeGreaterThan(900);
    expect(e.exit).toBeLessThan(940);
  });

  it('closes an entry at the track end when the flight never leaves', () => {
    const tr = buildTrack(group([wp(0, 42, 41, 0), wp(1, 42, 43, 800)]))!;
    const [e] = threatEntries(tr, [ring()]);
    expect(e.exit).toBe(800);
  });
});

describe('helpers', () => {
  it('timeRange spans all tracks', () => {
    const a = buildTrack(group([wp(0, 42, 41, 60), wp(1, 42, 42, 600)]))!;
    const b = buildTrack(group([wp(0, 42, 41, 0), wp(1, 42, 42, 900)], { groupId: 8 }))!;
    expect(timeRange([a, b])).toEqual([0, 900]);
    expect(timeRange([])).toEqual([0, 0]);
  });

  it('zulu formats mission start + elapsed', () => {
    expect(zulu(77400, 0)).toBe('2130:00Z');
    expect(zulu(77400, 3725)).toBe('2232:05Z');
    expect(zulu(86000, 1000)).toBe('0010:00Z');           // wraps past midnight
  });
});
