/**
 * Diverts + weather — the recovery page of the lean set.
 *
 * Replaces the Home Plate / Divert card, both Airfield Diagram pages, the
 * Bullseye Reference and the Weather Briefing. One block per field with a
 * bearing and distance from home and a bullseye call; weather is the numbers
 * a pilot reads, with no METAR line repeating them.
 *
 * The runway sketches are gone on purpose: they drew a line on the heading
 * the runway number already states.
 */

import type { Airbase, MissionGroup, MissionOverviewData } from '../../types/mission';
import { ACCENT, BORDER, BORDER_MED, DIM, TEXT, TEXT_BRIGHT, TEXT_MUTED, WARN } from '../cardStyles';
import { DEFAULT_OPTIONS, NOTES_FRACTION, type KneeboardOptions } from '../options';
import { formatCoord, type CoordFormat } from '../coords';
import {
  rankFields, allRunwaysLabel, ilsLabel, publishedElevationFt, canService,
  type RankedField, type FieldUse,
} from '../fields';
import { leanRoot, tile, tileLabel, tileValue, tileSub, DANGER, OK } from './leanStyles';
import { LeanHeader, LeanSection, LeanStrip, LeanNotes, LeanFooter } from './LeanParts';
import { missionLine, summariseWeather, bullseyeOf, bullseyeCall } from './leanData';
import { fieldRowsThatFit, notesH, TILE_H } from './leanLayout';

export interface DivertsWeatherCardProps {
  group: MissionGroup;
  airbases: Airbase[];
  allGroups: MissionGroup[];
  overview?: MissionOverviewData;
  opts?: KneeboardOptions;
  coordFormat?: CoordFormat;
  /** Terrain elevation in feet by field name, for fields the curated data
   *  has no published elevation for. Fetched by the caller. */
  terrainElevFt?: Record<string, number | null>;
  notes?: string;
  page?: number;
  pages?: number;
}

const USE_COLOR: Record<FieldUse, string> = { yes: OK, unknown: 'var(--kb-faint, #777)', no: DANGER };
const CAT_COLOR: Record<string, string> = { VFR: OK, MVFR: WARN, IFR: '#e08a4a', LIFR: DANGER };

function Marker({ use }: { use: FieldUse }) {
  return <span style={{ width: 8, height: 8, background: USE_COLOR[use], display: 'inline-block', alignSelf: 'center' }} />;
}

const COLS = '14px minmax(0, 1fr) 84px 84px';

export function DivertsWeatherCard({
  group, airbases, allGroups, overview, opts = DEFAULT_OPTIONS,
  coordFormat = 'mgrs', terrainElevFt = {}, notes, page = 1, pages = 1,
}: DivertsWeatherCardProps) {
  const { home, diverts, owner, side } = rankFields(group, airbases, allGroups, opts.diverts.count);
  const be = bullseyeOf(overview, group.coalition);
  const wx = overview?.weather ? summariseWeather(overview.weather, opts.weather) : null;

  const notesMax = Math.round(850 * NOTES_FRACTION[opts.layout.notesSize]);
  const fit = fieldRowsThatFit(!!wx, notesH(notes, notesMax));
  const all: { f: RankedField; isHome: boolean }[] = [
    ...(home ? [{ f: home, isHome: true }] : []),
    ...diverts.map((f) => ({ f, isHome: false })),
  ].slice(0, fit);

  const coordW = coordFormat === 'mgrs' ? 118 : 178;
  const cols = `${COLS} ${coordW}px`;
  const wxTiles = wx ? wx.tiles.filter(([k]) => k !== 'CONTRAILS' || opts.weather.showContrails) : [];

  return (
    <div style={leanRoot}>
      <LeanHeader
        title="DIVERTS"
        kind={wx ? 'AND WEATHER' : undefined}
        line1={missionLine(overview)}
        line2={be ? `Bullseye ${formatCoord(be.lat, be.lon, coordFormat, 3)}` : group.groupName}
      />

      <div style={{
        display: 'grid', gridTemplateColumns: cols, marginTop: 8, padding: '0 2px 2px',
        fontSize: 12, color: DIM, letterSpacing: 0.8, fontWeight: 'bold',
        borderBottom: `1px solid ${BORDER_MED}`, flexShrink: 0,
      }}>
        <span />
        <span>FIELD</span>
        <span style={{ textAlign: 'right' }}>FROM HOME</span>
        <span style={{ textAlign: 'right' }}>{be ? 'BULLSEYE' : ''}</span>
        <span style={{ textAlign: 'right' }}>{coordFormat === 'mgrs' ? 'MGRS' : 'LAT / LON'}</span>
      </div>

      {all.map(({ f, isHome }) => {
        const elev = publishedElevationFt(f.name) ?? terrainElevFt[f.name] ?? null;
        const ils = ilsLabel(f.name);
        const uhf = f.atc_radio?.uhf_mhz;
        const vhf = f.atc_radio?.vhf_high_mhz;
        const detail = [
          `RWY ${allRunwaysLabel(f)}`,
          (uhf != null || vhf != null)
            ? `TWR ${[uhf, vhf].filter((x): x is number => x != null).map((x) => x.toFixed(3)).join(' / ')}`
            : null,
          ils !== '—' ? `ILS ${ils.replace(' / ', ' ')}` : null,
          elev != null ? `ELEV ${Math.round(elev).toLocaleString('en-US')} ft` : null,
        ].filter(Boolean).join(' · ');
        return (
          <div key={f.name} style={{ borderBottom: `1px solid ${BORDER}`, padding: '5px 2px', flexShrink: 0 }}>
            <div style={{ display: 'grid', gridTemplateColumns: cols, alignItems: 'baseline', fontSize: 18, lineHeight: '21px' }}>
              <Marker use={canService(f, owner, side)} />
              <span style={{ fontWeight: 'bold', color: TEXT_BRIGHT, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {f.name}
                {isHome && <span style={{ fontSize: 12, color: ACCENT, letterSpacing: 1, marginLeft: 8 }}>HOME</span>}
              </span>
              <span style={{ textAlign: 'right', color: TEXT }}>
                {isHome ? '—' : `${String(Math.round(f.brg) % 360).padStart(3, '0')}°/${f.dist < 1 ? '<1' : Math.round(f.dist)}`}
              </span>
              <span style={{ textAlign: 'right', color: TEXT }}>
                {be && f.lat != null && f.lon != null ? bullseyeCall(be, f.lat, f.lon) : ''}
              </span>
              <span style={{ textAlign: 'right', color: TEXT_MUTED, fontSize: coordFormat === 'mgrs' ? 16 : 14, whiteSpace: 'nowrap' }}>
                {formatCoord(f.lat, f.lon, coordFormat, 3)}
              </span>
            </div>
            <div style={{ fontSize: 15, lineHeight: '18px', color: TEXT_MUTED, paddingLeft: 14, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden' }}>
              {detail}
            </div>
          </div>
        );
      })}

      {all.length === 0 ? (
        <div style={{ fontSize: 17, color: DIM, padding: '14px 2px' }}>No airfields with a runway in this theatre.</div>
      ) : (
        <div style={{ fontSize: 12, color: DIM, marginTop: 5, display: 'flex', gap: 14, alignItems: 'center', flexShrink: 0 }}>
          <span><Marker use="yes" /> friendly, fuel available</span>
          <span><Marker use="unknown" /> ownership not set</span>
          <span><Marker use="no" /> enemy-held or dry</span>
          <span style={{ marginLeft: 'auto' }}>TWR = UHF / VHF · bearings true</span>
        </div>
      )}

      {wx && (
        <>
          <LeanSection
            title="WEATHER"
            note={<span style={{ color: CAT_COLOR[wx.category], fontWeight: 'bold', fontSize: 15 }}>{wx.category}</span>}
          />
          <div style={{ display: 'grid', gap: 6, gridTemplateColumns: `repeat(${wxTiles.length}, 1fr)`, flexShrink: 0 }}>
            {wxTiles.map(([k, v, sub]) => (
              <div key={k} style={{ ...tile, height: TILE_H }}>
                <div style={tileLabel}>{k}</div>
                <div style={{ ...tileValue, fontSize: 20, lineHeight: '24px' }}>{v}</div>
                <div style={tileSub}>{sub}</div>
              </div>
            ))}
          </div>
          <div style={{ height: 6, flexShrink: 0 }} />
          <LeanStrip pairs={wx.winds} />
          {wx.hazards.length > 0 && (
            <div style={{ fontSize: 16, color: WARN, marginTop: 5, whiteSpace: 'nowrap', overflow: 'hidden', flexShrink: 0 }}>
              {wx.hazards.join(' · ')}
            </div>
          )}
        </>
      )}

      <LeanNotes text={notes} />
      <LeanFooter right={`${group.groupName.toUpperCase()} · ${page} / ${pages}`} />
    </div>
  );
}
