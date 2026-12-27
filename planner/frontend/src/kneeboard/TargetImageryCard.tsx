/**
 * Target Imagery Card — one card per DMPI.
 *
 * A real strike brief carries target imagery: an overhead picture of the aim
 * point so the crew can recognise it visually on the run-in. This builds that
 * automatically from the DMPI list — no upload, no user input beyond the DMPIs
 * they already placed.
 *
 * Imagery is ESRI World Imagery via TileMap (satellite basemap). Zoom is
 * chosen by target radius rather than fitted to a route, so every target chip
 * comes out at a consistent, recognisable scale.
 *
 * Layout (600x850 fixed):
 *  - Header: target name + index
 *  - Imagery chip with crosshair + scale ring on the aim point
 *  - Data strip: coordinates, elevation, weapon
 *  - Footer
 *
 * Units: the standard chip is too far out for a vehicle to show (a tank is
 * under two pixels), so it marks units with fixed-size symbols. The detail
 * card is close enough to draw them at their real size, as shapes in the
 * greys of the print with a shadow (unitPhoto.tsx), and adds a close-up of
 * the aim point where a vehicle is about ten pixels long. The picture under
 * them is still the real world: the caption says the units are added.
 */

import {
  cardRoot, headerStyle, titleStyle, subtitleStyle, sectionTitle,
  cell, BORDER_MED, TEXT, DIM, footerStyle, notesBox,
  MissionDateLine,
} from './cardStyles';
import { TileMap, createProjection } from './TileMap';
import { UnitGlyph } from './unitGlyphs';
import { classifyUnit } from './unitKinds';
import { UnitPhotoLayer, type PhotoUnit } from './unitPhoto';
import { unitFootprint } from './unitFootprints';
import { placeTicks, tickEnd, TICK_FONT, type TickPlace } from './tickLabels';
import type { Dmpi } from '../store/dmpiStore';
import type { MissionGroup, MissionOverviewData } from '../types/mission';
import { metersToFeet } from '../utils/conversions';
import { formatCoord, type CoordFormat } from './coords';
import { DEFAULT_OPTIONS, type KneeboardOptions } from './options';

const IMG_W = 568;
const IMG_H = 452;

/** Half-width of the imagery chip, in nautical miles. ~0.65 NM gives roughly a
 *  1.3 NM square — tight enough to identify a building or revetment, wide
 *  enough to show the approach to it. */
const CHIP_HALF_NM_DEFAULT = 0.65;
const NM_TO_DEG_LAT = 1 / 60;

interface TargetImageryCardProps {
  dmpi: Dmpi;
  /** 1-based position in the DMPI list, for the header. */
  index: number;
  total: number;
  overview?: MissionOverviewData;
  coordFormat?: CoordFormat;
  squadron?: string;
  notes?: string;
  /** Flight lead controls — chip zoom and base layer. */
  opts?: KneeboardOptions;
  /** Mission groups — units inside the frame are marked on the print so the
   *  crew sees what's actually parked at the aim point. */
  groups?: MissionGroup[];
  /** Mega-zoom variant (per-DMPI "Detail zoom" checkbox): a frame about
   *  600 m top to bottom at max tile zoom, full-card size, so building-level
   *  detail resolves. Ring drops to 100 m, units are drawn at their real
   *  size, and the corner inset becomes a 120 m close-up of the aim point. */
  detail?: boolean;
}

/** A to-scale unit shorter than this on the page is a speck (a soldier, or a
 *  jeep on a wide frame): it keeps its symbol so it can still be found. */
const MIN_PHOTO_PX = 2.5;

interface Mark {
  lat: number; lon: number; type: string; coalition: string;
  category: string; heading?: number; x: number; y: number;
}

/** A picture's units: those drawn at real size, and those that keep a symbol
 *  (the picture is not to scale, the unit's size is not known, or it is too
 *  small to see). */
function splitByScale(units: Mark[], pxPerM: number, toScale: boolean) {
  const photo: (PhotoUnit & { mark: Mark; reach: number })[] = [];
  const plain: Mark[] = [];
  for (const u of units) {
    const fp = toScale ? unitFootprint(u.type, u.category) : null;
    if (fp && fp.lengthM * pxPerM >= MIN_PHOTO_PX) {
      photo.push({
        x: u.x, y: u.y, headingDeg: u.heading, type: u.type, footprint: fp, mark: u,
        // How far the shape reaches from its centre, for placing its tick.
        reach: Math.min(14, Math.max(3, (Math.max(fp.lengthM, fp.widthM) * pxPerM) / 2)),
      });
    } else {
      plain.push(u);
    }
  }
  return { photo, plain };
}

const sideColor = (coalition: string) => UNIT_COLOR[coalition] || UNIT_COLOR.neutrals;
const shortType = (type: string) => (type.length > 14 ? `${type.slice(0, 13)}…` : type);

/** The tick that points at a to-scale unit, with its type when asked. The
 *  shape itself is grey like the print; the tick carries the side's colour. */
function UnitTick({ x, y, reach, coalition, label, place = { dx: 1, dy: -1, labelled: false } }: {
  x: number; y: number; reach: number; coalition: string; label?: string; place?: TickPlace;
}) {
  const { dx, dy } = place;
  const end = tickEnd(reach);
  const color = sideColor(coalition);
  const line = {
    x1: x + dx * (end - 7.5), y1: y + dy * (end - 7.5),
    x2: x + dx * (end - 2), y2: y + dy * (end - 2), strokeLinecap: 'round' as const,
  };
  return (
    <g>
      <line {...line} stroke="#fff" strokeWidth={2.6} />
      <line {...line} stroke={color} strokeWidth={1.3} />
      {label && place.labelled && (
        <text x={x + dx * end} y={y + dy * (end - 1) + TICK_FONT * 0.36}
              textAnchor={dx < 0 ? 'end' : 'start'} fontSize={TICK_FONT} fontWeight={700}
              fill={color} stroke="#fff" strokeWidth={2} paintOrder="stroke">
          {label}
        </text>
      )}
    </g>
  );
}

/** Cap the unit marks: past this the chip is a SAM garrison, not a target
 *  picture, and the marks would bury the imagery. */
const MAX_UNIT_MARKS = 50;
const UNIT_COLOR: Record<string, string> = {
  red: '#d81f1f', blue: '#2f6fd8', neutrals: '#9a9a9a',
};

function unitsInFrame(
  groups: MissionGroup[] | undefined,
  minLat: number, maxLat: number, minLon: number, maxLon: number,
) {
  if (!groups) return [];
  const out: {
    lat: number; lon: number; type: string; coalition: string;
    category: string; heading?: number;
  }[] = [];
  for (const g of groups) {
    for (const u of g.units ?? []) {
      if (u.lat == null || u.lon == null) continue;
      if (u.lat < minLat || u.lat > maxLat || u.lon < minLon || u.lon > maxLon) continue;
      out.push({
        lat: u.lat, lon: u.lon, type: u.type, coalition: g.coalition,
        category: g.category, heading: u.heading_deg,
      });
      if (out.length >= MAX_UNIT_MARKS) return out;
    }
  }
  return out;
}

export function TargetImageryCard({
  dmpi, index, total, overview, coordFormat = 'mgrs', squadron, notes,
  opts = DEFAULT_OPTIONS, groups, detail = false,
}: TargetImageryCardProps) {
  const { lat, lon } = dmpi;
  const CHIP_HALF_NM = detail
    ? 0.16   // ~300 m half-frame — building-level
    : (opts.weapons.targetChipNm || CHIP_HALF_NM_DEFAULT);
  const maxZoom = detail ? 17 : undefined;

  // Square-ish chip: longitude degrees shrink with latitude, so scale them by
  // cos(lat) or the picture stretches badly at Kola latitudes.
  const dLat = CHIP_HALF_NM * NM_TO_DEG_LAT;
  const dLon = dLat / Math.max(0.15, Math.cos((lat * Math.PI) / 180));

  const minLat = lat - dLat, maxLat = lat + dLat;
  const minLon = lon - dLon, maxLon = lon + dLon;
  // The detail frame is the bounds exactly, the same ground at every
  // latitude. (Stepping by whole tile zooms, as the standard chip does, gave
  // a frame from 500 m to 1.2 km across depending on how far north it was.)
  const proj = createProjection(minLat, maxLat, minLon, maxLon, IMG_W, IMG_H, maxZoom, detail);
  const [cx, cy] = proj.project(lat, lon);
  // Scale ring: 500 m on the standard chip, 100 m on the detail frame.
  const ringM = detail ? 100 : 500;
  const ring = proj.metersToPixels(ringM);

  const elevFt = dmpi.elevation ? Math.round(metersToFeet(dmpi.elevation)) : null;

  // Standard chip: the units inside the bounds, as always. Detail: the
  // picture is wider than it is tall, so it shows ground east and west of
  // the bounds, and units are gathered from all the ground it shows.
  const pxPerM = proj.metersToPixels(1);
  const seenLat = detail ? IMG_H / 2 / pxPerM / 111320 : dLat;
  const seenLon = detail
    ? IMG_W / 2 / pxPerM / (111320 * Math.max(0.15, Math.cos((lat * Math.PI) / 180)))
    : dLon;
  const marks: Mark[] = unitsInFrame(groups, lat - seenLat, lat + seenLat, lon - seenLon, lon + seenLon)
    .map((u) => { const [x, y] = proj.project(u.lat, u.lon); return { ...u, x, y }; });
  // Type labels only while they stay legible — a dozen marks with text reads
  // as annotation, fifty reads as noise.
  const labelUnits = marks.length <= 12;

  const satellite = opts.nav.mapLayer !== 'dark';
  // Real size needs the photograph under it and a frame close enough to show
  // a vehicle: the detail card on the satellite layer.
  const toScale = detail && satellite;
  const { photo, plain } = splitByScale(marks, pxPerM, toScale);

  // Inset — the close-up box. On the standard chip a packed battery is a
  // blob, and a ±350 m frame on the aim point resolves the individual
  // symbols. On the detail card it is a ±60 m frame, close enough for a
  // to-scale vehicle to have a shape. Drawn only when units sit near the
  // aim point.
  const INSET = 190;
  const insetHalfM = detail ? 60 : 350;
  const iHalfLat = insetHalfM / 111000;
  const iHalfLon = iHalfLat / Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const showInset = satellite && marks.some((u) =>
    Math.abs(u.lat - lat) < iHalfLat && Math.abs(u.lon - lon) < iHalfLon);
  const iProj = createProjection(
    lat - iHalfLat, lat + iHalfLat, lon - iHalfLon, lon + iHalfLon, INSET, INSET, maxZoom, detail);
  const insetUnits: Mark[] = marks
    .map((u) => { const [x, y] = iProj.project(u.lat, u.lon); return { ...u, x, y }; })
    .filter((u) => u.x >= 0 && u.x <= INSET && u.y >= 0 && u.y <= INSET);
  const iPxPerM = iProj.metersToPixels(1);
  const inset = splitByScale(insetUnits, iPxPerM, toScale);
  // The standard chip's inset sits bottom right. The detail card's goes to
  // the corner that hides the fewest units of the picture it lies on.
  const corners = [
    { left: IMG_W - 6 - INSET, top: IMG_H - 20 - INSET },
    { left: 6, top: IMG_H - 20 - INSET },
    { left: IMG_W - 6 - INSET, top: 6 },
    { left: 6, top: 6 },
  ];
  const hidden = (c: { left: number; top: number }) => marks.filter((u) =>
    u.x >= c.left && u.x <= c.left + INSET && u.y >= c.top && u.y <= c.top + INSET).length;
  const insetAt = detail
    ? corners.reduce((best, c) => (hidden(c) < hidden(best) ? c : best), corners[0])
    : corners[0];

  // Truncated: the crosshair sits at frame centre, so a long target name
  // printed start-anchored beside it ran 75px off the chip. 24 characters is
  // what half the frame holds at this size; the full name is in the header.
  const fullName = (dmpi.name || 'DMPI').toUpperCase();
  const chipName = fullName.length > 24 ? `${fullName.slice(0, 23)}…` : fullName;

  // Labels on the detail card keep off each other, the units, the crosshair,
  // the target's name and the close-up box.
  const ticks = placeTicks(
    photo.map((u) => ({ x: u.x, y: u.y, reach: u.reach, text: shortType(u.type) })),
    [
      { x0: cx - 27, y0: cy - 3, x1: cx + 27, y1: cy + 3 },
      { x0: cx - 3, y0: cy - 27, x1: cx + 3, y1: cy + 27 },
      { x0: cx + 28, y0: cy - 21, x1: cx + 32 + chipName.length * 9, y1: cy - 4 },
      ...(showInset ? [{
        x0: insetAt.left, y0: insetAt.top, x1: insetAt.left + INSET + 4, y1: insetAt.top + INSET + 4,
      }] : []),
      ...plain.map((u) => ({ x0: u.x - 9, y0: u.y - 9, x1: u.x + 9, y1: u.y + 9 })),
    ],
    { x0: 2, y0: 2, x1: IMG_W - 2, y1: IMG_H - 20 });

  const unitCaption = marks.length === 0 ? ''
    : photo.length === 0
      ? ` | ${marks.length} unit${marks.length !== 1 ? 's' : ''} in frame (marks not to scale)`
      : ` | ${marks.length} unit${marks.length !== 1 ? 's' : ''} added from the mission, ${
        photo.length === marks.length ? '' : `${photo.length} `}at real size`;

  return (
    <div style={cardRoot}>
      <div style={headerStyle}>
        <div style={titleStyle}>
          TARGET {total > 1 ? `${index}/${total}` : ''} — {(dmpi.name || 'DMPI').toUpperCase()}{detail ? ' (DETAIL)' : ''}
        </div>
        {squadron && <div style={subtitleStyle}>{squadron}</div>}
        {overview && (
          <MissionDateLine
            date={overview.date}
            startTime={overview.start_time}
            theater={overview.theater}
            showTheater
          />
        )}
      </div>

      {/* The print. Satellite imagery in recon-photo monochrome (baked into
          the tile pixels — CSS filters don't survive the html2canvas export);
          the SVG overlay sits on top at full color so the marks carry. */}
      <div style={{
        width: IMG_W, height: IMG_H, margin: '0 auto', position: 'relative',
        overflow: 'hidden', flexShrink: 0,
      }}>
        <TileMap
          width={IMG_W}
          height={IMG_H}
          minLat={minLat}
          maxLat={maxLat}
          minLon={minLon}
          maxLon={maxLon}
          layer={satellite ? 'satellite' : 'dark'}
          mono={satellite}
          maxZoom={maxZoom}
          exact={detail}
        />
        <svg width={IMG_W} height={IMG_H} style={{ position: 'absolute', inset: 0 }}>
            {/* 500 m scale ring */}
            <circle cx={cx} cy={cy} r={ring} fill="none"
                    stroke="rgba(255,255,255,0.55)" strokeWidth={1} strokeDasharray="4 4" />
            {/* Units in frame — oriented silhouettes by type and coalition,
                rotated to each unit's actual mission heading, so the crew
                sees what's parked at the aim point and which way it faces. */}
            {plain.map((u, i) => (
              <g key={i}>
                <UnitGlyph x={u.x} y={u.y} headingDeg={u.heading}
                           kind={classifyUnit(u.type, u.category)}
                           color={sideColor(u.coalition)} />
                {labelUnits && (
                  <text x={u.x + 11} y={u.y + 4} fontSize={10} fontWeight={700}
                        fill={sideColor(u.coalition)}
                        stroke="#fff" strokeWidth={2} paintOrder="stroke">
                    {shortType(u.type)}
                  </text>
                )}
              </g>
            ))}
            {/* Detail card: units at their real size, grey like the print,
                each with a tick in its side's colour. */}
            <UnitPhotoLayer units={photo} pxPerM={pxPerM} width={IMG_W} height={IMG_H}
                            lat={lat} id="main" />
            {photo.map((u, i) => (
              <UnitTick key={i} x={u.x} y={u.y} reach={u.reach} coalition={u.mark.coalition}
                        place={labelUnits ? ticks[i] : undefined} label={shortType(u.type)} />
            ))}
            {/* Aim point crosshair — gapped so the target itself stays visible */}
            <line x1={cx - 26} y1={cy} x2={cx - 8} y2={cy} stroke="#ff3b30" strokeWidth={2} />
            <line x1={cx + 8} y1={cy} x2={cx + 26} y2={cy} stroke="#ff3b30" strokeWidth={2} />
            <line x1={cx} y1={cy - 26} x2={cx} y2={cy - 8} stroke="#ff3b30" strokeWidth={2} />
            <line x1={cx} y1={cy + 8} x2={cx} y2={cy + 26} stroke="#ff3b30" strokeWidth={2} />
            <circle cx={cx} cy={cy} r={3} fill="#ff3b30" />
            <text x={cx + 30} y={cy - 8} fontSize={13} fill="#ff3b30"
                  stroke="#000" strokeWidth={2.5} paintOrder="stroke" fontWeight={700}>
              {chipName}
            </text>
            <text x={8} y={IMG_H - 8} fontSize={11} fill="rgba(255,255,255,0.85)"
                  stroke="#000" strokeWidth={2.5} paintOrder="stroke">
              ring {ringM} m{unitCaption}
            </text>
        </svg>

        {/* Inset — the close-up on the aim point: ±350 m on the standard
            chip so the symbols resolve instead of clustering into a blob,
            ±60 m on the detail card so a to-scale vehicle has a shape. */}
        {showInset && (
          <div style={{
            position: 'absolute', left: insetAt.left, top: insetAt.top, width: INSET, height: INSET,
            border: '2px solid rgba(255,255,255,0.9)', overflow: 'hidden',
            boxShadow: '0 0 8px rgba(0,0,0,0.8)', boxSizing: 'content-box',
          }}>
            <TileMap width={INSET} height={INSET}
                     minLat={lat - iHalfLat} maxLat={lat + iHalfLat}
                     minLon={lon - iHalfLon} maxLon={lon + iHalfLon}
                     layer="satellite" hideCredit mono maxZoom={maxZoom} exact={detail} />
            <svg width={INSET} height={INSET} style={{ position: 'absolute', inset: 0 }}>
              {inset.plain.map((u, i) => (
                <UnitGlyph key={i} x={u.x} y={u.y} headingDeg={u.heading}
                           kind={classifyUnit(u.type, u.category)}
                           color={sideColor(u.coalition)} />
              ))}
              <UnitPhotoLayer units={inset.photo} pxPerM={iPxPerM} width={INSET} height={INSET}
                              lat={lat} id="inset" />
              {inset.photo.map((u, i) => (
                <UnitTick key={i} x={u.x} y={u.y} reach={u.reach} coalition={u.mark.coalition} />
              ))}
              {detail && (
                <g stroke="#ff3b30" strokeWidth={1.5}>
                  {/* The aim point, gapped wide so it covers nothing. */}
                  <line x1={INSET / 2 - 22} y1={INSET / 2} x2={INSET / 2 - 13} y2={INSET / 2} />
                  <line x1={INSET / 2 + 13} y1={INSET / 2} x2={INSET / 2 + 22} y2={INSET / 2} />
                  <line x1={INSET / 2} y1={INSET / 2 - 22} x2={INSET / 2} y2={INSET / 2 - 13} />
                  <line x1={INSET / 2} y1={INSET / 2 + 13} x2={INSET / 2} y2={INSET / 2 + 22} />
                </g>
              )}
              <text x={5} y={INSET - 6} fontSize={10} fontWeight={700}
                    fill="rgba(255,255,255,0.9)" stroke="#000" strokeWidth={2}
                    paintOrder="stroke">
                {detail ? `CLOSE-UP — ${2 * insetHalfM} m frame` : 'DETAIL — 700 m frame'}
              </text>
            </svg>
          </div>
        )}
      </div>

      <div style={sectionTitle}>AIM POINT</div>
      <div style={{
        display: 'flex', borderBottom: `1px solid ${BORDER_MED}`, flexShrink: 0,
      }}>
        {[
          { label: 'COORDS', value: formatCoord(lat, lon, coordFormat) },
          { label: 'ELEV', value: elevFt != null ? `${elevFt.toLocaleString()} ft` : '—' },
          { label: 'WEAPON', value: dmpi.weaponDelivery || '—' },
        ].map(({ label, value }) => (
          <div key={label} style={{
            flex: label === 'COORDS' ? 2 : 1, padding: '5px 10px',
            borderRight: `1px solid ${BORDER_MED}`,
          }}>
            <div style={{ fontSize: 12, color: DIM, fontWeight: 600, letterSpacing: 0.5 }}>{label}</div>
            <div style={{
              fontSize: label === 'COORDS' ? 16 : 18, color: value === '—' ? DIM : TEXT,
              fontWeight: 600, fontFamily: 'ui-monospace, monospace',
            }}>{value}</div>
          </div>
        ))}
      </div>

      {dmpi.description && (
        <div style={{ ...cell, border: 'none', color: DIM, fontSize: 15 }}>
          {dmpi.description}
        </div>
      )}

      {/* Notes only when typed (v1.19.136) — no empty box. */}
      {notes && notes.trim() && (<>
        <div style={sectionTitle}>NOTES</div>
        <div style={notesBox}>
          {notes && notes.trim() ? (
            <div style={{ fontSize: 16, color: TEXT, whiteSpace: 'pre-wrap', lineHeight: 1.35 }}>
              {notes.trim()}
            </div>
          ) : (
            [...Array(2)].map((_, i) => (
              <div key={i} style={{ borderBottom: `1px solid ${BORDER_MED}`, height: 22, marginBottom: 2 }} />
            ))
          )}
        </div>
      </>)}

      <div style={footerStyle}>
        Target imagery | real-world satellite of mission coordinates | Generated by DCS:OPT
      </div>
    </div>
  );
}
