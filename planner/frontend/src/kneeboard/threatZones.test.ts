import { describe, it, expect } from 'vitest';
import { bearing, haversineDistance } from '../utils/navmath';
import {
  blobPath, buildThreatZones, bullseyeGrid, destination, gridLabels, ringStepNm, scaleBarNm,
  zoneFrame, type ThreatZone,
} from './threatZones';

const nm = (aLat: number, aLon: number, bLat: number, bLon: number) =>
  haversineDistance(aLat, aLon, bLat, bLon) / 1852;

const site = (lat: number, lon: number, category = 'medium') => ({ lat, lon, category });

const zone = (lat: number, lon: number, radiusNm = 8): ThreatZone =>
  ({ lat, lon, radiusNm, count: 1, worstCategory: 'medium', seed: 0 });

describe('destination', () => {
  it('goes the distance asked, on the bearing asked', () => {
    const [lat, lon] = destination(35, 36.4, 70, 120);
    expect(nm(35, 36.4, lat, lon)).toBeCloseTo(120, 3);
    expect(bearing(35, 36.4, lat, lon)).toBeCloseTo(70, 3);
  });

  it('due north is one degree of latitude per 60 nm', () => {
    const [lat, lon] = destination(10, 20, 0, 60);
    expect(lat).toBeCloseTo(11, 2);
    expect(lon).toBeCloseTo(20, 6);
  });
});

describe('buildThreatZones', () => {
  it('puts sites that are close together in one zone, and far ones in their own', () => {
    const zones = buildThreatZones([
      site(33.50, 36.30), site(33.55, 36.35), site(33.45, 36.25), // within a few km
      site(35.00, 38.00),                                          // 100+ nm away
    ]);
    expect(zones.map((z) => z.count)).toEqual([3, 1]);
  });

  it('colours a zone by the worst class inside it', () => {
    const [z] = buildThreatZones([site(33.5, 36.3, 'aaa'), site(33.52, 36.32, 'strategic'), site(33.48, 36.3, 'medium')]);
    expect(z.worstCategory).toBe('strategic');
  });

  it('skips a site with no position', () => {
    expect(buildThreatZones([{ lat: null, lon: null, category: 'medium' }, site(33.5, 36.3)])).toHaveLength(1);
  });

  it('never centres a zone on a lone site, and still keeps the site inside', () => {
    // A spread of lone sites: each is its own zone.
    const sites = Array.from({ length: 12 }, (_, i) => site(30 + i * 1.5, 36 + (i % 3)));
    const zones = buildThreatZones(sites);
    expect(zones).toHaveLength(12);
    zones.forEach((z, i) => {
      const off = nm(sites[i].lat, sites[i].lon, z.lat, z.lon);
      expect(off).toBeGreaterThanOrEqual(0.99);
      expect(off).toBeLessThanOrEqual(3.01);
      // The outline is pulled in by up to a quarter of the radius; the site
      // must be inside even where it is pulled in most.
      expect(off).toBeLessThan(z.radiusNm * 0.75);
    });
  });

  it('keeps every site of a spread-out zone inside its pulled-in outline', () => {
    // Sites strung out so the last one is about 20 km from the running middle.
    const sites = [site(33.50, 36.30), site(33.62, 36.30), site(33.74, 36.30), site(33.80, 36.30)];
    const zones = buildThreatZones(sites);
    expect(zones).toHaveLength(1);
    for (const s of sites) {
      expect(nm(s.lat, s.lon, zones[0].lat, zones[0].lon)).toBeLessThan(zones[0].radiusNm * 0.75);
    }
  });

  it('gives the same zones every time', () => {
    const sites = [site(33.5, 36.3), site(34.9, 37.1), site(36.2, 38.4)];
    expect(buildThreatZones(sites)).toEqual(buildThreatZones(sites));
  });

  it('does not size a zone by what is in it', () => {
    const lone = (category: string) => buildThreatZones([site(33.5, 36.3, category)])[0].radiusNm;
    expect(lone('strategic')).toBe(lone('aaa'));
  });
});

describe('zoneFrame', () => {
  it('is null with no zones', () => {
    expect(zoneFrame([], { lat: 35, lon: 36 })).toBeNull();
  });

  it('frames the zones, not the reach of what is in them', () => {
    // Two zones 120 nm apart north-south. The old frame took in a 125 nm
    // missile ring round each: 370 nm tall. This one is the zones and a margin.
    const f = zoneFrame([zone(33, 36.5), zone(35, 36.5)])!;
    const tallNm = (f.maxLat - f.minLat) * 60;
    expect(tallNm).toBeGreaterThan(120 + 16);
    expect(tallNm).toBeLessThan(160);
    expect(f.minLat).toBeLessThan(33 - 8 / 60);
    expect(f.maxLat).toBeGreaterThan(35 + 8 / 60);
    expect(f.bullseyeInFrame).toBe(false);
  });

  it('does not let one small zone fill the page', () => {
    const f = zoneFrame([zone(34, 37, 8)])!;
    const cos = Math.cos((34 * Math.PI) / 180);
    expect((f.maxLat - f.minLat) * 60).toBeGreaterThanOrEqual(60);
    expect((f.maxLon - f.minLon) * 60 * cos).toBeGreaterThanOrEqual(60);
  });

  it('brings a nearby bullseye into the map', () => {
    const f = zoneFrame([zone(33, 36.5), zone(35, 36.5)], { lat: 34, lon: 38.2 })!;
    expect(f.bullseyeInFrame).toBe(true);
    expect(f.maxLon).toBeGreaterThan(38.2);
  });

  it('leaves a far-off bullseye out rather than shrinking the picture', () => {
    const near = zoneFrame([zone(33, 36.5), zone(35, 36.5)])!;
    const f = zoneFrame([zone(33, 36.5), zone(35, 36.5)], { lat: 34, lon: 44 })!;
    expect(f.bullseyeInFrame).toBe(false);
    expect(f).toEqual(near);
  });

  it('ignores a bullseye with no position', () => {
    expect(zoneFrame([zone(33, 36.5)], { lat: undefined, lon: undefined })!.bullseyeInFrame).toBe(false);
    expect(zoneFrame([zone(33, 36.5)], null)!.bullseyeInFrame).toBe(false);
  });
});

describe('ring spacing and scale bar', () => {
  it('uses the closest ring spacing that still reads', () => {
    expect(ringStepNm(2.07)).toBe(20);  // the M2 page: 20 nm rings, 41 px apart
    expect(ringStepNm(1.0)).toBe(50);
    expect(ringStepNm(6)).toBe(5);
    expect(ringStepNm(0.01)).toBe(200);
  });

  it('picks a round scale bar of a useful length', () => {
    expect(scaleBarNm(1.56)).toBe(50);
    expect(scaleBarNm(8)).toBe(10);
  });
});

describe('bullseyeGrid', () => {
  const be = { lat: 35, lon: 36.4 };

  it('draws each ring at its range all the way round', () => {
    const g = bullseyeGrid(be, 20, 95);
    expect(g.rings.map((r) => r.nm)).toEqual([20, 40, 60, 80, 100]);
    for (const r of g.rings) {
      for (const [lat, lon] of r.pts) expect(nm(be.lat, be.lon, lat, lon)).toBeCloseTo(r.nm, 3);
    }
  });

  it('has a bearing line every 30 degrees, labelled with three digits', () => {
    const g = bullseyeGrid(be, 20, 60);
    expect(g.spokes.map((s) => s.label)).toEqual(
      ['000', '030', '060', '090', '120', '150', '180', '210', '240', '270', '300', '330']);
  });

  it('true grid: the 090 line runs true east', () => {
    const s = bullseyeGrid(be, 20, 60).spokes.find((x) => x.bearing === 90)!;
    expect(bearing(be.lat, be.lon, s.pts[0][0], s.pts[0][1])).toBeCloseTo(90, 3);
  });

  it('magnetic grid: with 4 degrees east variation the 090 line runs true 094', () => {
    const s = bullseyeGrid(be, 20, 60, 4).spokes.find((x) => x.bearing === 90)!;
    expect(bearing(be.lat, be.lon, s.pts[0][0], s.pts[0][1])).toBeCloseTo(94, 3);
    // West variation turns it the other way.
    const w = bullseyeGrid(be, 20, 60, -6).spokes.find((x) => x.bearing === 0)!;
    expect(bearing(be.lat, be.lon, w.pts[0][0], w.pts[0][1])).toBeCloseTo(354, 3);
  });

  it('does not run away on a silly reach', () => {
    expect(bullseyeGrid(be, 2, 1e6).rings).toHaveLength(60);
  });
});

describe('gridLabels', () => {
  // A flat map: 2 px per nm, bullseye in the middle of a 400 x 400 box.
  const be = { lat: 0, lon: 0 };
  const project = (lat: number, lon: number): [number, number] => [200 + lon * 120, 200 - lat * 120];
  const grid = bullseyeGrid(be, 20, 300);
  const { bearings, ranges } = gridLabels(grid, be, 0, project, 400, 400);

  it('labels every bearing, inside the map', () => {
    expect(bearings.map((b) => b.text).sort()).toEqual(grid.spokes.map((s) => s.label).sort());
    for (const b of bearings) {
      expect(b.x).toBeGreaterThanOrEqual(20);
      expect(b.x).toBeLessThanOrEqual(380);
      expect(b.y).toBeGreaterThanOrEqual(14);
      expect(b.y).toBeLessThanOrEqual(372);
    }
  });

  it('puts 000 at the top and 090 at the right', () => {
    const at = (text: string) => bearings.find((b) => b.text === text)!;
    expect(at('000').y).toBeLessThan(30);
    expect(at('000').x).toBeCloseTo(200, 0);
    expect(at('090').x).toBeGreaterThan(370);
    expect(at('180').y).toBeGreaterThan(360);
  });

  it('labels ranges up and down from the bullseye, clear of the bearing labels', () => {
    expect(ranges.length).toBeGreaterThan(0);
    for (const r of ranges) {
      expect(r.x).toBeCloseTo(200, 0);
      for (const b of bearings) expect(Math.hypot(b.x - r.x, b.y - r.y)).toBeGreaterThanOrEqual(30);
    }
    expect(ranges.map((r) => r.text)).toContain('20');
  });

  it('labels nothing for a bullseye that is off the map', () => {
    const off = gridLabels(grid, be, 0, (lat, lon) => [5000 + lon, 5000 - lat], 400, 400);
    expect(off.bearings).toEqual([]);
    expect(off.ranges).toEqual([]);
  });
});

describe('blobPath', () => {
  it('is a closed path that stays inside the nominal radius and outside three quarters of it', () => {
    const d = blobPath(100, 100, 40, 3);
    expect(d.startsWith('M ')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    // Control points are the anchors: all between 0.75 r and r from the middle.
    const anchors = [...d.matchAll(/Q ([\d.-]+) ([\d.-]+)/g)].map((m) => Math.hypot(+m[1] - 100, +m[2] - 100));
    expect(anchors).toHaveLength(12);
    for (const a of anchors) {
      expect(a).toBeGreaterThanOrEqual(29.9);
      expect(a).toBeLessThanOrEqual(40.1);
    }
  });

  it('is the same shape for the same seed, and a different one for another', () => {
    expect(blobPath(0, 0, 10, 5)).toBe(blobPath(0, 0, 10, 5));
    expect(blobPath(0, 0, 10, 5)).not.toBe(blobPath(0, 0, 10, 6));
  });
});
