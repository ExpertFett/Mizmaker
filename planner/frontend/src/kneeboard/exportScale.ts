/**
 * Kneeboard page size on export (v1.19.175).
 *
 * Every card is laid out at 600 x 850 and that never changes. On export the
 * page can be drawn at twice the pixel density ("Sharp"), which gives a
 * 1200 x 1700 PNG with the same layout: text and lines are crisper, map
 * backgrounds are the same tiles scaled up. Files come out about three times
 * larger (2.9x measured on a 21-page export), so Standard stays the default.
 */

export type ExportScale = 1 | 2;

export const CARD_W = 600;
export const CARD_H = 850;

/** The stored setting as a usable scale. Anything but 2 is Standard, so a
 *  settings blob from before the option existed still loads. */
export function exportScaleOf(v: unknown): ExportScale {
  return v === 2 ? 2 : 1;
}

/** Pixel size of an exported page. */
export function exportPixels(scale: ExportScale): { width: number; height: number } {
  return { width: CARD_W * scale, height: CARD_H * scale };
}

/** "600 × 850" */
export function exportSizeLabel(scale: ExportScale): string {
  const { width, height } = exportPixels(scale);
  return `${width} × ${height}`;
}
