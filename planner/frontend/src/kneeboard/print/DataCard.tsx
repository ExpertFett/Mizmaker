/**
 * Data card — page one of the print-look set.
 *
 * Lineup, route, fuel and time, tankers, launch and recovery, weather and
 * the flight's notes, in the look of a squadron's paper cards (see
 * printStyles.ts). The numbers are the lean set's: same fuel model, same
 * comms list, same course reference (dataCardModel.ts).
 *
 * A route longer than the page holds carries on onto a second Data card;
 * `part` picks which page this is (0 = the first).
 */

import { formatCoord } from '../coords';
import { formatMissionTime } from '../cardStyles';
import { usesLaserCode } from '../supportTypes';
import { assignFlightLaserCodes, DEFAULT_LASER_BASE } from '../../sop/flightLaserCodes';
import { crewCallsign, fmtWpAlt, routeCourseRef } from '../lean/leanData';
import {
  ddm, fmtHm, placeRow, radioTagsFor, secondSeat, spacedMgrs, titleLine,
} from './printData';
import { dataCardModel, type DataCardProps } from './dataCardModel';
import { dataCardPlan } from './printLayout';
import { PrintPage, PrintSection, PTable, PrintBox, type PCol, type PRow } from './PrintParts';
import { INK } from './printStyles';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "24 MAY 06" from the mission's ISO date. */
function shortDate(iso?: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(iso || '');
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1].slice(2)}` : '';
}

/** "VICTORY 1-1 TO 1-4". */
function scopeOf(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  const first = names[0];
  const last = names[names.length - 1];
  const cut = first.lastIndexOf(' ');
  if (cut > 0 && last.startsWith(first.slice(0, cut + 1))) return `${first} TO ${last.slice(cut + 1)}`;
  return `${names.length}-SHIP`;
}

export function DataCard(props: DataCardProps) {
  const {
    group, clientUnits, airbases, allGroups, overview, laserCodeBase, notes, highlightUnitId,
    coordFormat = 'mgrs', magModel, routeKind, part = 0, page = 1, pages = 1,
  } = props;
  const m = dataCardModel(props);
  const plan = dataCardPlan(m.planInput);
  const line = titleLine(group, overview, airbases, allGroups);
  const crewNames = m.flightUnits.map((cu) => crewCallsign(cu).toUpperCase());
  const scope = scopeOf(crewNames);

  /* ---- route table (both pages) ---- */
  const latlon = coordFormat === 'latlon';
  const routeCols: PCol[] = [
    { head: 'WPT', width: 30, align: 'center' },
    { head: 'NAME', bold: true },
    ...(latlon
      ? [{ head: 'LAT', width: 74, mono: true }, { head: 'LON', width: 82, mono: true }]
      : [{ head: 'MGRS', width: 132, mono: true }]),
    { head: 'ALT', width: 50, mono: true },
    ...(routeKind === 'route' ? [
      { head: routeCourseRef(m.wps, magModel).label, width: 30, mono: true, align: 'center' as const },
      { head: 'NM', width: 42, mono: true, align: 'right' as const },
      { head: 'ELAP', width: 38, mono: true, align: 'right' as const },
      ...(m.modelled ? [{ head: 'FUEL', width: 38, mono: true, align: 'right' as const }] : []),
    ] : []),
  ];
  const routeRow = (i: number): PRow => {
    const w = m.wps[i];
    const r = m.rows[i];
    const coords = w.lat != null && w.lon != null
      ? (latlon ? ddm(w.lat, w.lon) : [spacedMgrs(formatCoord(w.lat, w.lon, 'mgrs', 4))])
      : (latlon ? ['—', '—'] : ['—']);
    const name = (w.waypoint_name || (i === 0 ? (routeKind === 'route' ? 'START' : '') : '')).toUpperCase() || '—';
    const remaining = m.legs[i]?.remaining;
    return {
      key: `wp${i}`,
      cells: [
        String(w.waypoint_number), name, ...coords,
        fmtWpAlt(w),
        ...(routeKind === 'route' ? [
          r?.crs ?? '—', r?.nm ?? '—', i === 0 ? '0:00' : fmtHm(w.cumulative_eta),
          ...(m.modelled ? [remaining != null ? (remaining / 1000).toFixed(1) : '—'] : []),
        ] : []),
      ],
    };
  };
  const courseRef = routeCourseRef(m.wps, magModel);
  const routeNote = routeKind === 'route'
    ? [
      courseRef.label === 'MC' && courseRef.variationDeg != null
        ? `MC = magnetic, var ${Math.abs(courseRef.variationDeg).toFixed(1)}°${courseRef.variationDeg >= 0 ? 'E' : 'W'}`
        : 'TC = true course',
      m.modelled ? 'fuel in 1,000 lb, level-cruise estimate' : '',
    ].filter(Boolean).join('  |  ')
    : 'steerpoints';

  if (part > 0) {
    const from = plan.routeFirst + (part - 1) * plan.routePerPage;
    const idx = Array.from({ length: Math.max(0, Math.min(plan.routePerPage, m.wps.length - from)) }, (_, k) => from + k);
    return (
      <PrintPage title="DATA CARD" line={line} page={page} pages={pages} scope="ROUTE CONTINUED">
        <PrintSection title="ROUTE" note={`(continued)  |  ${routeNote}`} />
        <PTable cols={routeCols} rows={idx.map(routeRow)} />
      </PrintPage>
    );
  }

  /* ---- lineup ---- */
  const laserCodes = assignFlightLaserCodes(clientUnits, laserCodeBase ?? DEFAULT_LASER_BASE);
  const hasLaser = usesLaserCode(m.unitType) || m.flightUnits.some((u) => u.laserCode != null);
  const hasStn = m.flightUnits.some((u) => u.stnL16);
  const hasModex = m.flightUnits.some((u) => u.onboardNum);
  const seat2 = secondSeat(m.unitType);
  const lineupCols: PCol[] = [
    { head: '#', width: 18, align: 'center' },
    { head: 'CALLSIGN', width: 100, bold: true },
    ...(hasModex ? [{ head: 'MODEX', width: 46, mono: true, align: 'center' as const }] : []),
    ...(hasLaser ? [{ head: 'LASER', width: 46, mono: true, align: 'center' as const }] : []),
    ...(hasStn ? [{ head: 'STN', width: 52, mono: true, align: 'center' as const }] : []),
    { head: 'PILOT' },
    ...(seat2 ? [{ head: seat2 }] : []),
  ];
  const lineupRows: PRow[] = m.flightUnits.map((cu, i) => ({
    key: String(cu.unitId),
    highlight: highlightUnitId === cu.unitId,
    cells: [
      String(i + 1), crewNames[i],
      ...(hasModex ? [cu.onboardNum || '—'] : []),
      ...(hasLaser ? [String(laserCodes.get(cu.unitId) ?? '—')] : []),
      ...(hasStn ? [cu.stnL16 || '—'] : []),
      '',
      ...(seat2 ? [''] : []),
    ],
  }));

  /* ---- fuel and time ---- */
  const totalSec = m.wps.length ? (m.wps[m.wps.length - 1].cumulative_eta || 0) : 0;
  const landing = m.legs.length ? m.legs[m.legs.length - 1].remaining : null;
  const lbs = (v: number) => Math.round(v).toLocaleString('en-US');
  const row1: [string, string, string][] = m.fuel.hasFuel ? [
    ['T/O FUEL', lbs(m.fuel.startLbs), 'LB'],
    ['JOKER', lbs(m.fuel.joker), 'LB'],
    ['BINGO', lbs(m.fuel.bingo), 'LB'],
    ...(m.modelled && landing != null && routeKind === 'route'
      ? [['LANDING', lbs(landing), 'LB EST'] as [string, string, string]]
      : m.fuel.grossLbs != null ? [['GROSS WT', lbs(m.fuel.grossLbs), 'LB'] as [string, string, string]] : []),
  ] : [];
  const showGrossBelow = m.fuel.hasFuel && row1[3]?.[0] === 'LANDING' && m.fuel.grossLbs != null;
  const row2: { label: string; value: string; unit?: string; small?: boolean }[] = [
    { label: 'START', value: formatMissionTime(overview?.start_time), unit: shortDate(overview?.date) },
    ...(routeKind === 'route' && totalSec > 0 ? [{ label: 'TOTAL TIME', value: fmtHm(totalSec), unit: 'PLANNED' }] : []),
    ...(showGrossBelow ? [{ label: 'GROSS WT', value: lbs(m.fuel.grossLbs!), unit: 'LB' }] : []),
    ...(m.stores.expendables.length ? [{
      label: 'STORES',
      value: m.stores.expendables.find((e) => e.startsWith('Gun'))?.toUpperCase() ?? '',
      unit: m.stores.expendables.filter((e) => !e.startsWith('Gun')).join(' / ').toUpperCase(),
      small: true,
    }] : []),
  ];

  /* ---- tankers ---- */
  const shownTankers = m.tankers.slice(0, plan.tankers);
  const anyChan = shownTankers.some((t) => t.chan);
  const anyOff = shownTankers.some((t) => t.offRouteNm != null);
  const tankerCols: PCol[] = [
    { head: 'TANKER', width: 78, bold: true },
    { head: 'TYPE', width: 84 },
    { head: 'FREQ', width: 52, mono: true },
    ...(anyChan ? [{ head: 'CH', width: 32, mono: true, align: 'center' as const }] : []),
    { head: 'TCN', width: 36, mono: true, align: 'center' },
    { head: 'ALT', width: 46, mono: true, align: 'right' },
    { head: 'KTS', width: 32, mono: true, align: 'right' },
    ...(anyOff ? [{ head: 'NM OFF RTE', width: 70, mono: true, align: 'right' as const }] : []),
    { head: 'NOTES' },
  ];
  const tankerTable: PRow[] = shownTankers.map((t, i) => ({
    key: `tkr${i}`,
    dim: t.dim,
    cells: [
      t.callsign, t.type, t.freq,
      ...(anyChan ? [t.chan || '—'] : []),
      t.tcn || '—', t.alt || '—', t.kts || '—',
      ...(anyOff ? [t.offRouteNm != null ? String(t.offRouteNm) : '—'] : []),
      t.note,
    ],
  }));
  const [tagA, tagB] = radioTagsFor(m.unitType, m.opts.comms.radioLabels);
  const hiddenTankers = m.tankers.length - shownTankers.length;
  const chanNote = [
    anyChan ? `CH: ${tagA} = radio 1, ${tagB} = radio 2 preset` : '',
    hiddenTankers > 0 ? `${shownTankers.length} of ${m.tankers.length} shown, all are on the Comm card` : '',
  ].filter(Boolean).join('  |  ');

  /* ---- launch and recovery ---- */
  const placeRows: PRow[] = m.places.map(({ label, place }) => {
    const r = placeRow(place, m.comms);
    return { key: label, cells: [label, r.name, r.rwy || '—', r.tower || '—', r.tcn || '—', r.approach || '—', r.elev || '—'] };
  });

  /* ---- weather ---- */
  const wind = (s: string) => s.replace(/°\s*\/\s*/, '/');
  const wxRow: PRow[] = m.wx ? [{
    key: 'wx',
    cells: [
      `${m.wx.qnhInHg} / ${m.wx.tiles[0][2].replace(' hPa', '')}`,
      m.wx.tiles[1][1],
      m.wx.tiles[2][1],
      m.wx.tiles[3][1] === 'CLEAR' ? 'CLEAR' : `${m.wx.tiles[3][1]} ${m.wx.tiles[3][2].replace(/^base /, '').replace(/ ft$/, '')}`,
      ...m.wx.winds.map(([, v]) => wind(v).toUpperCase()),
    ],
  }] : [];

  return (
    <PrintPage title="DATA CARD" line={line} page={page} pages={pages} scope={scope}>
      <PrintSection title="LINEUP" />
      <PTable cols={lineupCols} rows={lineupRows} />

      {plan.routeFirst > 0 && (
        <>
          <PrintSection
            title="ROUTE"
            note={`(${routeNote}${plan.pages > 1 ? `  |  continued on card ${page + 1}` : ''})`}
          />
          <PTable cols={routeCols} rows={Array.from({ length: plan.routeFirst }, (_, i) => routeRow(i))} />
        </>
      )}
      {plan.routeFirst === 0 && plan.pages > 1 && (
        <PrintSection title="ROUTE" note={`(on card ${page + 1})`} />
      )}

      <PrintSection title="FUEL AND TIME" />
      {row1.length > 0 && (
        <div style={{ display: 'flex', gap: 7, flexShrink: 0 }}>
          {row1.map(([l, v, u]) => <PrintBox key={l} label={l} value={v} unit={u} />)}
        </div>
      )}
      <div style={{ display: 'flex', gap: 7, marginTop: row1.length ? 6 : 0, flexShrink: 0 }}>
        {row2.map((b) => <PrintBox key={b.label} label={b.label} value={b.value} unit={b.unit} small={b.small} />)}
      </div>
      {m.stores.weapons.length > 0 && (
        <div style={{
          border: `1.4px solid ${INK}`, marginTop: 6, padding: '3px 6px', boxSizing: 'border-box',
          fontSize: 9.4, lineHeight: '12px', maxHeight: 31, overflow: 'hidden', flexShrink: 0,
        }}>
          <b>LOADOUT&nbsp;&nbsp;</b>{m.stores.weapons.join('  ·  ')}
        </div>
      )}

      {tankerTable.length > 0 && (
        <>
          <PrintSection title="TANKERS" note={chanNote ? `(${chanNote})` : undefined} />
          <PTable cols={tankerCols} rows={tankerTable} />
        </>
      )}

      {placeRows.length > 0 && (
        <>
          <PrintSection title="LAUNCH AND RECOVERY" />
          <PTable
            cols={[
              { head: '', width: 58, bold: true },
              { head: 'FIELD / SHIP', bold: true },
              { head: 'RWY', width: 52, mono: true, align: 'center' },
              { head: 'TOWER', width: 112, mono: true },
              { head: 'TCN', width: 58, mono: true, align: 'center' },
              { head: 'APPROACH', width: 96, mono: true },
              { head: 'ELEV', width: 40, mono: true, align: 'right' },
            ]}
            rows={placeRows}
          />
        </>
      )}

      {wxRow.length > 0 && (
        <>
          <PrintSection title="WEATHER" note="(mission start)" />
          <PTable
            cols={['QNH', 'TEMP', 'VIS', 'CLOUD', 'WIND SFC', 'WIND 6,600', 'WIND FL260']
              .map((h) => ({ head: h, mono: true, align: 'center' as const }))}
            rows={wxRow}
          />
        </>
      )}

      {plan.notesH > 0 && (
        <>
          <PrintSection title="NOTES" />
          {notes?.trim() ? (
            <div style={{
              border: `1.4px solid ${INK}`, padding: '4px 6px', height: plan.notesH, boxSizing: 'border-box',
              fontSize: 9.4, lineHeight: '11px', whiteSpace: 'pre-wrap', overflow: 'hidden', flexShrink: 0,
            }}>{notes.trim()}</div>
          ) : (
            <div style={{
              border: `1.4px solid ${INK}`, height: plan.notesH, boxSizing: 'border-box', flexShrink: 0,
              background: 'repeating-linear-gradient(#f9f9f6 0 21px, #9a9a96 21px 21.7px)',
            }} />
          )}
        </>
      )}
    </PrintPage>
  );
}
