import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import JSZip from 'jszip';
import type { ClientUnit, MissionGroup, MissionOverviewData, ThreatRing, TriggerRule } from '../../types/mission';
import { resolveOptions } from '../options';
import { buildLeanFlightDeck, type LeanDeckCtx } from '../lean/leanDeck';
import {
  caseByBook, carrierModel, compass16, dms, lineupModel, relevantThreats, rwrSymbol, sunElevationDeg,
  targetCards, targetEntries, threatRows, flightNumber, slotTag, EMPTY_PACK,
  type PackPlan, type PackSource,
} from './packData';
import { fitExecution, planTargetPages, threatTargetModel, wrapLines } from './packLayout';
import { sanitizePlan, scriptsFromMiz, triggerLines, buildPackUserMessage } from './packWriter';
import { placeLabels, boundsAround, scaleNm } from './printMap';
import { checklistFor } from './checklists';
import { ThreatTargetCard } from './ThreatTargetCard';
import { ExecutionCard } from './ExecutionCard';
import { TargetCard } from './TargetCard';
import { LineupCard } from './LineupCard';
import { CarrierCard } from './CarrierCard';
import { ChecklistCard } from './ChecklistCard';

/* ---------------------------------------------------------------- fixtures */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wp = (n: number, lat: number, lon: number, o: any = {}) => ({
  waypoint_number: n, waypoint_name: '', waypoint_type: 'Turning Point', waypoint_action: '',
  lat, lon, x: 0, y: 0, altitude_m: 6000, altitude_type: 'BARO' as const,
  speed_ms: 200, speed_locked: true, eta_seconds: 0, eta_locked: false, task: null, ...o,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const grp = (o: any): MissionGroup => ({
  groupId: 1, groupName: 'X', coalition: 'blue', country: 'USA', category: 'plane', task: '',
  frequency: 0, modulation: 0, units: [], waypoints: [], ...o,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const unit = (unitId: number, type: string, lat: number, lon: number, o: any = {}) => ({
  unitId, name: `u${unitId}`, type, x: 0, y: 0, lat, lon, skill: 'High', category: 'vehicle',
  coalition: 'red', country: 'SYR', groupName: '', groupId: 0, ...o,
});

const SHIP = grp({
  groupId: 50, groupName: 'Roosevelt-1', category: 'ship',
  tacan: { channel: 71, band: 'X', callsign: 'TDR' }, icls: { channel: 15 },
  units: [{ unitId: 500, type: 'CVN_71', frequency: 127.5, lat: 35.0, lon: 33.0 }],
  // Due east: BRC 090 true.
  waypoints: [wp(0, 35.0, 33.0), wp(1, 35.0, 33.5)],
});
const OTHER_DECK = grp({
  groupId: 51, groupName: 'Washington-1', category: 'ship',
  tacan: { channel: 73, band: 'X', callsign: 'GW' }, icls: { channel: 5 },
  units: [{ unitId: 510, type: 'CVN_73', frequency: 127.6, lat: 34.6, lon: 33.0 }],
  waypoints: [wp(0, 34.6, 33.0)],
});

const SEAD = grp({
  groupId: 3, groupName: 'Saber-1', task: 'SEAD', frequency: 124.0,
  units: [1, 2, 3, 4].map((i) => ({ unitId: 10 + i, type: 'FA-18C_hornet' })),
  waypoints: [
    wp(0, 35.0, 33.0, { waypoint_type: 'TakeOffParking', link_unit: 500 }),
    wp(1, 34.6, 36.4, { waypoint_name: 'SABLE' }),
    wp(2, 34.55, 38.2, { waypoint_name: 'TGT' }),
    wp(3, 37.0, 35.4, { waypoint_name: 'HOME', waypoint_type: 'Land', airdrome_id: 16 }),
  ],
});
const CAP = grp({
  groupId: 4, groupName: 'Hawk-1', task: 'CAP', frequency: 370.1,
  units: [1, 2].map((i) => ({ unitId: 20 + i, type: 'F-14B' })),
  waypoints: [wp(0, 35.0, 33.0, { waypoint_type: 'TakeOffParking', link_unit: 500 }), wp(1, 34.8, 37.0)],
});
const SAMS = grp({
  groupId: 60, groupName: 'GEN-SA8', coalition: 'red', category: 'vehicle',
  units: [unit(600, 'Osa 9A33 ln', 34.565, 38.23), unit(601, 'Osa 9A33 ln', 34.566, 38.231)],
});
const HIDDEN = grp({
  groupId: 61, groupName: 'SECRET-SITE', coalition: 'red', category: 'vehicle',
  units: [unit(610, 'ZSU-23-4 Shilka', 34.5, 38.0)],
});
const HOUSE = grp({ groupId: 62, groupName: 'SITE-HOUSE', coalition: 'red', category: 'static', units: [unit(620, 'house1arm', 34.545, 38.235)] });
const ALL = [SEAD, CAP, SHIP, OTHER_DECK, SAMS, HIDDEN, HOUSE];

const FIELD = { name: 'Northfield', coalition: 'blue', x: 0, y: 0, lat: 37.0, lon: 35.4, id: 16 };

const clientUnits = [
  ...[1, 2, 3, 4].map((i) => ({ unitId: 10 + i, name: `Saber-1-${i}`, type: 'FA-18C_hornet', groupName: 'Saber-1', onboardNum: String(199 + i), fuel: 4900, chaff: 60, flare: 60, gun: 100, pylons: [] })),
  ...[1, 2].map((i) => ({ unitId: 20 + i, name: `Hawk-1-${i}`, type: 'F-14B', groupName: 'Hawk-1', onboardNum: String(99 + i), fuel: 7348, chaff: 140, flare: 60, gun: 100, pylons: [] })),
// eslint-disable-next-line @typescript-eslint/no-explicit-any
] as any as ClientUnit[];

const WX = {
  wind: { atGround: { speed: 0, dir: 0 }, at2000: { speed: 3, dir: 250 }, at8000: { speed: 9, dir: 260 } },
  temperature_c: 20, qnh_mmhg: 760, qnh_inhg: 29.92, qnh_hpa: 1013, clouds_base_m: 2500, clouds_density: 0,
  clouds_thickness: 200, clouds_precipitation: 0, clouds_preset: 'Preset4', visibility_m: 8000,
  fog_enabled: false, fog_visibility: 0, fog_thickness: 0, dust_enabled: false, dust_density: 0, turbulence: 0, halo_preset: '',
};
const OVERVIEW = {
  theater: 'Syria', sortie: 'Op Test', date: '2006-05-24', start_time: 50400,
  description: 'Find the site.', descriptionBlueTask: 'Bring the crew home.', descriptionRedTask: '', weather: WX,
  bullseye: { blue: { x: 0, y: 0, lat: 35.0, lon: 36.0 } },
} as unknown as MissionOverviewData;

const THREATS: ThreatRing[] = [
  { name: 'sa8', type: 'Osa 9A33 ln', x: 0, y: 0, lat: 34.565, lon: 38.23, range: 9000, coalition: 'red', groupId: 60 },
  { name: 'sa8b', type: 'Osa 9A33 ln', x: 0, y: 0, lat: 34.566, lon: 38.231, range: 9000, coalition: 'red', groupId: 60 },
  { name: 'zsu', type: 'ZSU-23-4 Shilka', x: 0, y: 0, lat: 34.5, lon: 38.0, range: 2500, coalition: 'red', groupId: 61 },
  { name: 'far', type: 'S-200_Launcher', x: 0, y: 0, lat: 30.0, lon: 30.0, range: 10000, coalition: 'red', groupId: 70 },
  { name: 'own', type: 'Hawk ln', x: 0, y: 0, lat: 34.6, lon: 36.4, range: 40000, coalition: 'blue', groupId: 71 },
];

const PLAN: PackPlan = {
  version: 1, writtenAt: Date.UTC(2026, 11, 26), model: 'test-model',
  execution: {
    sequence: [
      { when: 'T+0:00', who: 'ALL', action: 'Launch. Out on LANE SABLE.' },
      { when: 'T+0:05', who: 'MAGIC', action: 'Gives the site.' },
      { when: 'ASAP', who: 'Saber 1', action: 'Kill the site SAMs.' },
    ],
    red: [{ when: 'TEAM LANDS', what: 'QRF', notes: 'Drives out of the town.' }],
    callsTitle: 'MAGIC CALLS',
    calls: [{ label: 'FIND', text: '"That is the site."' }],
    contingencies: [{ label: 'NO-STRIKE', text: 'The house.' }],
    note: 'The GM sets what earlier missions left.',
  },
  targets: [
    { name: 'Site SAMs', groups: ['GEN-SA8'], task: 'SEAD', flight: 'Saber-1', kill: 'All 2', known: false, where: 'MAGIC gives it at T+0:05' },
    { name: 'Secret', groups: ['SECRET-SITE'], task: 'STRIKE', known: true },
  ],
  noStrike: [{ name: 'Site house', group: 'SITE-HOUSE', note: 'Civilians.' }],
  rules: ['National units: weapons tight.'],
  jobs: { 'Saber-1': { role: 'SEAD', job: 'Site SAMs', slots: ['SA-8 #1', 'SA-8 #2', 'Cover', 'Cover'] } },
};

const PACK: PackSource = {
  threats: THREATS, ewRadars: [], hidden: new Set([61]), plan: PLAN,
  dmpis: [{ id: 'd1', name: 'Bridge', lat: 34.9, lon: 38.4, elevation: 300, description: '', weaponDelivery: 'GBU-12', notes: '' }],
};

/* ------------------------------------------------------------------ data */

describe('pack data', () => {
  it('formats precise points and compass points', () => {
    expect(dms(34.6, 38.18)).toEqual(['N 34°36\'00.00"', 'E 038°10\'48.00"']);
    expect(dms(-33.5, -70.25)).toEqual(['S 33°30\'00.00"', 'W 070°15\'00.00"']);
    expect(compass16(338)).toBe('NNW');
    expect(compass16(45)).toBe('NE');
  });

  it('names RWR symbols', () => {
    expect(rwrSymbol('SA-8')).toBe('8');
    expect(rwrSymbol('ZSU-23-4', 'aaa')).toBe('A');
    expect(rwrSymbol('Patriot')).toBe('P');
  });

  it('numbers slots by flight', () => {
    expect(flightNumber('Saber-2')).toBe('2');
    expect(slotTag(SEAD, 5)).toBe('1-2');
  });

  it('keeps enemy threats near the route and drops hidden groups', () => {
    const route = SEAD.waypoints.map((w) => ({ lat: w.lat!, lon: w.lon! }));
    const t = relevantThreats(THREATS, 'blue', new Set([61]), route);
    expect(t.map((x) => x.name)).toEqual(['sa8', 'sa8b']);
    const rows = threatRows(t, route);
    expect(rows).toHaveLength(1);
    expect(rows[0].sys).toMatch(/^SA-8/);
    expect(rows[0].count).toBe(2);
    expect(rows[0].notes).toMatch(/2 sites/);
  });

  it('calls the carrier case by the book', () => {
    // The old visibility field does not count: only fog and dust cut it.
    expect(caseByBook(WX, true)?.value).toBe('I');
    expect(caseByBook({ ...WX, fog_enabled: true, fog_visibility: 3000 }, true)?.value).toBe('III');
    expect(caseByBook({ ...WX, dust_enabled: true, dust_density: 2000 }, true)?.why).toMatch(/dust 1\.1 NM is under 5 NM/);
    expect(caseByBook({ ...WX, clouds_preset: 'RainyPreset2' }, true)?.why).toMatch(/Rain in the cloud preset/);
    expect(caseByBook({ ...WX, visibility_m: 80000 }, true)?.value).toBe('I'); // 8,200 ft base
    expect(caseByBook({ ...WX, visibility_m: 80000, clouds_base_m: 600 }, true)?.value).toBe('II');
    expect(caseByBook({ ...WX, visibility_m: 80000, clouds_base_m: 250 }, true)?.value).toBe('III');
    expect(caseByBook({ ...WX, visibility_m: 80000 }, false)?.value).toBe('III');
    expect(caseByBook({ ...WX, visibility_m: 80000, clouds_preset: '', clouds_density: 3, clouds_base_m: 300 }, true)?.value).toBe('I');
  });

  it('knows day from night', () => {
    expect(sunElevationDeg('2006-05-24', 14 * 3600, 35, 36, 3)).toBeGreaterThan(40);
    expect(sunElevationDeg('2006-05-24', 23 * 3600, 35, 36, 3)).toBeLessThan(0);
  });

  it('works out the ship data', () => {
    const m = carrierModel({ group: SEAD, allGroups: ALL, airbases: [FIELD], overview: OVERVIEW });
    expect(m).not.toBeNull();
    expect(m!.label).toBe('CVN-71 ROOSEVELT');
    expect(Math.round(m!.brcMag!)).toBe(90);
    expect(Math.round(m!.finalBearing!)).toBe(81);
    expect(Math.round(m!.marshalRadial!)).toBe(261);
    const flat = m!.rows.flat().filter(Boolean).map((r) => `${r!.label} ${r!.value}`);
    expect(flat).toContain('TACAN 71X  TDR');
    expect(flat).toContain('ICLS CH 15');
    expect(flat).toContain('SHIP RADIO 127.500');
    expect(m!.caseCall?.value).toBe('I');
    expect(m!.otherDecks[0]).toMatch(/^CVN-73 WASHINGTON, TACAN 73X GW, ICLS 5/);
    expect(carrierModel({ group: grp({ waypoints: [wp(0, 37, 35.4)] }), allGroups: ALL, airbases: [FIELD] })).toBeNull();
  });

  it('resolves plan targets and leaves unbriefed points blank', () => {
    const e = targetEntries(ALL, PACK);
    expect(e.map((x) => x.name)).toEqual(['SITE SAMS', 'DMPIS']); // the hidden one is gone
    expect(e[0].sections[0].units.every((u) => u.lat == null)).toBe(true);
    expect(e[0].sections[0].center).toBeNull();
    const known = targetEntries(ALL, { ...PACK, plan: { ...PLAN, targets: [{ ...PLAN.targets[0], known: true }] } });
    expect(known[0].sections[0].units[0].lat).toBeCloseTo(34.565);
    const cards = targetCards(e, 'Hawk-1');
    expect(cards.map((c) => c.title)).toEqual(['SEAD TARGET CARD', 'STRIKE TARGET CARD']);
    expect(targetCards(e, 'saber-1')[0].flight).toBe('Saber-1');
  });

  it('lines up the player slots, own flight first', () => {
    const m = lineupModel({ group: CAP, allGroups: ALL, clientUnits, airbases: [FIELD], plan: PLAN, maxSlotRows: 20 });
    expect(m.slots[0].slot).toMatch(/HAWK/);
    expect(m.slots[0].own).toBe(true);
    expect(m.slots.find((s) => s.slot.includes('SABER'))?.job).toBe('SA-8 #1');
    expect(m.totalJets).toBe(6);
    expect(m.loadouts.map((l) => l.type)).toContain('F/A-18C');
    const tight = lineupModel({ group: CAP, allGroups: ALL, clientUnits, airbases: [FIELD], plan: PLAN, maxSlotRows: 3 });
    expect(tight.others.map((o) => o.callsign)).toEqual(['SABER 1']);
  });

  it('gives a big mission one line per other flight, sister flights first', () => {
    const extra = [2, 3, 4].map((i) => grp({ groupId: 40 + i, groupName: `Rook-${i}`, task: 'CAP', units: [{ unitId: 400 + i, type: 'F-16C_50' }, { unitId: 410 + i, type: 'F-16C_50' }] }));
    const sister = grp({ groupId: 49, groupName: 'Hawk-2', task: 'CAP', units: [{ unitId: 490, type: 'F-14B' }] });
    const cus = [
      ...clientUnits,
      ...extra.flatMap((g) => g.units.map((u) => ({ unitId: u.unitId, name: `${g.groupName}-${u.unitId}`, type: 'F-16C_50', groupName: g.groupName, onboardNum: '', fuel: 3200, chaff: 60, flare: 60, gun: 100, pylons: [] }))),
      { unitId: 490, name: 'Hawk-2-1', type: 'F-14B', groupName: 'Hawk-2', onboardNum: '', fuel: 7348, chaff: 140, flare: 60, gun: 100, pylons: [] },
    ] as unknown as ClientUnit[];
    const m = lineupModel({ group: CAP, allGroups: [...ALL, ...extra, sister], clientUnits: cus, airbases: [FIELD], plan: PLAN, maxSlotRows: 10 });
    expect([...new Set(m.slots.map((sl) => sl.slot.replace(/ \d+-?\d*$/, '')))]).toEqual(['HAWK', 'SABER']);
    expect(m.slots).toHaveLength(7);
    expect(m.others.map((o) => o.callsign)).toEqual(['ROOK 2', 'ROOK 3', 'ROOK 4']);
    expect(m.loadouts.map((l) => l.type)).not.toContain('F-16C');
  });

  it('has a checklist for the Hornet only', () => {
    expect(checklistFor('FA-18C_hornet', 'carrier')?.scope).toBe('START TO CAT');
    expect(checklistFor('FA-18C_hornet', 'field')?.right[1].title).toBe('AIRFIELD TAKEOFF');
    expect(checklistFor('F-14B', 'carrier')).toBeNull();
  });
});

/* ---------------------------------------------------------------- layout */

describe('pack layout', () => {
  it('wraps by words', () => {
    expect(wrapLines('short', 400)).toBe(1);
    expect(wrapLines('word '.repeat(60), 300)).toBeGreaterThan(4);
  });

  it('fits a long execution plan on one page, sequence last to go', () => {
    const long = 'A long action that goes on and on to fill two lines of the action column on the card. '.repeat(2);
    const big: PackPlan = {
      ...PLAN,
      execution: {
        ...PLAN.execution,
        sequence: Array.from({ length: 14 }, (_, i) => ({ when: `T+0:${i}`, who: 'ALL', action: long })),
        contingencies: Array.from({ length: 8 }, () => ({ label: 'X', text: long })),
        calls: Array.from({ length: 8 }, () => ({ label: 'X', text: long })),
      },
    };
    const f = fitExecution(big);
    expect(f.dropped).toBeGreaterThan(0);
    expect(f.contingencies.length).toBeLessThanOrEqual(f.sequence.length);
  });

  it('splits a big target card over pages', () => {
    const many = grp({ groupId: 80, groupName: 'BIG', coalition: 'red', units: Array.from({ length: 8 }, (_, i) => unit(800 + i, `Type${i}`, 34 + i * 0.01, 38)) });
    const groups = [...ALL, ...Array.from({ length: 8 }, (_, i) => ({ ...many, groupId: 80 + i, groupName: `BIG-${i}` }))];
    const plan: PackPlan = { ...PLAN, targets: [{ name: 'Lots', groups: groups.slice(-8).map((g) => g.groupName), task: 'STRIKE', known: true }] };
    const spec = targetCards(targetEntries(groups, { ...PACK, plan }), 'x')[0];
    expect(planTargetPages(spec, groups, plan).length).toBeGreaterThan(1);
  });

  it('gives each jet one BDA line with everything it has', () => {
    const six = grp({ groupId: 90, groupName: 'SIX', coalition: 'red', units: Array.from({ length: 6 }, (_, i) => unit(900 + i, 'BMP-1', 34.2, 38 + i * 0.001)) });
    const plan: PackPlan = { ...PLAN, targets: [{ name: 'Six', groups: ['SIX'], task: 'STRIKE', flight: 'Saber-1', known: true }] };
    const spec = targetCards(targetEntries([...ALL, six], { ...PACK, dmpis: [], plan }), 'Saber-1')[0];
    const bda = planTargetPages(spec, [...ALL, six], plan).flat().find((b) => b.kind === 'bda');
    expect(bda && bda.kind === 'bda' ? bda.rows : []).toEqual([
      { jet: '1-1', target: 'BMP-1 x2' }, { jet: '1-2', target: 'BMP-1 x2' },
      { jet: '1-3', target: 'BMP-1' }, { jet: '1-4', target: 'BMP-1' },
    ]);
  });

  it('places labels without overlap and drops what does not fit', () => {
    const placed = placeLabels([
      { key: 'a', x: 100, y: 100, text: 'ALPHA', size: 8, priority: 2 },
      { key: 'b', x: 100, y: 100, text: 'BRAVO', size: 8, priority: 1 },
      { key: 'c', x: 2, y: 2, text: 'X'.repeat(200), size: 8, priority: 0 },
    ], 300, 200);
    expect(placed.map((p) => p.key)).toEqual(['a', 'b']);
    expect(placed[0].anchor).toBe('start');
    expect(placed[1].anchor).not.toBe('start');
    expect(boundsAround([])).toBeNull();
    expect(scaleNm(2)).toBe(50);
  });

  it('keeps a place the players must find off the threat card', () => {
    const m = threatTargetModel({ group: SEAD, allGroups: ALL, airbases: [FIELD], pack: PACK });
    // The site SAMs are an unbriefed target: not on the map, one table row
    // that says so, and the no-strike house next to them has no point.
    expect(m.threats.map((t) => t.name)).not.toContain('sa8');
    expect(m.rows.find((r) => r.sys.startsWith('SA-8'))?.notes).toBe('2 at the place to be found (not briefed).');
    const house = m.targetRows.find((r) => r.nostrike)!;
    expect(house.where).toBe('Civilians.');
    expect(m.marks.some((k) => k.nostrike)).toBe(false);
    const briefed: PackSource = { ...PACK, plan: { ...PLAN, targets: [{ ...PLAN.targets[0], known: true }] } };
    const b = threatTargetModel({ group: SEAD, allGroups: ALL, airbases: [FIELD], pack: briefed });
    expect(b.threats.map((t) => t.name)).toContain('sa8');
    expect(b.targetRows.find((r) => r.nostrike)!.where).toMatch(/^N34 32\.700/);
    const flagged: PackSource = { ...briefed, plan: { ...briefed.plan!, noStrike: [{ ...PLAN.noStrike[0], known: false }] } };
    expect(threatTargetModel({ group: SEAD, allGroups: ALL, airbases: [FIELD], pack: flagged }).marks.some((k) => k.nostrike)).toBe(false);
  });

  it('builds the threat card only when there is something on it', () => {
    expect(threatTargetModel({ group: SEAD, allGroups: ALL, airbases: [FIELD], pack: PACK }).hasContent).toBe(true);
    expect(threatTargetModel({ group: SEAD, allGroups: ALL, airbases: [FIELD], pack: EMPTY_PACK }).hasContent).toBe(false);
  });
});

/* ---------------------------------------------------------------- writer */

describe('pack writer', () => {
  const players = [SEAD, CAP];

  it('keeps only what matches the mission', () => {
    const plan = sanitizePlan({
      execution: { sequence: [{ when: 'T+0:00', who: 'ALL', action: '**Go**' }, { when: 'x', who: 'y', action: '' }], calls: 'nope' },
      targets: [
        { name: 'Sams', groups: ['gen sa8', 'NOT-A-GROUP'], task: 'sead', flight: 'saber 1', known: false, where: 'Search' },
        { name: 'Ghost', groups: ['NOPE'], task: 'STRIKE' },
        { name: 'Odd', groups: ['SITE-HOUSE'], task: 'BOMBING', flight: 'Ghost-9' },
      ],
      noStrike: [{ name: 'House', group: 'site-house' }],
      rules: ['Weapons tight', 42],
      jobs: { 'Saber-1': { role: 'SEAD', slots: ['a', 'b'] }, 'Ghost-1': { role: 'X' } },
    }, ALL, players, 'm');
    expect(plan.execution.sequence).toEqual([{ when: 'T+0:00', who: 'ALL', action: 'Go' }]);
    expect(plan.execution.calls).toEqual([]);
    expect(plan.execution.callsTitle).toBe('KEY CALLS');
    expect(plan.targets).toHaveLength(2);
    expect(plan.targets[0]).toMatchObject({ groups: ['GEN-SA8'], task: 'SEAD', flight: 'Saber-1', known: false });
    expect(plan.targets[1]).toMatchObject({ task: 'OTHER', flight: undefined, known: true });
    expect(plan.noStrike[0].group).toBe('SITE-HOUSE');
    expect(plan.rules).toEqual(['Weapons tight']);
    expect(Object.keys(plan.jobs)).toEqual(['Saber-1']);
  });

  it('reads the mission scripts but not the libraries', async () => {
    const zip = new JSZip();
    zip.file('mission', 'mission = {}');
    zip.file('l10n/DEFAULT/Moose_.lua', '-- moose');
    zip.file('l10n/DEFAULT/mist_4_5.lua', '-- mist');
    zip.file('l10n/DEFAULT/mission_script.lua', 'trigger.action.outText("hello", 10)');
    const blob = await zip.generateAsync({ type: 'uint8array' });
    const s = await scriptsFromMiz(new Blob([blob as BlobPart]));
    expect(s.map((x) => x.name)).toEqual(['mission_script.lua']);
    expect(await scriptsFromMiz(null)).toEqual([]);
  });

  it('writes the trigger rules one line each', () => {
    const rules = [{
      id: 3, name: 'Find', enabled: true, oneTime: true, eventType: 'once',
      conditions: [{ type: 'TIME_MORE', params: { seconds: 300 } }],
      actions: [{ type: 'FLAG_ON', params: { flag: 'FOUND' } }],
    }, { id: 4, name: 'Off', enabled: false, oneTime: true, eventType: 'once', conditions: [], actions: [] }] as unknown as TriggerRule[];
    expect(triggerLines(rules)).toBe('#3 Find [once] IF TIME_MORE(seconds=300) THEN FLAG_ON(flag=FOUND)');
  });

  it('puts the briefing, flights and enemy into the message', () => {
    const msg = buildPackUserMessage({
      overview: OVERVIEW, coalition: 'blue', groups: ALL, clientUnits, hidden: new Set([61]), rules: [], scripts: [],
    });
    expect(msg).toContain('Find the site.');
    expect(msg).toContain('Bring the crew home.');
    expect(msg).toContain('- Saber-1 | 4x FA-18C_hornet | SEAD');
    expect(msg).toContain('- GEN-SA8 | vehicle | 2x Osa 9A33 ln');
    expect(msg).not.toContain('SECRET-SITE');
  });
});

/* ------------------------------------------------------------------ deck */

function ctx(pack: PackSource, look: 'print' | 'lean' = 'print'): LeanDeckCtx {
  const opts = resolveOptions({ layout: { look } as never });
  return {
    groups: ALL, clientUnits, airbases: [FIELD], overview: OVERVIEW, opts, coordFormat: 'latlon',
    cardNotes: {}, fuelOverrides: {}, flightDataOverrides: {}, radioLadderOrder: [], routeModes: {}, pack,
  };
}
const NO_PAGES = { leanFlight: false, leanRoute: false, leanDiverts: false };

describe('pack in the deck', () => {
  it('adds the pack in the paper order, each card only with data', () => {
    const keys = buildLeanFlightDeck(ctx(PACK), SEAD, NO_PAGES).map((e) => e.key);
    expect(keys).toEqual(['printThreat', 'printExecution', 'printTarget-0', 'printTarget-1', 'printLineup', 'printCarrier', 'printChecklist']);
    const bare = buildLeanFlightDeck(ctx(EMPTY_PACK), CAP, NO_PAGES).map((e) => e.key);
    expect(bare).toEqual(['printLineup', 'printCarrier']); // no threats, no plan, no Tomcat checklist
  });

  it('numbers the files in deck order', () => {
    const files = buildLeanFlightDeck(ctx(PACK), SEAD, { ...NO_PAGES, leanFlight: true }).map((e) => e.file);
    expect(files[0]).toBe('Saber-1_01_Data.png');
    expect(files[2]).toBe('Saber-1_03_Threat.png');
    expect([...files].sort()).toEqual(files);
  });

  it('honours the switches and stays out of the lean look', () => {
    const c = ctx(PACK);
    c.opts = { ...c.opts, layout: { ...c.opts.layout, printCards: { ...c.opts.layout.printCards, lineup: false, checklist: false } } };
    const keys = buildLeanFlightDeck(c, SEAD, NO_PAGES).map((e) => e.key);
    expect(keys).not.toContain('printLineup');
    expect(keys).not.toContain('printChecklist');
    expect(buildLeanFlightDeck(ctx(PACK, 'lean'), SEAD, NO_PAGES)).toEqual([]);
  });

  it('renders every pack card', () => {
    for (const e of buildLeanFlightDeck(ctx(PACK), SEAD, NO_PAGES)) {
      const html = renderToString(e.element);
      expect(html).toContain('UNCLASSIFIED');
      expect(html).toMatch(/CARD \d+ OF 7/);
    }
  });

  it('prints what the cards are for', () => {
    const base = { group: SEAD, allGroups: ALL, airbases: [FIELD], overview: OVERVIEW };
    expect(renderToString(<ThreatTargetCard {...base} pack={PACK} />)).toContain('THREAT DATA');
    const ex = renderToString(<ExecutionCard {...base} plan={PLAN} />);
    expect(ex).toContain('MAGIC CALLS');
    expect(ex).toContain('Written by AI (test-model)');
    const spec = targetCards(targetEntries(ALL, PACK), 'Saber-1')[0];
    const tc = renderToString(<TargetCard {...base} spec={spec} plan={PLAN} />);
    expect(tc).toContain('SEAD TARGET CARD');
    expect(tc).toContain('Not briefed: MAGIC gives it at T+0:05');
    expect(tc).toContain('NO-STRIKE: Site house');
    expect(tc).not.toContain('N 34°33');
    const dmpi = targetCards(targetEntries(ALL, PACK), 'Saber-1')[1];
    expect(renderToString(<TargetCard {...base} spec={dmpi} plan={PLAN} />)).toContain('BRIDGE');
    expect(renderToString(<LineupCard {...base} clientUnits={clientUnits} plan={PLAN} />)).toContain('LINEUP AND MANNING');
    const cv = renderToString(<CarrierCard {...base} />);
    expect(cv).toContain('CASE I BY THE BOOK');
    expect(cv).toContain('By the book');
    expect(renderToString(<ChecklistCard {...base} checklist={checklistFor('FA-18C_hornet', 'carrier')!} />)).toContain('CAT LAUNCH');
  });
});
