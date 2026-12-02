/**
 * Campaign — make the same change to several missions (v1.19.177).
 *
 * Add the missions of a campaign, say what should change (forced options to
 * a preset, the active SOP applied, a find-and-replace in names, required
 * modules removed), and run. Every mission goes through the ordinary
 * upload → edits → download path, one at a time, and comes back with a
 * report of exactly what changed in it (Mission compare). Changed files get
 * the next version in their name and download singly or as one zip.
 *
 * The files you added are never modified: the results are new files.
 * Works with or without a mission loaded in the editor (?campaign=1).
 */

import { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { EDITOR } from '../../theme/colors';
import { TabHelp } from '../components/TabHelp';
import { CompareReportView } from '../tabs/CompareTab';
import { downloadBlob } from '../../kneeboard/renderCard';
import { notifyError } from '../../store/notifyStore';
import { useSopStore } from '../../sop/sopStore';
import { useOptionPresetStore } from '../../store/optionPresetStore';
import { listMissions, type MissionLibraryEntry } from '../../store/missionLibrary';
import { buildMission, closeMission, compareFiles, openMission } from '../../api/campaign';
import type { CompareReport } from '../../api/compare';
import { bumpVersion, changeIsEmpty, planEdits, uniqueNames, type CampaignChange } from '../../utils/campaign';

type Status = 'ready' | 'working' | 'changed' | 'unchanged' | 'error';

interface Row {
  id: string;
  name: string;
  file: Blob;
  status: Status;
  /** What is happening now, while working. */
  step?: string;
  notes?: string[];
  out?: Blob;
  outName?: string;
  report?: CompareReport;
  error?: string;
}

let seq = 0;
const newId = () => `m${Date.now().toString(36)}${(seq += 1)}`;

function size(n: number): string {
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

const BADGE: Record<Status, { cls: string; text: string }> = {
  ready: { cls: 'badge', text: 'Ready' },
  working: { cls: 'badge badge-warn', text: 'Working' },
  changed: { cls: 'badge badge-ok', text: 'Changed' },
  unchanged: { cls: 'badge', text: 'Nothing to change' },
  error: { cls: 'badge badge-warn', text: 'Failed' },
};

export function CampaignView() {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [library, setLibrary] = useState<MissionLibraryEntry[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // The change
  const presets = useOptionPresetStore((s) => s.presets);
  const [presetId, setPresetId] = useState('');
  const sops = useSopStore((s) => s.sops);
  const activeSopId = useSopStore((s) => s.activeId);
  const activeSop = useMemo(() => (activeSopId ? sops.find((s) => s.id === activeSopId) ?? null : null), [activeSopId, sops]);
  const [useSop, setUseSop] = useState(false);
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [stripModules, setStripModules] = useState(false);
  const [bump, setBump] = useState(true);

  const change: CampaignChange = {
    preset: presets.find((p) => p.id === presetId) ?? null,
    sop: useSop ? activeSop : null,
    find, replace, useRegex, stripModules, bump,
  };
  const nothingChosen = changeIsEmpty(change);

  /** A setting changed: results from the last run no longer describe it. */
  const reset = () => setRows((rs) => rs.map((r) => (r.status === 'ready' ? r : { id: r.id, name: r.name, file: r.file, status: 'ready' as const })));
  const setting = <T,>(set: (v: T) => void) => (v: T) => { set(v); reset(); };

  const patch = (id: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    const picked = [...files].filter((f) => f.name.toLowerCase().endsWith('.miz'));
    if (picked.length < files.length) notifyError('Only .miz files can be added.');
    setRows((rs) => [...rs, ...picked.map((f) => ({ id: newId(), name: f.name, file: f as Blob, status: 'ready' as const }))]);
  };

  const showLibrary = async () => {
    if (library) { setLibrary(null); return; }
    try {
      setLibrary(await listMissions());
    } catch {
      notifyError('Could not read the recent missions kept in this browser.');
    }
  };

  const run = async () => {
    if (busy || nothingChosen) return;
    setBusy(true);
    setOpen(null);
    const todo = rows.map((r) => ({ id: r.id, name: r.name, file: r.file }));
    setRows(todo.map((r) => ({ ...r, status: 'ready' as const })));
    for (const r of todo) {
      patch(r.id, { status: 'working', step: 'Reading' });
      let opened: Awaited<ReturnType<typeof openMission>> | null = null;
      try {
        opened = await openMission(r.file, r.name);
        const { edits, notes } = planEdits(change, opened);
        if (edits.length === 0) {
          patch(r.id, { status: 'unchanged', notes, step: undefined });
          continue;
        }
        patch(r.id, { step: 'Building' });
        const out = await buildMission(opened, edits);
        patch(r.id, { step: 'Checking what changed' });
        const outName = change.bump ? bumpVersion(r.name).name : r.name;
        const report = await compareFiles(r.file, r.name, out, outName);
        if (report.sameContent) {
          patch(r.id, { status: 'unchanged', notes, report, step: undefined });
        } else {
          patch(r.id, { status: 'changed', notes, out, outName, report, step: undefined });
        }
      } catch (e) {
        patch(r.id, { status: 'error', error: e instanceof Error ? e.message : 'Failed', step: undefined });
      } finally {
        if (opened) await closeMission(opened);
      }
    }
    setBusy(false);
  };

  const changed = rows.filter((r) => r.status === 'changed' && r.out && r.outName);
  const done = rows.filter((r) => r.status !== 'ready' && r.status !== 'working').length;

  const downloadAll = async () => {
    const zip = new JSZip();
    const names = uniqueNames(changed.map((r) => r.outName!));
    // A .miz is already a zip: store it as it is.
    changed.forEach((r, i) => zip.file(names[i], r.out!, { compression: 'STORE' }));
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `campaign-${new Date().toISOString().slice(0, 10)}.zip`);
  };

  const example = rows[0] ? bumpVersion(rows[0].name) : null;

  return (
    <div style={{ padding: 24, color: EDITOR.text, maxWidth: 1100 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>Campaign</h2>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: EDITOR.textDim }}>
        Make the same change to several missions, see what changed in each, and download the set.
      </p>

      <TabHelp tabKey="campaign">
        <b>1.</b> Add the missions. <b>2.</b> Choose what should change. <b>3.</b> Run. Each mission comes back with a report
        of exactly what changed in it, and each changed file gets the next version in its name
        (<span style={{ fontFamily: 'var(--font-mono)' }}>_v1.14</span> becomes <span style={{ fontFamily: 'var(--font-mono)' }}>_v1.15</span>).
        The files you add are not modified: the results are new files. A mission the change does not touch is left out.
      </TabHelp>

      {/* 1. Missions */}
      <div className="card">
        <div className="card-head">
          <span className="card-title">Missions</span>
          <span className="card-meta">{rows.length === 0 ? 'none added' : `${rows.length} added`}</span>
        </div>
        <div style={{ padding: '10px 16px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input ref={fileInput} type="file" accept=".miz" multiple style={{ display: 'none' }}
                 onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          <button className="btn btn-primary" disabled={busy} onClick={() => fileInput.current?.click()}>Add .miz files</button>
          <button className="btn" disabled={busy} aria-expanded={!!library} onClick={() => { void showLibrary(); }}>
            {library ? 'Hide recent missions' : 'Add from recent missions'}
          </button>
          {rows.length > 0 && <button className="btn btn-ghost" disabled={busy} onClick={() => { setRows([]); setOpen(null); }}>Remove all</button>}
        </div>

        {library && (
          <div style={{ borderTop: `1px solid ${EDITOR.border}`, padding: '6px 0' }}>
            {library.length === 0 && <div style={{ padding: '6px 16px', fontSize: 13, color: EDITOR.textDim }}>No recent missions are kept in this browser.</div>}
            {library.map((e) => {
              const added = rows.some((r) => r.name === e.name && r.file.size === e.size);
              return (
                <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 16px', fontSize: 13 }}>
                  <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{e.name}</span>
                  <span style={{ fontSize: 12, color: EDITOR.textMuted }}>{size(e.size)}</span>
                  <button className="btn" disabled={added || busy}
                          onClick={() => setRows((rs) => [...rs, { id: newId(), name: e.name, file: e.mizBlob, status: 'ready' }])}>
                    {added ? 'Added' : 'Add'}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {rows.map((r) => (
          <div key={r.id} className="list-row" style={{ display: 'block', padding: '8px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13.5, flex: '1 1 260px', minWidth: 0, wordBreak: 'break-word' }}>
                {r.name}
                {r.outName && r.outName !== r.name && <span style={{ color: EDITOR.textMuted }}> → <b style={{ color: EDITOR.text }}>{r.outName}</b></span>}
              </span>
              <span style={{ fontSize: 12, color: EDITOR.textMuted }}>{size(r.file.size)}</span>
              <span className={BADGE[r.status].cls}>{r.status === 'working' && r.step ? `${r.step}…` : BADGE[r.status].text}</span>
              {r.report && r.status === 'changed' && (
                <button className="btn" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {open === r.id ? 'Hide what changed' : 'What changed'}
                </button>
              )}
              {r.out && r.outName && <button className="btn" onClick={() => downloadBlob(r.out!, r.outName!)}>Download</button>}
              <button className="btn btn-ghost" disabled={busy} aria-label={`Remove ${r.name}`}
                      onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>Remove</button>
            </div>
            {r.error && <div style={{ marginTop: 4, fontSize: 12.5, color: '#f08a84' }}>{r.error}</div>}
            {r.notes && r.notes.length > 0 && (
              <div style={{ marginTop: 4, fontSize: 12.5, color: EDITOR.textDim }}>{r.notes.join(' · ')}</div>
            )}
            {r.status === 'changed' && r.report && (
              <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {r.report.summary.map((s) => <span key={s.label} className="badge">{s.label}: {s.count}</span>)}
              </div>
            )}
            {open === r.id && r.report && <CompareReportView report={r.report} />}
          </div>
        ))}
      </div>

      {/* 2. The change */}
      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-head">
          <span className="card-title">The change</span>
          <span className="card-meta">applied to every mission above</span>
        </div>

        <ChangeRow title="Forced options" hint="Force exactly a preset's options. Presets are made on Mission → Options.">
          <select aria-label="Forced options preset" value={presetId} disabled={busy || presets.length === 0}
                  onChange={(e) => setting(setPresetId)(e.target.value)} style={{ minWidth: 240 }}>
            <option value="">{presets.length === 0 ? 'No presets yet' : 'Leave as they are'}</option>
            {presets.map((p) => <option key={p.id} value={p.id}>Set to: {p.name}</option>)}
          </select>
        </ChangeRow>

        <ChangeRow title="SOP" hint="Callsigns, datalink, radio presets, support frequencies, laser codes and carriers, as the Apply SOP button does.">
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: activeSop ? EDITOR.text : EDITOR.textMuted }}>
            <input type="checkbox" checked={useSop && !!activeSop} disabled={busy || !activeSop}
                   onChange={(e) => setting(setUseSop)(e.target.checked)} />
            {activeSop ? <>Apply the active SOP: <b>{activeSop.name}</b></> : 'No SOP is active (activate one on the SOP tab)'}
          </label>
        </ChangeRow>

        <ChangeRow title="Names" hint="Find and replace in group and unit names.">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input aria-label="Find" placeholder="Find" value={find} disabled={busy} onChange={(e) => setting(setFind)(e.target.value)} style={{ width: 170 }} />
            <span style={{ color: EDITOR.textMuted }}>→</span>
            <input aria-label="Replace with" placeholder="Replace with" value={replace} disabled={busy} onChange={(e) => setting(setReplace)(e.target.value)} style={{ width: 170 }} />
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: EDITOR.textDim }}>
              <input type="checkbox" checked={useRegex} disabled={busy} onChange={(e) => setting(setUseRegex)(e.target.checked)} />
              Pattern (regex)
            </label>
          </div>
        </ChangeRow>

        <ChangeRow title="Required modules" hint="Empties the list of required modules, so a player missing one can still load the mission.">
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={stripModules} disabled={busy} onChange={(e) => setting(setStripModules)(e.target.checked)} />
            Remove them
          </label>
        </ChangeRow>

        <ChangeRow title="Version" hint={example
          ? (example.bumped ? `${rows[0].name} becomes ${example.name}` : `${rows[0].name} has no version in its name and keeps it`)
          : 'Only files that changed get a new name.'}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={bump} disabled={busy} onChange={(e) => setting(setBump)(e.target.checked)} />
            Raise the version in each changed file's name
          </label>
        </ChangeRow>
      </div>

      {/* 3. Run */}
      <div className="card" style={{ marginTop: 14, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" disabled={busy || rows.length === 0 || nothingChosen} onClick={() => { void run(); }}>
          {busy ? `Working… ${done} of ${rows.length}` : `Run on ${rows.length} mission${rows.length === 1 ? '' : 's'}`}
        </button>
        <span style={{ fontSize: 12.5, color: EDITOR.textDim, flex: 1 }}>
          {rows.length === 0 ? 'Add missions first.'
            : nothingChosen ? 'Choose at least one change.'
              : !busy && done === rows.length ? `${changed.length} changed, ${rows.filter((r) => r.status === 'unchanged').length} not touched, ${rows.filter((r) => r.status === 'error').length} failed.`
                : 'One mission at a time. Nothing is saved on the server.'}
        </span>
        <button className="btn" disabled={busy || changed.length === 0} onClick={() => { void downloadAll(); }}>
          Download {changed.length || ''} changed as a zip
        </button>
      </div>
    </div>
  );
}

function ChangeRow({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="list-row" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 16px', flexWrap: 'wrap' }}>
      <div style={{ flex: '0 0 250px', minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</div>
        <div style={{ fontSize: 12, color: EDITOR.textMuted }}>{hint}</div>
      </div>
      <div style={{ flex: '1 1 320px', minWidth: 0 }}>{children}</div>
    </div>
  );
}
