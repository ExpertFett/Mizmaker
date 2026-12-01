import { describe, expect, it } from 'vitest';
import type { AtcRow, AtcState } from '../../api/atc';
import {
  agoLabel, atisLine, configSnippet, countAtc, fmtMhz, heldFor, heldRows, linkStatus, visibleFields,
} from './atcModel';

const row = (key: string, titles: string, over: Partial<AtcRow> = {}): AtcRow => ({
  key, mhz: Number(key.split('@')[1]), titles, held: false, who: '', since: 0, log: [], tuned: [], ...over,
});

const STATE: AtcState = {
  fields: [
    { field: 'Incirlik', live: true, atis: null, rows: [
      row('Incirlik@360.100', 'Tower'),
      row('Incirlik@340.775', 'Approach / Final (PAR)', { held: true, who: 'Fett', since: 2000 }),
    ] },
    { field: 'Adana Sakirpasa', live: false, atis: null, rows: [row('Adana Sakirpasa@251.250', 'Tower')] },
    { field: 'Hatay', live: false, atis: null, rows: [
      row('Hatay@250.300', 'Tower', { held: true, who: 'Dutch', since: 1000 }),
    ] },
  ],
};

describe('countAtc', () => {
  it('counts frequencies, holds and live airfields', () => {
    expect(countAtc(STATE)).toEqual({ rows: 4, off: 2, fields: 3, liveFields: 1 });
  });
  it('is all zero with nothing reported yet', () => {
    expect(countAtc(null)).toEqual({ rows: 0, off: 0, fields: 0, liveFields: 0 });
  });
});

describe('heldRows', () => {
  it('lists every frequency a human has, oldest first', () => {
    expect(heldRows(STATE).map((h) => `${h.field} ${h.row.who}`)).toEqual(['Hatay Dutch', 'Incirlik Fett']);
  });
});

describe('visibleFields', () => {
  it('hides quiet airfields, but never one where the AI is off', () => {
    expect(visibleFields(STATE, '', false).map((f) => f.field)).toEqual(['Incirlik', 'Hatay']);
  });
  it('shows everything when asked', () => {
    expect(visibleFields(STATE, '', true)).toHaveLength(3);
  });
  it('a search looks in quiet airfields too: name, frequency, position, controller', () => {
    expect(visibleFields(STATE, 'adana', false).map((f) => f.field)).toEqual(['Adana Sakirpasa']);
    expect(visibleFields(STATE, '251.2', false).map((f) => f.field)).toEqual(['Adana Sakirpasa']);
    expect(visibleFields(STATE, 'approach', false).map((f) => f.field)).toEqual(['Incirlik']);
    expect(visibleFields(STATE, 'dutch', false).map((f) => f.field)).toEqual(['Hatay']);
    expect(visibleFields(STATE, 'zzz', true)).toEqual([]);
  });
});

describe('wording', () => {
  it('fmtMhz keeps three places', () => {
    expect(fmtMhz(360.1)).toBe('360.100');
    expect(fmtMhz(121.5)).toBe('121.500');
    expect(fmtMhz(NaN)).toBe('?');
  });
  it('heldFor', () => {
    expect(heldFor(0, 5000)).toBe('');
    expect(heldFor(1000, 1030)).toBe('just now');
    expect(heldFor(1000, 1000 + 4 * 60 + 10)).toBe('4 min');
    expect(heldFor(1000, 1000 + 3600)).toBe('1 h');
    expect(heldFor(1000, 1000 + 80 * 60)).toBe('1 h 20 min');
    expect(heldFor(2000, 1000)).toBe('just now');      // clocks that disagree never go negative
  });
  it('agoLabel', () => {
    expect(agoLabel(null)).toBe('never');
    expect(agoLabel(2.6)).toBe('3 s ago');
    expect(agoLabel(125)).toBe('2 min ago');
    expect(agoLabel(7300)).toBe('2 h ago');
  });
  it('atisLine', () => {
    expect(atisLine(null)).toBe('');
    expect(atisLine({ letter: 'B', mhz: [122.1], text: '', card: [['Runway', '05'], ['Wind', '100/08'], ['Altimeter', '']] }))
      .toBe('Info B · Runway 05 · Wind 100/08');
  });
});

describe('linkStatus', () => {
  it('tells never-paired, never-seen, connected and gone quiet apart', () => {
    expect(linkStatus(null)).toBe('unpaired');
    expect(linkStatus({ paired: false, online: false, lastSeenS: null })).toBe('unpaired');
    expect(linkStatus({ paired: true, online: false, lastSeenS: null })).toBe('waiting');
    expect(linkStatus({ paired: true, online: true, lastSeenS: 1 })).toBe('online');
    expect(linkStatus({ paired: true, online: false, lastSeenS: 300 })).toBe('offline');
  });
});

describe('configSnippet', () => {
  it('is the two config lines, quoted as JSON', () => {
    expect(configSnippet('https://dcsopt.up.railway.app', 'atc1.x.y'))
      .toBe('"opt_url": "https://dcsopt.up.railway.app",\n"opt_key": "atc1.x.y"');
  });
});
