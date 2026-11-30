/**
 * Plan vs actual (AAR) — how each flight flew its planned route, from an
 * imported Tacview recording: waypoints hit, timing against the plan
 * (+ late / − early) and how far off any missed point the flight was.
 */
import { useMemo, useState } from 'react';
import { useMissionStore } from '../../store/missionStore';
import type { AcmiTrack } from '../../utils/acmi';
import { comparePlan, type FlightResult } from '../../utils/planVsActual';
import { zulu } from '../../utils/routePlayback';

function fmtDelta(s: number | null): string {
  if (s == null) return '—';
  const sign = s > 0 ? '+' : s < 0 ? '−' : '';
  const a = Math.round(Math.abs(s));
  return `${sign}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
}

function deltaColor(s: number | null): string {
  if (s == null) return '#7d8795';
  const a = Math.abs(s);
  return a < 60 ? '#3fb950' : a < 180 ? '#d29922' : '#d95050';
}

export function PlanVsActual({ tracks }: { tracks: AcmiTrack[] }) {
  const groups = useMissionStore((s) => s.groups);
  const missionStart = useMissionStore((s) => s.overview?.start_time ?? 0);
  const [offsetMin, setOffsetMin] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [showMissing, setShowMissing] = useState(false);

  const results = useMemo(
    () => comparePlan(groups, tracks, { offsetS: offsetMin * 60 }),
    [groups, tracks, offsetMin],
  );
  const flown = results.filter((r) => r.aircraft > 0);
  const missing = results.filter((r) => r.aircraft === 0);
  const rows = showMissing ? results : flown;

  return (
    <div style={{ border: '1px solid #28303b', borderRadius: 8, background: '#14181f', overflow: 'hidden', marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 14px', borderBottom: '1px solid #28303b', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Plan vs Actual</span>
        <span style={{ fontSize: 12, color: '#7d8795' }}>
          {flown.length} of {results.length} planned flights in the recording · waypoint = passed within 3 nm
        </span>
        <div style={{ flex: 1 }} />
        <label style={{ fontSize: 12, color: '#9ba5b2', display: 'flex', alignItems: 'center', gap: 6 }}
          title="Mission time when the recording started. 0 when Tacview started with the mission (the DCS default).">
          Recording started at T+
          <input
            type="number" value={offsetMin} step={1}
            onChange={(e) => setOffsetMin(Number(e.target.value) || 0)}
            style={{ width: 56, background: '#0e1116', border: '1px solid #28303b', borderRadius: 6, color: '#e4e8ed', padding: '2px 6px' }}
          />
          min
        </label>
        {missing.length > 0 && (
          <label style={{ fontSize: 12, color: '#9ba5b2', display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input type="checkbox" checked={showMissing} onChange={(e) => setShowMissing(e.target.checked)} />
            Show {missing.length} not in recording
          </label>
        )}
      </div>

      {rows.length === 0 ? (
        <div style={{ padding: 16, fontSize: 13, color: '#7d8795', fontStyle: 'italic' }}>
          No planned flight appears in this recording. Tacview matches flights by DCS group name — is this the recording of this mission?
        </div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ color: '#7d8795', textAlign: 'left' }}>
              <th style={th}>Flight</th>
              <th style={{ ...th, width: 70 }}>Aircraft</th>
              <th style={{ ...th, width: 110 }}>Waypoints hit</th>
              <th style={{ ...th, width: 110 }}>Avg timing</th>
              <th style={{ ...th, width: 110 }}>Worst</th>
              <th style={{ ...th, width: 90 }}></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <FlightRows key={r.groupId} r={r} open={open === r.groupId}
                onToggle={() => setOpen(open === r.groupId ? null : r.groupId)} missionStart={missionStart} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function FlightRows({ r, open, onToggle, missionStart }: {
  r: FlightResult; open: boolean; onToggle: () => void; missionStart: number;
}) {
  const absent = r.aircraft === 0;
  return (
    <>
      <tr onClick={absent ? undefined : onToggle}
        style={{ borderTop: '1px solid #1f2630', cursor: absent ? 'default' : 'pointer', opacity: absent ? 0.5 : 1 }}>
        <td style={td}>
          {!absent && <span style={{ color: '#7d8795', marginRight: 6 }}>{open ? '▾' : '▸'}</span>}
          <b>{r.groupName}</b>
          {r.lead && <span style={{ color: '#7d8795', marginLeft: 8, fontSize: 12 }}>{r.lead}</span>}
        </td>
        <td style={td}>{r.aircraft || '—'}</td>
        <td style={td}>
          {absent ? 'not flown' : (
            <span style={{ color: r.hit === r.waypoints.length ? '#3fb950' : '#d29922' }}>
              {r.hit} / {r.waypoints.length}
            </span>
          )}
        </td>
        <td style={{ ...td, fontFamily: mono }}>{r.meanAbsDeltaS == null ? '—' : `±${fmtDelta(r.meanAbsDeltaS).replace(/^[+−]/, '')}`}</td>
        <td style={{ ...td, fontFamily: mono, color: deltaColor(r.worstDeltaS) }}>{fmtDelta(r.worstDeltaS)}</td>
        <td style={td}>{r.lost && <span style={{ color: '#d95050', fontSize: 11, fontWeight: 700 }}>LOST</span>}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={6} style={{ padding: '0 14px 10px 34px', background: '#0f1318' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ color: '#7d8795', textAlign: 'left' }}>
                  <th style={th2}>Waypoint</th>
                  <th style={th2}>Planned</th>
                  <th style={th2}>Actual</th>
                  <th style={th2}>Δ</th>
                  <th style={th2}>Closest</th>
                </tr>
              </thead>
              <tbody>
                {r.waypoints.map((w, i) => (
                  <tr key={i} style={{ borderTop: '1px solid #1c222b' }}>
                    <td style={td2}>{w.name}</td>
                    <td style={{ ...td2, fontFamily: mono }}>{zulu(missionStart, w.plannedT)}</td>
                    <td style={{ ...td2, fontFamily: mono }}>{w.actualT == null ? <span style={{ color: '#d95050' }}>missed</span> : zulu(missionStart, w.actualT)}</td>
                    <td style={{ ...td2, fontFamily: mono, color: deltaColor(w.deltaS) }}>{fmtDelta(w.deltaS)}</td>
                    <td style={{ ...td2, fontFamily: mono, color: w.actualT == null ? '#d95050' : '#9ba5b2' }}>{w.missNm.toFixed(1)} nm</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

const mono = "'B612 Mono', monospace";
const th: React.CSSProperties = { padding: '6px 14px', fontWeight: 600 };
const td: React.CSSProperties = { padding: '6px 14px', color: '#d6dbe2' };
const th2: React.CSSProperties = { padding: '4px 8px', fontWeight: 600 };
const td2: React.CSSProperties = { padding: '3px 8px', color: '#c8ced7' };
