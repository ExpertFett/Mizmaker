import { describe, it, expect } from 'vitest';
import {
  airframeName, missionLine, fmtAlt, fmtClock, fmtWpAlt, classifyRoute, routeGeometry,
  buildRouteRows, buildCommsGroups, storesSummary, summariseWeather, bullseyeCall,
  flightFuel, crewCallsign, routeKindFor, routeCourseRef,
  type FlightFuel,
} from './leanData';
import { declination, toMagnetic, type MagModel } from '../../utils/magvar';
import {
  routePlan, steerPageCount, flightPagePlan, ROUTE_ROWS_PER_PAGE, STEER_ROWS_PER_COL,
} from './leanLayout';
import { tankerUsable, shortTypeOf, cannotRefuel, usesLaserCode } from '../supportTypes';
import { buildRadioLadder } from '../radioLadder';
import { computeJokerBingo } from '../fuelModel';

/* ---------------------------------------------------------------- fixtures */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wp = (n: number, lat: number, lon: number, o: any = {}) => ({
  waypoint_number: n, waypoint_name: '', waypoint_type: '', waypoint_action: '',
  lat, lon, x: 0, y: 0, altitude_m: 0, altitude_type: 'BARO' as const,
  speed_ms: 200, speed_locked: true, eta_seconds: 0, eta_locked: false, task: null,
  ...o,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const grp = (o: any) => ({
  groupId: 1, groupName: 'X', coalition: 'blue', category: 'plane', task: '',
  frequency: 0, modulation: 0, units: [], waypoints: [], ...o,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any;

const BALAD = {
  name: 'Balad Airbase', coalition: 'neutral', x: 0, y: 0, lat: 33.94, lon: 44.36, id: 7,
  atc_radio: { uhf_mhz: 250.55, vhf_high_mhz: 119.8 },
  runways: [{ name: '12-30', ends: ['12', '30'], headings: [120, 300] }],
};
/** The bare ICAO record the theatre data carries beside the real field. */
const BALAD_STUB = { name: 'Balad (ORBD)', coalition: 'neutral', x: 0, y: 0, lat: 33.933, lon: 44.357 };
const MOSUL = {
  name: 'Mosul International Airport', coalition: 'neutral', x: 0, y: 0, lat: 36.31, lon: 43.15, id: 9,
  atc_radio: { uhf_mhz: 250.65 },
  runways: [{ name: '15-33', ends: ['15', '33'], headings: [150, 330] }],
};

const HAWG = grp({
  groupId: 864, groupName: 'Hawg 1', task: 'CAS', frequency: 251.0,
  units: [{ unitId: 1, type: 'A-10C_2' }],
  waypoints: [wp(0, 33.933, 44.357), wp(1, 33.76, 42.35), wp(2, 36.31, 43.15)],
});
const SHELL = grp({
  groupId: 2, groupName: 'TKR Shell 1', task: 'Refueling', frequency: 333.1,
  units: [{ unitId: 20, type: 'KC-135' }],
  waypoints: [wp(0, 33, 44), wp(1, 33, 43, { altitude_m: 5486.4, speed_ms: 160 })],
});
const ARCO = grp({
  groupId: 3, groupName: 'TKR Arco 1', task: 'Refueling', frequency: 331.1,
  units: [{ unitId: 30, type: 'KC130' }],
  waypoints: [wp(0, 33, 44), wp(1, 33, 43, { altitude_m: 4876.8, speed_ms: 150 })],
});
const AWACS = grp({
  groupId: 4, groupName: 'AWX Closeout 1', task: 'AWACS', frequency: 377.8,
  units: [{ unitId: 40, type: 'E-3A' }],
  waypoints: [wp(0, 33, 44), wp(1, 34, 44, { altitude_m: 10668 })],
});

const commsInput = {
  group: HAWG,
  // Arco first on purpose: the usable tanker must still lead.
  allGroups: [HAWG, ARCO, SHELL, AWACS],
  coalition: 'blue',
  airbases: [BALAD_STUB, BALAD, MOSUL],
};

const FUEL: FlightFuel = { startLbs: 10000, grossLbs: 38000, joker: 5000, bingo: 4000, hasFuel: true, modelled: true };

/** The dipole terms of IGRF for 2015: enough of a field to have a variation. */
const DIPOLE: MagModel = { year: 2015, nmax: 1, g: [-29442, -1501], h: [0, 4797] };

/* ------------------------------------------------------------------ text */

describe('lean text helpers', () => {
  it('names the jet the way a pilot does', () => {
    expect(airframeName('FA-18C_hornet')).toBe('F/A-18C');
    expect(airframeName('A-10C_2')).toBe('A-10C II');
    expect(airframeName('F-16C_50')).toBe('F-16C');
    // Unknown modules fall back to the id with the underscores taken out.
    expect(airframeName('Some_New_Jet')).toBe('Some New Jet');
  });

  it('writes the mission line', () => {
    expect(missionLine({ theater: 'Syria', date: '2006-05-10', start_time: 6 * 3600 } as never))
      .toBe('Syria · 10 MAY 2006 · 0600Z');
  });

  it('rounds away metre-conversion noise and switches to flight levels', () => {
    expect(fmtAlt(6998)).toBe('7,000');
    expect(fmtAlt(17999)).toBe('FL180');
    expect(fmtAlt(25000)).toBe('FL250');
    expect(fmtAlt(0)).toBe('SFC');
  });

  it('keeps a field elevation exact but tidies a planned altitude', () => {
    expect(fmtWpAlt(wp(0, 0, 0, { altitude_m: 72 }))).toBe('236');
    expect(fmtWpAlt(wp(1, 0, 0, { altitude_m: 4267 }))).toBe('14,000');
    expect(fmtWpAlt(wp(1, 0, 0, { altitude_m: 152.4, altitude_type: 'RADIO' }))).toBe('500 AGL');
  });

  it('shows minutes and seconds under an hour, hours and minutes above', () => {
    expect(fmtClock(291)).toBe('4:51');
    expect(fmtClock(3893)).toBe('1+04');
    expect(fmtClock(0)).toBe('—');
  });
});

/* ------------------------------------------------------------- refuelling */

describe('tankerUsable', () => {
  it('matches a boom receiver to boom tankers only', () => {
    expect(tankerUsable('A-10C_2', 'KC-135')).toBe(true);
    expect(tankerUsable('A-10C_2', 'KC135MPRS')).toBe(false);
    expect(tankerUsable('A-10C_2', 'KC130')).toBe(false);
  });

  it('matches a probe receiver to drogue tankers only', () => {
    expect(tankerUsable('FA-18C_hornet', 'KC135MPRS')).toBe(true);
    expect(tankerUsable('FA-18C_hornet', 'S-3B Tanker')).toBe(true);
    expect(tankerUsable('FA-18C_hornet', 'KC-135')).toBe(false);
  });

  it('says "do not know" rather than "no" for a type it has no data on', () => {
    expect(tankerUsable('UH-1H', 'KC-135')).toBeNull();
    expect(tankerUsable('FA-18C_hornet', 'Mystery Tanker')).toBeNull();
  });

  it('shortens support type ids', () => {
    expect(shortTypeOf('KC135MPRS')).toBe('KC-135M');
    expect(shortTypeOf('S-3B Tanker')).toBe('S-3B');
  });
});

/* ------------------------------------------------------------------ comms */

describe('buildCommsGroups', () => {
  const groups = buildCommsGroups(commsInput);
  const rows = groups.flatMap((g) => g.rows.map((r) => ({ ...r, use: g.use })));

  it('prints ground and tower once, with VHF as a note', () => {
    const tower = rows.filter((r) => r.use === 'TOWER');
    expect(tower).toHaveLength(1);
    expect(tower[0].callsign).toBe('Balad AB');
    expect(tower[0].freq).toBe('250.550');
    expect(tower[0].note).toBe('VHF 119.800');
    expect(rows.some((r) => r.use === 'GROUND')).toBe(false);
  });

  it('finds the tower even when a bare stub record sits nearer the ramp', () => {
    const ladder = buildRadioLadder({ ...commsInput, sopComms: [] });
    expect(ladder.find((r) => r.phase === 'TOWER')?.agency).toBe('Balad Airbase Tower');
  });

  it('drops the role prefix a group name carries and adds type, altitude and speed', () => {
    const shell = rows.find((r) => r.callsign === 'Shell 1')!;
    expect(shell.use).toBe('TANKER');
    expect(shell.note).toBe('KC-135 · FL180 · 311');
    const awacs = rows.find((r) => r.use === 'AWACS')!;
    expect(awacs.callsign).toBe('Closeout 1');
    expect(awacs.note).toBe('E-3A · FL350');
  });

  it('dims a tanker the jet cannot use and lists usable ones first', () => {
    const tankers = groups.find((g) => g.use === 'TANKER')!.rows;
    expect(tankers.map((r) => r.callsign)).toEqual(['Shell 1', 'Arco 1']);
    expect(tankers[0].dim).toBe(false);
    expect(tankers[1].dim).toBe(true);
    expect(tankers[1].note).toBe('KC-130 · drogue only');
  });

  it('prints the recovery field for a route, short-named', () => {
    const rec = rows.find((r) => r.use === 'RECOVERY');
    expect(rec?.callsign).toBe('Mosul Intl');
  });

  it('does not invent a recovery field from the last point of a steerpoint list', () => {
    const list = buildCommsGroups({ ...commsInput, steerpointList: true }).flatMap((g) => g.rows.map(() => g.use));
    expect(list).not.toContain('RECOVERY');
  });

  it('folds a lone TACAN into the notes instead of giving it a column', () => {
    const withTcn = buildCommsGroups({
      ...commsInput,
      allGroups: [HAWG, { ...SHELL, tacan: { channel: 61, band: 'Y', callsign: 'SH1' } }],
    }).flatMap((g) => g.rows);
    expect(withTcn.every((r) => r.tcn === '')).toBe(true);
    expect(withTcn.find((r) => r.callsign === 'Shell 1')?.note).toContain('TCN 61Y');
  });

  it('says Guard once', () => {
    const guard = rows.find((r) => r.use === 'GUARD')!;
    expect(guard.callsign).toBe('Guard');
    expect(guard.freq).toBe('243.000');
  });

  it('leaves the tanker block off for an aircraft that cannot refuel in the air', () => {
    const huey = grp({
      groupName: 'Dustoff-1', category: 'helicopter', frequency: 305,
      units: [{ unitId: 9, type: 'UH-1H' }], waypoints: [wp(0, 33.933, 44.357)],
    });
    const hercules = grp({ ...huey, groupName: 'Raider-1', category: 'plane', units: [{ unitId: 8, type: 'C-130J-30' }] });
    for (const g of [huey, hercules]) {
      const uses = buildCommsGroups({ ...commsInput, group: g, allGroups: [g, ARCO, SHELL, AWACS] }).map((c) => c.use);
      expect(uses).not.toContain('TANKER');
      expect(uses).toContain('AWACS');
    }
  });
});

/* ------------------------------------------------- airframes that are not jets */

describe('airframes the fuel model has no figures for', () => {
  const huey = grp({ groupName: 'Dustoff-1', category: 'helicopter', units: [{ unitId: 9, type: 'UH-1H' }] });
  const hornet = grp({ groupName: 'Bengal-1', units: [{ unitId: 1, type: 'FA-18C_hornet' }] });
  // Loadout fuel is kilograms in the .miz: 631 kg is the Huey's 1,391 lb.
  const hueyFuel = flightFuel(huey, { fuel: 631 } as never, undefined, {});
  const hornetFuel = flightFuel(hornet, { fuel: 4900 } as never, undefined, {});

  it('keeps joker and bingo below what the aircraft took off with', () => {
    expect(hueyFuel.startLbs).toBe(1391);
    expect(hueyFuel.bingo).toBe(278);
    expect(hueyFuel.joker).toBe(487);
    expect(hueyFuel.joker).toBeLessThan(hueyFuel.startLbs);
  });

  it('prints no gross weight it would have to make up', () => {
    expect(hueyFuel.grossLbs).toBeNull();
    expect(hueyFuel.modelled).toBe(false);
  });

  it('leaves a jet it knows exactly as it was', () => {
    expect(hornetFuel).toMatchObject({ startLbs: 10803, grossLbs: 38443, joker: 5000, bingo: 4000, modelled: true });
  });

  it('applies the fast-jet floor whenever takeoff fuel is above it', () => {
    expect(computeJokerBingo(6000)).toMatchObject({ bingo: 4000, joker: 5000, bingoFloored: true });
    expect(computeJokerBingo(43413)).toMatchObject({ bingo: 8683, joker: 15195 });
    // No fuel on record: unchanged, so an empty card still shows the SOP numbers.
    expect(computeJokerBingo(0)).toMatchObject({ bingo: 4000, joker: 5000 });
  });

  it('honours a bingo the flight lead typed, even on a small tank', () => {
    expect(computeJokerBingo(1391, { bingo: 400 })).toMatchObject({ bingo: 400, joker: 539 });
  });

  it('judges the route on its shape alone, not on a generic jet burn', () => {
    const outAndBack = [wp(0, 37, 35.4), wp(1, 36, 35.2), wp(2, 37, 35.4)];
    expect(routeKindFor({ ...huey, waypoints: outAndBack }, { fuel: 631 } as never, undefined, {})).toBe('route');
  });

  it('names an aircraft that has no voice callsign', () => {
    expect(crewCallsign({ name: 'Victory-1-1', voiceCallsignLabel: '', voiceCallsignNumber: '' })).toBe('Victory 1-1');
    expect(crewCallsign({ name: 'Dustoff-1-1', voiceCallsignLabel: '', voiceCallsignNumber: '' })).toBe('Dustoff 1-1');
    expect(crewCallsign({ name: 'Pilot #001', voiceCallsignLabel: '', voiceCallsignNumber: '' })).toBe('Pilot #001');
  });

  it('keeps the voice callsign where the jet has one', () => {
    expect(crewCallsign({ name: 'Bengal-1-1', voiceCallsignLabel: 'BL', voiceCallsignNumber: '11' })).toBe('BL 11');
  });

  it('knows which aircraft cannot tank and which have no use for a laser code', () => {
    expect(cannotRefuel('UH-1H', 'helicopter')).toBe(true);
    expect(cannotRefuel('C-130J-30', 'plane')).toBe(true);
    expect(cannotRefuel('AH-64D_BLK_II', 'helicopter')).toBe(true);
    expect(cannotRefuel('FA-18C_hornet', 'plane')).toBe(false);
    expect(cannotRefuel('F-14B', 'plane')).toBe(false);
    // Unknown is "don't know", not "cannot".
    expect(cannotRefuel('SomeModJet', 'plane')).toBe(false);

    expect(usesLaserCode('UH-1H')).toBe(false);
    expect(usesLaserCode('C-130J-30')).toBe(false);
    expect(usesLaserCode('FA-18C_hornet')).toBe(true);
    expect(usesLaserCode('F-14B')).toBe(true);
    expect(usesLaserCode('AH-64D_BLK_II')).toBe(true);
  });
});

/* ------------------------------------------------------------------ route */

describe('classifyRoute', () => {
  const outAndBack = [wp(0, 37, 35.4), wp(1, 36, 35.2), wp(2, 35, 35.5), wp(3, 36, 35), wp(4, 37, 35.4)];
  // Thirty-odd reference points scattered over a theatre, in no flyable order.
  const scattered = Array.from({ length: 30 }, (_, i) =>
    wp(i, 31 + ((i * 7) % 6), 39 + ((i * 11) % 7)));

  it('has nothing to print for a flight with one waypoint', () => {
    expect(classifyRoute([wp(0, 37, 35)], 10000, 0)).toBe('none');
  });

  it('calls a normal sortie a route', () => {
    expect(classifyRoute(outAndBack, 10000, 6000)).toBe('route');
  });

  it('calls a theatre-wide scatter of points a list', () => {
    expect(routeGeometry(scattered).pathNm / routeGeometry(scattered).spanNm).toBeGreaterThan(3);
    expect(classifyRoute(scattered, 11000, 50000)).toBe('list');
  });

  it('keeps a long tanker-supported route a route', () => {
    // Burns twice what the jet carries, but flies out and back in a line.
    const long = [wp(0, 30, 40), wp(1, 33, 40), wp(2, 36, 40), wp(3, 33, 40.2), wp(4, 30, 40)];
    expect(classifyRoute(long, 10000, 20000)).toBe('route');
  });

  it('lets the flight lead overrule it either way', () => {
    expect(classifyRoute(scattered, 11000, 50000, 'route')).toBe('route');
    expect(classifyRoute(outAndBack, 10000, 6000, 'list')).toBe('list');
  });

  it('falls back to geometry when no fuel is on record', () => {
    expect(classifyRoute(scattered, 0, 0)).toBe('list');
    expect(classifyRoute(outAndBack, 0, 0)).toBe('route');
  });
});

describe('buildRouteRows', () => {
  const wps = [
    wp(0, 37, 35.4, { altitude_m: 72 }),
    wp(1, 36, 35.2, { waypoint_name: 'GATE', leg_bearing_deg: 189.4, leg_distance_nm: 60.7, cumulative_eta: 540, altitude_m: 7620 }),
    wp(2, 37, 35.4, { waypoint_name: 'HOME', leg_bearing_deg: 9.4, leg_distance_nm: 60.7, cumulative_eta: 1100, altitude_m: 72 }),
  ];
  const legs = [9000, 4800, 3900].map((remaining, i) => ({
    wp: i, name: '', altFt: 0, spdKts: 0, dist: 0, ete: 0, burn: 0, remaining, flowRate: 0,
  }));
  const rows = buildRouteRows(wps, legs, new Map([[0, 1400], [1, 1300]]), FUEL);

  it('leaves the leg columns blank on the first row', () => {
    expect(rows[0]).toMatchObject({ name: 'START', crs: '—', nm: '—', leg: '—', elapsed: '0:00', msa: '—', alt: '236' });
  });

  it('gives course, distance, time and MSA for each leg', () => {
    expect(rows[1]).toMatchObject({ name: 'GATE', crs: '189', nm: '60.7', leg: '9:00', elapsed: '9:00', msa: '1,400', alt: 'FL250' });
    expect(rows[2]).toMatchObject({ crs: '009', leg: '9:20', elapsed: '18:20', msa: '1,300' });
  });

  it('stays true, and says TC, when the mission has no variation model', () => {
    expect(routeCourseRef(wps, null)).toEqual({ label: 'TC', variationDeg: null });
    expect(routeCourseRef(wps, undefined).label).toBe('TC');
    expect(buildRouteRows(wps, legs, null, FUEL, null)[1].crs).toBe('189');
  });

  it('prints magnetic courses when the mission has a variation model', () => {
    const ref = routeCourseRef(wps, DIPOLE);
    expect(ref.label).toBe('MC');
    expect(ref.variationDeg).toBeCloseTo(declination(DIPOLE, 37, 35.4), 6);
    expect(Math.abs(ref.variationDeg!)).toBeGreaterThan(1);

    const mag = buildRouteRows(wps, legs, null, FUEL, DIPOLE);
    // Each leg takes the variation where it begins: leg 1 leaves WP0, leg 2 leaves WP1.
    const expect1 = Math.round(toMagnetic(189.4, DIPOLE, 37, 35.4)) % 360;
    const expect2 = Math.round(toMagnetic(9.4, DIPOLE, 36, 35.2)) % 360;
    expect(mag[1].crs).toBe(String(expect1).padStart(3, '0'));
    expect(mag[2].crs).toBe(String(expect2).padStart(3, '0'));
    expect(mag[1].crs).not.toBe('189');
    // East variation is subtracted: the magnetic course is the smaller number.
    expect(Math.sign(189.4 - toMagnetic(189.4, DIPOLE, 37, 35.4))).toBe(Math.sign(ref.variationDeg!));
    // Nothing else on the row moves.
    expect(mag[1]).toMatchObject({ nm: '60.7', leg: '9:00', alt: 'FL250' });
  });

  it('falls back to true when the model does not evaluate', () => {
    const broken = { year: 2015, nmax: 1, g: [NaN, NaN], h: [NaN, NaN] };
    expect(routeCourseRef(wps, broken).label).toBe('TC');
    expect(buildRouteRows(wps, legs, null, FUEL, broken)[1].crs).toBe('189');
  });

  it('flags fuel below joker and below bingo', () => {
    expect(rows.map((r) => r.fuelState)).toEqual(['ok', 'joker', 'bingo']);
    expect(rows[1].fuel).toBe('4,800');
  });

  it('prints no fuel for a flight with none on record', () => {
    const none = buildRouteRows(wps, legs, null, { ...FUEL, hasFuel: false });
    expect(none.every((r) => r.fuel === '—' && r.fuelState === 'none')).toBe(true);
    expect(none[1].msa).toBe('—');
  });
});

/* ------------------------------------------------------------ small blocks */

describe('storesSummary', () => {
  it('counts each store once and leaves out empty pylons and zero expendables', () => {
    const s = storesSummary({
      chaff: 60, flare: 0, gun: 100,
      pylons: [{ name: 'AIM-120C', shortName: 'AIM-120C' }, { name: 'AIM-120C', shortName: 'AIM-120C' }, { name: '', shortName: '' }],
    } as never);
    expect(s.weapons).toEqual(['2× AIM-120C']);
    expect(s.expendables).toEqual(['Chaff 60', 'Gun 100%']);
  });

  it('has nothing to say for a flight with no loadout', () => {
    expect(storesSummary(undefined)).toEqual({ weapons: [], expendables: [] });
  });

  it('does not count a bare station as a store', () => {
    const s = storesSummary({
      chaff: 0, flare: 0, gun: 0,
      pylons: [{ name: '<CLEAN>', shortName: '<CLEAN>' }, { name: '<CLEAN>', shortName: '' }, { name: 'FPU-8A Fuel Tank', shortName: 'FPU-8A' }],
    } as never);
    expect(s.weapons).toEqual(['1× FPU-8A']);
  });
});

describe('summariseWeather', () => {
  const wx = {
    wind: { atGround: { speed: 4.1, dir: 280 }, at2000: { speed: 0, dir: 0 }, at8000: { speed: 14, dir: 270 } },
    temperature_c: 22, qnh_mmhg: 760, qnh_inhg: 29.92, qnh_hpa: 1013,
    clouds_base_m: 2500, clouds_density: 0, clouds_thickness: 200, clouds_precipitation: 0, clouds_preset: '',
    visibility_m: 80000, fog_enabled: false, fog_visibility: 0, fog_thickness: 0,
    dust_enabled: false, dust_density: 0, turbulence: 0, halo_preset: '',
  };

  it('reports wind as the direction it blows from', () => {
    const s = summariseWeather(wx as never);
    expect(s.surfaceWind).toBe('100° / 08');
    expect(s.winds[1][1]).toBe('Calm');
    expect(s.qnhInHg).toBe('29.92');
    expect(s.category).toBe('VFR');
    expect(s.hazards).toEqual([]);
  });

  it('lists only the hazards that are present', () => {
    const s = summariseWeather({ ...wx, fog_enabled: true, fog_visibility: 800, visibility_m: 800, turbulence: 30 } as never);
    expect(s.hazards).toEqual(['Fog, vis 800 m', 'Turbulence light to moderate']);
    expect(s.category).toBe('LIFR');
  });
});

describe('bullseyeCall', () => {
  it('gives true bearing and range, zero-padded', () => {
    expect(bullseyeCall({ lat: 35, lon: 36.4 }, 36, 36.4)).toBe('000/60');
    expect(bullseyeCall({ lat: 35, lon: 36.4 }, 34, 36.4)).toBe('180/60');
  });
});

/* ----------------------------------------------------------------- layout */

describe('lean page plans', () => {
  it('puts a short route and its map on one page', () => {
    const p = routePlan(9);
    expect(p).toMatchObject({ pages: 1, combined: true });
    expect(p.mapH).toBeGreaterThanOrEqual(220);
  });

  it('gives a long route table pages and then a map page', () => {
    const p = routePlan(35);
    expect(p.combined).toBe(false);
    expect(p.tablePages).toBe(Math.ceil(35 / ROUTE_ROWS_PER_PAGE));
    expect(p.pages).toBe(p.tablePages + 1);
  });

  it('fits 35 steerpoints on one page in MGRS, and needs more in lat/lon', () => {
    expect(steerPageCount(35, 'mgrs')).toBe(1);
    expect(steerPageCount(35, 'latlon')).toBe(Math.ceil(35 / STEER_ROWS_PER_COL));
  });

  it('keeps comms on the flight page until it no longer fits', () => {
    const base = {
      units: 4, hasFuel: true, hasFlightData: false, hasHomeBlock: true,
      hasStores: true, weaponLines: 0, notesMax: 212,
    };
    expect(flightPagePlan({ ...base, commsRows: 12 })).toBe('combined');
    expect(flightPagePlan({ ...base, commsRows: 24 })).toBe('split');
    // Notes take room too.
    expect(flightPagePlan({ ...base, commsRows: 14, notes: 'x\n'.repeat(12) })).toBe('split');
  });
});
