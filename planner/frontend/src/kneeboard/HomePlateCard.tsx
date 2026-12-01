/**
 * Home Plate / Divert Card — per-flight kneeboard card.
 *
 * Shows the departure/recovery airfield and nearest divert options with
 * TACAN, frequency, coordinates. Runway/ILS/elevation data comes from
 * the SOP if active, otherwise fields are left blank for the pilot to fill.
 */

import {
  cardRoot, headerStyle, titleStyle, subtitleStyle, sectionTitle,
  cell, th, TEXT_MUTED, DIM, ROW_ALT,
  footerStyle, MissionDateLine,
} from './cardStyles';
import type { MissionGroup, Airbase, MissionOverviewData } from '../types/mission';
import { getAircraftType } from '../utils/groups';
import { formatCoord, type CoordFormat } from './coords';
import { DEFAULT_OPTIONS, type KneeboardOptions } from './options';
import { rankFields, rwyLabel, twrLabel, ilsLabel, elevLabel, canService, type FieldUse } from './fields';

interface HomePlateCardProps {
  group: MissionGroup;
  airbases: Airbase[];
  /** Every group in the mission — used only to work out who holds each
   *  airfield, which the airbase records themselves do not say. */
  allGroups?: MissionGroup[];
  overview?: MissionOverviewData;
  /** Coordinate display format from the Kneeboard tab. (v0.9.76) */
  coordFormat?: CoordFormat;
  /** Flight lead controls — how many diverts. */
  opts?: KneeboardOptions;
}

const USE_MARK: Record<FieldUse, { glyph: string; color: string }> = {
  yes: { glyph: '✔', color: '#7fd97f' },
  no: { glyph: '✖', color: '#e06666' },
  unknown: { glyph: '?', color: DIM },
};

export function HomePlateCard({ group, airbases, allGroups, overview, coordFormat = 'mgrs', opts = DEFAULT_OPTIONS }: HomePlateCardProps) {
  const airframe = getAircraftType(group);

  // Ranking lives in fields.ts, shared with the lean Diverts card.
  const { home, diverts, owner, side } = rankFields(group, airbases, allGroups, opts.diverts.count);

  return (
    <div style={cardRoot}>
      <div style={headerStyle}>
        <div style={titleStyle}>HOME PLATE / DIVERT</div>
        <div style={subtitleStyle}>
          {airframe} | {group.groupName} | {airbases.length} fields in theater
        </div>
        {overview && <MissionDateLine date={overview.date} startTime={overview.start_time} theater={overview.theater} showTheater />}
      </div>

      {/* Home Plate */}
      <div style={sectionTitle}>HOME PLATE</div>
      {home ? (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 10 }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: 'left' }}>FIELD</th>
              <th style={{ ...th, width: 118 }}>COORD</th>
              <th style={{ ...th, width: 62 }}>RWY</th>
              <th style={{ ...th, width: 68 }}>TWR</th>
              <th style={{ ...th, width: 96 }}>ILS</th>
              <th style={{ ...th, width: 54 }}>ELEV</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ ...cell, fontWeight: 600 }}>{home.name}</td>
              <td style={{ ...cell, fontFamily: "'B612 Mono', monospace", fontSize: coordFormat === 'mgrs' ? 15 : 13, textAlign: 'center' }}>
                {formatCoord(home.lat, home.lon, coordFormat, 3)}
              </td>
              {/* Was two hardcoded dashes. The theater record for this field
                  carries both, so print them. */}
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 15 }}>
                {rwyLabel(home)}
              </td>
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 15 }}>
                {twrLabel(home)}
              </td>
              {/* ILS + field elevation absorbed from the retired Airbase
                  Reference card (Fett, v1.19.136). */}
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 13 }}>
                {ilsLabel(home.name)}
              </td>
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 14 }}>
                {elevLabel(home.name)}
              </td>
            </tr>
          </tbody>
        </table>
      ) : (
        <div style={{ fontSize: 13, color: DIM, padding: '6px 0 10px' }}>
          No departure airbase identified. Place first waypoint at an airfield.
        </div>
      )}

      {/* Divert options */}
      <div style={sectionTitle}>
        DIVERT OPTIONS ({diverts.length}) — BRG/DIST FROM HOME PLATE
      </div>
      {/* tableLayout:'fixed' — with auto layout a long field name ("Luostari
          Pechenga (XLML)") forced the table 43px wider than the 600px card,
          pushing the SVC column off the printed page. */}
      <table style={{ width: '100%', borderCollapse: 'collapse', flexShrink: 0, tableLayout: 'fixed' }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: 'left' }}>FIELD</th>
            <th style={{ ...th, width: 46 }}>BRG</th>
            {/* "105 nm" measured 13px past the old 50px column. */}
            <th style={{ ...th, width: 60 }}>DIST</th>
            <th style={{ ...th, width: 92 }}>{coordFormat === 'mgrs' ? 'MGRS' : 'LAT/LON'}</th>
            <th style={{ ...th, width: 56 }}>RWY</th>
            <th style={{ ...th, width: 62 }}>TWR</th>
            <th style={{ ...th, width: 78 }}>ILS</th>
            <th style={{ ...th, width: 48 }}>ELEV</th>
            <th style={{ ...th, width: 34 }} title="Runway present — can take fixed wing">SVC</th>
          </tr>
        </thead>
        <tbody>
          {diverts.map((a, i) => (
            <tr key={a.name} style={{ background: i % 2 === 0 ? 'transparent' : ROW_ALT }}>
              <td style={{ ...cell, fontWeight: 600, overflow: 'hidden',
                           textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</td>
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 14 }}>
                {Math.round(a.brg).toString().padStart(3, '0')}°
              </td>
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 14 }}>
                {a.dist < 1 ? '<1' : Math.round(a.dist)} nm
              </td>
              <td style={{ ...cell, fontFamily: "'B612 Mono', monospace", fontSize: coordFormat === 'mgrs' ? 13 : 11, textAlign: 'center' }}>
                {formatCoord(a.lat, a.lon, coordFormat, 3)}
              </td>
              {/* Runway headings, tower and services come straight from the
                  theater airfield data; ILS + elevation from the curated DB
                  (absorbed from the retired Airbase Reference card). */}
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 13 }}>
                {rwyLabel(a)}
              </td>
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 13 }}>
                {twrLabel(a)}
              </td>
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 12 }}>
                {ilsLabel(a.name)}
              </td>
              <td style={{ ...cell, textAlign: 'center', fontFamily: "'B612 Mono', monospace", fontSize: 13 }}>
                {elevLabel(a.name)}
              </td>
              <td style={{ ...cell, textAlign: 'center',
                           color: USE_MARK[canService(a, owner, side)].color, fontWeight: 700 }}>
                {USE_MARK[canService(a, owner, side)].glyph}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ padding: '8px 0 0', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ fontSize: 14, color: TEXT_MUTED, marginBottom: 2 }}>
          SVC: ✔ friendly field, fuel + rearm available · ✖ enemy-held or dry ·
          ? ownership not set in mission. TWR in MHz · ELEV in ft.
        </div>
      </div>

      <div style={footerStyle}>Generated by DCS:OPT | VMFA-224(AW)</div>
    </div>
  );
}
