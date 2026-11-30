/**
 * Mission Library panel (v1.19.73, task #56 Phase B).
 *
 * Renders on the upload screen above the drop zone. Lists the most-
 * recently-opened saved missions and lets the user open one (which
 * re-hydrates the editor state from the IndexedDB snapshot) or
 * delete an old row.
 *
 * Hides entirely when the library is empty so first-time users
 * don't see an empty panel with no explanation — the drop zone
 * stays the primary action until they've saved at least one.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  deleteMission,
  listMissions,
  MISSION_LIBRARY_MAX,
  type MissionLibraryEntry,
} from '../store/missionLibrary';
import { loadLibraryEntry } from '../store/missionLibraryActions';
import { Icon } from '../ui/Icon';


function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtAgo(ts: number): string {
  const dt = Math.max(0, Date.now() - ts);
  const sec = Math.floor(dt / 1000);
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function MissionLibraryPanel({ showEmpty = false }: { showEmpty?: boolean } = {}) {
  const [entries, setEntries] = useState<MissionLibraryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setEntries(await listMissions());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(`Failed to read library: ${msg}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const handleOpen = useCallback(async (entry: MissionLibraryEntry) => {
    setOpeningId(entry.id);
    setError(null);
    try {
      const ok = await loadLibraryEntry(entry.id);
      if (!ok) {
        setError(`Failed to open "${entry.name}". The entry may be from an older or newer version.`);
      }
      // On success the editor mounts via the missionStore subscription
      // in App.tsx — nothing else to do here.
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(`Open failed: ${msg}`);
    } finally {
      setOpeningId(null);
    }
  }, []);

  const handleDelete = useCallback(async (entry: MissionLibraryEntry) => {
    if (!window.confirm(`Remove "${entry.name}" from your library?\n\nThis only deletes the saved copy in your browser. It does not affect the original .miz file.`)) {
      return;
    }
    try {
      await deleteMission(entry.id);
      await refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(`Delete failed: ${msg}`);
    }
  }, [refresh]);

  // While loading the first time, render nothing so we don't flash
  // an empty panel and then immediately fill it.
  if (loading && entries.length === 0) return null;
  // No saved missions yet. Callers that give this panel its own column
  // (the home page) ask for an explained empty state; elsewhere it hides.
  const isEmpty = !loading && entries.length === 0 && !error;
  if (isEmpty && !showEmpty) return null;

  return (
    <div className="card" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div className="card-head">
        <span className="card-title"><Icon name="history" style={{ color: 'var(--text-3)' }} /> Recent missions</span>
        <span className="card-meta">
          {entries.length}/{MISSION_LIBRARY_MAX} · saved in this browser only
        </span>
      </div>
      {error && (
        <div style={{
          background: 'rgba(217, 80, 80, 0.10)',
          border: '1px solid rgba(217, 80, 80, 0.45)',
          color: '#ff8080',
          fontSize: 12,
          padding: '6px 10px',
          borderRadius: 6,
          margin: '10px 16px 0',
        }}>{error}</div>
      )}
      {isEmpty ? (
        <div className="empty" style={{ flex: 1 }}>
          <span className="empty-icon"><Icon name="file" size={18} /></span>
          <b>No missions yet</b>
          <span>Missions you open are kept here, with their queued edits,<br />so you can pick up where you left off.</span>
        </div>
      ) : (
        <div style={{ overflowY: 'auto', maxHeight: 340 }}>
          {entries.map((e) => {
            const isOpening = openingId === e.id;
            const edits = Array.isArray(e.snapshot?.edits) ? e.snapshot.edits.length : 0;
            return (
              <div key={e.id} className="list-row">
                <Icon name="file" size={16} style={{ color: 'var(--text-3)' }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: 13, fontWeight: 500, color: 'var(--text)',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }} title={e.name}>
                    {e.name}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>
                    {fmtAgo(e.lastOpenedAt)} · {fmtBytes(e.size)}
                    {edits > 0 && (
                      <span style={{ color: 'var(--warn)' }}> · {edits} staged edit{edits !== 1 ? 's' : ''}</span>
                    )}
                  </div>
                </div>
                <button
                  className="btn"
                  onClick={() => handleOpen(e)}
                  disabled={isOpening}
                  style={{ cursor: isOpening ? 'wait' : undefined, padding: '5px 14px' }}
                  title={`Re-open "${e.name}" with all queued edits restored`}
                >
                  {isOpening ? 'Opening…' : 'Open'}
                </button>
                <button
                  className="icon-btn danger"
                  onClick={() => handleDelete(e)}
                  title="Remove from library (does not delete the original .miz)"
                  aria-label={`Remove ${e.name} from library`}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
