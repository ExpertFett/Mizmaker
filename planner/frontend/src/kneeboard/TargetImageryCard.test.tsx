/**
 * Target imagery card: how units are drawn (v1.19.186).
 *
 * Standard chip: fixed-size symbols, said to be not to scale. Detail card on
 * the satellite layer: units at their real size, and a 120 m close-up.
 */

import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { TargetImageryCard } from './TargetImageryCard';
import { unitParts, shadowDirection } from './unitShapes';
import { unitFootprint } from './unitFootprints';
import { DEFAULT_OPTIONS } from './options';
import type { Dmpi } from '../store/dmpiStore';
import type { MissionGroup, MissionUnit } from '../types/mission';

const LAT = 35.0, LON = 36.4;
const M_LAT = 1 / 111320;                                   // one metre north, in degrees
const M_LON = 1 / (111320 * Math.cos((LAT * Math.PI) / 180));

const dmpi: Dmpi = {
  id: 'd1', name: 'SA-6 site', lat: LAT, lon: LON, elevation: 300,
  description: '', weaponDelivery: 'GPS/JDAM', notes: '',
};

const unit = (type: string, northM: number, eastM: number, heading = 0): MissionUnit => ({
  type, lat: LAT + northM * M_LAT, lon: LON + eastM * M_LON, heading_deg: heading,
} as MissionUnit);

const group = (category: string, units: MissionUnit[], coalition = 'red'): MissionGroup => ({
  groupId: 1, groupName: 'G', coalition, country: 'Syria', category, task: '',
  frequency: 0, modulation: 0, units, waypoints: [],
} as MissionGroup);

const SITE = [group('vehicle', [
  unit('Kub 1S91 str', 0, 0, 90),
  unit('Kub 2P25 ln', 30, 20, 45),
  unit('Kub 2P25 ln', -200, 150, 0),
  unit('Infantry AK', 10, -10),
])];

/** The page's words: tags and React's text markers taken out. */
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

const render = (props: Partial<Parameters<typeof TargetImageryCard>[0]> = {}) => renderToString(
  <TargetImageryCard dmpi={dmpi} index={1} total={1} groups={SITE} {...props} />);

describe('TargetImageryCard units', () => {
  it('standard chip: symbols only, and says they are not to scale', () => {
    const html = render();
    expect(html).not.toContain('data-units="to-scale"');
    expect(text(html)).toContain('4 units in frame (marks not to scale)');
    expect(text(html)).toContain('DETAIL — 700 m frame');
  });

  it('detail card: vehicles at real size, the soldier keeps a symbol', () => {
    const html = render({ detail: true });
    // One layer on the main picture and one in the close-up.
    expect(count(html, /data-units="to-scale"/g)).toBe(2);
    // Three vehicles on the main picture; two of them inside the 120 m close-up.
    expect(count(html, /data-unit="(rail|radar)"/g)).toBe(5);
    expect(text(html)).toContain('4 units added from the mission, 3 at real size');
    expect(text(html)).toContain('CLOSE-UP — 120 m frame');
    expect(text(html)).not.toContain('not to scale');
  });

  it('detail card: every unit sized says so without a count', () => {
    const html = render({ detail: true, groups: [group('vehicle', [unit('T-72B', 5, 5)])] });
    expect(text(html)).toContain('1 unit added from the mission, at real size');
  });

  it('detail card draws a unit east of the bounds that the wide picture still shows', () => {
    // The bounds reach 296 m east; the picture, wider than tall, about 370 m.
    const html = render({ detail: true, groups: [group('vehicle', [unit('T-72B', 0, 340)])] });
    expect(count(html, /data-unit="tank"/g)).toBe(1);
  });

  it('detail card scales the shape by the picture: about 0.76 px to the metre', () => {
    const html = render({ detail: true, groups: [group('vehicle', [unit('T-72B', 150, 0)])] });
    const scale = Number(/scale\(([\d.]+)\)/.exec(html)?.[1]);
    expect(scale).toBeGreaterThan(0.7);
    expect(scale).toBeLessThan(0.82);
  });

  it('detail card on the dark map layer keeps the symbols: no photograph to match', () => {
    const opts = { ...DEFAULT_OPTIONS, nav: { ...DEFAULT_OPTIONS.nav, mapLayer: 'dark' as const } };
    const html = render({ detail: true, opts });
    expect(html).not.toContain('data-units="to-scale"');
    expect(text(html)).toContain('(marks not to scale)');
  });

  it('an unknown static (a building) keeps its square on the detail card', () => {
    const html = render({ detail: true, groups: [group('static', [unit('Subsidiary structure 1', 0, 20)])] });
    expect(html).not.toContain('data-units="to-scale"');
  });
});

describe('unitParts', () => {
  const extent = (type: string, category: string) => {
    const fp = unitFootprint(type, category)!;
    const nums = unitParts(fp, type)[0].d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    return { fp, nums };
  };

  it('an aircraft outline spans its real length and wingspan', () => {
    // First part is the outline: absolute points, x then y.
    const { fp, nums } = extent('FA-18C_hornet', 'plane');
    const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(fp.widthM, 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(fp.lengthM, 1);
  });

  it('gives every shape at least one piece', () => {
    const cases: [string, string][] = [
      ['T-72B', 'vehicle'], ['BMP-2', 'vehicle'], ['Ural-375', 'vehicle'], ['2S19 Msta', 'vehicle'],
      ['Smerch', 'vehicle'], ['S-300PS 5P85C ln', 'vehicle'], ['Kub 2P25 ln', 'vehicle'],
      ['Kub 1S91 str', 'vehicle'], ['ZSU-23-4 Shilka', 'vehicle'], ['Su-27', 'plane'],
      ['B-52H', 'plane'], ['C-130', 'plane'], ['Mi-8MT', 'helicopter'], ['CH-47D', 'helicopter'],
      ['PERRY', 'ship'], ['CVN_71', 'ship'], ['KILO', 'ship'],
    ];
    for (const [type, category] of cases) {
      const fp = unitFootprint(type, category);
      expect(fp, type).not.toBeNull();
      const parts = unitParts(fp!, type);
      expect(parts.length, type).toBeGreaterThan(0);
      for (const p of parts) expect(p.d, type).not.toMatch(/NaN|Infinity/);
    }
  });
});

describe('shadowDirection', () => {
  it('falls north-west north of the equator and south-west south of it', () => {
    const [nx, ny] = shadowDirection(35);
    expect(nx).toBeLessThan(0);
    expect(ny).toBeLessThan(0);                              // up the page = north
    const [sx, sy] = shadowDirection(-52);
    expect(sx).toBeLessThan(0);
    expect(sy).toBeGreaterThan(0);
  });
});
