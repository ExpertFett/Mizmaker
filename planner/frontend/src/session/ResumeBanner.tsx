/**
 * Resume banner — the way back into a session after a refresh or crash.
 *
 * The server keeps an uploaded session for two hours, and the queued edits
 * already persist in localStorage per session. This banner is the missing
 * front door: it offers the stored session by name and age, and resuming is
 * the existing /join flow pointed at the user's own token, so the payload is
 * identical to what the original upload returned.
 *
 * The offer is quiet on purpose — a dismissable strip above the upload box,
 * not a modal. Uploading a new mission is always allowed; loadMission will
 * simply overwrite the resume point with the new session.
 */

import { useEffect, useState, useCallback } from 'react';
import { useMissionStore } from '../store/missionStore';
import { setOriginalMiz } from '../store/originalMiz';
import { saveCurrentMission } from '../store/missionLibraryActions';
import {
  getResumePoint, clearResumePoint, resumeAge, type ResumePoint,
} from './resume';
import { Icon } from '../ui/Icon';

export function ResumeBanner() {
  const loadMission = useMissionStore((s) => s.loadMission);
  const [point, setPoint] = useState<ResumePoint | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'expired'>('idle');

  useEffect(() => { setPoint(getResumePoint()); }, []);

  const resume = useCallback(async () => {
    if (!point) return;
    setState('loading');
    try {
      const res = await fetch(
        `/api/sessions/${point.sessionId}/join?token=${encodeURIComponent(point.token)}`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      loadMission(data);
      // loadMission re-saves the point; App switches to the editor on its own.
      // Pull the original bytes back so this resumed session behaves like a
      // fresh upload — mission library entry included. Fail-silent: resume
      // itself already succeeded.
      void (async () => {
        try {
          const orig = await fetch(
            `/api/sessions/${point.sessionId}/original?token=${encodeURIComponent(point.token)}`);
          if (!orig.ok) return;
          const blob = await orig.blob();
          setOriginalMiz(blob, point.filename);
          await saveCurrentMission(blob, point.filename);
        } catch { /* library is a convenience, never a blocker */ }
      })();
    } catch {
      // 404 = the server aged the session out; anything else, same answer for
      // the user — this session is gone, say so instead of a silent no-op.
      clearResumePoint();
      setState('expired');
    }
  }, [point, loadMission]);

  if (!point) return null;

  if (state === 'expired') {
    return (
      <div style={{ ...strip, borderColor: 'rgba(210, 153, 34, 0.4)', background: 'rgba(210, 153, 34, 0.07)' }}>
        <span style={{ color: '#e3b341' }}>
          Session for <b>{point.filename}</b> has expired on the server — re-upload the file.
        </span>
        <button className="btn btn-ghost" onClick={() => setPoint(null)}>Dismiss</button>
      </div>
    );
  }

  return (
    <div style={strip}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <span style={{
          width: 34, height: 34, borderRadius: 8, display: 'grid', placeItems: 'center', flexShrink: 0,
          background: 'var(--accent-soft)', color: 'var(--accent)',
        }}><Icon name="history" size={16} /></span>
        <span style={{ minWidth: 0 }}>
          <b style={{ display: 'block', color: 'var(--text)', fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Pick up where you left off
          </b>
          <span style={{ display: 'block', color: 'var(--text-2)', fontSize: 12.5, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {point.filename} · {point.theater || 'session'} · uploaded {resumeAge(point)}
          </span>
        </span>
      </span>
      <span style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
        <button
          className="btn btn-primary"
          disabled={state === 'loading'}
          onClick={resume}
        >
          {state === 'loading' ? 'Resuming…' : 'Resume session'}
        </button>
        <button
          className="btn btn-ghost"
          onClick={() => { clearResumePoint(); setPoint(null); }}
        >
          Dismiss
        </button>
      </span>
    </div>
  );
}

const strip: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 16,
  width: '100%',
  padding: '12px 16px',
  background: 'var(--panel)',
  border: '1px solid rgba(74, 158, 255, 0.35)',
  borderRadius: 12,
  fontSize: 13.5,
};
