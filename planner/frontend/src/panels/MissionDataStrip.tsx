/**
 * Mission Data Strip — preview pass, not yet committed.
 *
 * Fixed bar (TOP_BAR_H) pinned to the top of the editor, visible on every
 * tab and mode. Shows what the floating Weather panel does today
 * (mission date, time, theater, QNH, surface wind) but as fixed
 * cockpit-instrument-cluster chrome instead of a map-overlay panel.
 *
 * Fable design-review recommendation #2: "Promote the instrument
 * panel to a fixed Zulu-first mission-data strip on every tab." The
 * panel today shows `21:30:00L` (`WeatherPanel.tsx:107`) while every
 * kneeboard / brief is Zulu-first — this resolves the convention
 * clash by always leading with Zulu and showing local as the
 * parenthetical secondary.
 *
 * All values come from missionStore.overview; the strip auto-hides
 * when no mission is loaded so the upload screen stays clean.
 */

import { useState } from 'react';
import { useMissionStore } from '../store/missionStore';
import { msToKnots } from '../utils/conversions';
import { GuidePanel } from './GuidePanel';

/** Height of the top bar — the edit-queue drawer hangs below it. */
export const TOP_BAR_H = 40;

const MONO = "'B612 Mono', 'Consolas', monospace";

function fmtZulu(secondsSinceMidnight: number): string {
  const total = Math.max(0, Math.floor(secondsSinceMidnight));
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor((total / 60) % 60);
  return `${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}Z`;
}

function fmtLocal(secondsSinceMidnight: number): string {
  // Mission "start_time" is in mission-local seconds since midnight in
  // the same DCS sense Zulu uses (DCS doesn't model timezone offsets).
  // We show it explicitly as L so the convention is unambiguous.
  const total = Math.max(0, Math.floor(secondsSinceMidnight));
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor((total / 60) % 60);
  return `${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}L`;
}

function fmtDate(iso: string): string {
  // Accept either 'YYYY-MM-DD' or 'YYYY-MM-DD HH:MM:SS'. Render as
  // 'DD MMM YYYY' (military-standard short date).
  if (!iso) return '';
  const datePart = iso.split(' ')[0];
  const m = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const mo = months[parseInt(m[2], 10) - 1] || m[2];
  return `${m[3]} ${mo} ${m[1]}`;
}

function fmtWind(dirDeg: number, speedMs: number): string {
  // Direction in the .miz is the DEGREES the wind is BLOWING TO. Pilots
  // expect direction the wind is COMING FROM (meteorological convention)
  // so we add 180°. Same flip RouteCard / MetarReadout / metar.ts do.
  const meteoDeg = ((dirDeg + 180) % 360 + 360) % 360;
  const kts = Math.round(msToKnots(speedMs));
  return `${String(Math.round(meteoDeg)).padStart(3, '0')}°/${String(kts).padStart(2, '0')}kt`;
}

function fmtTheater(t: string): string {
  if (!t) return '';
  return t.toUpperCase();
}

interface CellProps {
  label: string;
  value: string;
  sub?: string;
  /** CSS class used by the responsive rules below to drop low-priority
   *  cells on narrow windows instead of clipping them mid-value. */
  className?: string;
}

// Narrow windows: drop the local-time suffix first, then QNH + Temp, so
// the cells that remain are never cut off mid-value.
const RESPONSIVE_CSS = `
@media (max-width: 1320px) { .mds-sub { display: none; } }
@media (max-width: 1180px) { .mds-low { display: none !important; } }
`;

type StripMode = 'editing' | 'planning' | 'live' | 'aar' | 'atc';

interface ModeSegmentedProps {
  mode: StripMode;
  onChange: (m: StripMode) => void;
}

function ModeSegmented({ mode, onChange }: ModeSegmentedProps) {
  const modes: { id: StripMode; label: string; title: string }[] = [
    { id: 'editing', label: 'Editor',  title: 'Editing mode (full editor)' },
    { id: 'planning', label: 'Plan',   title: 'Planning mode (no .miz editing)' },
    { id: 'live', label: 'Live',       title: 'Live server / Olympus bridge' },
    { id: 'aar', label: 'AAR',         title: 'After-Action Review — post-mission debrief' },
    { id: 'atc', label: 'ATC',         title: 'ATC — switch the server\'s AI controllers on and off' },
  ];
  return (
    <div className="seg" role="group" aria-label="App mode" style={{ flexShrink: 0 }}>
      {modes.map((m) => (
        <button
          key={m.id}
          onClick={() => onChange(m.id)}
          title={m.title}
          aria-pressed={mode === m.id}
          style={{ minWidth: 58 }}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

function Cell({ label, value, sub, className }: CellProps) {
  if (!value) return null;
  return (
    <div className={className} style={{
      display: 'flex', alignItems: 'baseline', gap: 6,
      whiteSpace: 'nowrap', flexShrink: 0,
    }}>
      <span style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 500 }}>{label}</span>
      <span style={{ fontFamily: MONO, fontSize: 12.5, color: 'var(--text)' }}>{value}</span>
      {sub && (
        <span className="mds-sub" style={{ fontFamily: MONO, fontSize: 11, color: 'var(--text-3)' }}>{sub}</span>
      )}
    </div>
  );
}

interface MissionDataStripProps {
  mode?: StripMode;
  onModeChange?: (m: StripMode) => void;
}

export function MissionDataStrip({ mode, onModeChange }: MissionDataStripProps = {}) {
  const overview = useMissionStore((s) => s.overview);
  const [guideOpen, setGuideOpen] = useState(false);
  // NOTE: do NOT return null when overview is missing — the strip
  // carries the Editor/Plan/Live mode switcher, and rendering nothing
  // would strand the user in whatever mode they're in. Data cells
  // individually skip when their value is absent.

  const w = overview?.weather?.wind?.atGround;
  return (
    <div style={{
      background: 'var(--panel)',
      borderBottom: '1px solid var(--border)',
      height: TOP_BAR_H,
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      padding: '0 10px 0 14px',
      flexShrink: 0,
    }}>
      <style>{RESPONSIVE_CSS}</style>
      <div style={{
        fontSize: 14, fontWeight: 700, letterSpacing: '0.03em',
        whiteSpace: 'nowrap', flexShrink: 0, marginRight: 8,
      }}>
        DCS<span style={{ color: 'var(--brand)' }}>:OPT</span>
      </div>
      {overview && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, minWidth: 0, overflow: 'hidden' }}>
          <Cell label="Theater" value={fmtTheater(overview.theater)} />
          <Cell label="Date"    value={fmtDate(overview.date)} />
          <Cell label="Time"    value={fmtZulu(overview.start_time)}
                                sub={`(${fmtLocal(overview.start_time)})`} />
          {overview.weather && (
            <>
              <Cell label="QNH" className="mds-low" value={`${overview.weather.qnh_inhg?.toFixed(2)}"`} />
              {w && <Cell label="Wind" value={fmtWind(w.dir, w.speed)} />}
              <Cell label="Temp" className="mds-low" value={`${Math.round(overview.weather.temperature_c)}°C`} />
            </>
          )}
        </div>
      )}
      <div style={{ flex: 1 }} />
      {mode && onModeChange && <ModeSegmented mode={mode} onChange={onModeChange} />}
      {/* Help + Discord live in the bar as quiet text buttons rather than
          floating chat-widget circles. */}
      <button className="btn btn-ghost" style={{ padding: '5px 10px', fontSize: 12, flexShrink: 0 }}
        onClick={() => setGuideOpen(true)}>
        Help
      </button>
      <a
        className="btn btn-ghost"
        href="https://discord.gg/4UQDxBkc4S"
        target="_blank"
        rel="noopener noreferrer"
        style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none', flexShrink: 0 }}
      >
        Discord
      </a>
      {guideOpen && <GuidePanel onClose={() => setGuideOpen(false)} />}
    </div>
  );
}
