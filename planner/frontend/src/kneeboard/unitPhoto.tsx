/**
 * Units drawn onto the target print at their real size.
 *
 * The detail target card is close enough (under a metre and a half to the
 * pixel) for a vehicle to be a few pixels long, as it is on a real overhead
 * photograph. So instead of a fixed-size symbol, each unit is drawn as a
 * top-down shape at its true footprint (unitFootprints.ts), turned to its
 * mission heading, in the greys of the print, with the shadow a morning sun
 * would throw and a slight blur so its edges are no sharper than the picture
 * under it.
 *
 * It is still a drawing: the satellite picture is the real world, and the
 * units are added from the mission. The card's caption says so.
 *
 * Everything is plain SVG (paths and feGaussianBlur). The exported page is
 * drawn by html2canvas, which ignores CSS `filter` but hands an inline <svg>
 * to the browser whole, so SVG filters survive the export.
 */

import type { Footprint, PhotoShape } from './unitFootprints';
import { n, shadowDirection, unitParts, type Tone } from './unitShapes';

/* Greys only. The print is monochrome, and a tinted shape on it would read
   as a marker, not as part of the picture. Vehicles are lighter than their
   real paint: at five to ten pixels long, dark green on dark scrub cannot be
   seen at all. Every shape also gets a thin dark edge, which is what keeps a
   light one visible on pale concrete or sand. */
const TONES: Record<'vehicle' | 'air' | 'ship', Record<Tone, string>> = {
  vehicle: { body: '#8e8e8e', light: '#dedede', dark: '#2e2e2e' },
  air: { body: '#b4b4b4', light: '#d4d4d4', dark: '#585858' },
  ship: { body: '#9c9c9c', light: '#c4c4c4', dark: '#565656' },
};

const FAMILY: Record<PhotoShape, keyof typeof TONES> = {
  tank: 'vehicle', ifv: 'vehicle', truck: 'vehicle', spg: 'vehicle', mlrs: 'vehicle',
  tel: 'vehicle', rail: 'vehicle', radar: 'vehicle', aaa: 'vehicle',
  jet: 'air', heavy: 'air', prop: 'air', helo: 'air', tandem: 'air',
  ship: 'ship', carrier: 'ship', sub: 'ship',
};

export interface PhotoUnit {
  x: number;
  y: number;
  headingDeg?: number;
  type: string;
  footprint: Footprint;
}

/** Shadow length for each metre of height: a sun about 50 degrees up. */
const SHADOW_PER_M = 0.8;

/** The dark edge round each shape, in pixels of the page. */
const EDGE_PX = 0.9;

interface LayerProps {
  units: PhotoUnit[];
  /** Pixels per metre of the picture the units are drawn on. */
  pxPerM: number;
  /** Size of that picture, for the blur's working area. */
  width: number;
  height: number;
  /** Latitude of the picture: decides which way the shadows fall. */
  lat: number;
  /** Tells two layers on one card apart (their filter ids must differ). */
  id: string;
}

/** Every to-scale unit of one picture: all the shadows, then all the bodies,
 *  so a shadow never lies across a neighbour. */
export function UnitPhotoLayer({ units, pxPerM, width, height, lat, id }: LayerProps) {
  if (units.length === 0) return null;
  const [sx, sy] = shadowDirection(lat);
  const soft = Math.max(0.25, Math.min(0.6, 0.12 + pxPerM * 0.22));
  const drawn = units.map((u) => ({
    u,
    parts: unitParts(u.footprint, u.type),
    tones: TONES[FAMILY[u.footprint.shape]],
    cast: Math.max(0.8, u.footprint.heightM * SHADOW_PER_M * pxPerM),
  }));
  const place = (u: PhotoUnit, dx = 0, dy = 0) =>
    `translate(${n(u.x + dx)}, ${n(u.y + dy)}) rotate(${n(u.headingDeg ?? 0)}) scale(${n(pxPerM)})`;
  const area = { filterUnits: 'userSpaceOnUse' as const, x: 0, y: 0, width, height };
  return (
    <g data-units="to-scale">
      <defs>
        <filter id={`kb-unit-shadow-${id}`} {...area}>
          <feGaussianBlur stdDeviation={n(soft * 1.8)} />
        </filter>
        <filter id={`kb-unit-soft-${id}`} {...area}>
          <feGaussianBlur stdDeviation={n(soft)} />
        </filter>
      </defs>
      <g filter={`url(#kb-unit-shadow-${id})`} opacity={0.5}>
        {drawn.map(({ u, parts, cast }, i) => (
          <g key={i} transform={place(u, sx * cast, sy * cast)}>
            {parts.filter((p) => !p.flat).map((p, j) => <path key={j} d={p.d} fill="#000" />)}
          </g>
        ))}
      </g>
      <g filter={`url(#kb-unit-soft-${id})`}>
        {drawn.map(({ u, parts, tones }, i) => (
          <g key={i} transform={place(u)} data-unit={u.footprint.shape}>
            {parts.filter((p) => !p.flat).map((p, j) => (
              <path key={`e${j}`} d={p.d} fill="#101010" stroke="#101010"
                    strokeWidth={n((2 * EDGE_PX) / pxPerM)} strokeLinejoin="round" />
            ))}
            {parts.map((p, j) => (
              <path key={j} d={p.d} fill={tones[p.tone]} opacity={p.opacity} />
            ))}
          </g>
        ))}
      </g>
    </g>
  );
}
