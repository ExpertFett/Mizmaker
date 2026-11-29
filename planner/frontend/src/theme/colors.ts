/**
 * Shared colour palettes.
 *
 * Two looks live side by side in the app:
 *
 *   EDITOR — the neutral-grey Editor / Plan shell (sidebar, tabs, forms).
 *   LIVE   — the navy "terminal" look used by the Live panels, the Guide
 *            and other floating overlays.
 *
 * New code should take colours from here instead of hard-coding hex.
 * Older files still carry inline values; migrate them as they're touched.
 * A file that needs a slightly different shade spreads the palette and
 * overrides that key, e.g. `const C = { ...LIVE, bg: 'rgba(13,19,29,0.92)' }`,
 * so the difference is visible at a glance.
 */

export const EDITOR = {
  bg: '#1a1a1a',
  panel: '#222222',
  surface: '#262626',
  border: '#3a3a3a',
  borderHi: '#4a4a4a',
  text: '#e0e0e0',
  textSoft: '#cccccc',
  textDim: '#aaaaaa',
  accent: '#4a8fd4',
  ok: '#3fb950',
  warn: '#d29922',
  danger: '#d95050',
} as const;

export const LIVE = {
  bg: 'rgba(13,19,29,0.96)',
  bgSolid: '#0d131d',
  border: '#243349',
  borderHi: '#3a6ea5',
  accent: '#4a9eff',
  accentDim: 'rgba(74,158,255,0.18)',
  text: '#dce6f2',
  textDim: '#8aa0ba',
  /** Alias of textDim (some panels use the short name). */
  dim: '#8aa0ba',
  red: '#e0554f',
  green: '#3fb950',
  blue: '#5a9fd4',
  amber: '#ffd24a',
  neutral: '#bbbbbb',
} as const;
