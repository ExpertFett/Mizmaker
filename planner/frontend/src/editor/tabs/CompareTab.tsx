/**
 * Compare — what differs between the loaded mission and another version of
 * it (v1.19.177).
 *
 * Pick a second .miz and say whether it is the older or the newer of the two.
 * The backend reads both and reports mission settings, forced options, groups
 * (route, units, loadout, radios), triggers and zones, and every file in the
 * archive that was added, removed or changed. Nothing is written; neither
 * file is modified. The loaded mission is compared AS UPLOADED: edits still
 * waiting for a download are not part of it.
 */

import { useRef, useState } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { compareWithSession, type CompareItem, type CompareKind, type CompareReport } from '../../api/compare';
import { EDITOR } from '../../theme/colors';
import { TabHelp } from '../components/TabHelp';

const MARK: Record<CompareKind, { sign: string; color: string; word: string }> = {
  added: { sign: '+', color: EDITOR.ok, word: 'added' },
  removed: { sign: '−', color: EDITOR.danger, word: 'removed' },
  renamed: { sign: '»', color: EDITOR.accent, word: 'renamed' },
  changed: { sign: '~', color: EDITOR.warn, word: 'changed' },
};

function bytes(n: number): string {
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function CompareTab() {
  const sessionId = useMissionStore((s) => s.sessionId);
  const filename = useMissionStore((s) => s.filename);
  const [otherIs, setOtherIs] = useState<'before' | 'after'>('before');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<CompareReport | null>(null);
  const [other, setOther] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const run = async (file: File, as: 'before' | 'after') => {
    if (!sessionId) return;
    setBusy(true); setError('');
    try {
      setReport(await compareWithSession(sessionId, file, as));
    } catch (e) {
      setReport(null);
      setError(e instanceof Error ? e.message : 'Compare failed');
    } finally {
      setBusy(false);
    }
  };

  const choose = (file: File | undefined) => {
    if (!file) return;
    setOther(file);
    void run(file, otherIs);
  };
  const flip = (as: 'before' | 'after') => {
    setOtherIs(as);
    if (other) void run(other, as);
  };

  return (
    <div style={{ padding: 24, color: EDITOR.text, maxWidth: 1100 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>Compare</h2>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: EDITOR.textDim }}>
        What differs between <b style={{ color: EDITOR.textSoft }}>{filename || 'the loaded mission'}</b> and another version of it.
      </p>

      <TabHelp tabKey="compare">
        Pick a second <b>.miz</b> and say whether it is the <b>older</b> or the <b>newer</b> version. You get every difference
        that matters: mission settings, forced options, groups (route, units, loadout, radios), triggers and zones, scripts,
        and kneeboard pages. A mission that was only re-saved shows no differences. Neither file is changed. The loaded
        mission is compared as it was uploaded, so edits waiting for a download are not included.
      </TabHelp>

      <div className="card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <input ref={input} type="file" accept=".miz" style={{ display: 'none' }}
               onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
        <button className="btn btn-primary" disabled={!sessionId || busy} onClick={() => input.current?.click()}>
          {busy ? 'Comparing…' : other ? 'Choose another .miz' : 'Choose a .miz to compare'}
        </button>
        <span style={{ fontSize: 13, color: EDITOR.textDim }}>The other file is the</span>
        <div className="seg" role="group" aria-label="Which file is older">
          <button type="button" aria-pressed={otherIs === 'before'} onClick={() => flip('before')}>older version</button>
          <button type="button" aria-pressed={otherIs === 'after'} onClick={() => flip('after')}>newer version</button>
        </div>
        {other && <span style={{ fontSize: 12, color: EDITOR.textMuted }}>{other.name}</span>}
      </div>

      {error && (
        <div className="card" style={{ marginTop: 12, padding: '10px 14px', borderColor: EDITOR.danger, color: '#f08a84', fontSize: 13 }}>
          {error}
        </div>
      )}

      {report && <CompareReportView report={report} />}
    </div>
  );
}

/** The report itself. Also used by the Campaign workspace, which shows one
 *  per mission it changed. */
export function CompareReportView({ report }: { report: CompareReport }) {
  const shown = report.sections.filter((s) => s.items.length > 0);
  return (
    <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card" style={{ padding: '12px 16px' }}>
        <div style={{ fontSize: 13.5, display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <span><b>{report.before.name}</b> <span style={{ color: EDITOR.textMuted }}>({bytes(report.before.bytes)})</span></span>
          <span style={{ color: EDITOR.textMuted }}>→</span>
          <span><b>{report.after.name}</b> <span style={{ color: EDITOR.textMuted }}>({bytes(report.after.bytes)})</span></span>
        </div>
        <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {report.identical && <span className="badge badge-ok">The two files are identical</span>}
          {!report.identical && report.sameContent && (
            <span className="badge badge-ok">Same mission: only the file's text differs (a re-save)</span>
          )}
          {report.summary.map((s) => (
            <span key={s.label} className="badge badge-warn">{s.label}: {s.count}</span>
          ))}
        </div>
      </div>

      {shown.map((s) => (
        <div key={s.id} className="card">
          <div className="card-head">
            <span className="card-title">{s.title}</span>
            <span className="card-meta">{countLine(s.items)}</span>
          </div>
          <div style={{ maxHeight: 460, overflow: 'auto' }}>
            {s.items.map((it, i) => <Row key={`${it.kind}-${it.label}-${i}`} it={it} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

function countLine(items: CompareItem[]): string {
  const n = (k: CompareKind) => items.filter((i) => i.kind === k).length;
  return (['added', 'removed', 'renamed', 'changed'] as CompareKind[])
    .filter((k) => n(k) > 0).map((k) => `${n(k)} ${MARK[k].word}`).join(' · ');
}

function Row({ it }: { it: CompareItem }) {
  const m = MARK[it.kind];
  // A renamed item is one thing under two names: old name, arrow, new name.
  const renamed = it.kind === 'renamed' && it.before !== undefined && it.after !== undefined;
  return (
    <div className="list-row" style={{ display: 'block', padding: '7px 14px' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <span aria-label={m.word} title={m.word}
              style={{ color: m.color, fontWeight: 700, width: 12, textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{m.sign}</span>
        {renamed ? (
          <span style={{ fontSize: 13.5, wordBreak: 'break-word' }}>
            {it.before}<span style={{ color: EDITOR.textMuted }}> → </span>{it.after}
            <span style={{ fontSize: 12.5, color: EDITOR.textDim }}> · renamed</span>
          </span>
        ) : (
          <span style={{ fontSize: 13.5, wordBreak: 'break-word' }}>{it.label}</span>
        )}
        {!renamed && (it.before !== undefined || it.after !== undefined) && (
          <span style={{ fontSize: 12.5, color: EDITOR.textDim }}>
            {it.before !== undefined && <span style={{ color: it.kind === 'removed' ? EDITOR.textSoft : EDITOR.textDim }}>{it.before}</span>}
            {it.before !== undefined && it.after !== undefined && <span style={{ color: EDITOR.textMuted }}> → </span>}
            {it.after !== undefined && <span style={{ color: EDITOR.textSoft }}>{it.after}</span>}
          </span>
        )}
      </div>
      {it.detail && it.detail.length > 0 && (
        <div style={{ margin: '4px 0 2px 22px', fontSize: 12.5, color: EDITOR.textDim, display: 'grid', gap: 2 }}>
          {it.detail.map((d, i) => <div key={i}>{d}</div>)}
        </div>
      )}
    </div>
  );
}
