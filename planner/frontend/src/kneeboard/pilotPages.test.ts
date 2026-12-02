import { describe, it, expect } from 'vitest';
import { pageOrder, pagesPerFlight, pilotPages, unusedTypeFolders } from './pilotPages';
import { SHARED_FOLDER } from './injectedCards';

const HORNET = 'FA-18C_hornet';
const FLIGHTS = [
  { name: 'Enfield 1', type: HORNET },
  { name: 'Enfield 11', type: HORNET },
  { name: 'Dodge 1', type: 'F-14B' },
];

const EXISTING = {
  shared: ['vCSG-3_005a Comms.png', 'vCSG-3_105 SAM List.png'],
  byType: {
    [HORNET]: ['Enfield_1_01_Flight.png', 'Hornet_Checklist.png'],
    'F-16C_50': ['viper.png'],
  },
};

const PLANNED = [
  { folder: HORNET, filename: 'Enfield_1_01_Flight.png' },
  { folder: HORNET, filename: 'Enfield_1_02_Route.png' },
  { folder: HORNET, filename: 'Enfield_11_01_Flight.png' },
  { folder: 'F-14B', filename: 'Dodge_1_01_Flight.png' },
  { folder: SHARED_FOLDER, filename: 'SOP_Comms.png' },
];

describe('pilotPages', () => {
  const decks = pilotPages(EXISTING, PLANNED, FLIGHTS);

  it('gives one deck per aircraft type a client flies', () => {
    expect(decks.map((d) => [d.type, d.flights])).toEqual([
      ['F-14B', ['Dodge 1']],
      [HORNET, ['Enfield 1', 'Enfield 11']],
    ]);
  });

  it('every pilot of a type gets all flights of that type, plus the shared pages', () => {
    const hornet = decks[1];
    // File-name order: "ENFIELD_11" sorts before "ENFIELD_1_" (1 before _).
    expect(hornet.own.map((p) => [p.name, p.source, p.flight])).toEqual([
      ['Enfield_11_01_Flight.png', 'added', 'Enfield 11'],
      ['Enfield_1_01_Flight.png', 'replaced', 'Enfield 1'],
      ['Enfield_1_02_Route.png', 'added', 'Enfield 1'],
      ['Hornet_Checklist.png', 'mission', undefined],
    ]);
    expect(hornet.shared.map((p) => [p.name, p.source])).toEqual([
      ['SOP_Comms.png', 'added'],
      ['vCSG-3_005a Comms.png', 'mission'],
      ['vCSG-3_105 SAM List.png', 'mission'],
    ]);
    expect(hornet.total).toBe(7);
    expect(hornet.added).toBe(4);
  });

  it('a page that replaces one of the same name is counted once', () => {
    expect(decks[1].own.filter((p) => p.name === 'Enfield_1_01_Flight.png')).toHaveLength(1);
  });

  it('counts generated pages per flight, longest name first so Enfield 11 is not Enfield 1', () => {
    expect(pagesPerFlight(decks[1].own)).toEqual([
      { flight: 'Enfield 1', pages: 2 },
      { flight: 'Enfield 11', pages: 1 },
    ]);
  });

  it('works without knowing the mission’s own pages, and with nothing planned', () => {
    const d = pilotPages(null, PLANNED, FLIGHTS);
    expect(d[1].own.every((p) => p.source === 'added')).toBe(true);
    const none = pilotPages(EXISTING, [], FLIGHTS);
    expect(none[1].total).toBe(4);
    expect(none[1].added).toBe(0);
  });

  it('matches the mission’s folder names without regard to case', () => {
    const d = pilotPages({ shared: [], byType: { 'fa-18c_HORNET': ['a.png'] } }, [], FLIGHTS);
    expect(d[1].own.map((p) => p.name)).toEqual(['a.png']);
  });
});

describe('unusedTypeFolders', () => {
  it('lists pages for aircraft no client flies', () => {
    expect(unusedTypeFolders(EXISTING, FLIGHTS)).toEqual([{ type: 'F-16C_50', pages: 1 }]);
    expect(unusedTypeFolders(null, FLIGHTS)).toEqual([]);
  });
});

describe('pageOrder', () => {
  it('is file-name order ignoring case, digits before letters before underscore', () => {
    expect(['b.png', 'A.png', '_x.png', '10.png', '2.png'].sort(pageOrder)).toEqual(['10.png', '2.png', 'A.png', 'b.png', '_x.png']);
  });
});
