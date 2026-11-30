/**
 * Shared colour palettes.
 *
 * One slate family ("Modern ops console", v1.19.168):
 *
 *   EDITOR — the Editor / Plan shell (sidebar, tabs, forms). Mirrors the
 *            CSS variables in theme/global.css.
 *   LIVE   — the floating panels over the Live map, the Guide and other
 *            overlays (same slate, slightly translucent).
 *
 * New code should take colours from here instead of hard-coding hex.
 * Older files still carry inline values; migrate them as they're touched.
 * A file that needs a slightly different shade spreads the palette and
 * overrides that key, e.g. `const C = { ...LIVE, bg: 'rgba(13,19,29,0.92)' }`,
 * so the difference is visible at a glance.
 */

export const EDITOR = {
  bg: '#0e1116',
  panel: '#14181f',
  surface: '#191e26',
  surface2: '#1f2630',
  border: '#28303b',
  borderHi: '#37414f',
  text: '#e4e8ed',
  textSoft: '#c1c8d1',
  textDim: '#9ba5b2',
  textMuted: '#7d8795',
  accent: '#4a9eff',
  accentSoft: 'rgba(74, 158, 255, 0.12)',
  onAccent: '#06121f',
  ok: '#3fb950',
  warn: '#d29922',
  danger: '#d95050',
  /** Logo orange — brand moments only (wordmark, landing). */
  brand: '#ff8a1f',
} as const;

/** Floating panels over the Live map. Same slate family as EDITOR, drawn
 *  slightly translucent so the map reads through. */
export const LIVE = {
  bg: 'rgba(20, 24, 31, 0.96)',
  bgSolid: '#14181f',
  border: '#28303b',
  borderHi: '#3b6ea8',
  accent: '#4a9eff',
  accentDim: 'rgba(74,158,255,0.18)',
  text: '#e4e8ed',
  textDim: '#9ba5b2',
  /** Alias of textDim (some panels use the short name). */
  dim: '#9ba5b2',
  red: '#e0554f',
  green: '#3fb950',
  blue: '#5a9fd4',
  amber: '#ffd24a',
  neutral: '#aeb6c2',
} as const;

/** Corner radii — chips/badges, controls, cards. Pills use 999. */
export const RADIUS = { chip: 4, control: 6, card: 8 } as const;

export const FONT_MONO = "'B612 Mono', 'Consolas', monospace";
