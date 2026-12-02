import { describe, it, expect } from 'vitest';
import { declination, toMagnetic, variationText, type MagModel } from './magvar';
import igrf2015 from './__fixtures__/igrf2015.json';
import igrf2006 from './__fixtures__/igrf2006.json';

// The fixtures are what the backend sends (services/magvar.py) for 2015.0
// and for May 2006, from the IGRF-12 coefficients DCS itself ships.
const M2015 = igrf2015 as MagModel;
const M2006 = igrf2006 as MagModel;

describe('declination', () => {
  // Published check values of the World Magnetic Model 2015 at 2015.0, sea
  // level. WMM2015 and IGRF-12 are separate fits to the same field, so they
  // agree to a few tenths of a degree, not exactly.
  it.each([
    [80, 0, -3.85, 0.6],
    [0, 120, 0.57, 0.3],
    [-80, 240, 69.81, 0.9],
  ])('agrees with the WMM2015 check value at %d, %d', (lat, lon, want, tol) => {
    expect(Math.abs(declination(M2015, lat, lon) - want)).toBeLessThan(tol);
  });

  // What the DCS maps show, to the half degree (2015).
  it.each([
    ['Caucasus, Batumi', 41.61, 41.6, 6.3],
    ['Nevada, Nellis', 36.24, -115.03, 11.8],
    ['Persian Gulf, Al Dhafra', 24.25, 54.55, 1.9],
    ['Syria, Incirlik', 37.0, 35.43, 5.3],
  ])('%s', (_name, lat, lon, want) => {
    expect(Math.abs(declination(M2015, lat, lon) - want)).toBeLessThan(0.5);
  });

  it('follows the mission date: Syria had about a degree less in 2006', () => {
    const then = declination(M2006, 37.0, 35.43);
    const now = declination(M2015, 37.0, 35.43);
    expect(now - then).toBeGreaterThan(0.5);
    expect(now - then).toBeLessThan(1.5);
  });

  it('changes smoothly across a map', () => {
    const west = declination(M2015, 35, 32);
    const east = declination(M2015, 35, 40);
    expect(Math.abs(east - west)).toBeLessThan(2);
    expect(Math.abs(declination(M2015, 35, 36) - (west + east) / 2)).toBeLessThan(0.3);
  });

  it('altitude barely matters at flight levels', () => {
    expect(Math.abs(declination(M2015, 37, 35.4, 12) - declination(M2015, 37, 35.4, 0))).toBeLessThan(0.05);
  });
});

describe('toMagnetic', () => {
  it('subtracts east variation and wraps', () => {
    const v = declination(M2015, 36.24, -115.03);          // about 12 east
    expect(toMagnetic(90, M2015, 36.24, -115.03)).toBeCloseTo(90 - v, 6);
    expect(toMagnetic(5, M2015, 36.24, -115.03)).toBeCloseTo(365 - v, 6);
  });

  it('without a model the course stays true', () => {
    expect(toMagnetic(370, null, 0, 0)).toBe(10);
    expect(toMagnetic(-10, undefined, 0, 0)).toBe(350);
  });
});

describe('variationText', () => {
  it('prints east and west', () => {
    expect(variationText(5.26)).toBe('5.3°E');
    expect(variationText(-11.84)).toBe('11.8°W');
    expect(variationText(0.02)).toBe('0.0°');
  });
});
