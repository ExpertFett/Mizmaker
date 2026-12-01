/**
 * Threat Card — shared mission-wide kneeboard card.
 * Shows enemy air defense systems on a tile map with an inventory table.
 */

import { cardRoot, headerStyle, titleStyle, subtitleStyle, sectionTitle, cell, th, BORDER, TEXT, DIM, ACCENT, ROW_ALT, footerStyle, notesBox, FONT, BG, W as CARD_W, MissionDateLine } from './cardStyles';
import { formatCoord, type CoordFormat } from './coords';
import type { ThreatRing, MissionOverviewData } from '../types/mission';
import { TileMap, createProjection } from './TileMap';
import { metersToNm } from '../utils/conversions';
import { clusterThreatSites } from './threatSites';
import { lookupAirDefense } from '../data/airDefense';
import { DEFAULT_OPTIONS, DENSITY_ROWS, NOTES_FRACTION, type KneeboardOptions } from './options';
import { leanRoot, tile, tileLabel, tileValue, tileSub, INNER_W, BODY_H } from './lean/leanStyles';
import { LeanHeader, LeanSection, LeanFooter } from './lean/LeanParts';
import { missionLine } from './lean/leanData';
import { notesH, SEC_H, TILE_H } from './lean/leanLayout';

/** How much of the threat picture to reveal on the kneeboard. Used as
 *  a "difficulty" slider — full intelligence for a teaching mission,
 *  vague threat areas for a realistic training scenario where pilots
 *  shouldn't know the exact SAM positions in advance.
 *
 *  - full:        every system named + ringed at its actual range,
 *                 with MGRS coords (the v0.9.5 default behaviour).
 *  - operational: rings + size info kept, but specific system
 *                 designations / MGRS hidden. Pilots see the picture
 *                 but not the briefing.
 *  - realistic:   no individual systems shown at all — just a fuzzy
 *                 threat zone per cluster, color-coded by the worst
 *                 category in that cluster. Inventory replaced by a
 *                 high-level category summary.
 */
export type ThreatFidelity = 'full' | 'operational' | 'realistic';

interface ThreatCardProps {
  threats: ThreatRing[];
  playerCoalition: string;
  overview?: MissionOverviewData;
  /** 0-based page index for multi-card pagination. Page 0 has the map
   *  + first PAGE1_ROWS inventory rows; subsequent pages carry only
   *  more inventory rows. Use threatCardPageCount() to plan. */
  page?: number;
  /** Information density — see ThreatFidelity comment. Default 'full'
   *  preserves the original behaviour for backward compatibility. */
  fidelity?: ThreatFidelity;
  /** When false, the threat map is suppressed entirely — pilots
   *  see only the inventory / expected-resistance text and a
   *  "positions withheld" placeholder where the map would go.
   *  Default true preserves the existing fog-of-war behaviour
   *  for callers that don't pass the prop. (v0.9.23) */
  mapVisible?: boolean;
  /** Planner-typed notes rendered inside the NOTES box. (v0.9.70) */
  notes?: string;
  /** Coordinate display format from the Kneeboard tab. (v0.9.76) */
  coordFormat?: CoordFormat;
  /** Flight lead controls — threat floor, clustering, density. */
  opts?: KneeboardOptions;
  /** Lean-set layout: one-line header, a larger map, and in realistic
   *  fidelity a row of count tiles that doubles as the legend. */
  lean?: boolean;
}

/** First-page inventory has the map above it, so it fits fewer rows
 *  than continuation pages. Tuned to the H=850 card height.
 *
 *  Measured against a real 44-threat mission: at 12/22 the page overflowed the
 *  card by 110px and 91px respectively, pushing the tier legend, the NOTES box
 *  and the whole footer off the bottom edge — silently, because cardRoot is
 *  overflow:hidden. The row budget has to leave room for what sits BELOW the
 *  table (legend ~59px + notes ~41px + footer ~25px), not just the table. */

/** Compute how many cards a given threat list needs. */
/** Enemy threats collapsed to one entry per emplacement, longest-ranged
 *  first. Both the page count and the render go through here so they can
 *  never disagree about how many rows exist. */
function threatRows(
  threats: ThreatRing[],
  playerCoalition: string,
  opts: KneeboardOptions = DEFAULT_OPTIONS,
) {
  const enemy = threats.filter(
    (t) => t.coalition !== playerCoalition && t.lat != null && t.lon != null);
  const enriched = enemy.map((t) => ({ ...t, info: lookupSam(t.type) }))
    // Threat floor: a package at 25,000 ft does not need a page of AAA it
    // cannot be touched by. 0 keeps everything, which is right down low.
    .filter((t) => {
      const km = t.info?.rangeKm ?? metersToNm(t.range) * 1.852;
      return km >= opts.threats.minRangeKm;
    });
  // Family = NATO designation, so an S-300's search and track radars group
  // as one SA-10 site instead of reading as three separate threats.
  return clusterThreatSites(
    enriched,
    (t) => t.info?.nato || t.type,
    (t) => (t.info?.rangeKm ?? metersToNm(t.range)),
    opts.threats.siteRadiusNm,
  ).map((site) => ({ ...site.lead, siteCount: site.count }));
}

export function threatCardPageCount(
  props: Pick<ThreatCardProps, 'threats' | 'playerCoalition' | 'fidelity'> & { opts?: KneeboardOptions },
): number {
  // Realistic fidelity prints no inventory table, so there is nothing to
  // continue onto a second page. Counting rows anyway produced pages 2-4
  // that were copies of page 1 without the map.
  if (props.fidelity === 'realistic') return 1;
  const o = props.opts ?? DEFAULT_OPTIONS;
  const { page1, pageN } = DENSITY_ROWS[o.layout.density];
  const rows = threatRows(props.threats, props.playerCoalition, o);
  if (rows.length <= page1) return 1;
  return 1 + Math.ceil((rows.length - page1) / pageN);
}

/* ---- SAM lookup (shared air-defense DB — data/airDefense) ---- */

interface SamInfo {
  nato: string;
  guidance: string;
  rangeKm: number;
  altMaxFt: number;
  category: string;
}

function lookupSam(type: string): SamInfo | null {
  const s = lookupAirDefense(type);
  if (!s) return null;
  return {
    nato: s.nato, guidance: s.guidanceShort,
    rangeKm: s.rangeKm, altMaxFt: s.altMaxFt ?? 0, category: s.category,
  };
}

const CAT_COLORS: Record<string, string> = {
  strategic: '#f85149',
  medium:    '#d29922',
  short:     '#e8833a',
  shorad:    '#3fb950',
  manpad:    '#3fb950',
  aaa:       '#8fa8c0',
};


export function ThreatCard({
  threats, playerCoalition, overview, page = 0, fidelity = 'full',
  mapVisible = true, notes, coordFormat = 'mgrs', opts = DEFAULT_OPTIONS, lean = false,
}: ThreatCardProps) {
  // One row per emplacement, not per vehicle. 44 raw units on Kola M4 were
  // 7 systems; paginating the raw list produced 2nd and 3rd cards that
  // repeated the first.
  const enriched = threatRows(threats, playerCoalition, opts);

  // Page slicing: page 0 holds map + a first batch of rows; pages 1+ carry
  // more (no map repeated). Row counts come from the density setting.
  const { page1: PAGE1_ROWS, pageN: PAGEN_ROWS } = DENSITY_ROWS[opts.layout.density];
  const isFirstPage = page === 0;
  const pageStart = isFirstPage ? 0 : PAGE1_ROWS + (page - 1) * PAGEN_ROWS;
  const pageEnd = isFirstPage ? PAGE1_ROWS : pageStart + PAGEN_ROWS;
  const pageRows = enriched.slice(pageStart, pageEnd);
  const totalPages = fidelity === 'realistic' || enriched.length <= PAGE1_ROWS
    ? 1
    : 1 + Math.ceil((enriched.length - PAGE1_ROWS) / PAGEN_ROWS);

  // Stats
  const categories = new Map<string, number>();
  for (const t of enriched) {
    const cat = t.info?.category || 'unknown';
    categories.set(cat, (categories.get(cat) || 0) + 1);
  }

  // Note: bounds + map only matter on page 0. Page 1+ skip the map.
  // The mapVisible prop is the user-controlled gate that suppresses
  // the map portion entirely regardless of fidelity — used when even
  // the realistic blobs are too revealing.

  // Map bounds — must encompass each threat's full engagement RING,
  // not just the threat point. With the old 'threat points + 15% pad'
  // logic, a tightly-clustered IADS would zoom in so far that long-range
  // rings (SA-11 at 45 km, S-300 at 120 km) extended way off the visible
  // map. Pilots couldn't see the ground context the rings covered.
  // Fix: compute each threat's lat/lon delta from its range in metres
  // (≈111 km per degree latitude, scales by cos(lat) for longitude),
  // and use the union of those extents as the bounds.
  const hasMap = isFirstPage && enriched.length >= 1 && mapVisible;
  let minLat = 0, maxLat = 0, minLon = 0, maxLon = 0;
  if (hasMap) {
    const KM_PER_DEG_LAT = 111.0;
    const ringExtents = enriched
      .filter((t) => t.lat != null && t.lon != null)
      .map((t) => {
        const lat = t.lat!;
        const lon = t.lon!;
        const rangeKm = (t.range || 0) / 1000;
        // A threat with no defined range still gets a small footprint
        // so a single-AAA-point doesn't degenerate to a zero-size map.
        const effectiveRangeKm = Math.max(rangeKm, 5);
        const latDelta = effectiveRangeKm / KM_PER_DEG_LAT;
        const lonDelta = effectiveRangeKm / (KM_PER_DEG_LAT * Math.max(Math.cos(lat * Math.PI / 180), 0.01));
        return { lat, lon, latDelta, lonDelta };
      });
    if (ringExtents.length > 0) {
      minLat = Math.min(...ringExtents.map((r) => r.lat - r.latDelta));
      maxLat = Math.max(...ringExtents.map((r) => r.lat + r.latDelta));
      minLon = Math.min(...ringExtents.map((r) => r.lon - r.lonDelta));
      maxLon = Math.max(...ringExtents.map((r) => r.lon + r.lonDelta));
      // Modest extra padding (10%) for the ground context outside the
      // furthest ring — without this the longest-range ring touches
      // the very edge of the map.
      const padLat = (maxLat - minLat) * 0.10 || 0.02;
      const padLon = (maxLon - minLon) * 0.10 || 0.02;
      minLat -= padLat;
      maxLat += padLat;
      minLon -= padLon;
      maxLon += padLon;
    }
  }

  const MAP_W = lean ? INNER_W - 2 : CARD_W - 32;
  // The lean realistic page has only the count tiles under the map, so the
  // map takes everything that is left.
  const leanNotesH = notesH(notes, Math.round(850 * NOTES_FRACTION[opts.layout.notesSize]));
  const MAP_H = lean && fidelity === 'realistic'
    ? Math.max(240, BODY_H - 10 - SEC_H - TILE_H - 8 - 26 - (leanNotesH ? leanNotesH + SEC_H : 0))
    : 300;

  return (
    <div style={{ ...(lean ? leanRoot : cardRoot), position: 'relative' }}>
      {lean ? (
        <LeanHeader
          title="THREATS"
          kind={fidelity === 'operational' ? 'OPERATIONAL' : totalPages > 1 ? `${page + 1}/${totalPages}` : undefined}
          line1={missionLine(overview)}
          line2={fidelity === 'realistic'
            ? 'Positions withheld (training realism)'
            : `${enriched.length} hostile system${enriched.length !== 1 ? 's' : ''}`}
        />
      ) : (
      <div style={headerStyle}>
        <div style={titleStyle}>
          THREAT CARD
          {totalPages > 1 ? ` (${page + 1}/${totalPages})` : ''}
          {/* Realistic mode wears no badge — telling pilots the card is
              "realistic" hints the picture is obscured. Operational keeps
              its tag so the planner knows designations are hidden. */}
          {fidelity === 'operational' && (
            <span style={{ fontSize: 13, color: ACCENT, marginLeft: 8, fontWeight: 600 }}>
              [{fidelity.toUpperCase()}]
            </span>
          )}
        </div>
        <div style={subtitleStyle}>
          {/* In realistic mode we don't even tell the pilot how many
              systems are out there — just a vague "expect threats". */}
          {fidelity === 'realistic'
            ? 'Threat areas marked — specifics withheld for training realism'
            : `${enriched.length} hostile system${enriched.length !== 1 ? 's' : ''} | ${Array.from(categories.entries()).map(([cat, n]) => `${n} ${cat.toUpperCase()}`).join(', ')}`}
        </div>
        {overview && <MissionDateLine date={overview.date} startTime={overview.start_time} theater={overview.theater} showTheater />}
      </div>
      )}

      {/* Threat map */}
      {hasMap && (
        <ThreatMap
          threats={enriched}
          mapW={MAP_W}
          mapH={MAP_H}
          minLat={minLat}
          maxLat={maxLat}
          minLon={minLon}
          maxLon={maxLon}
          fidelity={fidelity}
          opts={opts}
          flush={lean}
        />
      )}

      {/* Map suppressed by user toggle — replace with an obvious
          placeholder so the empty space doesn't read as a render
          bug. Only fires when there ARE threats but the user chose
          to hide them; missions with zero threats fall through to
          the existing "no hostile systems" message below.
          Realistic mode is exempt: there, map-off means "drop it
          entirely" — no placeholder — for the most minimal card. */}
      {isFirstPage && !mapVisible && enriched.length >= 1 && fidelity !== 'realistic' && (
        <div
          style={{
            margin: '0 16px 8px',
            padding: '20px 16px',
            background: 'rgba(217, 80, 80, 0.06)',
            border: `1px dashed rgba(217, 80, 80, 0.4)`,
            borderRadius: 4,
            textAlign: 'center',
            color: '#cccccc',
            fontSize: 17,
            fontStyle: 'italic',
          }}
        >
          Threat positions withheld
          <div style={{ fontSize: 14, color: DIM, marginTop: 4, fontStyle: 'normal' }}>
            See inventory below for expected resistance.
          </div>
        </div>
      )}

      {/* Inventory section. In 'realistic' fidelity the per-system
          inventory is replaced by a high-level category summary
          (intel-style "expect a + b in the area"). 'operational'
          keeps the table but obfuscates designation + MGRS so pilots
          see the threat picture without the briefing. 'full' is the
          original behaviour. */}
      {fidelity === 'realistic' ? (
        lean
          ? <LeanResistance categories={categories} />
          : <RealisticInventorySummary categories={categories} />
      ) : (
        <>
          <div style={sectionTitle}>
            {isFirstPage ? 'THREAT INVENTORY' : "THREAT INVENTORY — CONT'D"}
            {opts.threats.ringBasis !== 'max' && (
              <span style={{ color: DIM, fontWeight: 400, marginLeft: 6, fontSize: 13 }}>
                {opts.threats.ringBasis === 'practical'
                  ? `practical ${Math.round(opts.threats.practicalFactor * 100)}% of max`
                  : 'practical + max rings'}
              </span>
            )}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ ...th, width: 18 }}>#</th>
                <th style={{ ...th, textAlign: 'left' }}>DESIGNATION</th>
                {fidelity === 'full' && <th style={{ ...th, width: 40 }}>GDE</th>}
                <th style={{ ...th, width: 40 }}>RNG</th>
                <th style={{ ...th, width: 45 }}>ALT</th>
                {fidelity === 'full' && <th style={{ ...th, width: coordFormat === 'mgrs' ? 95 : 130 }}>{coordFormat === 'mgrs' ? 'MGRS' : 'LAT/LON'}</th>}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((t, i) => {
                const cat = t.info?.category || 'unknown';
                const color = CAT_COLORS[cat] || DIM;
                const absIdx = pageStart + i;
                // Operational fidelity hides system designations and
                // MGRS; pilots see "MEDIUM SAM" + range, not "SA-11".
                const designation = fidelity === 'full'
                  ? (t.info ? t.info.nato : t.type.split(' ')[0])
                  : `${cat.toUpperCase()} ${t.info ? 'SAM' : 'THREAT'}`;
                return (
                  <tr key={t.name + absIdx} style={{ background: i % 2 === 0 ? 'transparent' : ROW_ALT }}>
                    <td style={{ ...cell, textAlign: 'center', color: ACCENT }}>
                      {absIdx + 1}
                    </td>
                    <td style={{ ...cell, color }}>
                      {designation}
                      {t.siteCount > 1 && (
                        <span style={{ color: DIM, marginLeft: 5 }}>×{t.siteCount}</span>
                      )}
                    </td>
                    {fidelity === 'full' && (
                      <td style={{ ...cell, textAlign: 'center', color: DIM }}>
                        {t.info?.guidance || '—'}
                      </td>
                    )}
                    <td style={{ ...cell, textAlign: 'center' }}>
                      {(() => {
                        const km = t.info ? t.info.rangeKm : metersToNm(t.range) * 1.852;
                        const shown = opts.threats.ringBasis === 'practical'
                          ? km * opts.threats.practicalFactor : km;
                        return t.info ? `${Math.round(shown)}km` : `${(shown / 1.852).toFixed(0)}nm`;
                      })()}
                    </td>
                    <td style={{ ...cell, textAlign: 'center', color: DIM }}>
                      {t.info ? `${(t.info.altMaxFt / 1000).toFixed(0)}k ft` : '—'}
                    </td>
                    {fidelity === 'full' && (
                      <td style={{ ...cell, textAlign: 'center', color: DIM, fontSize: coordFormat === 'mgrs' ? 19 : 14 }}>
                        {formatCoord(t.lat, t.lon, coordFormat, 3)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {enriched.length === 0 && (
        <div style={{ padding: '20px 16px', fontSize: 17, color: DIM, textAlign: 'center' }}>
          No hostile air defense systems detected.
        </div>
      )}

      {/* Legend — on the lean realistic page the count tiles are the legend. */}
      {!(lean && fidelity === 'realistic') && (
      <div style={{ padding: '4px 16px', display: 'flex', gap: 10, flexWrap: 'wrap', borderTop: `1px solid ${BORDER}`, flexShrink: 0 }}>
        {[
          { label: 'STRAT', color: '#f85149' },
          { label: 'MED', color: '#d29922' },
          { label: 'SHORT', color: '#e8833a' },
          { label: 'SHORAD', color: '#3fb950' },
          { label: 'AAA', color: '#8fa8c0' },
        ].map((l) => (
          <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <div style={{ width: 6, height: 6, borderRadius: '50%', background: l.color }} />
            <span style={{ fontSize: 17, color: DIM }}>{l.label}</span>
          </div>
        ))}
        <div style={{ fontSize: 17, color: DIM, marginLeft: 'auto' }}>
          GDE: Guidance | RNG: Range | ALT: Max alt
        </div>
      </div>
      )}

      {/* Notes */}
      {/* Notes only when typed (v1.19.136) — no empty box. */}
      {notes && notes.trim() && (<>
        <div style={sectionTitle}>NOTES</div>
        <div style={notesBox}>
          {notes && notes.trim() && (
            <div style={{
              fontSize: 17, color: TEXT,
              whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.35,
            }}>
              {notes.trim()}
            </div>
          )}
        </div>
      </>)}

      {lean
        ? <LeanFooter right={totalPages > 1 ? `THREATS · ${page + 1} / ${totalPages}` : 'THREATS'} />
        : <div style={footerStyle}>Generated by DCS:OPT | VMFA-224(AW)</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Threat Map — tile-backed map with threat rings                      */
/* ------------------------------------------------------------------ */

function ThreatMap({
  threats, mapW, mapH, minLat, maxLat, minLon, maxLon, fidelity, opts, flush = false,
}: {
  /** No side padding or rule — the lean page already has its own gutters. */
  flush?: boolean;
  opts: KneeboardOptions;
  threats: (ThreatRing & { info: SamInfo | null })[];
  mapW: number;
  mapH: number;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  fidelity: ThreatFidelity;
}) {
  const proj = createProjection(minLat, maxLat, minLon, maxLon, mapW, mapH);

  // Cluster threats for the realistic view. Groups within ~25 km of
  // each other become a single fuzzy zone — pilots see "danger in
  // this region" instead of pinpoint positions. The cluster's color
  // reflects the worst category present (strategic > medium > short
  // > shorad > aaa).
  const clusters = fidelity === 'realistic' ? clusterThreats(threats) : [];

  return (
    <div style={flush
      ? { marginTop: 8, border: `1px solid ${BORDER}`, flexShrink: 0 }
      : { padding: '4px 16px', borderBottom: `1px solid ${BORDER}` }}>
      <TileMap width={mapW} height={mapH} minLat={minLat} maxLat={maxLat} minLon={minLon} maxLon={maxLon}>
        <svg width={mapW} height={mapH} style={{ display: 'block' }}>
          {fidelity === 'realistic' ? (
            /* Realistic fog-of-war: each cluster renders as a soft
               radial gradient with a ragged jittered blob outline so
               there's no exact extent to read off. No labels, no
               crosshairs, no rings. The radius is derived purely from
               the cluster's geographic spread + a fixed 15 km buffer
               so SAM range data doesn't leak through the visual. */
            clusters.map((c, i) => {
              const [cx, cy] = proj.project(c.centerLat, c.centerLon);
              const r = proj.metersToPixels(c.radiusM);
              const color = CAT_COLORS[c.worstCategory] || '#d95050';
              const gid = `threat-zone-${i}`;
              // Stable jittered blob path — same cluster always
              // produces the same shape so a re-render doesn't make
              // threats appear to "drift". 12 anchors around the
              // perimeter, each pulled in by 5-25% pseudo-random.
              const blobPath = makeJitteredBlob(cx, cy, r, i);
              return (
                <g key={gid}>
                  <defs>
                    <radialGradient id={gid} cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor={color} stopOpacity={0.5} />
                      <stop offset="40%" stopColor={color} stopOpacity={0.28} />
                      <stop offset="80%" stopColor={color} stopOpacity={0.08} />
                      <stop offset="100%" stopColor={color} stopOpacity={0} />
                    </radialGradient>
                  </defs>
                  {/* Fuzzy fill — covers the cluster with a soft glow */}
                  <circle cx={cx} cy={cy} r={r} fill={`url(#${gid})`} />
                  {/* Jittered blob outline — gives the zone a ragged
                      shape so it doesn't read as a precise circle.
                      Stays low-opacity so it suggests an area rather
                      than a hard boundary. */}
                  <path d={blobPath}
                    fill="none"
                    stroke={color}
                    strokeWidth={1}
                    strokeOpacity={0.35} />
                </g>
              );
            })
          ) : (
            /* Full + operational both render per-system rings with
               accurate sizes. Operational hides the system-name label
               above the ring and the number-in-circle badge to avoid
               revealing exact positions in the inventory cross-reference. */
            threats.map((t, i) => {
              if (t.lat == null || t.lon == null) return null;
              const [tx, ty] = proj.project(t.lat, t.lon);
              const rMax = proj.metersToPixels(t.range);
              // The ring can mean full kinematic range or the range it will
              // realistically engage at. There is no per-system WEZ data in
              // the mission or the SAM table, so 'practical' is one documented
              // fraction of max rather than invented per-system numbers.
              const rPractical = rMax * opts.threats.practicalFactor;
              const basis = opts.threats.ringBasis;
              const r = basis === 'practical' ? rPractical : rMax;
              if (r < 2) return null;
              const cat = t.info?.category || 'unknown';
              const color = CAT_COLORS[cat] || '#d95050';
              return (
                <g key={`ring-${i}`}>
                  {basis === 'both' && (
                    // Practical filled inside, max as the dashed outer edge.
                    <circle cx={tx} cy={ty} r={rPractical}
                      fill={`${color}18`} stroke={color} strokeWidth={1}
                      strokeOpacity={0.75} />
                  )}
                  <circle cx={tx} cy={ty} r={r}
                    fill={basis === 'both' ? 'none' : `${color}10`}
                    stroke={color}
                    strokeWidth={1}
                    strokeDasharray="4 2"
                    strokeOpacity={0.6} />
                  <line x1={tx - 4} y1={ty} x2={tx + 4} y2={ty} stroke={color} strokeWidth={1} />
                  <line x1={tx} y1={ty - 4} x2={tx} y2={ty + 4} stroke={color} strokeWidth={1} />
                  {fidelity === 'full' && (
                    <>
                      <circle cx={tx} cy={ty} r={7} fill="rgba(26, 26, 26, 0.75)" />
                      <text x={tx} y={ty + 3}
                        textAnchor="middle" fontSize={8} fontFamily={FONT}
                        fill={color} fontWeight={700}>
                        {i + 1}
                      </text>
                      {r > 12 && (
                        <text x={tx} y={ty - r - 4}
                          textAnchor="middle" fontSize={7} fontFamily={FONT}
                          fill={color}
                          stroke={BG} strokeWidth={2} paintOrder="stroke">
                          {t.info?.nato.split(' ').slice(0, 2).join(' ') || t.type.split(' ')[0]}
                        </text>
                      )}
                    </>
                  )}
                </g>
              );
            })
          )}
        </svg>
      </TileMap>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Realistic-mode helpers — cluster threats into vague zones          */
/* ------------------------------------------------------------------ */

interface ThreatCluster {
  centerLat: number;
  centerLon: number;
  /** Cluster radius in meters — encompasses the threats' positions
   *  plus a fudge factor. Renders as the fuzzy zone's outer edge. */
  radiusM: number;
  count: number;
  /** Worst category present in the cluster — drives the zone color. */
  worstCategory: string;
}

const CATEGORY_PRIORITY = ['strategic', 'medium', 'short', 'shorad', 'manpad', 'aaa', 'unknown'];

function clusterThreats(
  threats: (ThreatRing & { info: SamInfo | null })[],
): ThreatCluster[] {
  // Threats within ~25 km of an existing cluster's centre join that
  // cluster; otherwise start a new one. Small dataset, O(n²) is fine.
  const CLUSTER_DIST_KM = 25;
  const KM_PER_DEG_LAT = 111;
  const clusters: {
    lats: number[]; lons: number[];
    cats: string[];
  }[] = [];

  for (const t of threats) {
    if (t.lat == null || t.lon == null) continue;
    const cat = t.info?.category || 'unknown';
    let merged = false;
    for (const c of clusters) {
      const cLat = c.lats.reduce((a, b) => a + b, 0) / c.lats.length;
      const cLon = c.lons.reduce((a, b) => a + b, 0) / c.lons.length;
      const dLat = (t.lat - cLat) * KM_PER_DEG_LAT;
      const dLon = (t.lon - cLon) * KM_PER_DEG_LAT * Math.cos(cLat * Math.PI / 180);
      const dKm = Math.sqrt(dLat * dLat + dLon * dLon);
      if (dKm < CLUSTER_DIST_KM) {
        c.lats.push(t.lat);
        c.lons.push(t.lon);
        c.cats.push(cat);
        merged = true;
        break;
      }
    }
    if (!merged) {
      clusters.push({
        lats: [t.lat], lons: [t.lon],
        cats: [cat],
      });
    }
  }

  return clusters.map((c) => {
    const cLat = c.lats.reduce((a, b) => a + b, 0) / c.lats.length;
    const cLon = c.lons.reduce((a, b) => a + b, 0) / c.lons.length;
    // Cluster radius is purely geographic — the spread of its
    // members plus a fixed 15 km buffer. Crucially this does NOT
    // include the worst SAM's actual range; that would let pilots
    // back-solve "this is a 120 km zone, must be S-300". Generic
    // buffer keeps the visual neutral regardless of what's actually
    // in the cluster.
    const FOG_BUFFER_KM = 15;
    const memberDistsKm = c.lats.map((lat, i) => {
      const dLat = (lat - cLat) * KM_PER_DEG_LAT;
      const dLon = (c.lons[i] - cLon) * KM_PER_DEG_LAT * Math.cos(cLat * Math.PI / 180);
      return Math.sqrt(dLat * dLat + dLon * dLon);
    });
    const maxMemberKm = Math.max(0, ...memberDistsKm);
    const radiusM = (maxMemberKm + FOG_BUFFER_KM) * 1000;
    let worst = 'unknown';
    for (const cat of CATEGORY_PRIORITY) {
      if (c.cats.includes(cat)) { worst = cat; break; }
    }
    return {
      centerLat: cLat, centerLon: cLon,
      radiusM,
      count: c.lats.length,
      worstCategory: worst,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Jittered blob path — for realistic-mode fog-of-war zones           */
/* ------------------------------------------------------------------ */

/** Tiny PRNG for stable per-cluster jitter. Same seed -> same shape,
 *  so the blob doesn't drift between renders. Mulberry32-ish. */
function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Build an SVG path for a closed irregular blob centered at (cx, cy)
 *  with mean radius r. 12 anchors around the perimeter, each randomly
 *  pulled in 0-25% so the outline reads as "rough threat area" rather
 *  than "exact engagement ring". `seed` keeps the same cluster's shape
 *  stable across re-renders. */
function makeJitteredBlob(cx: number, cy: number, r: number, seed: number): string {
  const POINTS = 12;
  const rand = seededRand(seed * 7919 + 13);
  const pts: [number, number][] = [];
  for (let i = 0; i < POINTS; i++) {
    const angle = (i / POINTS) * Math.PI * 2;
    // 0.75–1.0 of the nominal radius — pull in only, never push out,
    // so the visual cue underrepresents threat extent rather than
    // overrepresenting it (safer for training).
    const k = 0.75 + rand() * 0.25;
    pts.push([cx + Math.cos(angle) * r * k, cy + Math.sin(angle) * r * k]);
  }
  // Close-loop quadratic-bezier smoothing so the blob doesn't look
  // like a polygon — adjacent points are joined through their mid-
  // points, giving rounded contours.
  const cmds: string[] = [];
  const last = pts[pts.length - 1];
  const first = pts[0];
  cmds.push(`M ${(last[0] + first[0]) / 2} ${(last[1] + first[1]) / 2}`);
  for (let i = 0; i < POINTS; i++) {
    const cur = pts[i];
    const next = pts[(i + 1) % POINTS];
    const mx = (cur[0] + next[0]) / 2;
    const my = (cur[1] + next[1]) / 2;
    cmds.push(`Q ${cur[0]} ${cur[1]} ${mx} ${my}`);
  }
  cmds.push('Z');
  return cmds.join(' ');
}

/* ------------------------------------------------------------------ */
/* Realistic-mode inventory replacement                               */
/* ------------------------------------------------------------------ */

function RealisticInventorySummary({ categories }: { categories: Map<string, number> }) {
  const labels: Record<string, string> = {
    strategic: 'Strategic SAM (long-range, high-altitude)',
    medium:    'Medium-range SAM',
    short:     'Short-range SAM',
    shorad:    'SHORAD / IR threat',
    manpad:    'MANPAD',
    aaa:       'AAA',
    unknown:   'Unidentified',
  };
  const rows = CATEGORY_PRIORITY
    .map((cat) => ({ cat, n: categories.get(cat) || 0 }))
    .filter((r) => r.n > 0);
  return (
    <>
      <div style={sectionTitle}>EXPECTED RESISTANCE</div>
      <div style={{ padding: '6px 16px', fontSize: 17, color: '#cccccc', flexShrink: 0 }}>
        {rows.length === 0 ? (
          <div style={{ color: DIM, fontStyle: 'italic' }}>No air-defence threats detected.</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {rows.map((r) => (
              <li key={r.cat} style={{
                color: CAT_COLORS[r.cat] || DIM,
                padding: '2px 0',
              }}>
                <span style={{ color: '#e0e0e0', fontWeight: 600, marginRight: 6 }}>
                  ×{r.n}
                </span>
                {labels[r.cat] || r.cat}
              </li>
            ))}
          </ul>
        )}
        <div style={{
          marginTop: 12,
          padding: '8px 12px',
          background: 'rgba(217, 80, 80, 0.08)',
          border: `1px solid rgba(217, 80, 80, 0.3)`,
          borderRadius: 4,
          fontSize: 14,
          color: '#cccccc',
          fontStyle: 'italic',
        }}>
          Specific positions and system designations are withheld for
          training realism. Plan as if exact intelligence is unavailable.
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Lean realistic summary — count tiles that double as the map legend  */
/* ------------------------------------------------------------------ */

const LEAN_CATS: Record<string, [string, string]> = {
  strategic: ['STRAT', 'long range'],
  medium: ['MED', 'medium SAM'],
  short: ['SHORT', 'short SAM'],
  shorad: ['SHORAD', 'IR / gun-missile'],
  manpad: ['MANPAD', 'shoulder-fired'],
  aaa: ['AAA', 'guns'],
  unknown: ['UNK', 'unidentified'],
};

function LeanResistance({ categories }: { categories: Map<string, number> }) {
  const rows = CATEGORY_PRIORITY
    .map((cat) => ({ cat, n: categories.get(cat) || 0 }))
    .filter((r) => r.n > 0);
  // The card's own "no hostile systems" line covers the empty case.
  if (rows.length === 0) return null;
  return (
    <>
      <LeanSection title="EXPECTED RESISTANCE" note="zones are approximate" />
      <div style={{ display: 'grid', gap: 6, gridTemplateColumns: `repeat(${rows.length}, 1fr)`, flexShrink: 0 }}>
        {rows.map((r) => (
          <div key={r.cat} style={{ ...tile, height: TILE_H }}>
            <div style={tileLabel}>
              <span style={{
                display: 'inline-block', width: 10, height: 10, marginRight: 6,
                background: CAT_COLORS[r.cat] || DIM,
              }} />
              {LEAN_CATS[r.cat]?.[0] ?? r.cat.toUpperCase()}
            </div>
            <div style={{ ...tileValue, fontSize: 20, lineHeight: '24px' }}>× {r.n}</div>
            <div style={tileSub}>{LEAN_CATS[r.cat]?.[1] ?? ''}</div>
          </div>
        ))}
      </div>
    </>
  );
}
