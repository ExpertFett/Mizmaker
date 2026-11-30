/**
 * Package Check — one screen listing every clash in the package before
 * anyone straps in: shared radio nets, duplicate TACAN / ICLS, laser
 * codes, tanker coverage and timing, and flights meeting mid-air.
 *
 * Reads effective groups (pending edits applied) so it checks what will
 * actually be downloaded. Timed findings open the map's route rehearsal
 * at that moment.
 */
import { useMemo, useState } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { useEditStore } from '../../store/editStore';
import { useEffectiveGroups } from '../../store/effectiveGroups';
import { usePlaybackStore } from '../../store/playbackStore';
import { runPackageCheck, type CheckCategory, type Finding, type LaserUnit } from '../../utils/packageCheck';
import { zulu } from '../../utils/routePlayback';
import { EDITOR } from '../../theme/colors';

const CATEGORIES: { id: CheckCategory; label: string; what: string; fix?: { tab: string; label: string } }[] = [
  { id: 'radio', label: 'Radio nets', what: 'Players, tankers, AWACS and carriers on the same frequency', fix: { tab: 'radio', label: 'Comms' } },
  { id: 'tacan', label: 'TACAN / ICLS', what: 'Beacons sharing a channel', fix: { tab: 'radio', label: 'Comms → TACAN' } },
  { id: 'laser', label: 'Laser codes', what: 'Invalid codes and codes shared between flights', fix: { tab: 'weapons', label: 'Loadout → Laser' } },
  { id: 'tanker', label: 'Tankers', what: 'AAR points without a tanker, and tankers with too many customers' },
  { id: 'midair', label: 'Mid-air', what: 'Flights within 2 nm and 1,000 ft of each other at the same time' },
];

const SEV = {
  error: { icon: '✕', color: EDITOR.danger, bg: 'rgba(217,80,80,0.08)' },
  warn: { icon: '!', color: EDITOR.warn, bg: 'rgba(210,153,34,0.08)' },
};

export function PackageCheckTab({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const groups = useEffectiveGroups();
  const laserUnits = useMissionStore((s) => s.laserCapableUnits);
  const edits = useEditStore((s) => s.edits);
  const missionStart = useMissionStore((s) => s.overview?.start_time ?? 0);
  const [showClear, setShowClear] = useState(false);

  // Laser codes set in the Laser tab are staged edits until download —
  // overlay them (last edit wins, like the backend).
  const lasers = useMemo<LaserUnit[]>(() => {
    const staged = new Map<number, number | null>();
    for (const e of edits as { unitId?: number; field?: string; value?: unknown }[]) {
      if (e.field === 'laserCode' && e.unitId != null) {
        staged.set(e.unitId, e.value == null || e.value === '' ? null : Number(e.value));
      }
    }
    return laserUnits.map((u) => ({
      unitId: u.unitId, name: u.name, groupName: u.groupName, coalition: u.coalition,
      laserCode: staged.has(u.unitId) ? staged.get(u.unitId)! : u.laserCode,
    }));
  }, [laserUnits, edits]);

  const findings = useMemo(() => runPackageCheck(groups, lasers), [groups, lasers]);
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warns = findings.length - errors;

  const showOnMap = (f: Finding) => {
    if (f.time == null) return;
    usePlaybackStore.getState().openAt(Math.max(0, f.time - 10));
    onNavigate('map');
  };

  return (
    <div style={{ maxWidth: 980 }}>
      <h2 style={{ fontSize: 20, fontWeight: 600, color: EDITOR.text, marginBottom: 4 }}>Package Check</h2>
      <p style={{ color: EDITOR.textDim, fontSize: 13, marginBottom: 16 }}>
        Clashes between flights in this package, including edits not downloaded yet.
        Timed items open the map&apos;s route rehearsal at that moment.
      </p>

      <div style={{
        display: 'flex', gap: 16, alignItems: 'center', padding: '10px 14px', marginBottom: 16,
        background: EDITOR.surface, border: `1px solid ${EDITOR.border}`, borderRadius: 8,
      }}>
        {findings.length === 0 ? (
          <span style={{ color: EDITOR.ok, fontWeight: 600 }}>✓ No conflicts found</span>
        ) : (
          <>
            {errors > 0 && <span style={{ color: EDITOR.danger, fontWeight: 600 }}>{errors} conflict{errors !== 1 ? 's' : ''}</span>}
            {warns > 0 && <span style={{ color: EDITOR.warn, fontWeight: 600 }}>{warns} warning{warns !== 1 ? 's' : ''}</span>}
          </>
        )}
        <span style={{ flex: 1 }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: EDITOR.textDim, fontSize: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={showClear} onChange={(e) => setShowClear(e.target.checked)} />
          Show clear checks
        </label>
      </div>

      {CATEGORIES.map((cat) => {
        const items = findings.filter((f) => f.category === cat.id);
        if (items.length === 0 && !showClear) return null;
        return (
          <section key={cat.id} style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 6 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, color: EDITOR.text }}>{cat.label}</h3>
              <span style={{ fontSize: 12, color: EDITOR.textDim }}>{cat.what}</span>
              <span style={{ flex: 1 }} />
              {cat.fix && items.length > 0 && (
                <button onClick={() => onNavigate(cat.fix!.tab)} style={linkBtn}>Fix in {cat.fix.label} →</button>
              )}
            </div>
            {items.length === 0 ? (
              <div style={{ fontSize: 13, color: EDITOR.ok, padding: '6px 12px' }}>✓ Clear</div>
            ) : items.map((f) => {
              const s = SEV[f.severity];
              return (
                <div key={f.id} style={{
                  display: 'flex', gap: 12, alignItems: 'flex-start', padding: '8px 12px', marginBottom: 4,
                  background: s.bg, borderLeft: `3px solid ${s.color}`,
                }}>
                  <span style={{ color: s.color, fontWeight: 700, width: 12, textAlign: 'center' }}>{s.icon}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, color: EDITOR.text, fontWeight: 500 }}>
                      {f.time != null && (
                        <span style={{ fontFamily: "'B612 Mono', monospace", color: EDITOR.textDim, marginRight: 8 }}>
                          {zulu(missionStart, f.time).slice(0, 4)}Z
                        </span>
                      )}
                      {f.title}
                    </div>
                    <div style={{ fontSize: 12, color: EDITOR.textDim, marginTop: 2 }}>{f.detail}</div>
                  </div>
                  {f.time != null && (
                    <button onClick={() => showOnMap(f)} style={linkBtn} title="Open route rehearsal at this time">
                      Show on map
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

const linkBtn: React.CSSProperties = {
  background: 'transparent', border: `1px solid ${EDITOR.border}`, borderRadius: 6, color: EDITOR.accent,
  fontSize: 12, padding: '3px 10px', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
};
