import { describe, it, expect, vi, afterEach } from 'vitest';
import { briefMinutes, hasOwnRoe, loadBriefLength, saveBriefLength, situationParts, toggleHeading, ownedRow } from './briefLength';
import cases from './__fixtures__/briefHeadings.json';

describe('situationParts', () => {
  // The same file is read by the backend's test_brief_trim.py: a heading the
  // tab lists must be one the renderer can find, or its tick does nothing.
  it.each(cases)('$name', ({ text, parts, loose, ownRoe }) => {
    expect(situationParts(text)).toEqual({ parts, loose });
    expect(hasOwnRoe(text)).toBe(!!ownRoe);
  });

  it('a ROE section that is ticked off is not on the slides', () => {
    expect(hasOwnRoe('ROE\nTight.', ['ROE'])).toBe(false);
  });
});

describe('briefMinutes', () => {
  const words = (n: number) => Array(n).fill('word').join(' ');
  const brief = {
    scenario: `SITUATION\n${words(700)}\n\nWHO IS WHO\n${words(1400)}`,
    situation_off: ['WHO IS WHO'],
    mission_flow: words(140), mission_flow_auto: words(140),
    weather_brief: 'Clear.',
    control_measures: [{ kind: 'BULLSEYE' }, { kind: 'TANKER TRACK' }],
    air_threats: [{}], flights: Array(25).fill({}), package_timeline: [{}], comms: [{}],
    tanker_assignments: [{}], timeline: [{ estimated: false }], roe: {},
  };

  it('counts the text as read and a fixed time for each map and table', () => {
    // 700 words, and 9 slides: weather, route, surface, air, flights, comms, AAR, timeline, ROE.
    expect(briefMinutes(brief, 'short')).toBe(Math.round(5 + 9 * 0.75));
    // 2,240 words, and 13 slides: control measures, package timeline and two more of flights.
    expect(briefMinutes(brief, 'full')).toBe(Math.round(16 + 13 * 0.75));
  });

  it('goes down with a slide or a heading taken off, and up with one put back', () => {
    const at = briefMinutes(brief, 'short');
    expect(briefMinutes(brief, 'short', new Set(['situation']))).toBe(at - 5);
    expect(briefMinutes({ ...brief, situation_off: [] }, 'short')).toBe(at + 10);
  });

  it('leaves out the standard ROE page beside the mission\'s own ROE, until it is edited', () => {
    const own = { ...brief, scenario: `ROE\n${words(700)}`, situation_off: [] };
    const at = (roe: object) => briefMinutes({ ...own, roe }, 'full', new Set(['weather', 'threats', 'comms']));
    expect(at({ stock: true })).toBeLessThan(at({ stock: false }));
  });

  it('copes with a brief that has next to nothing in it', () => {
    expect(briefMinutes({}, 'short')).toBe(2);
  });
});

describe('toggleHeading', () => {
  it('takes a heading off and puts it back without touching the others', () => {
    expect(toggleHeading(['ROE'], 'SUPPORT')).toEqual(['ROE', 'SUPPORT']);
    expect(toggleHeading(['ROE', 'SUPPORT'], 'ROE')).toEqual(['SUPPORT']);
  });
});

describe('ownedRow', () => {
  it('keeps a guessed timeline row once it is typed in', () => {
    const prev = { phase: 'TOT', time_zulu: '0630Z', note: '', estimated: true };
    expect(ownedRow('timeline', prev, { ...prev, time_zulu: '0641Z' }).estimated).toBe(false);
  });

  it('prints a site under the name typed for it', () => {
    const prev = { name: 'SYR-1', composition: '1× SNR_75V', system: 'SA-2', also: ['AAA'], range_km: 44 };
    expect(ownedRow('threats', prev, { ...prev, name: 'Old Fan Song' }))
      .toMatchObject({ name: 'Old Fan Song', composition: '', system: '', also: [] });
  });

  it('prints the range typed for a site in miles as well', () => {
    const prev = { name: 'SYR-1', system: 'SA-2', range_km: 44.4, range_nm: 24 };
    expect(ownedRow('threats', prev, { ...prev, range_km: 18.52 })).toMatchObject({ range_nm: 10, system: 'SA-2' });
  });

  it('leaves the marks alone when something else on the row changes', () => {
    const sam = { name: 'SYR-1', system: 'SA-2', range_km: 44 };
    expect(ownedRow('threats', sam, { ...sam, range_km: 40 }).system).toBe('SA-2');
    const air = { composition: '2× Il-76', weapons: '— (none)', notes: '', unarmed: true };
    expect(ownedRow('air_threats', air, { ...air, notes: 'x' }).unarmed).toBe(true);
    expect(ownedRow('air_threats', air, { ...air, weapons: 'tail gun' }).unarmed).toBe(false);
  });
});

describe('the saved length', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is Short until Full is picked, also where nothing can be saved', () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => { saved.set(k, v); },
    });
    expect(loadBriefLength()).toBe('short');
    saveBriefLength('full');
    expect(loadBriefLength()).toBe('full');

    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } });
    saveBriefLength('full');
    expect(loadBriefLength()).toBe('short');
  });
});
