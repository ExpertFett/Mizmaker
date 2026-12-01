import { describe, expect, it } from 'vitest';
import { exportPixels, exportScaleOf, exportSizeLabel } from './exportScale';

describe('exportScaleOf', () => {
  it('is Standard unless the setting is exactly 2', () => {
    expect(exportScaleOf(2)).toBe(2);
    expect(exportScaleOf(1)).toBe(1);
    // settings saved before the option existed, or damaged ones
    expect(exportScaleOf(undefined)).toBe(1);
    expect(exportScaleOf(null)).toBe(1);
    expect(exportScaleOf('2')).toBe(1);
    expect(exportScaleOf(3)).toBe(1);
    expect(exportScaleOf(0)).toBe(1);
  });
});

describe('exportPixels', () => {
  it('keeps the 600 x 850 page and doubles it for Sharp', () => {
    expect(exportPixels(1)).toEqual({ width: 600, height: 850 });
    expect(exportPixels(2)).toEqual({ width: 1200, height: 1700 });
  });
  it('labels the size', () => {
    expect(exportSizeLabel(1)).toBe('600 × 850');
    expect(exportSizeLabel(2)).toBe('1200 × 1700');
  });
});
