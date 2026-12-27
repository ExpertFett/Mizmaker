import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ClientUnit, MissionGroup, MissionOverviewData } from '../../types/mission';
import { DEFAULT_OPTIONS, resolveOptions, type KneeboardOptions } from '../options';
import { buildCommsGroups } from '../lean/leanData';
import { buildLeanFlightDeck, type LeanDeckCtx } from '../lean/leanDeck';
import { forEachInjectedCard, type InjectedCardsEnv } from '../injectedCards';
import {
  printName, hullOf, shipLabel, missionName, ddm, fmtHm, secondSeat, radioNames, radioTagsFor, spacedMgrs,
  presetTables, dialRows, tankerRows, recoveryOf, launchOf, distToRouteNm, navaidRows,
} from './printData';
import { dataCardPlan, commCardPlan, notesLines } from './printLayout';
import { DataCard } from './DataCard';
import { CommCard } from './CommCard';

/* ---------------------------------------------------------------- fixtures */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wp = (n: number, lat: number, lon: number, o: any = {}) => ({
  waypoint_number: n, waypoint_name: '', waypoint_type: 'Turning Point', waypoint_action: '',
  lat, lon, x: 0, y: 0, altitude_m: 0, altitude_type: 'BARO' as const,
  speed_ms: 200, speed_locked: true, eta_seconds: 0, eta_locked: false, task: null,
  ...o,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const grp = (o: any): MissionGroup => ({
  groupId: 1, groupName: 'X', coalition: 'blue', country: 'USA', category: 'plane', task: '',
  frequency: 0, modulation: 0, units: [], waypoints: [], ...o,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any;

const FIELD = {
  name: 'Northfield', coalition: 'blue', x: 0, y: 0, lat: 37.0, lon: 35.4, id: 16,
  atc_radio: { uhf_mhz: 360.1, vhf_high_mhz: 122.1 },
  runways: [{ name: '05-23', ends: ['05', '23'], headings: [50, 230] }],
};

const SHIP = grp({
  groupId: 50, groupName: 'Lincoln-1', category: 'ship', task: '',
  tacan: { channel: 72, band: 'X', callsign: 'ABE' }, icls: { channel: 9 },
  units: [{ unitId: 500, type: 'CVN_72', frequency: 127.5 }],
  waypoints: [wp(0, 35.5, 32.5)],
});

/** A Tomcat four-ship off the boat, recovering ashore. */
const CAT = grp({
  groupId: 3, groupName: 'Hawk-1', task: 'CAP', frequency: 124.0,
  units: [1, 2, 3, 4].map((i) => ({ unitId: 10 + i, type: 'F-14B' })),
  waypoints: [
    wp(0, 35.5, 32.5, { waypoint_type: 'TakeOffParking', link_unit: 500 }),
    wp(1, 34.6, 36.4, { waypoint_name: 'ALPHA', altitude_m: 6706, leg_distance_nm: 198.7, cumulative_eta: 1590 }),
    wp(2, 34.575, 38.2, { waypoint_name: 'BRAVO', altitude_m: 6096, leg_distance_nm: 89, cumulative_eta: 2352 }),
    wp(3, 37.0, 35.4, { waypoint_name: 'NORTHFIELD', waypoint_type: 'Land', airdrome_id: 16, leg_distance_nm: 198.7, cumulative_eta: 3942 }),
  ],
});

const TEXACO = grp({
  groupId: 7, groupName: 'Texaco-1', task: 'Refueling', frequency: 332.1,
  tacan: { channel: 118, band: 'Y', callsign: 'TX1' },
  units: [{ unitId: 70, type: 'KC135MPRS' }],
  waypoints: [wp(0, 34.7, 33.9), wp(1, 34.62, 36.0, { altitude_m: 5182, speed_ms: 184 }), wp(2, 34.62, 37.0)],
});
const SHELL = grp({
  groupId: 8, groupName: 'Shell-1', task: 'Refueling', frequency: 333.5,
  tacan: { channel: 52, band: 'Y', callsign: 'SHL' },
  units: [{ unitId: 80, type: 'KC-135' }],
  waypoints: [wp(0, 36.9, 35.8), wp(1, 36.9, 36.3, { altitude_m: 6705 })],
});
const AWACS = grp({
  groupId: 9, groupName: 'Overlord-1', task: 'AWACS', frequency: 321.05,
  units: [{ unitId: 90, type: 'E-2C' }],
  waypoints: [wp(0, 35, 34), wp(1, 35, 34.5, { altitude_m: 7620 })],
});
/** Two other flights sharing one net, and one alone on its own. */
const OTHERS = [
  grp({ groupId: 20, groupName: 'Rook-1', frequency: 288.0, units: [{ unitId: 200, type: 'F-16C_50' }], waypoints: [wp(0, 37, 35.4)] }),
  grp({ groupId: 21, groupName: 'Mace-1', frequency: 288.0, units: [{ unitId: 210, type: 'A-10C_2' }], waypoints: [wp(0, 37, 35.4)] }),
  grp({ groupId: 22, groupName: 'Lance-1', frequency: 228.5, units: [{ unitId: 220, type: 'FA-18C_hornet' }], waypoints: [wp(0, 35.5, 32.5)] }),
  grp({ groupId: 23, groupName: 'Lance-2', frequency: 228.5, units: [{ unitId: 230, type: 'FA-18C_hornet' }], waypoints: [wp(0, 35.5, 32.5)] }),
];
const ALL = [CAT, TEXACO, SHELL, AWACS, SHIP, ...OTHERS];

const presets = [
  { radio: 1, channels: [
    { ch: 2, freq_mhz: 288.0, modulation: 0, name: '' },
    { ch: 1, freq_mhz: 321.05, modulation: 0, name: '' },
    { ch: 3, freq_mhz: 246.0, modulation: 0, name: '' },
  ] },
  { radio: 2, channels: [
    { ch: 1, freq_mhz: 332.1, modulation: 0, name: '' },
    { ch: 2, freq_mhz: 228.5, modulation: 0, name: '' },
    { ch: 3, freq_mhz: 30.0, modulation: 1, name: '' },
  ] },
  { radio: 3, channels: [{ ch: 1, freq_mhz: 251.0, modulation: 0, name: '' }] },
];

const clientUnits = [1, 2, 3, 4].map((i) => ({
  unitId: 10 + i, name: `Hawk-1-${i}`, type: 'F-14B', groupName: 'Hawk-1', onboardNum: String(99 + i),
  laserCode: null, fuel: 7348, chaff: 140, flare: 60, gun: 100, pylons: [],
  radioPresets: i === 1 ? presets : undefined,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
})) as any as ClientUnit[];

const OVERVIEW = {
  theater: 'Syria', sortie: 'Op Test', date: '2006-05-24', start_time: 50400,
  description: '', descriptionBlueTask: '', descriptionRedTask: '',
  weather: {
    wind: { atGround: { speed: 0, dir: 0 }, at2000: { speed: 3, dir: 250 }, at8000: { speed: 9, dir: 260 } },
    temperature_c: 20, qnh_mmhg: 760, clouds_base_m: 2500, clouds_density: 0, clouds_thickness: 200,
    clouds_precipitation: 0, clouds_preset: '', visibility_m: 8000, fog_enabled: false, fog_visibility: 0,
    fog_thickness: 0, dust_enabled: false, dust_density: 0, turbulence: 0,
  },
// eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any as MissionOverviewData;

const comms = (sopComms?: { role: string; frequency: number }[]) => buildCommsGroups({
  group: CAT, allGroups: ALL, coalition: 'blue', airbases: [FIELD], sopComms,
  presets, radioLabels: ['F', 'R'],
});

/* -------------------------------------------------------------- text bits */

describe('print text', () => {
  it('names flights and ships the way a card prints them', () => {
    expect(printName('Victory-1')).toBe('VICTORY 1');
    expect(printName('Roosevelt-1', true)).toBe('ROOSEVELT');
    expect(hullOf('CVN_71')).toBe('CVN-71');
    expect(hullOf('Stennis')).toBe('CVN-74');
    expect(hullOf('LHA_Tarawa')).toBe('LHA-1');
    expect(hullOf('USS_Arleigh_Burke_IIa')).toBe('');
    expect(shipLabel(SHIP)).toBe('CVN-72 LINCOLN');
  });

  it('takes the mission name from the sortie, never an unresolved key', () => {
    expect(missionName(OVERVIEW)).toBe('OP TEST');
    expect(missionName({ ...OVERVIEW, sortie: 'DictKey_Translation_4' })).toBe('SYRIA');
    expect(missionName(undefined)).toBe('');
  });

  it('prints degrees and decimal minutes the way a jet takes them', () => {
    expect(ddm(34.6, 36.4)).toEqual(['N34 36.000', 'E036 24.000']);
    expect(ddm(-0.5, -5.25)).toEqual(['S00 30.000', 'W005 15.000']);
    // 59.9996' rounds up into the next degree, not "60.000".
    expect(ddm(34.9999999, 36)[0]).toBe('N35 00.000');
  });

  it('spaces an MGRS reference into its parts', () => {
    expect(spacedMgrs('36SVE56403179')).toBe('36S VE 5640 3179');
    expect(spacedMgrs('4QFJ12345678')).toBe('4Q FJ 1234 5678');
    expect(spacedMgrs('36SVE')).toBe('36S VE');
    expect(spacedMgrs('—')).toBe('—');
  });

  it('prints elapsed time as hours and minutes', () => {
    expect(fmtHm(0)).toBe('0:00');
    expect(fmtHm(1590)).toBe('0:27');
    expect(fmtHm(3942)).toBe('1:06');
    expect(fmtHm(undefined)).toBe('—');
  });

  it('knows which jets have a back seat and what it is called', () => {
    expect(secondSeat('F-14B')).toBe('RIO');
    expect(secondSeat('F-15ESE')).toBe('WSO');
    expect(secondSeat('AH-64D_BLK_II')).toBe('CPG');
    expect(secondSeat('FA-18C_hornet')).toBeNull();
  });

  it('names the radios only where the .miz order is known', () => {
    expect(radioNames('F-14B')[0].title).toBe('FRONT');
    expect(radioNames('F-14B')[1].sub).toContain('ARC-182');
    expect(radioNames('FA-18C_hornet')[1].title).toBe('COMM 2');
    expect(radioNames('UH-1H')[0].title).toBe('RADIO 1');
  });

  it('tags Tomcat presets front / rear unless the planner set labels', () => {
    expect(radioTagsFor('F-14B', ['L', 'R'])).toEqual(['F', 'R']);
    expect(radioTagsFor('F-14B', ['1', '2'])).toEqual(['1', '2']);
    expect(radioTagsFor('FA-18C_hornet', ['L', 'R'])).toEqual(['L', 'R']);
  });
});

/* ------------------------------------------------------------------ radios */

describe('preset tables', () => {
  it('names each channel from the comms list, the SOP and other flights', () => {
    const t = presetTables({ presets, comms: comms(), allGroups: ALL, group: CAT });
    expect(t).toHaveLength(2); // the third radio is left off
    expect(t[0].map((r) => r.ch)).toEqual([1, 2, 3]); // sorted by channel
    expect(t[0][0]).toEqual({ ch: 1, freq: '321.050', name: 'OVERLORD 1' });
    // Two different flights on 288.0: a common net, not named after one.
    expect(t[0][1].name).toBe('');
    // Nothing on 246.0.
    expect(t[0][2].name).toBe('');
    expect(t[1][0].name).toBe('TEXACO 1');
    // Two Lance flights on 228.5: named by the shared callsign.
    expect(t[1][1].name).toBe('LANCE');
    expect(t[1][2].freq).toBe('30.000 FM');
  });

  it('adds the SOP role beside a unit and names what only the SOP knows', () => {
    const sop = [{ role: 'FAD C', frequency: 321.05 }, { role: 'Strike', frequency: 288.0 }, { role: 'Pearl', frequency: 246e6 }];
    const t = presetTables({ presets, comms: comms(sop), sopComms: sop, allGroups: ALL, group: CAT });
    expect(t[0][0].name).toBe('OVERLORD 1 (FAD C)');
    expect(t[0][1].name).toBe('STRIKE');
    // An SOP sheet read in Hz still matches.
    expect(t[0][2].name).toBe('PEARL');
  });

  it('lists what to dial: needed, on no preset, guard left out', () => {
    const d = dialRows(comms());
    const who = d.map((r) => r.who);
    expect(who).toContain('HAWK 1'); // the flight's own 124.0
    expect(who).toContain('SHELL 1');
    expect(who).not.toContain('TEXACO 1'); // on rear 1
    expect(who).not.toContain('OVERLORD 1'); // on front 1
    expect(d.some((r) => r.use === 'GUARD')).toBe(false);
  });
});

/* ----------------------------------------------------------------- tankers */

describe('tanker rows', () => {
  it('measures each track against the route and puts usable tankers first', () => {
    const rows = tankerRows(comms(), CAT, ALL, true);
    expect(rows.map((r) => r.callsign)).toEqual(['TEXACO 1', 'SHELL 1']);
    const tx = rows[0];
    expect(tx.tcn).toBe('118Y');
    expect(tx.chan).toBe('1R');
    expect(tx.alt).toBe('17,000');
    expect(tx.offRouteNm).toBeLessThan(3);
    expect(tx.note).toBe('drogue');
    const sh = rows[1];
    expect(sh.dim).toBe(true);
    expect(sh.note).toBe('BOOM - not for probe');
  });

  it('leaves the distance out for a steerpoint list', () => {
    expect(tankerRows(comms(), CAT, ALL, false)[0].offRouteNm).toBeNull();
  });

  it('measures distance to the nearest leg, not the nearest waypoint', () => {
    const route = [{ lat: 34, lon: 34 }, { lat: 34, lon: 36 }];
    expect(distToRouteNm({ lat: 34, lon: 35 }, route)).toBeLessThan(1);
    expect(distToRouteNm({ lat: 34.5, lon: 35 }, route)).toBeCloseTo(30, 0);
  });
});

/* ------------------------------------------------------- launch / recovery */

describe('launch and recovery', () => {
  it('finds the boat it launches from and the field it lands at', () => {
    const launch = launchOf(CAT, [FIELD], ALL);
    expect(launch?.kind).toBe('ship');
    const rec = recoveryOf(CAT, [FIELD], ALL);
    expect(rec?.kind === 'field' && rec.field.name).toBe('Northfield');
  });

  it('has no recovery when the route does not end in a landing', () => {
    const open = { ...CAT, waypoints: CAT.waypoints.slice(0, 3) };
    expect(recoveryOf(open, [FIELD], ALL)).toBeNull();
  });

  it('lists ships with a TACAN and marks the one the flight launches from', () => {
    const rows = navaidRows(CAT, ALL, launchOf(CAT, [FIELD], ALL), recoveryOf(CAT, [FIELD], ALL));
    expect(rows[0]).toEqual({ station: 'CVN-72 LINCOLN', tcn: '72X ABE', approach: '9', note: 'launch' });
  });
});

/* ------------------------------------------------------------------ layout */

describe('data card plan', () => {
  const base = {
    units: 4, routeKind: 'route' as const, routeRows: 4, hasFuel: true, hasWeapons: false,
    tankers: 7, places: 2, hasWeather: true,
  };

  it('fits a short route on one card with a notes box under it', () => {
    const p = dataCardPlan(base);
    expect(p.pages).toBe(1);
    expect(p.routeFirst).toBe(4);
    expect(p.tankers).toBe(7);
    expect(p.notesH).toBeGreaterThan(0);
  });

  it('gives a longer route the tankers it needs and keeps the rest', () => {
    const p = dataCardPlan({ ...base, routeRows: 11 });
    expect(p.pages).toBe(1);
    expect(p.routeFirst).toBe(11);
    expect(p.tankers).toBeGreaterThanOrEqual(3);
    expect(p.tankers).toBeLessThan(7);
  });

  it('carries a long route onto further cards', () => {
    const p = dataCardPlan({ ...base, routeRows: 80 });
    expect(p.pages).toBeGreaterThan(2);
    expect(p.tankers).toBe(3);
    expect(p.routeFirst + (p.pages - 1) * p.routePerPage).toBeGreaterThanOrEqual(80);
    expect(p.routeFirst + (p.pages - 2) * p.routePerPage).toBeLessThan(80);
  });

  it('has no route section without a route', () => {
    const p = dataCardPlan({ ...base, routeKind: 'none', routeRows: 0 });
    expect(p).toMatchObject({ pages: 1, routeFirst: 0 });
  });

  it('makes room for written notes', () => {
    expect(notesLines('one\ntwo')).toBe(2);
    expect(notesLines('x'.repeat(200))).toBe(3);
    expect(dataCardPlan({ ...base, notesText: 'Tank on Texaco 1 outbound.' }).notesH).toBeGreaterThan(0);
  });
});

describe('comm card plan', () => {
  it('puts guard and navaids under the shorter radio column', () => {
    expect(commCardPlan({ radio1: 20, radio2: 30, navaids: 3, dial: 5 }).extrasRight).toBe(false);
    expect(commCardPlan({ radio1: 30, radio2: 10, navaids: 3, dial: 5 }).extrasRight).toBe(true);
    expect(commCardPlan({ radio1: 20, radio2: 0, navaids: 3, dial: 5 }).extrasRight).toBe(true);
  });

  it('shows as many dial rows as fit and counts the rest', () => {
    const p = commCardPlan({ radio1: 30, radio2: 30, navaids: 6, dial: 40 });
    expect(p.dialShown).toBeGreaterThan(0);
    expect(p.dialShown).toBeLessThan(40);
    // Two full radios leave no room for the navaids table.
    expect(p.navaids).toBe(0);
    expect(commCardPlan({ radio1: 20, radio2: 30, navaids: 4, dial: 5 }).navaids).toBe(4);
    expect(commCardPlan({ radio1: 50, radio2: 0, navaids: 0, dial: 0 }).radio1).toBe(30);
  });
});

/* ------------------------------------------------------------------- cards */

const cardProps = {
  group: CAT, clientUnits, allGroups: ALL, airbases: [FIELD], overview: OVERVIEW,
  opts: DEFAULT_OPTIONS, routeKind: 'route' as const,
};

describe('Data card', () => {
  it('prints the lineup with a RIO column, the route and the fuel', () => {
    const html = renderToString(<DataCard {...cardProps} coordFormat="latlon" />);
    expect(html).toContain('DATA CARD');
    expect(html).toContain('OP TEST');
    expect(html).toContain('CVN-72 LINCOLN');
    expect(html).toContain('>RIO<');
    expect(html).toContain('HAWK 1-1 TO 1-4');
    expect(html).toContain('N34 36.000');
    expect(html).toContain('BRAVO');
    expect(html).toContain('T/O FUEL');
    expect(html).toContain('TEXACO 1');
    expect(html).toContain('NORTHFIELD');
    expect(html).toContain('UNCLASSIFIED');
  });

  it('prints MGRS when that is the coordinate format', () => {
    const html = renderToString(<DataCard {...cardProps} coordFormat="mgrs" />);
    expect(html).toContain('>MGRS<');
    expect(html).not.toContain('N34 36.000');
  });

  it('prints the planner notes in the notes box', () => {
    const html = renderToString(<DataCard {...cardProps} notes="Tank outbound only." />);
    expect(html).toContain('Tank outbound only.');
  });
});

describe('Comm card', () => {
  it('prints both radios with names, guard, navaids and what to dial', () => {
    const html = renderToString(<CommCard {...cardProps} />);
    expect(html).toContain('COMM CARD');
    expect(html).toContain('FRONT');
    expect(html).toContain('ARC-182');
    expect(html).toContain('OVERLORD 1');
    expect(html).toContain('243.000');
    expect(html).toContain('NAVAIDS');
    expect(html).toContain('NOT ON A PRESET');
    expect(html).toContain('124.000');
  });

  it('lists every frequency when the jet has no presets', () => {
    const bare = clientUnits.map((u) => ({ ...u, radioPresets: undefined }));
    const html = renderToString(<CommCard {...cardProps} clientUnits={bare} />);
    expect(html).toContain('FREQUENCIES');
    expect(html).toContain('no presets loaded');
    expect(html).not.toContain('NOT ON A PRESET');
  });
});

/* -------------------------------------------------------------------- deck */

describe('lean deck in the print look', () => {
  const ctx = (look: 'lean' | 'print'): LeanDeckCtx => {
    const o: KneeboardOptions = resolveOptions({ layout: { ...DEFAULT_OPTIONS.layout, look } });
    return {
      groups: ALL, clientUnits, airbases: [FIELD], overview: OVERVIEW, opts: o, coordFormat: 'mgrs',
      cardNotes: {}, fuelOverrides: {}, flightDataOverrides: {}, radioLadderOrder: [], routeModes: {},
    };
  };
  const flags = { leanFlight: true, leanRoute: false, leanDiverts: false };

  it('turns the Flight page into a Data card and a Comm card, then the pack', () => {
    const deck = buildLeanFlightDeck(ctx('print'), CAT, flags);
    // No threats, plan or Tomcat checklist here: only Lineup and Carrier.
    expect(deck.map((e) => e.file)).toEqual(['Hawk-1_01_Data.png', 'Hawk-1_02_Comm.png', 'Hawk-1_03_Lineup.png', 'Hawk-1_04_Carrier.png']);
    expect(deck.map((e) => e.label).slice(0, 2)).toEqual(['Data card', 'Comm card']);
    expect(renderToString(deck[1].element)).toContain('CARD 2 OF 4');
  });

  it('leaves the lean look as it was', () => {
    const deck = buildLeanFlightDeck(ctx('lean'), CAT, flags);
    expect(deck[0].file).toBe('Hawk-1_01_Flight.png');
  });

  it('numbers continuation Data cards in deck order', () => {
    const long = {
      ...CAT,
      waypoints: Array.from({ length: 60 }, (_, i) => wp(i, 34 + i * 0.02, 35, {
        waypoint_name: `P${i}`, leg_distance_nm: i ? 1.2 : 0, cumulative_eta: i * 20,
      })),
    };
    const deck = buildLeanFlightDeck({ ...ctx('print'), groups: [long, ...ALL.slice(1)] }, long, flags);
    expect(deck[0].file).toBe('Hawk-1_01_Data_1.png');
    expect(deck[1].file).toBe('Hawk-1_02_Data_2.png');
    const comm = deck.findIndex((e) => e.label === 'Comm card');
    expect(deck.slice(0, comm).every((e) => /_Data_\d+\.png$/.test(e.file))).toBe(true);
    expect(renderToString(deck[1].element)).toContain('ROUTE CONTINUED');
    // The last waypoint is on the last Data card, which sits before the Comm card.
    expect(renderToString(deck[comm - 1].element)).toContain('P59');
    expect(renderToString(deck[0].element)).toContain(`continued on card 2`);
  });
});

describe('.miz injection in the print look', () => {
  it('puts the Data and Comm cards and the pack in the mission, under the jet type', async () => {
    const player = { ...CAT, units: CAT.units.map((u) => ({ ...u, skill: 'Client' })) };
    const env = {
      groups: [player, ...ALL.slice(1)], clientUnits, airbases: [FIELD], overview: OVERVIEW,
      threats: [], drawings: [], magModel: null, activeSop: null, dmpis: [],
      kneeboardSettings: {
        deck: 'lean', coordFormat: 'mgrs',
        cards: { leanFlight: true, leanRoute: false, leanDiverts: false },
        options: { layout: { ...DEFAULT_OPTIONS.layout, look: 'print' } },
      },
    } as unknown as InjectedCardsEnv;
    const out: [string, string][] = [];
    await forEachInjectedCard(env, (folder, name) => { out.push([folder, name]); }, true);
    expect(out).toEqual([
      ['F-14B', 'Hawk-1_01_Data.png'], ['F-14B', 'Hawk-1_02_Comm.png'],
      ['F-14B', 'Hawk-1_03_Lineup.png'], ['F-14B', 'Hawk-1_04_Carrier.png'],
    ]);
  });
});
