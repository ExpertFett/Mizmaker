/**
 * Short / Full switch for the wing brief, with the mission-text headings to
 * tick for a Short deck. Shown in the Brief tab's Slides card and on the
 * guided wizard's Content step.
 */
import { situationParts, toggleHeading, type BriefLength } from '../../utils/briefLength';

const OPTIONS: { id: BriefLength; label: string; hint: string }[] = [
  { id: 'short', label: 'Short', hint: 'For briefing out loud' },
  { id: 'full', label: 'Full', hint: 'Everything, for reading' },
];

/** Past this a mass brief loses the room. */
const LONG_MINUTES = 20;

export function BriefLengthPicker({ length, setLength, scenario, off, setOff, minutes }: {
  length: BriefLength;
  setLength: (v: BriefLength) => void;
  scenario: string;
  off: readonly string[];
  setOff: (off: string[]) => void;
  /** briefMinutes() for the deck as it stands. */
  minutes: number;
}) {
  const { parts, loose } = situationParts(scenario);
  const total = loose + parts.reduce((n, p) => n + p.words, 0);
  const on = total - parts.reduce((n, p) => n + (off.includes(p.key) ? p.words : 0), 0);
  return (
    <div style={{ marginBottom: 14 }}>
      <div role="radiogroup" aria-label="Brief length" style={{ display: 'flex', gap: 8 }}>
        {OPTIONS.map((o) => {
          const sel = o.id === length;
          return (
            <button key={o.id} type="button" role="radio" aria-checked={sel} onClick={() => setLength(o.id)}
              style={{
                flex: '1 1 0', textAlign: 'left', padding: '8px 12px', borderRadius: 6, cursor: 'pointer',
                fontFamily: 'inherit', background: sel ? '#16273b' : '#151a21',
                border: `1px solid ${sel ? '#4a9eff' : '#28303b'}`, color: sel ? '#ebeef2' : '#9ba5b2',
              }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>{o.label}</span>
              <span style={{ display: 'block', fontSize: 11, color: '#7d8795', marginTop: 2 }}>{o.hint}</span>
            </button>
          );
        })}
      </div>
      <div style={{ fontSize: 12, color: minutes > LONG_MINUTES ? '#e8b35a' : '#c1c8d1', marginTop: 8 }}
        title="Estimate: text at 140 words a minute, 45 seconds for each map or table.">
        About {minutes} min to brief out loud
      </div>
      {length === 'short' && (
        <>
          <div style={{ fontSize: 11, color: '#7d8795', margin: '6px 0 8px', lineHeight: 1.5 }}>
            One line per group of like flights and per tanker. Unarmed aircraft share one line.
            Guessed Timeline rows and the auto-written Mission Flow are left off until you edit them.
            The Package Timeline is left off when there is a Timeline, and the standard ROE page when the
            mission text has its own ROE.
          </div>
          {parts.length > 0 && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#c1c8d1', marginBottom: 5 }}>
                <span>Mission text on the Situation slides</span>
                <span style={{ color: '#7d8795' }}>{on.toLocaleString('en-US')} of {total.toLocaleString('en-US')} words</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {parts.map((p) => {
                  const checked = !off.includes(p.key);
                  return (
                    <label key={p.key} style={{
                      display: 'flex', alignItems: 'center', gap: 8, padding: '3px 6px', cursor: 'pointer',
                      background: '#101419', border: '1px solid #1f2630', borderRadius: 4, fontSize: 12,
                      color: checked ? '#e4e8ed' : '#7d8795',
                    }}>
                      <input type="checkbox" checked={checked} style={{ accentColor: '#4a9eff' }}
                        onChange={() => setOff(toggleHeading(off, p.key))} />
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        title={p.key}>{p.key}</span>
                      <span style={{ color: '#7d8795', fontSize: 11 }}>{p.words}</span>
                    </label>
                  );
                })}
              </div>
              <div style={{ fontSize: 11, color: '#7d8795', marginTop: 5 }}>
                Leaving a part off changes the slides only, not the mission.
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
