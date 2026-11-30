/**
 * General-purpose icon set (v1.19.169).
 *
 * One stroke-only family for buttons, headers, lists and empty states —
 * the same idiom as icons/TabIcons.tsx (16x16 grid, round caps, no fills,
 * currentColor), so the sidebar and the rest of the UI read as one set.
 * Replaces the emoji that used to stand in for icons.
 *
 *   <Icon name="download" />            scales with the text it sits in
 *   <Icon name="trash" size={16} />
 *
 * Icons are decorative by default (aria-hidden). Give an icon-only button
 * an aria-label / title itself.
 */

import type { CSSProperties } from 'react';

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

const PATHS = {
  // ── actions ──
  plus: ['M8 3.5v9M3.5 8h9'],
  minus: ['M3.5 8h9'],
  x: ['M4 4l8 8M12 4l-8 8'],
  check: ['M3.5 8.5l3 3 6-7'],
  'chevron-down': ['M4 6l4 4 4-4'],
  'chevron-up': ['M4 10l4-4 4 4'],
  'chevron-right': ['M6 4l4 4-4 4'],
  'chevron-left': ['M10 4L6 8l4 4'],
  'arrow-right': ['M3 8h10M9 4l4 4-4 4'],
  'arrow-left': ['M13 8H3M7 4L3 8l4 4'],
  external: ['M9.5 3H13v3.5M13 3L7.5 8.5M11 9.5V13H3V5h3.5'],
  download: ['M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10'],
  upload: ['M8 11V3M4.5 6L8 2.5 11.5 6M3 13.5h10'],
  refresh: ['M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3'],
  reset: ['M3 8a5 5 0 1 0 1.5-3.5M3 2.5v3h3'],
  history: ['M2.5 8a5.5 5.5 0 1 0 1.7-4M2.5 3v3h3M8 5.2V8l2 1.5'],
  repeat: ['M3 7V6a2 2 0 0 1 2-2h7.5M10.5 2l2 2-2 2M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2'],
  trash: ['M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5M6.75 7v3.5M9.25 7v3.5'],
  edit: ['M2.5 13.5l.8-3.2L10.6 3l2.4 2.4-7.3 7.3zM9 4.6l2.4 2.4'],
  copy: ['M5.5 5.5h8v8h-8zM3 10.5h-.5v-8h8V3'],
  save: ['M3 2.5h8l2.5 2.5v8.5H3zM5.5 2.5V6H10V2.5M5.5 13.5v-4h5v4'],
  search: [circle(7, 7, 4.5), 'M10.5 10.5L14 14'],
  settings: ['M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7', circle(10.5, 4.5, 1.5), circle(5.5, 11.5, 1.5)],
  logout: ['M6.5 2.5h-4v11h4M10 5l3 3-3 3M13 8H6'],
  maximize: ['M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3'],
  minimize: ['M6 3v3H3M13 6h-3V3M10 13v-3h3M3 10h3v3'],
  pointer: ['M3.5 2.5l9 4.2-3.8 1.3L7.4 12z'],
  crosshair: [circle(8, 8, 4.5), 'M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3'],
  grid: ['M2.5 2.5h11v11h-11zM2.5 8h11M8 2.5v11'],
  dot: [circle(8, 8, 3)],
  play: ['M5 3l8 5-8 5z'],
  pause: ['M5.5 3.5v9M10.5 3.5v9'],
  // ── status ──
  warning: ['M8 2.5L14 13H2zM8 6.5v3M8 11.3v.2'],
  info: [circle(8, 8, 6), 'M8 7.5V11M8 5v.2'],
  help: [circle(8, 8, 6), 'M6.3 6.2a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.4M8 11.4v.2'],
  'check-circle': [circle(8, 8, 6), 'M5.5 8.2l1.8 1.8 3.2-3.6'],
  'x-circle': [circle(8, 8, 6), 'M6 6l4 4M10 6l-4 4'],
  lock: ['M4 7.5h8v6H4zM5.5 7.5v-2a2.5 2.5 0 0 1 5 0v2'],
  unlock: ['M4 7.5h8v6H4zM5.5 7.5v-2a2.5 2.5 0 0 1 4.9-.7'],
  eye: ['M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z', circle(8, 8, 2)],
  'eye-off': ['M2 2l12 12M6.6 3.7A6 6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-2 2.5M9.9 12.2a6 6 0 0 1-1.9.3C4 12.5 1.5 8 1.5 8a11 11 0 0 1 2.6-3M6.6 6.6a2 2 0 0 0 2.8 2.8'],
  star: ['M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z'],
  // ── objects ──
  key: [circle(5, 11, 2.5), 'M7 9l6-6M11 5l1.5 1.5M9.5 6.5L11 8'],
  bolt: ['M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z'],
  sparkles: ['M7 2.5l1.2 3.3L11.5 7 8.2 8.2 7 11.5 5.8 8.2 2.5 7l3.3-1.2zM12 10l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z'],
  file: ['M4 1.5h5l3 3v10H4zM9 1.5v3h3'],
  folder: ['M2 4h4l1.5 1.5H14V13H2z'],
  box: ['M2.5 5L8 2l5.5 3v6L8 14l-5.5-3zM2.5 5L8 8l5.5-3M8 8v6'],
  clipboard: ['M4 3h8v11H4zM6 3V2h4v1M6 7h4M6 9.5h4'],
  book: ['M2.5 3h4A1.5 1.5 0 0 1 8 4.5V13a1.5 1.5 0 0 0-1.5-1.5h-4zM13.5 3h-4A1.5 1.5 0 0 0 8 4.5V13a1.5 1.5 0 0 1 1.5-1.5h4z'],
  paperclip: ['M12.5 7.5l-5 5a3 3 0 0 1-4.2-4.2l5.5-5.5a2 2 0 0 1 2.8 2.8L6.2 11a1 1 0 0 1-1.4-1.4l4.7-4.7'],
  tag: ['M2.5 2.5h5l6 6-5 5-6-6z', circle(5.5, 5.5, 0.6)],
  clock: [circle(8, 8, 6), 'M8 4.5V8l2.5 1.5'],
  palette: ['M8 2a6 6 0 1 0 0 12c1 0 1.5-.6 1.5-1.3 0-.9-.6-1.2-.6-2 0-.8.6-1.2 1.4-1.2H12a2 2 0 0 0 2-2C14 4.4 11.3 2 8 2z', 'M5.2 8v.2M6.3 5.2v.2M9.5 4.6v.2'],
  wrench: ['M10.5 2.5a3 3 0 0 0-3.8 3.8L2.5 10.5v3h3l4.2-4.2a3 3 0 0 0 3.8-3.8l-2 2-2-.5-.5-2z'],
  phone: ['M5 1.5h6v13H5zM7.5 12.5h1'],
  home: ['M2.5 7.5L8 2.5l5.5 5M4 6.5v7h8v-7M6.5 13.5v-4h3v4'],
  user: [circle(8, 5.5, 2.5), 'M3 13.5a5 5 0 0 1 10 0'],
  bot: ['M3.5 6h9v7h-9zM8 6V3.6M6 9v1M10 9v1M2 9v2M14 9v2', circle(8, 2.8, 0.8)],
  bug: ['M5.5 6a2.5 2.5 0 0 1 5 0v4.5a2.5 2.5 0 0 1-5 0zM3 8h2.5M10.5 8H13M3.5 4.5L5.7 6M12.5 4.5L10.3 6M3.5 12.5l2.2-1.5M12.5 12.5l-2.2-1.5'],
  moon: ['M13 9.5A5.5 5.5 0 1 1 6.5 3 4.5 4.5 0 0 0 13 9.5z'],
  sun: [circle(8, 8, 3), 'M8 1.5V3M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1'],
  layers: ['M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3'],
  // ── weather ──
  cloud: ['M4.5 12.5h7a2.5 2.5 0 0 0 .5-4.95A4 4 0 0 0 4.3 6.6a3 3 0 0 0 .2 5.9z'],
  'cloud-sun': ['M5 1.8v1M1.8 5h1M2.8 2.8l.7.7M7.4 2.6l-.5.6M3.5 6.6a2.2 2.2 0 1 1 3.4-2.5', 'M6.5 13.5h5a2 2 0 0 0 .3-3.98A3.2 3.2 0 0 0 5.6 9.2a2.2 2.2 0 0 0 .9 4.3z'],
  'cloud-rain': ['M4.5 10h7a2.5 2.5 0 0 0 .5-4.95A4 4 0 0 0 4.3 4.1 3 3 0 0 0 4.5 10z', 'M5.5 12l-.7 1.8M8.3 12l-.7 1.8M11.1 12l-.7 1.8'],
  'cloud-snow': ['M4.5 10h7a2.5 2.5 0 0 0 .5-4.95A4 4 0 0 0 4.3 4.1 3 3 0 0 0 4.5 10z', 'M5.5 12.6v.2M8 13.8v.2M10.5 12.6v.2M6.7 14.6v.1M9.3 12v.1'],
  'cloud-bolt': ['M4.5 10h7a2.5 2.5 0 0 0 .5-4.95A4 4 0 0 0 4.3 4.1 3 3 0 0 0 4.5 10z', 'M8.6 10.5L7 12.8h2L7.6 15'],
  fog: ['M4.4 7.6a3.2 3.2 0 0 1 6.2-1 2.3 2.3 0 0 1 1.5 1', 'M2.5 10.2h11M4 12.8h8'],
  snowflake: ['M8 1.5v13M2.4 4.75l11.2 6.5M13.6 4.75L2.4 11.25M6.5 2.6L8 4.1l1.5-1.5M6.5 13.4L8 11.9l1.5 1.5'],
  waves: ['M1.5 6c1.1-1.3 2.2-1.3 3.3 0s2.2 1.3 3.2 0 2.2-1.3 3.3 0 2.1 1.3 3.2 0M1.5 10.5c1.1-1.3 2.2-1.3 3.3 0s2.2 1.3 3.2 0 2.2-1.3 3.3 0 2.1 1.3 3.2 0'],
  sunrise: ['M1.5 12.5h13M4 12.5a4 4 0 0 1 8 0M8 5.5V2.5M6.5 4L8 2.5 9.5 4M2.8 7.3l1.3 1.3M13.2 7.3l-1.3 1.3'],
  sunset: ['M1.5 12.5h13M4 12.5a4 4 0 0 1 8 0M8 2.5v3M6.5 4L8 5.5 9.5 4M2.8 7.3l1.3 1.3M13.2 7.3l-1.3 1.3'],
  // ── comms ──
  chat: ['M2.5 3.5h11V11H7l-3 2.5V11H2.5z'],
  mic: ['M6 3.5a2 2 0 0 1 4 0v4a2 2 0 0 1-4 0zM3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5M5.5 14.5h5'],
  volume: ['M2.5 6H5l3.5-3v10L5 10H2.5zM11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.7a6 6 0 0 1 0 8.6'],
  radio: ['M2.5 6h11v7.5h-11zM4 6l7-3.5M4.5 8.5h3M4.5 11h3', circle(10.5, 9.75, 1.6)],
  signal: ['M8 13v.2M5.5 10.6a3.5 3.5 0 0 1 5 0M3.5 8.3a6.4 6.4 0 0 1 9 0M1.5 6a9.3 9.3 0 0 1 13 0'],
  // ── mission / military ──
  map: ['M2 4l4-2 4 2 4-2v10l-4 2-4-2-4 2zM6 2v10M10 4v10'],
  pin: ['M8 14.5s4.5-4.2 4.5-7.7a4.5 4.5 0 0 0-9 0c0 3.5 4.5 7.7 4.5 7.7z', circle(8, 6.7, 1.6)],
  target: [circle(8, 8, 6), circle(8, 8, 2.5), 'M8 1v2M8 13v2M1 8h2M13 8h2'],
  route: [circle(3.5, 12.5, 1.5), circle(12.5, 3.5, 1.5), 'M5 12.5h4a2.5 2.5 0 0 0 0-5H7a2.5 2.5 0 0 1 0-5h4'],
  ruler: ['M2 11l9-9 3 3-9 9zM5 8l1.2 1.2M7 6l1.2 1.2M9 4l1.2 1.2'],
  radar: [circle(8, 8, 6), 'M8 8l4.2-4.2M8 4.8A3.2 3.2 0 0 0 4.8 8', circle(8, 8, 0.5)],
  plane: ['M8 1.5c.6 0 1 .6 1 1.5v3l5 3v1.5L9 9v3l1.5 1.2v.8L8 13.2 5.5 14v-.8L7 12V9l-5 1.5V9l5-3V3c0-.9.4-1.5 1-1.5z'],
  helicopter: ['M3 3.5h10M8 3.5v2M4.5 5.5H9a3 3 0 0 1 3 3v1H7L4.5 7.5zM4.5 6.5h-3M1.5 5v3M6 12.5h6.5M7.5 9.5v3M10.5 9.5v3'],
  truck: ['M1.5 4.5h8v6h-8zM9.5 6.5h3l2 2v2h-5', circle(4.5, 11.5, 1.3), circle(11.5, 11.5, 1.3)],
  ship: ['M2 10l1.2 3.5h9.6L14 10zM4 10V7h8v3M6.5 7V4.5h3V7M8 4.5v-2'],
  anchor: [circle(8, 3.5, 1.5), 'M8 5v9M5.5 8h5M3 10.5C3.5 12.7 5.5 14 8 14s4.5-1.3 5-3.5'],
  shield: ['M8 1.5l5 2v4c0 3.2-2.2 5.6-5 7-2.8-1.4-5-3.8-5-7v-4z'],
  tower: ['M5.5 5h5l-.7 3H6.2zM4.5 5h7M8 2.5V5M6.5 8l-1 6h5l-1-6'],
  wind: ['M2 6h7.5a2 2 0 1 0-2-2M2 9h10a2 2 0 1 1-2 2M2 12h4'],
  mountain: ['M1.5 13l4.5-8.5 3 5.2 1.6-2.4L14.5 13z'],
  rings: [circle(8, 8, 6), circle(8, 8, 3.2), 'M8 8v.2'],
  burst: ['M8 1.5l1.3 3.6 3.3-1.9-1.3 3.6L14.5 8l-3.4 1 1.6 3.4-3.4-1.5L8 14.5l-1.3-3.6-3.4 1.5L4.9 9 1.5 8l3.2-1.2-1.3-3.6 3.3 1.9z'],
  circle: [circle(8, 8, 5.5)],
  hexagon: ['M8 2l5.2 3v6L8 14l-5.2-3V5z'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = '1.15em', style, className, title }: {
  name: IconName;
  /** px number, or a CSS length. Default scales with the surrounding text. */
  size?: number | string;
  style?: CSSProperties;
  className?: string;
  /** Sets an accessible name; omit for decorative icons. */
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ display: 'inline-block', verticalAlign: '-0.16em', flexShrink: 0, ...style }}
    >
      {PATHS[name].map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
