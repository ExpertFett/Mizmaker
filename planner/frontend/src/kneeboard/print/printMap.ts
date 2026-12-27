/**
 * Map helpers for the print pack: the area a map shows, and label placing
 * that keeps names off each other.
 */

import type { LL } from './packData';

const NM_PER_DEG = 60;

/** Bounds around points, padded, never smaller than `minSpanNm` across. */
export function boundsAround(points: LL[], padFrac = 0.12, minSpanNm = 30): {
  minLat: number; maxLat: number; minLon: number; maxLon: number;
} | null {
  if (points.length === 0) return null;
  let minLat = Math.min(...points.map((p) => p.lat));
  let maxLat = Math.max(...points.map((p) => p.lat));
  let minLon = Math.min(...points.map((p) => p.lon));
  let maxLon = Math.max(...points.map((p) => p.lon));
  const midLat = (minLat + maxLat) / 2;
  const cos = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
  const minLatSpan = minSpanNm / NM_PER_DEG;
  const minLonSpan = minSpanNm / (NM_PER_DEG * cos);
  if (maxLat - minLat < minLatSpan) {
    const c = (maxLat + minLat) / 2; minLat = c - minLatSpan / 2; maxLat = c + minLatSpan / 2;
  }
  if (maxLon - minLon < minLonSpan) {
    const c = (maxLon + minLon) / 2; minLon = c - minLonSpan / 2; maxLon = c + minLonSpan / 2;
  }
  const pLat = (maxLat - minLat) * padFrac;
  const pLon = (maxLon - minLon) * padFrac;
  return { minLat: minLat - pLat, maxLat: maxLat + pLat, minLon: minLon - pLon, maxLon: maxLon + pLon };
}

export interface LabelWant {
  key: string;
  /** Anchor point in map pixels. */
  x: number;
  y: number;
  text: string;
  size: number;
  bold?: boolean;
  /** Higher places first and wins a clash. */
  priority: number;
  /** Clearance around the anchor (the symbol's radius). */
  gap?: number;
}

export interface PlacedLabel {
  key: string;
  x: number;
  y: number;
  text: string;
  size: number;
  bold?: boolean;
  anchor: 'start' | 'middle' | 'end';
}

interface Box { x0: number; y0: number; x1: number; y1: number }

const hit = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/** Rough width of a Verdana string. */
export function textW(text: string, size: number, bold = false): number {
  return text.length * size * (bold ? 0.66 : 0.6);
}

/**
 * Place labels greedily, most important first: right of the point, then
 * left, above, below. A label that fits nowhere is dropped rather than
 * printed over another. `blocked` are boxes already taken (legend, scale).
 */
export function placeLabels(wants: LabelWant[], w: number, h: number, blocked: Box[] = []): PlacedLabel[] {
  const taken: Box[] = [...blocked];
  const out: PlacedLabel[] = [];
  for (const l of [...wants].sort((a, b) => b.priority - a.priority)) {
    const tw = textW(l.text, l.size, l.bold);
    const th = l.size * 1.15;
    const g = (l.gap ?? 4) + 2;
    const tries: { box: Box; x: number; y: number; anchor: PlacedLabel['anchor'] }[] = [
      { anchor: 'start', x: l.x + g, y: l.y + th * 0.35, box: { x0: l.x + g, y0: l.y - th * 0.65, x1: l.x + g + tw, y1: l.y + th * 0.45 } },
      { anchor: 'end', x: l.x - g, y: l.y + th * 0.35, box: { x0: l.x - g - tw, y0: l.y - th * 0.65, x1: l.x - g, y1: l.y + th * 0.45 } },
      { anchor: 'middle', x: l.x, y: l.y - g - 1, box: { x0: l.x - tw / 2, y0: l.y - g - th, x1: l.x + tw / 2, y1: l.y - g } },
      { anchor: 'middle', x: l.x, y: l.y + g + th * 0.8, box: { x0: l.x - tw / 2, y0: l.y + g, x1: l.x + tw / 2, y1: l.y + g + th } },
      { anchor: 'start', x: l.x + g, y: l.y + g + th * 0.8, box: { x0: l.x + g, y0: l.y + g, x1: l.x + g + tw, y1: l.y + g + th } },
      { anchor: 'end', x: l.x - g, y: l.y - g - 1, box: { x0: l.x - g - tw, y0: l.y - g - th, x1: l.x - g, y1: l.y - g } },
    ];
    const ok = tries.find((t) => t.box.x0 >= 2 && t.box.y0 >= 2 && t.box.x1 <= w - 2 && t.box.y1 <= h - 2
      && !taken.some((b) => hit(b, t.box)));
    if (!ok) continue;
    taken.push(ok.box);
    out.push({ key: l.key, x: ok.x, y: ok.y, text: l.text, size: l.size, bold: l.bold, anchor: ok.anchor });
  }
  return out;
}

/** A tidy scale-bar length for a map drawn at `pxPerNm`. */
export function scaleNm(pxPerNm: number, targetPx = 110): number {
  const raw = targetPx / Math.max(pxPerNm, 1e-6);
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500];
  return steps.reduce((best, s) => (Math.abs(s - raw) < Math.abs(best - raw) ? s : best), steps[0]);
}
