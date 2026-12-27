/**
 * Flight + comms — page one of the lean set.
 *
 * Replaces the Flight Card, Station Loadout, Comms Card, Radio Ladder and
 * Support Assets. Everything a pilot needs from start-up to check-in on one
 * page: who is in the flight, how much gas, where home is, and every
 * frequency once.
 *
 * Two rules shape it. A section with nothing to say is not printed — no IFF
 * row of dashes, no "LOADOUT" heading over an empty line. And a number lives
 * in one place: the STN column is the datalink section, the comms table is
 * the support-assets table.
 *
 * When the comms table will not fit under the flight blocks it moves to a
 * page of its own (`part`); the deck builder decides, using leanLayout.
 */

import type {
  Airbase, ClientUnit, MissionGroup, MissionOverviewData,
} from '../../types/mission';
import { ACCENT, DIM, TEXT, TEXT_BRIGHT, TEXT_MUTED, BORDER } from '../cardStyles';
import { DEFAULT_OPTIONS, type KneeboardOptions } from '../options';
import { assignFlightLaserCodes, DEFAULT_LASER_BASE } from '../../sop/flightLaserCodes';
import { getAirbaseComms } from '../../data/airbaseComms';
import { rankFields, allRunwaysLabel, publishedElevationFt } from '../fields';
import {
  leanRoot, ltable, lth, ltd, tile, tileLabel, tileValue, DANGER, SURFACE,
} from './leanStyles';
import { LeanHeader, LeanSection, LeanStrip, LeanNotes, LeanFooter } from './LeanParts';
import {
  airframeName, sizeLabel, missionLine, flightFuel, storesSummary, crewCallsign,
  buildCommsGroups, homeCarrier, summariseWeather, type CommsGroup,
} from './leanData';
import { usesLaserCode } from '../supportTypes';
import { TILE_H } from './leanLayout';
import { radioTagsFor } from '../print/printData';

export interface FlightCommsCardProps {
  group: MissionGroup;
  clientUnits: ClientUnit[];
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  opts?: KneeboardOptions;
  /** SOP laser ladder start, for the per-aircrew codes. */
  laserCodeBase?: number;
  sopComms?: { role: string; frequency: number }[];
  /** Planner's saved rung order. */
  ladderOrder?: string[];
  fuelOverride?: { start?: number; joker?: number; bingo?: number };
  flightDataOverride?: { tacan?: string; icls?: string; iffM1?: string; iffM3?: string };
  notes?: string;
  /** Highlight this pilot's row in the crew table. */
  highlightUnitId?: number;
  /** The flight's waypoints are a steerpoint list, not a route. */
  steerpointList?: boolean;
  /** 'all' = one page; 'flight' / 'comms' = the two halves when split. */
  part?: 'all' | 'flight' | 'comms';
  page?: number;
  pages?: number;
}

/** Text for a tanker the jet cannot use. */
const FAINT = 'var(--kb-faint, #777)';

function CommsTable({ groups }: { groups: CommsGroup[] }) {
  const rows = groups.flatMap((g) => g.rows);
  const hasChan = rows.some((r) => r.chan);
  const hasTcn = rows.some((r) => r.tcn);
  const hasNote = rows.some((r) => r.note);
  const anyFm = rows.some((r) => r.freq.endsWith('FM'));
  const hasSupport = groups.some((g) => g.use === 'TANKER' || g.use === 'AWACS');
  // Widths follow the content so the callsign keeps whatever is left: a
  // jet with a channel on both radios prints "23L/1R", three times the
  // width of "9R".
  const chanW = Math.max(48, Math.max(0, ...rows.map((r) => r.chan.length)) * 11 + 14);
  const noteW = Math.min(204, Math.max(110, Math.max(0, ...rows.map((r) => r.note.length)) * 7.2 + 14));
  const useW = Math.max(62, Math.max(0, ...groups.map((g) => g.use.length)) * 8.6 + 14);
  return (
    <table style={{ ...ltable, tableLayout: 'fixed' }}>
      <thead>
        <tr>
          <th style={{ ...lth, width: useW }}>USE</th>
          <th style={lth}>CALLSIGN</th>
          <th style={{ ...lth, width: anyFm ? 106 : 84 }}>FREQ</th>
          {hasChan && <th style={{ ...lth, width: chanW }}>CH</th>}
          {hasTcn && <th style={{ ...lth, width: 56 }}>TCN</th>}
          {hasNote && <th style={{ ...lth, width: noteW }}>{hasSupport ? 'TYPE · ALT · KT' : 'NOTES'}</th>}
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => g.rows.map((r, i) => {
          const color = r.dim ? FAINT : TEXT;
          return (
            <tr key={r.id}>
              {i === 0 && (
                <td rowSpan={g.rows.length} style={{
                  ...ltd, fontSize: 13, fontWeight: 'bold', color: TEXT_MUTED, letterSpacing: 0.5,
                  textAlign: 'center', background: SURFACE, padding: '3px 2px',
                }}>{g.use}</td>
              )}
              <td style={{ ...ltd, fontWeight: 'bold', color: r.dim ? FAINT : TEXT_BRIGHT, textOverflow: 'ellipsis' }}>{r.callsign}</td>
              <td style={{ ...ltd, textAlign: 'center', color }}>{r.freq}</td>
              {hasChan && <td style={{ ...ltd, textAlign: 'center', color: r.chan ? color : FAINT }}>{r.chan || '—'}</td>}
              {hasTcn && <td style={{ ...ltd, textAlign: 'center', color: r.tcn ? color : FAINT }}>{r.tcn || '—'}</td>}
              {hasNote && <td style={{ ...ltd, fontSize: 15, color: r.dim ? FAINT : TEXT_MUTED, textOverflow: 'ellipsis' }}>{r.note}</td>}
            </tr>
          );
        }))}
      </tbody>
    </table>
  );
}

export function FlightCommsCard({
  group, clientUnits, allGroups, airbases, overview, opts = DEFAULT_OPTIONS,
  laserCodeBase, sopComms, ladderOrder, fuelOverride, flightDataOverride,
  notes, highlightUnitId, steerpointList, part = 'all', page = 1, pages = 1,
}: FlightCommsCardProps) {
  const flightUnits = clientUnits.filter((cu) => cu.groupName === group.groupName);
  const rep = flightUnits[0];
  const unitType = group.units[0]?.type || '';
  const n = flightUnits.length || group.units.length;

  const comms = buildCommsGroups({
    group, allGroups, coalition: group.coalition, airbases, sopComms,
    guardMhz: opts.comms.guardMhz, order: ladderOrder,
    // The flight's own presets, not the first jet in the mission: channels
    // are per airframe.
    presets: rep?.radioPresets, radioLabels: radioTagsFor(unitType, opts.comms.radioLabels), steerpointList,
  });

  const header = (kind: string) => (
    <LeanHeader
      title={group.groupName.toUpperCase()}
      kind={kind}
      line1={[airframeName(unitType), sizeLabel(n), group.task].filter(Boolean).join(' · ')}
      line2={missionLine(overview)}
    />
  );
  const footer = <LeanFooter right={`${group.groupName.toUpperCase()} · ${page} / ${pages}`} />;

  if (part === 'comms') {
    return (
      <div style={leanRoot}>
        {header('COMMS')}
        <LeanSection title="COMMS" note="CH = preset channel" />
        <CommsTable groups={comms} />
        {footer}
      </div>
    );
  }

  // Allocated across every client unit in the mission so two flights are
  // never briefed the same code.
  const laserCodes = assignFlightLaserCodes(clientUnits, laserCodeBase ?? DEFAULT_LASER_BASE);
  const fuel = flightFuel(group, rep, fuelOverride, opts.fuel);
  const stores = storesSummary(rep);
  const hasStn = flightUnits.some((u) => u.stnL16);
  // A code the mission actually loads always prints; a briefing assignment
  // only where the airframe could ever use one.
  const hasLaser = usesLaserCode(unitType) || flightUnits.some((u) => u.laserCode != null);
  const wx = overview?.weather ? summariseWeather(overview.weather, opts.weather) : null;

  // Flight data the mission or the planner actually supplied.
  const flightData: [string, string][] = [];
  const tacan = flightDataOverride?.tacan
    || (group.tacan ? `${group.tacan.channel}${group.tacan.band}${group.tacan.callsign ? ` ${group.tacan.callsign}` : ''}` : '');
  const icls = flightDataOverride?.icls || (group.icls?.channel ? String(group.icls.channel) : '');
  if (tacan) flightData.push(['TACAN', tacan]);
  if (icls) flightData.push(['ICLS', icls]);
  if (flightDataOverride?.iffM1) flightData.push(['IFF M1', flightDataOverride.iffM1]);
  if (flightDataOverride?.iffM3) flightData.push(['IFF M3', flightDataOverride.iffM3]);

  // Home plate: the field under the first waypoint, or the deck the flight
  // is parked on.
  const { home } = rankFields(group, airbases, allGroups, 0);
  const carrier = home ? undefined : homeCarrier(group, allGroups);
  const plate: [string, string][] = [];
  let plateTitle = 'DEPARTURE';
  if (home) {
    plateTitle = `HOME PLATE · ${home.name.toUpperCase()}`;
    plate.push(['RWY', allRunwaysLabel(home)]);
    const curated = getAirbaseComms(home.name);
    if (curated?.ils) plate.push(['ILS', curated.ils.replace(' / ', ' · ')]);
    if (curated?.tacan) plate.push(['TCN', curated.tacan]);
    const elev = publishedElevationFt(home.name);
    if (elev != null) plate.push(['ELEV', `${elev.toLocaleString('en-US')} ft`]);
  } else if (carrier) {
    plateTitle = `HOME PLATE · ${carrier.groupName.toUpperCase()}`;
    if (carrier.tacan) plate.push(['TCN', `${carrier.tacan.channel}${carrier.tacan.band}${carrier.tacan.callsign ? ` ${carrier.tacan.callsign}` : ''}`]);
    if (carrier.icls?.channel) plate.push(['ICLS', String(carrier.icls.channel)]);
  }
  if (wx) {
    plate.push(['QNH', wx.qnhInHg]);
    plate.push(['SFC WIND', wx.surfaceWind]);
  }

  // Gross weight only for an airframe we carry a weight for: three tiles
  // then, with takeoff fuel across the top when they sit two abreast.
  const fuelCells: [string, number, string][] = [
    ['T/O', fuel.startLbs, TEXT_BRIGHT],
    ...(fuel.grossLbs != null ? [['GROSS WT', fuel.grossLbs, TEXT_BRIGHT] as [string, number, string]] : []),
    ['JOKER', fuel.joker, ACCENT],
    ['BINGO', fuel.bingo, DANGER],
  ];
  const fuelTiles = fuel.hasFuel ? (
    <div style={{
      display: 'grid', gap: 6,
      gridTemplateColumns: n >= 3 ? '1fr 1fr' : `repeat(${fuelCells.length}, 1fr)`,
    }}>
      {fuelCells.map(([k, v, color], i) => (
        <div key={k} style={{
          ...tile, height: TILE_H,
          gridColumn: n >= 3 && fuelCells.length === 3 && i === 0 ? '1 / -1' : undefined,
        }}>
          <div style={tileLabel}>{k}</div>
          <div style={{ ...tileValue, color }}>{v.toLocaleString('en-US')}</div>
        </div>
      ))}
    </div>
  ) : null;

  const crewTable = (
    <table style={ltable}>
      <thead>
        <tr>
          <th style={{ ...lth, width: 32 }}>#</th>
          <th style={lth}>CALLSIGN</th>
          {hasStn && <th style={lth}>STN</th>}
          {hasLaser && <th style={lth}>LASER</th>}
        </tr>
      </thead>
      <tbody>
        {flightUnits.map((cu, i) => (
          <tr key={cu.unitId} style={highlightUnitId === cu.unitId ? { background: 'rgba(74, 143, 212, 0.18)' } : undefined}>
            <td style={{ ...ltd, textAlign: 'center' }}>{i + 1}</td>
            <td style={{ ...ltd, fontWeight: 'bold', color: TEXT_BRIGHT }}>{crewCallsign(cu)}</td>
            {hasStn && <td style={{ ...ltd, textAlign: 'center' }}>{cu.stnL16 || '—'}</td>}
            {/* Every jet gets a code — a clean jet may still be asked to
                buddy-lase. A code loaded in the mission reads bright, a
                briefing assignment normal. */}
            {hasLaser && (
              <td style={{ ...ltd, textAlign: 'center', color: cu.laserCode != null ? TEXT_BRIGHT : TEXT }}>
                {laserCodes.get(cu.unitId) ?? '—'}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div style={leanRoot}>
      {header('FLIGHT')}

      {n >= 3 && fuelTiles ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 224px', gap: 12, flexShrink: 0 }}>
          <div><LeanSection title="CREW" />{crewTable}</div>
          <div><LeanSection title="FUEL · LB" />{fuelTiles}</div>
        </div>
      ) : (
        <>
          <LeanSection title="CREW" note={fuelTiles ? 'fuel in lb' : undefined} />
          {crewTable}
          {fuelTiles && <div style={{ marginTop: 6, flexShrink: 0 }}>{fuelTiles}</div>}
        </>
      )}

      {flightData.length > 0 && (
        <div style={{ marginTop: 8, flexShrink: 0 }}><LeanStrip pairs={flightData} /></div>
      )}

      {plate.length > 0 && (
        <>
          <LeanSection title={plateTitle} />
          <LeanStrip pairs={plate} />
        </>
      )}

      {(stores.weapons.length > 0 || stores.expendables.length > 0) && (
        <>
          <LeanSection title="STORES" value={stores.expendables.join(' · ') || undefined} />
          {stores.weapons.length > 0 && (
            <div style={{
              display: 'flex', flexWrap: 'wrap', columnGap: 14, fontSize: 17, lineHeight: '24px',
              color: TEXT, borderBottom: `1px solid ${BORDER}`, flexShrink: 0,
            }}>
              {stores.weapons.map((w) => <span key={w} style={{ whiteSpace: 'nowrap' }}>{w}</span>)}
            </div>
          )}
        </>
      )}

      {part === 'all' && comms.length > 0 && (
        <>
          <LeanSection title="COMMS" note={<span style={{ color: DIM }}>CH = preset channel</span>} />
          <CommsTable groups={comms} />
        </>
      )}

      <LeanNotes text={notes} />
      {footer}
    </div>
  );
}
