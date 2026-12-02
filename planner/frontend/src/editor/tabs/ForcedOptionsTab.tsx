/**
 * Options — the mission's forced options, with presets (v1.19.177).
 *
 * Shows the `forcedOptions` table exactly as DCS stores it: the options
 * every player gets whatever their own settings say. Each one can be forced
 * to a value or left to the player. A whole table can be saved as a preset,
 * applied to another mission, or used as a check ("what differs from the
 * squadron standard?").
 *
 * Nothing is written until the download. Any change stages ONE edit,
 * `forcedOptionsExact`, holding the table to force; the backend then rewrites
 * only that table, and writes nothing at all when the mission already forces
 * exactly that (utils/forcedOptions.ts, backend services/forced_options.py).
 */

import { useMemo, useRef, useState } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { useEditStore } from '../../store/editStore';
import { notifyError, notifyInfo } from '../../store/notifyStore';
import { EDITOR } from '../../theme/colors';
import { TabHelp } from '../components/TabHelp';
import { downloadBlob } from '../../kneeboard/renderCard';
import {
  OPTION_GROUPS, OPTION_SPEC, optionIssues, isCleanValue, quickFix, fixAll, sameTable, setOption, showValue,
  stagedForcedOptions, tableChanges, withForcedOptions,
  type ForcedTable, type OptionChange, type OptionSpec,
} from '../../utils/forcedOptions';
import { makePreset, parsePresetFile, presetFileText, upsertPreset, type OptionPreset } from '../../utils/forcedOptionPresets';
import { useOptionPresetStore } from '../../store/optionPresetStore';

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 11.5, color: EDITOR.textMuted };

function isTable(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function ForcedOptionsTab() {
  const loaded = useMissionStore((s) => s.forcedOptionsRaw);
  const filename = useMissionStore((s) => s.filename);
  const edits = useEditStore((s) => s.edits);
  const staged = useMemo(() => stagedForcedOptions(edits), [edits]);
  const presets = useOptionPresetStore((s) => s.presets);
  const setPresets = useOptionPresetStore((s) => s.setPresets);

  if (loaded === null) {
    return (
      <div style={{ padding: 24, color: EDITOR.text, maxWidth: 900 }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 600 }}>Forced options</h2>
        <div className="card" style={{ padding: '12px 16px', fontSize: 13.5, color: EDITOR.textSoft }}>
          This session was opened before the Options panel existed, so the mission's forced options were not read.
          Upload the mission again to see and change them.
        </div>
      </div>
    );
  }

  const table = staged ?? loaded;
  const changes = tableChanges(loaded, table);
  const issues = optionIssues(table);
  const fixable = issues.filter((i) => quickFix(table, i.key));
  const strays = Object.keys(table).filter((k) => !OPTION_SPEC[k]);
  const forcedCount = Object.keys(table).length;

  /** Stage `next` as the table to force (or unstage, when it is the mission's own). */
  const stage = (next: ForcedTable) => {
    const store = useEditStore.getState();
    store.replaceEdits(withForcedOptions(store.edits, loaded, next));
  };
  // From the edit list as it is NOW, not as it was at the last render, so two
  // changes in one tick cannot overwrite each other.
  const set = (key: string, value: unknown) => {
    const now = stagedForcedOptions(useEditStore.getState().edits) ?? loaded;
    stage(setOption(now, key, value));
  };

  const keepPresets = (next: OptionPreset[]) => {
    if (!setPresets(next)) notifyError('This browser would not keep the presets (private window, or its storage is full).');
  };

  return (
    <div style={{ padding: 24, color: EDITOR.text, maxWidth: 1000 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 600 }}>Forced options</h2>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: EDITOR.textDim }}>
        <b style={{ color: EDITOR.textSoft }}>{filename || 'This mission'}</b> forces {plural(forcedCount, 'option')} on every player.
        {' '}Everything else is each player's own choice.
      </p>

      <TabHelp tabKey="forced-options">
        A <b>forced</b> option is the same for every player, whatever their own DCS settings say. An option left to the
        <b> player's choice</b> is not written into the mission at all. Set each option here, or <b>apply a preset</b> to
        set them all at once. A preset is also a check: <b>Differences</b> lists where this mission departs from it.
        Nothing changes in the mission until you download it, and only this one table is rewritten.
      </TabHelp>

      <div className="card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {changes.length === 0
          ? <span className="badge badge-ok">As in the mission: nothing to write</span>
          : <span className="badge badge-warn">{plural(changes.length, 'change')} waiting for the download</span>}
        {changes.length > 0 && (
          <>
            <span style={{ fontSize: 12.5, color: EDITOR.textDim, flex: '1 1 300px', minWidth: 0 }}>
              {changes.slice(0, 6).map((c) => OPTION_SPEC[c.key]?.label ?? c.key).join(', ')}{changes.length > 6 ? ', …' : ''}
            </span>
            <button className="btn" onClick={() => stage(loaded)}>Undo all changes</button>
          </>
        )}
      </div>

      {issues.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-head">
            <span className="card-title">Worth a look</span>
            <span className="card-meta">{plural(issues.length, 'entry', 'entries')} DCS would not write itself</span>
            {fixable.length > 1 && (
              <button className="btn" style={{ marginLeft: 10 }} onClick={() => stage(fixAll(table))}>
                Fix {fixable.length} at once
              </button>
            )}
          </div>
          {issues.map((i) => {
            const fix = quickFix(table, i.key);
            return (
              <div key={i.key} className="list-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px', flexWrap: 'wrap' }}>
                <span className={`badge ${i.level === 'warn' ? 'badge-warn' : ''}`}>{i.level === 'warn' ? 'Wrong value' : 'Not a DCS option'}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>{i.key}</span>
                <span style={{ fontSize: 12.5, color: EDITOR.textDim, flex: '1 1 260px', minWidth: 0 }}>
                  {i.level === 'warn' ? `${i.text}. Set it below.` : `${i.text}.`}
                </span>
                {fix && <button className="btn" onClick={() => stage(fix.apply())}>{fix.label}</button>}
              </div>
            );
          })}
        </div>
      )}

      {OPTION_GROUPS.map((g) => (
        <div key={g.title} className="card" style={{ marginTop: 14 }}>
          <div className="card-head">
            <span className="card-title">{g.title}</span>
            <span className="card-meta">{g.options.filter((o) => o.key in table).length} of {g.options.length} forced</span>
          </div>
          {g.options.map((o) => (
            <OptionRow key={o.key} spec={o} value={table[o.key]} was={loaded[o.key]} wasForced={o.key in loaded}
                       onChange={(v) => set(o.key, v)} />
          ))}
        </div>
      ))}

      {strays.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-head">
            <span className="card-title">Other entries in the table</span>
            <span className="card-meta">not options DCS 2.9 can force</span>
          </div>
          {strays.map((k) => (
            <div key={k} className="list-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, flex: '0 0 260px' }}>{k}</span>
              <span style={{ fontSize: 12.5, color: EDITOR.textDim, flex: 1 }}>{showValue(k, table[k])}</span>
              <button className="btn" onClick={() => set(k, undefined)}>Remove</button>
            </div>
          ))}
        </div>
      )}

      <Presets presets={presets} table={table} onPresets={keepPresets} onApply={(p) => {
        stage(p.table);
        notifyInfo(`Preset “${p.name}” applied. It is written when you download the mission.`);
      }} />
    </div>
  );
}

/* ── One option ─────────────────────────────────────────────────────── */

function OptionRow({ spec, value, was, wasForced, onChange }: {
  spec: OptionSpec;
  value: unknown;
  was: unknown;
  wasForced: boolean;
  onChange: (v: unknown) => void;
}) {
  const forced = value !== undefined;
  const changed = forced !== wasForced || (forced && !sameTable({ v: value }, { v: was }));
  const clean = !forced || isCleanValue(spec.key, value);
  return (
    <div className="list-row" style={{
      display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px', flexWrap: 'wrap',
      boxShadow: changed ? `inset 3px 0 0 ${EDITOR.accent}` : undefined,
    }}>
      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
        <div style={{ fontSize: 13.5, color: forced ? EDITOR.text : EDITOR.textSoft }}>{spec.label}</div>
        <div style={mono}>{spec.key}{spec.hint ? <span style={{ fontFamily: 'inherit' }}> · {spec.hint}</span> : null}</div>
      </div>
      <div style={{ fontSize: 12, color: EDITOR.textMuted, flex: '0 1 220px', textAlign: 'right' }}>
        {!clean && <span style={{ color: '#e3b341' }}>now {showValue('', value)}: not a DCS value</span>}
        {clean && changed && <span>was {wasForced ? showValue(spec.key, was) : 'player’s choice'}</span>}
      </div>
      <div style={{ flex: '0 0 auto' }}>
        <Control spec={spec} value={value} onChange={onChange} />
      </div>
    </div>
  );
}

function Control({ spec, value, onChange }: { spec: OptionSpec; value: unknown; onChange: (v: unknown) => void }) {
  if (spec.kind === 'bool') return <TriState label={spec.label} value={value} onChange={onChange} />;

  if (spec.kind === 'choice') {
    const choices = spec.choices ?? [];
    const index = choices.findIndex((c) => c.value === value);
    const odd = value !== undefined && index < 0;
    return (
      <select aria-label={spec.label} style={{ minWidth: 190 }}
              value={value === undefined ? 'free' : odd ? 'odd' : String(index)}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'free') onChange(undefined);
                else if (v !== 'odd') onChange(choices[Number(v)].value);
              }}>
        <option value="free">Player's choice</option>
        {choices.map((c, i) => <option key={String(c.value)} value={String(i)}>Force: {c.name}</option>)}
        {odd && <option value="odd" disabled>{showValue('', value)} (not a DCS value)</option>}
      </select>
    );
  }

  if (spec.kind === 'number') {
    const forced = value !== undefined;
    const n = typeof value === 'number' ? value : 0;
    const clamp = (x: number) => Math.min(spec.max ?? x, Math.max(spec.min ?? x, Math.round(x)));
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="seg" role="group" aria-label={spec.label}>
          <button type="button" aria-pressed={!forced} onClick={() => onChange(undefined)}>Player's choice</button>
          <button type="button" aria-pressed={forced} onClick={() => { if (!forced || typeof value !== 'number') onChange(0); }}>Force</button>
        </div>
        <input type="number" aria-label={`${spec.label} value`} disabled={!forced} min={spec.min} max={spec.max} step={1}
               value={forced ? n : ''} style={{ width: 76 }}
               onChange={(e) => { const x = Number(e.target.value); if (Number.isFinite(x)) onChange(clamp(x)); }} />
      </div>
    );
  }

  // A table. The Supercarrier module has one option DCS's panel shows; the
  // extended F10 settings are authored in the Mission Editor and only kept
  // or removed here.
  if (spec.key === 'Supercarrier') {
    const t = isTable(value) ? value : {};
    const others = Object.keys(t).filter((k) => k !== 'deck_crew');
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <span style={{ fontSize: 12.5, color: EDITOR.textDim }}>Deck crew</span>
        <TriState label="Supercarrier deck crew" value={t.deck_crew} onChange={(v) => {
          const next = { ...t };
          if (v === undefined) delete next.deck_crew; else next.deck_crew = v;
          onChange(Object.keys(next).length ? next : undefined);
        }} />
        {others.length > 0 && <span style={mono}>also {others.join(', ')}</span>}
      </div>
    );
  }
  return value === undefined
    ? <span style={{ fontSize: 12.5, color: EDITOR.textMuted }}>Player's choice (set in the DCS Mission Editor)</span>
    : (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12.5, color: EDITOR.textDim }}>Forced, kept as it is</span>
        <button className="btn" onClick={() => onChange(undefined)}>Remove</button>
      </div>
    );
}

function TriState({ label, value, onChange }: { label: string; value: unknown; onChange: (v: unknown) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      <button type="button" aria-pressed={value === undefined} onClick={() => onChange(undefined)}>Player's choice</button>
      <button type="button" aria-pressed={value === true} onClick={() => onChange(true)}>Force on</button>
      <button type="button" aria-pressed={value === false} onClick={() => onChange(false)}>Force off</button>
    </div>
  );
}

/* ── Presets ────────────────────────────────────────────────────────── */

function Presets({ presets, table, onPresets, onApply }: {
  presets: OptionPreset[];
  table: ForcedTable;
  onPresets: (next: OptionPreset[]) => void;
  onApply: (p: OptionPreset) => void;
}) {
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const standardId = useOptionPresetStore((s) => s.standardId);
  const setStandardId = useOptionPresetStore((s) => s.setStandardId);
  const trimmed = name.trim();

  const save = () => {
    if (!trimmed) return;
    const existing = presets.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
    if (existing && !window.confirm(`Replace the preset “${existing.name}” with the options shown here?`)) return;
    onPresets(upsertPreset(presets, makePreset(trimmed, table)));
    setName('');
  };

  const remove = (p: OptionPreset) => {
    if (!window.confirm(`Delete the preset “${p.name}”?\n\nMissions it was applied to are not affected.`)) return;
    onPresets(presets.filter((x) => x.id !== p.id));
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const incoming = parsePresetFile(await f.text());
      const clash = incoming.filter((p) => presets.some((x) => x.name.toLowerCase() === p.name.toLowerCase()));
      if (clash.length > 0 && !window.confirm(
        `${plural(clash.length, 'preset')} in that file ${clash.length === 1 ? 'has' : 'have'} the name of one you already keep `
        + `(${clash.map((p) => p.name).join(', ')}).\n\nReplace ${clash.length === 1 ? 'it' : 'them'}?`)) return;
      onPresets(incoming.reduce(upsertPreset, presets));
      notifyInfo(`${plural(incoming.length, 'preset')} imported.`);
    } catch (e) {
      notifyError(e instanceof Error ? e.message : 'Could not read that file.');
    }
  };

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="card-head">
        <span className="card-title">Presets</span>
        <span className="card-meta">kept in this browser</span>
      </div>

      <div style={{ padding: '10px 16px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: `1px solid ${EDITOR.border}` }}>
        <input aria-label="Preset name" placeholder="Name, e.g. Squadron standard" value={name} maxLength={60}
               onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
               style={{ flex: '1 1 240px', minWidth: 0 }} />
        <button className="btn btn-primary" disabled={!trimmed} onClick={save}>Save the options shown as a preset</button>
      </div>

      {presets.length === 0 && (
        <div style={{ padding: '12px 16px', fontSize: 13, color: EDITOR.textDim }}>
          No presets yet. Load a mission whose options are right, name them above and save: that set can then be applied to
          any other mission, or used to check one.
        </div>
      )}

      {presets.map((p) => {
        const diff = tableChanges(table, p.table);
        const isOpen = open === p.id;
        return (
          <div key={p.id} className="list-row" style={{ display: 'block', padding: '8px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>{p.name}</span>
              <span style={{ fontSize: 12, color: EDITOR.textMuted }}>
                forces {Object.keys(p.table).length} · saved {p.savedAt.slice(0, 10)}
              </span>
              {diff.length === 0
                ? <span className="badge badge-ok">This mission matches</span>
                : <span className="badge badge-warn">{plural(diff.length, 'difference')}</span>}
              {standardId === p.id && <span className="badge" title="SOP → Check lists every mission's differences from this preset">Standard for the SOP Check</span>}
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-ghost"
                        title="SOP → Check lists where a mission departs from the standard preset"
                        onClick={() => setStandardId(standardId === p.id ? null : p.id)}>
                  {standardId === p.id ? 'Stop using as standard' : 'Use as standard'}
                </button>
                {diff.length > 0 && (
                  <button className="btn" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.id)}>
                    {isOpen ? 'Hide differences' : 'Differences'}
                  </button>
                )}
                <button className="btn" disabled={diff.length === 0} onClick={() => onApply(p)}>Apply</button>
                <button className="btn btn-danger" onClick={() => remove(p)}>Delete</button>
              </span>
            </div>
            {isOpen && diff.length > 0 && <Differences diff={diff} presetName={p.name} />}
          </div>
        );
      })}

      <div style={{ padding: '10px 16px', display: 'flex', gap: 8, borderTop: `1px solid ${EDITOR.border}` }}>
        <input ref={file} type="file" accept=".json,application/json" style={{ display: 'none' }}
               onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
        <button className="btn" onClick={() => file.current?.click()}>Import presets</button>
        <button className="btn" disabled={presets.length === 0}
                onClick={() => downloadBlob(new Blob([presetFileText(presets)], { type: 'application/json' }), 'dcsopt-forced-options-presets.json')}>
          Export presets
        </button>
      </div>
    </div>
  );
}

function Differences({ diff, presetName }: { diff: OptionChange[]; presetName: string }) {
  const cell: React.CSSProperties = { padding: '4px 10px 4px 0', fontSize: 12.5, verticalAlign: 'top' };
  const head: React.CSSProperties = { ...cell, color: EDITOR.textMuted, fontWeight: 500, textAlign: 'left' };
  return (
    <table style={{ margin: '8px 0 4px', borderCollapse: 'collapse', width: '100%' }}>
      <thead>
        <tr>
          <th style={head}>Option</th>
          <th style={head}>This mission</th>
          <th style={head}>{presetName}</th>
        </tr>
      </thead>
      <tbody>
        {diff.map((c) => (
          <tr key={c.key}>
            <td style={cell}>
              {OPTION_SPEC[c.key]?.label ?? c.key}{' '}
              {OPTION_SPEC[c.key] && <span style={mono}>{c.key}</span>}
            </td>
            <td style={{ ...cell, color: c.kind === 'added' ? EDITOR.textMuted : EDITOR.textSoft }}>
              {c.kind === 'added' ? 'player’s choice' : showValue(c.key, c.before)}
            </td>
            <td style={{ ...cell, color: c.kind === 'removed' ? EDITOR.textMuted : EDITOR.textSoft }}>
              {c.kind === 'removed' ? 'player’s choice' : showValue(c.key, c.after)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
