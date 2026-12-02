/**
 * Route and Steerpoints — the navigation pages of the lean set.
 *
 * LeanRouteCard replaces Route Detail, the Fuel Ladder, the Route Profile,
 * the Strip Map and the route table on the old Flight Card. One table gives
 * course, distance, altitude, safe altitude, time and fuel at each waypoint;
 * the map is only the picture, so no leg boxes sit on top of each other.
 *
 * SteerpointsCard is for a flight whose "route" is really a list of
 * reference points (see classifyRoute): number, name, coordinates and
 * altitude, with no legs, times or fuel.
 */

import type { ClientUnit, MissionDrawing, MissionGroup, MissionOverviewData, Waypoint } from '../../types/mission';
import { ACCENT, BORDER, DIM, TEXT, TEXT_BRIGHT } from '../cardStyles';
import { DEFAULT_OPTIONS, type KneeboardOptions } from '../options';
import { formatCoord, type CoordFormat } from '../coords';
import { getAircraftPerf, computeFuelLegs } from '../fuelModel';
import { TileMap, createProjection } from '../TileMap';
import { msaPerLeg, type RouteSample } from '../../utils/routeProfile';
import {
  leanRoot, ltable, lth, ltd, tile, tileLabel, tileValue, tileSub, DANGER, INNER_W,
} from './leanStyles';
import { LeanHeader, LeanNotes, LeanFooter } from './LeanParts';
import {
  airframeName, missionLine, flightFuel, buildRouteRows, routeCourseRef, fmtEnroute, fmtWpAlt,
  type RouteRow,
} from './leanData';
import { variationText, type MagModel } from '../../utils/magvar';
import {
  routePlan, ROUTE_ROWS_PER_PAGE, STEER_ROWS_PER_COL, STEER_ROW_H, steerPerPage, TILE_H,
} from './leanLayout';

/* -------------------------------------------------------------- the map */

const NICE_NM = [1, 2, 5, 10, 25, 50, 100, 200];

type Pt = Waypoint & { lat: number; lon: number };

function RouteMapView({ wps, height, drawings, layer }: {
  wps: Waypoint[];
  height: number;
  drawings: MissionDrawing[];
  layer: 'satellite' | 'dark';
}) {
  const W = INNER_W - 2;
  const pts = wps.filter((w): w is Pt => w.lat != null && w.lon != null);
  if (pts.length < 2) return null;

  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const p of pts) {
    minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, p.lon); maxLon = Math.max(maxLon, p.lon);
  }
  // A short hop must not zoom to street level; then pad for context.
  const MIN_SPAN = 0.12;
  const midLat = (minLat + maxLat) / 2, midLon = (minLon + maxLon) / 2;
  if (maxLat - minLat < MIN_SPAN) { minLat = midLat - MIN_SPAN / 2; maxLat = midLat + MIN_SPAN / 2; }
  if (maxLon - minLon < MIN_SPAN) { minLon = midLon - MIN_SPAN / 2; maxLon = midLon + MIN_SPAN / 2; }
  const padLat = (maxLat - minLat) * 0.12, padLon = (maxLon - minLon) * 0.12;
  minLat -= padLat; maxLat += padLat; minLon -= padLon; maxLon += padLon;

  const proj = createProjection(minLat, maxLat, minLon, maxLon, W, height);
  const xy = pts.map((p) => proj.project(p.lat, p.lon));

  // A route that returns to where it started gets one marker for both ends.
  const closes = pts.length > 2
    && Math.hypot(xy[0][0] - xy[xy.length - 1][0], xy[0][1] - xy[xy.length - 1][1]) < 8;
  const showNames = pts.length <= 16;

  // Put each name beside its marker where it covers neither another marker
  // nor a name already placed: right, then left, above, below. A name with
  // nowhere clear to go is left off — the number is still there, and the
  // table under the map has the name.
  type Box = { x1: number; y1: number; x2: number; y2: number };
  const hit = (a: Box, b: Box) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
  const taken: Box[] = xy.map(([x, y]) => ({ x1: x - 11, y1: y - 11, x2: x + 11, y2: y + 11 }));
  const names: ({ x: number; y: number; anchor: 'start' | 'end' | 'middle'; text: string } | null)[] = pts.map((p, i) => {
    if (!showNames || !p.waypoint_name || (closes && i === pts.length - 1)) return null;
    const text = p.waypoint_name.slice(0, 9);
    const w = text.length * 7.6 + 4;
    const [x, y] = xy[i];
    const tries: { x: number; y: number; anchor: 'start' | 'end' | 'middle'; box: Box }[] = [
      { x: x + 15, y: y + 4, anchor: 'start', box: { x1: x + 13, y1: y - 8, x2: x + 15 + w, y2: y + 7 } },
      { x: x - 15, y: y + 4, anchor: 'end', box: { x1: x - 15 - w, y1: y - 8, x2: x - 13, y2: y + 7 } },
      { x, y: y - 15, anchor: 'middle', box: { x1: x - w / 2, y1: y - 27, x2: x + w / 2, y2: y - 12 } },
      { x, y: y + 24, anchor: 'middle', box: { x1: x - w / 2, y1: y + 12, x2: x + w / 2, y2: y + 27 } },
    ];
    for (const t of tries) {
      if (t.box.x1 < 2 || t.box.x2 > W - 2 || t.box.y1 < 2 || t.box.y2 > height - 2) continue;
      if (taken.some((b, bi) => bi !== i && hit(t.box, b))) continue;
      taken.push(t.box);
      return { x: t.x, y: t.y, anchor: t.anchor, text };
    }
    return null;
  });

  const pxPerNm = proj.metersToPixels(1852);
  let scaleNm = NICE_NM[0];
  for (const n of NICE_NM) if (n * pxPerNm <= 120) scaleNm = n;
  const scalePx = Math.max(8, scaleNm * pxPerNm);

  const halo = { paintOrder: 'stroke' as const, stroke: '#000', strokeWidth: 3, strokeLinejoin: 'round' as const };

  return (
    <div style={{ border: `1px solid ${BORDER}`, flexShrink: 0, marginTop: 8 }}>
      <TileMap width={W} height={height} minLat={minLat} maxLat={maxLat} minLon={minLon} maxLon={maxLon} layer={layer}>
        <svg width={W} height={height} style={{ display: 'block' }}>
          {/* What the mission maker drew in the editor — borders, areas.
              Lines and outlines only; their text labels are left off so the
              route stays readable. DCS stores these as [lon, lat]. */}
          {drawings.map((d, di) => {
            if ((d.type !== 'Line' && d.type !== 'Polygon') || !d.coords || d.coords.length < 2) return null;
            const dxy = d.coords.map(([lon, lat]) => proj.project(lat, lon));
            if (!dxy.some(([x, y]) => x > -40 && x < W + 40 && y > -40 && y < height + 40)) return null;
            const points = dxy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
            const stroke = d.color || 'rgba(255,255,255,0.8)';
            return d.type === 'Polygon' || d.closed
              ? <polygon key={di} points={points} fill="none" stroke={stroke} strokeWidth={1.2} strokeOpacity={0.6} />
              : <polyline key={di} points={points} fill="none" stroke={stroke} strokeWidth={1.2} strokeOpacity={0.6} />;
          })}

          {/* Legs, each stopped short of its markers, with an arrowhead. */}
          {xy.slice(1).map(([x2, y2], i) => {
            const [x1, y1] = xy[i];
            const d = Math.hypot(x2 - x1, y2 - y1);
            if (d < 26) return null;
            const ux = (x2 - x1) / d, uy = (y2 - y1) / d;
            const ax = x1 + ux * 11, ay = y1 + uy * 11;
            const bx = x2 - ux * 12, by = y2 - uy * 12;
            const head = `${bx.toFixed(1)},${by.toFixed(1)} ${(bx - ux * 8 - uy * 4).toFixed(1)},${(by - uy * 8 + ux * 4).toFixed(1)} ${(bx - ux * 8 + uy * 4).toFixed(1)},${(by - uy * 8 - ux * 4).toFixed(1)}`;
            return (
              <g key={i}>
                <line x1={ax} y1={ay} x2={bx} y2={by} stroke="#000" strokeWidth={5} />
                <line x1={ax} y1={ay} x2={bx} y2={by} stroke="#5ac8fa" strokeWidth={2.5} />
                <polygon points={head} fill="#5ac8fa" stroke="#000" strokeWidth={0.8} />
              </g>
            );
          })}

          {/* Waypoints: the number, and the name when there is room. */}
          {pts.map((p, i) => {
            if (closes && i === pts.length - 1) return null;
            const [x, y] = xy[i];
            const label = closes && i === 0 ? `${p.waypoint_number}/${pts[pts.length - 1].waypoint_number}` : String(p.waypoint_number);
            const name = names[i];
            return (
              <g key={i}>
                <circle cx={x} cy={y} r={10} fill="#1a1a1a" stroke="#fff" strokeWidth={1.5} />
                <text x={x} y={y + 4} textAnchor="middle" fontFamily="Arial, sans-serif" fontSize={label.length > 2 ? 9 : 12} fontWeight="bold" fill="#fff">{label}</text>
                {name && (
                  <text x={name.x} y={name.y} textAnchor={name.anchor}
                        fontFamily="Arial, sans-serif" fontSize={12} fontWeight="bold" fill="#fff" style={halo}>
                    {name.text}
                  </text>
                )}
              </g>
            );
          })}

          {/* North arrow and scale bar. */}
          <polygon points={`${W - 17},18 ${W - 10},38 ${W - 17},33 ${W - 24},38`} fill="#fff" stroke="#000" strokeWidth={1} />
          <text x={W - 17} y={13} textAnchor="middle" fontFamily="Arial, sans-serif" fontSize={11} fontWeight="bold" fill="#fff" style={halo}>N</text>
          <line x1={12} y1={height - 11} x2={12 + scalePx} y2={height - 11} stroke="#000" strokeWidth={5} />
          <line x1={12} y1={height - 11} x2={12 + scalePx} y2={height - 11} stroke="#fff" strokeWidth={2} />
          <text x={12} y={height - 18} fontFamily="Arial, sans-serif" fontSize={11} fontWeight="bold" fill="#fff" style={halo}>{scaleNm} NM</text>
        </svg>
      </TileMap>
    </div>
  );
}

/* ------------------------------------------------------------ the table */

const FUEL_COLOR: Record<RouteRow['fuelState'], string> = {
  ok: TEXT, joker: ACCENT, bingo: DANGER, none: DIM,
};

function RouteTable({ rows, showMsa, showFuel, courseLabel }: {
  rows: RouteRow[]; showMsa: boolean; showFuel: boolean; courseLabel: 'TC' | 'MC';
}) {
  const td = { ...ltd, fontSize: 17, padding: '3px 5px' };
  const r = { ...td, textAlign: 'right' as const };
  return (
    <table style={{ ...ltable, tableLayout: 'fixed' }}>
      <thead>
        <tr>
          <th style={{ ...lth, width: 30 }}>WP</th>
          <th style={lth}>NAME</th>
          <th style={{ ...lth, width: 46 }}>{courseLabel}</th>
          <th style={{ ...lth, width: 56 }}>NM</th>
          <th style={{ ...lth, width: 86 }}>ALT</th>
          {showMsa && <th style={{ ...lth, width: 60 }}>MSA</th>}
          <th style={{ ...lth, width: 56 }}>LEG</th>
          <th style={{ ...lth, width: 68 }}>ELAP</th>
          {showFuel && <th style={{ ...lth, width: 72 }}>FUEL</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.wp}>
            <td style={{ ...td, textAlign: 'center' }}>{row.wp}</td>
            <td style={{ ...td, fontWeight: 'bold', color: TEXT_BRIGHT, textOverflow: 'ellipsis' }}>{row.name}</td>
            <td style={{ ...td, textAlign: 'center' }}>{row.crs}</td>
            <td style={r}>{row.nm}</td>
            <td style={r}>{row.alt}</td>
            {showMsa && <td style={r}>{row.msa}</td>}
            <td style={r}>{row.leg}</td>
            <td style={r}>{row.elapsed}</td>
            {showFuel && (
              <td style={{ ...r, color: FUEL_COLOR[row.fuelState], fontWeight: row.fuelState === 'ok' ? 'normal' : 'bold' }}>{row.fuel}</td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ------------------------------------------------------------- the card */

export interface LeanRouteCardProps {
  group: MissionGroup;
  clientUnits: ClientUnit[];
  overview?: MissionOverviewData;
  opts?: KneeboardOptions;
  fuelOverride?: { start?: number; joker?: number; bingo?: number };
  /** Terrain samples with elevations filled in, for the MSA column. Omit and
   *  the column is left out. */
  samples?: RouteSample[];
  drawings?: MissionDrawing[];
  notes?: string;
  /** Variation model for the mission date. With it the course column is
   *  magnetic (MC); without it, true (TC). */
  magModel?: MagModel | null;
  /** 0-based page within this card's own pages (see routePlan). */
  routePage?: number;
  page?: number;
  pages?: number;
}

export function LeanRouteCard({
  group, clientUnits, overview, opts = DEFAULT_OPTIONS, fuelOverride,
  samples, drawings = [], notes, magModel, routePage = 0, page = 1, pages = 1,
}: LeanRouteCardProps) {
  const wps = group.waypoints || [];
  const unitType = group.units[0]?.type || '';
  const rep = clientUnits.find((cu) => cu.groupName === group.groupName);
  const fuel = flightFuel(group, rep, fuelOverride, opts.fuel);
  // Fuel along the route comes from the burn model. With no figures for the
  // airframe the column and the landing-fuel tiles are left off: the Flight
  // page still carries takeoff fuel, joker and bingo.
  const showFuel = fuel.hasFuel && fuel.modelled;
  const legs = computeFuelLegs(wps, {
    startFuelLbs: fuel.startLbs,
    emptyLbs: getAircraftPerf(unitType).emptyLbs,
    unitType,
    knownCruisePph: opts.fuel.knownCruisePph,
  });
  const hasTerrain = !!samples?.some((s) => s.corridorFt != null || s.terrainFt != null);
  const msa = hasTerrain ? msaPerLeg(samples!, opts.nav.msaBufferFt) : null;
  const rows = buildRouteRows(wps, legs, msa, fuel, magModel);
  // What the HSI shows is magnetic. The column says which it is, and the
  // footnote gives the variation used so the true course can be had back.
  const courseRef = routeCourseRef(wps, magModel);
  const plan = routePlan(rows.length);

  const totalNm = wps.reduce((s, w) => s + (w.leg_distance_nm || 0), 0);
  const totalSec = wps.length ? (wps[wps.length - 1].cumulative_eta || 0) : 0;
  const landing = legs.length ? legs[legs.length - 1].remaining : fuel.startLbs;
  const jokerAt = rows.find((r) => r.fuelState === 'joker' || r.fuelState === 'bingo');
  const bingoAt = rows.find((r) => r.fuelState === 'bingo');
  const margin = Math.round(landing - fuel.bingo);
  const layer = opts.nav.mapLayer === 'dark' ? 'dark' : 'satellite';

  const isMapPage = !plan.combined && routePage >= plan.tablePages;
  const tablePage = Math.min(routePage, plan.tablePages - 1);
  const pageRows = plan.combined ? rows : rows.slice(tablePage * ROUTE_ROWS_PER_PAGE, (tablePage + 1) * ROUTE_ROWS_PER_PAGE);
  const lastTablePage = plan.combined || tablePage === plan.tablePages - 1;
  const kind = isMapPage ? 'ROUTE MAP'
    : plan.tablePages > 1 ? `ROUTE ${tablePage + 1}/${plan.tablePages}` : 'ROUTE';

  const summary = showFuel ? (
    <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'repeat(4, 1fr)', marginTop: 8, flexShrink: 0 }}>
      {([
        ['T/O FUEL', fuel.startLbs, TEXT_BRIGHT, ''],
        ['JOKER', fuel.joker, ACCENT, jokerAt ? `below at WP ${jokerAt.wp}` : 'not reached'],
        ['BINGO', fuel.bingo, DANGER, bingoAt ? `below at WP ${bingoAt.wp}` : 'not reached'],
        ['LANDING', Math.round(landing), margin < 0 ? DANGER : TEXT_BRIGHT,
          `${Math.abs(margin).toLocaleString('en-US')} ${margin < 0 ? 'under' : 'over'} bingo`],
      ] as [string, number, string, string][]).map(([k, v, color, sub]) => (
        <div key={k} style={{ ...tile, height: TILE_H }}>
          <div style={tileLabel}>{k}</div>
          <div style={{ ...tileValue, fontSize: 20, lineHeight: '24px', color }}>{v.toLocaleString('en-US')}</div>
          <div style={tileSub}>{sub}</div>
        </div>
      ))}
    </div>
  ) : null;

  return (
    <div style={leanRoot}>
      <LeanHeader
        title={group.groupName.toUpperCase()}
        kind={kind}
        line1={`${rows.length - 1 === 1 ? '1 leg' : `${Math.max(0, rows.length - 1)} legs`} · ${Math.round(totalNm)} NM · ${fmtEnroute(totalSec)}`}
        line2={missionLine(overview)}
      />

      {(plan.combined || isMapPage) && (
        <RouteMapView wps={wps} height={plan.mapH} drawings={drawings} layer={layer} />
      )}

      {!isMapPage && (
        <>
          <div style={{ height: 8, flexShrink: 0 }} />
          <RouteTable rows={pageRows} showMsa={hasTerrain} showFuel={showFuel} courseLabel={courseRef.label} />
          {lastTablePage && summary}
          {lastTablePage && (
            <div style={{ fontSize: 12, color: DIM, marginTop: 5, whiteSpace: 'nowrap', overflow: 'hidden', flexShrink: 0 }}>
              {courseRef.variationDeg != null
                ? `MC = magnetic (var ${variationText(courseRef.variationDeg)})`
                : 'TC = true course'}
              {hasTerrain ? ` · MSA = highest ground within ${opts.nav.msaCorridorNm} NM + ${opts.nav.msaBufferFt.toLocaleString('en-US')} ft` : ''}
              {showFuel ? ' · fuel is a level-cruise estimate' : ''}
            </div>
          )}
          {lastTablePage && <LeanNotes text={notes} />}
        </>
      )}

      <LeanFooter right={`${group.groupName.toUpperCase()} · ${page} / ${pages}`} />
    </div>
  );
}

/* ------------------------------------------------------------ steerpoints */

export interface SteerpointsCardProps {
  group: MissionGroup;
  overview?: MissionOverviewData;
  coordFormat?: CoordFormat;
  /** 0-based page within the list. */
  listPage?: number;
  page?: number;
  pages?: number;
}

export function SteerpointsCard({
  group, overview, coordFormat = 'mgrs', listPage = 0, page = 1, pages = 1,
}: SteerpointsCardProps) {
  const wps = group.waypoints || [];
  const per = steerPerPage(coordFormat);
  const listPages = Math.max(1, Math.ceil(wps.length / per));
  const slice = wps.slice(listPage * per, (listPage + 1) * per);
  const twoCol = coordFormat === 'mgrs';
  // Split evenly rather than filling the left column first: 35 points read
  // better as 18 + 17 than as 23 + 12.
  const perCol = Math.min(STEER_ROWS_PER_COL, Math.ceil(slice.length / 2));
  const cols = twoCol ? [slice.slice(0, perCol), slice.slice(perCol)] : [slice];

  const td = { ...ltd, fontSize: 17, padding: '5px 4px', lineHeight: '20px' };
  const table = (rows: Waypoint[], key: number) => (
    <table key={key} style={{ ...ltable, tableLayout: 'fixed' }}>
      <thead>
        <tr>
          <th style={{ ...lth, width: 30 }}>WP</th>
          <th style={lth}>NAME</th>
          <th style={{ ...lth, width: twoCol ? 122 : 250 }}>{twoCol ? 'MGRS' : 'LAT / LON'}</th>
          <th style={{ ...lth, width: twoCol ? 54 : 90 }}>ALT</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((w) => (
          <tr key={w.waypoint_number} style={{ height: STEER_ROW_H }}>
            <td style={{ ...td, textAlign: 'center' }}>{w.waypoint_number}</td>
            <td style={{ ...td, fontWeight: 'bold', color: TEXT_BRIGHT, textOverflow: 'ellipsis' }}>{w.waypoint_name || '—'}</td>
            <td style={{ ...td, textAlign: 'center' }}>{formatCoord(w.lat, w.lon, coordFormat, 3)}</td>
            <td style={{ ...td, textAlign: 'right' }}>{fmtWpAlt(w)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div style={leanRoot}>
      <LeanHeader
        title={group.groupName.toUpperCase()}
        kind={listPages > 1 ? `STEERPOINTS ${listPage + 1}/${listPages}` : 'STEERPOINTS'}
        line1={`${airframeName(group.units[0]?.type || '')} · ${wps.length} points`}
        line2={missionLine(overview)}
      />
      <div style={{
        display: 'grid', gap: 10, alignItems: 'start', marginTop: 8, flexShrink: 0,
        gridTemplateColumns: twoCol ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)',
      }}>
        {cols.filter((c) => c.length > 0).map((c, i) => table(c, i))}
      </div>
      <LeanFooter right={`${group.groupName.toUpperCase()} · ${page} / ${pages}`} />
    </div>
  );
}
