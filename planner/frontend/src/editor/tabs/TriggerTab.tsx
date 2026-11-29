import { useEffect, useState, useCallback, useRef } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { useTriggerStore } from '../../store/triggerStore';
import { TriggerPresetsPanel } from './TriggerPresetsPanel';
import {
  getTriggers, uploadAudio, deleteAudio, audioStreamUrl,
} from '../../api/client';
import { persistTriggers } from '../../store/persistTriggers';
import type { TriggerRule, TriggerCondition, TriggerAction, AudioFile } from '../../types/mission';
import { F10MenuBuilder } from './triggers/F10MenuBuilder';
import { SCRIPT_LIBRARY, CATEGORY_META } from './triggers/scriptLibrary';
import {
  conditionSummary, actionSummary, type ParsedTrigger, type ScenarioPlan, STEP_ICONS,
  STEP_LABELS, parseScenario, buildPlan, BUILDER_EXAMPLES, getParamEntries,
} from './triggers/scenarioParser';

// ── Condition & Action type definitions for the dropdowns ─────────────────

const CONDITION_TYPES = [
  { value: 'TIME_MORE_THAN', label: 'Time More Than' },
  { value: 'TIME_LESS_THAN', label: 'Time Less Than' },
  { value: 'FLAG_IS_TRUE', label: 'Flag Is True' },
  { value: 'FLAG_IS_FALSE', label: 'Flag Is False' },
  { value: 'FLAG_EQUALS', label: 'Flag Equals' },
  { value: 'FLAG_LESS_THAN', label: 'Flag Less Than' },
  { value: 'FLAG_MORE_THAN', label: 'Flag More Than' },
  { value: 'FLAG_EQUALS_FLAG', label: 'Flag Equals Flag' },
  { value: 'UNIT_IN_ZONE', label: 'Unit In Zone' },
  { value: 'UNIT_ALIVE', label: 'Unit Alive' },
  { value: 'GROUP_ALIVE', label: 'Group Alive' },
  { value: 'GROUP_DEAD', label: 'Group Dead' },
  { value: 'COALITION_IN_ZONE', label: 'Coalition In Zone' },
  { value: 'PART_OF_GROUP_IN_ZONE', label: 'Part of Group In Zone' },
  { value: 'RANDOM_LESS_THAN', label: 'Random Less Than %' },
  { value: 'CUSTOM_LUA', label: 'Custom Lua' },
];

const ACTION_TYPES = [
  { value: 'SET_FLAG', label: 'Set Flag' },
  { value: 'CLEAR_FLAG', label: 'Clear Flag' },
  { value: 'FLAG_INCREASE', label: 'Flag Increase' },
  { value: 'FLAG_DECREASE', label: 'Flag Decrease' },
  { value: 'SOUND_TO_ALL', label: 'Sound To All' },
  { value: 'SOUND_TO_COALITION', label: 'Sound To Coalition' },
  { value: 'SOUND_TO_GROUP', label: 'Sound To Group' },
  { value: 'MESSAGE_TO_ALL', label: 'Message To All' },
  { value: 'MESSAGE_TO_COALITION', label: 'Message To Coalition' },
  { value: 'GROUP_ACTIVATE', label: 'Group Activate' },
  { value: 'GROUP_DEACTIVATE', label: 'Group Deactivate' },
  { value: 'AI_ON', label: 'AI On' },
  { value: 'AI_OFF', label: 'AI Off' },
  { value: 'DO_SCRIPT', label: 'Do Script' },
  { value: 'DO_SCRIPT_FILE', label: 'Do Script File' },
  { value: 'EXPLOSION', label: 'Explosion' },
  { value: 'SMOKE_MARKER', label: 'Smoke Marker' },
  { value: 'END_MISSION', label: 'End Mission' },
  { value: 'STOP_SOUND', label: 'Stop Sound' },
  { value: 'CUSTOM_LUA', label: 'Custom Lua' },
];

// ── Styles ────────────────────────────────────────────────────────────────

const card: React.CSSProperties = {
  background: '#1a1a1a', border: '1px solid #3a3a3a', borderRadius: 8, padding: 14, marginBottom: 12,
};
const label: React.CSSProperties = {
  fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1, color: '#888888', marginBottom: 6,
};
const input: React.CSSProperties = {
  background: '#1a1a1a', border: '1px solid #3a3a3a', borderRadius: 4, color: '#e0e0e0',
  padding: '5px 8px', fontSize: 14, width: '100%', boxSizing: 'border-box',
};
const select: React.CSSProperties = { ...input, cursor: 'pointer' };
const btn: React.CSSProperties = {
  background: '#3a3a3a', border: '1px solid #3a3a3a', borderRadius: 4, color: '#cccccc',
  padding: '5px 12px', fontSize: 13, cursor: 'pointer',
};
const btnPrimary: React.CSSProperties = { ...btn, background: '#4a4a4a', color: '#6ab4f0', borderColor: '#2a5a8a' };
const btnDanger: React.CSSProperties = { ...btn, background: '#3a1a1a', color: '#e06060', borderColor: '#5a2a2a' };
const btnSuccess: React.CSSProperties = { ...btn, background: '#1a3a2a', color: '#60c080', borderColor: '#2a5a3a' };

// ── Main Component ────────���───────────────────────────────────────────────

export function TriggerTab() {
  const sessionId = useMissionStore((s) => s.sessionId);
  const {
    rules, flags, audioFiles, loaded, isDirty, selectedRuleId,
    loadTriggers, addRule, updateRule, deleteRule, duplicateRule, moveRule,
    selectRule, addAudioFile, removeAudioFile,
  } = useTriggerStore();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'overview' | 'editor' | 'builder' | 'f10menu'>('overview');

  // DM-fire tagging (Phase 9b) — per-rule flag hint that the Live → Triggers
  // panel reads to surface a one-click FIRE button. Persisted to localStorage
  // (`dcsopt.editor.triggerDmFire`) keyed by rule.id. Flag indices auto-
  // allocated starting at 9001 to avoid collision with the typical 1–8000
  // range mission designers use for built-in trigger flags.
  type DmHint = { dmFire: boolean; flagIndex: number };
  type DmHints = Record<string, DmHint>;
  const [dmHints, setDmHints] = useState<DmHints>(() => {
    try { return JSON.parse(localStorage.getItem('dcsopt.editor.triggerDmFire') || '{}') as DmHints; }
    catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem('dcsopt.editor.triggerDmFire', JSON.stringify(dmHints)); } catch { /* ignore */ }
  }, [dmHints]);
  const toggleDmFire = (ruleId: string | number) => {
    const key = String(ruleId);
    setDmHints((prev) => {
      const next = { ...prev };
      if (next[key]?.dmFire) {
        delete next[key];
        return next;
      }
      // Allocate the next free flag index (9001+) so multiple tags don't collide.
      const used = new Set(Object.values(next).map((h) => h.flagIndex));
      let n = 9001;
      while (used.has(n)) n++;
      next[key] = { dmFire: true, flagIndex: n };
      return next;
    });
  };

  // Load triggers on mount
  useEffect(() => {
    if (!sessionId || loaded) return;
    setLoading(true);
    getTriggers(sessionId)
      .then((data) => loadTriggers(data.rules || [], data.flags || [], data.audioFiles || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [sessionId, loaded, loadTriggers]);

  // Save triggers to backend
  const handleSave = useCallback(async () => {
    if (!sessionId) return;
    setSaving(true);
    setError(null);
    try {
      // The server renumbers rule ids to trigger positions after a delete
      // or reorder; persistTriggers re-syncs the store, and the DM-fire
      // tags (keyed by rule id) follow the same map.
      const res = await persistTriggers(sessionId, rules, { fromStore: true, allowMassDelete: true });
      setDmHints((prev) => {
        const next: DmHints = {};
        for (const [k, v] of Object.entries(prev)) {
          const nid = res.idMap[k];
          if (nid != null) next[String(nid)] = v;
        }
        return next;
      });
      setStatusMsg('Triggers saved');
      setTimeout(() => setStatusMsg(null), 2000);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [sessionId, rules]);

  // v1.19.65 — auto-save dirty triggers after 1.5s of idle. Without
  // this, edits made via the Triggers tab UI (or via Apply on
  // AEGIS/TIC/JTAC panels, or via F10 Menu Builder) sit only in the
  // local store until the user remembers to click "Save Triggers".
  // If they download the .miz first, those edits are silently dropped.
  // The ExportPanel pre-download flush is the safety net for that case;
  // this effect is the friendlier, faster path that keeps the backend
  // continuously in sync while the user is actively editing.
  const autoSaveTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!sessionId || !isDirty || saving) return;
    if (autoSaveTimerRef.current != null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      handleSave();
    }, 1500);
    return () => {
      if (autoSaveTimerRef.current != null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [sessionId, isDirty, saving, handleSave]);

  const selectedRule = rules.find((r) => r.id === selectedRuleId);

  if (loading) return <div style={{ padding: 20, color: '#aaaaaa' }}>Loading triggers...</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 120px)', minHeight: 500 }}>
      {/* Presets — save / load / export / import the current rule set
          so it can be reused across missions. (v1.19.36) */}
      <TriggerPresetsPanel
        onStatus={(msg, kind) => {
          if (kind === 'err') { setError(msg); setStatusMsg(null); }
          else { setStatusMsg(msg); setError(null); }
          // Clear after a few seconds so the chip doesn't linger.
          window.setTimeout(() => {
            setStatusMsg((cur) => (cur === msg ? null : cur));
            setError((cur) => (cur === msg ? null : cur));
          }, 4000);
        }}
      />

      {/* ── View Mode Toggle + Save ──────────────────── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12,
        padding: '8px 12px', background: '#0a1218', borderRadius: 6, border: '1px solid #222222',
      }}>
        <button
          onClick={() => setViewMode('overview')}
          style={{
            background: viewMode === 'overview' ? '#4a4a4a' : 'transparent',
            border: `1px solid ${viewMode === 'overview' ? '#4a8fd4' : '#3a3a3a'}`,
            borderRadius: 14, color: viewMode === 'overview' ? '#4a8fd4' : '#aaaaaa',
            cursor: 'pointer', fontSize: 13, padding: '5px 16px', fontWeight: viewMode === 'overview' ? 600 : 400,
          }}
        >
          Overview
        </button>
        <button
          onClick={() => setViewMode('editor')}
          style={{
            background: viewMode === 'editor' ? '#4a4a4a' : 'transparent',
            border: `1px solid ${viewMode === 'editor' ? '#4a8fd4' : '#3a3a3a'}`,
            borderRadius: 14, color: viewMode === 'editor' ? '#4a8fd4' : '#aaaaaa',
            cursor: 'pointer', fontSize: 13, padding: '5px 16px', fontWeight: viewMode === 'editor' ? 600 : 400,
          }}
        >
          Editor
        </button>
        <button
          onClick={() => setViewMode('builder')}
          style={{
            background: viewMode === 'builder' ? '#4a4a4a' : 'transparent',
            border: `1px solid ${viewMode === 'builder' ? '#d29922' : '#3a3a3a'}`,
            borderRadius: 14, color: viewMode === 'builder' ? '#d29922' : '#aaaaaa',
            cursor: 'pointer', fontSize: 13, padding: '5px 16px', fontWeight: viewMode === 'builder' ? 600 : 400,
          }}
        >
          Builder
        </button>
        <button
          onClick={() => setViewMode('f10menu')}
          style={{
            background: viewMode === 'f10menu' ? '#4a4a4a' : 'transparent',
            border: `1px solid ${viewMode === 'f10menu' ? '#3fb950' : '#3a3a3a'}`,
            borderRadius: 14, color: viewMode === 'f10menu' ? '#3fb950' : '#aaaaaa',
            cursor: 'pointer', fontSize: 13, padding: '5px 16px', fontWeight: viewMode === 'f10menu' ? 600 : 400,
          }}
          title="Generate F10 radio menu entries that activate / deactivate / destroy groups"
        >
          F10 Menus
        </button>

        <div style={{ flex: 1 }} />

        <span style={{ color: '#aaaaaa', fontSize: 13 }}>
          <strong style={{ color: '#e0e0e0' }}>{rules.length}</strong> trigger{rules.length !== 1 ? 's' : ''}
          {flags.length > 0 && <> · <strong style={{ color: '#e0a040' }}>{flags.length}</strong> flag{flags.length !== 1 ? 's' : ''}</>}
          {audioFiles.length > 0 && <> · <strong style={{ color: '#6ab4f0' }}>{audioFiles.length}</strong> audio</>}
        </span>

        <button
          style={{ ...btnSuccess, opacity: isDirty ? 1 : 0.4, padding: '5px 14px' }}
          onClick={handleSave}
          disabled={!isDirty || saving}
        >
          {saving ? 'Saving...' : isDirty ? 'Save Triggers' : 'Saved'}
        </button>
        {error && <span style={{ color: '#e06060', fontSize: 12 }}>{error}</span>}
        {statusMsg && <span style={{ color: '#60c080', fontSize: 12 }}>{statusMsg}</span>}
      </div>

      {/* ── Overview Mode ────────────────────────────── */}
      {viewMode === 'overview' && (
        <TriggerOverview
          rules={rules}
          flags={flags}
          onEditRule={(id) => { selectRule(id); setViewMode('editor'); }}
        />
      )}

      {/* ── Editor Mode ──────────────────────────────── */}
      {viewMode === 'editor' && (
        <div style={{ display: 'flex', gap: 16, flex: 1, minHeight: 0 }}>
          {/* ── Left: Rule List ──────────────────────────── */}
          <div style={{ width: 260, minWidth: 260, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={label}>Triggers ({rules.length})</div>
              <button style={btnPrimary} onClick={addRule}>+ Add</button>
            </div>

            <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {rules.map((rule, idx) => (
                <div
                  key={rule.id}
                  onClick={() => selectRule(rule.id)}
                  style={{
                    ...card,
                    marginBottom: 4,
                    cursor: 'pointer',
                    borderColor: rule.id === selectedRuleId ? '#4a8fd4' : '#3a3a3a',
                    opacity: rule.enabled ? 1 : 0.5,
                    display: 'flex',
                    gap: 6,
                    alignItems: 'center',
                  }}
                >
                  {/* Reorder buttons */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flexShrink: 0 }}>
                    <button
                      onClick={(e) => { e.stopPropagation(); moveRule(rule.id, 'up'); }}
                      disabled={idx === 0}
                      style={{
                        background: 'transparent', border: 'none', color: idx === 0 ? '#3a3a3a' : '#aaaaaa',
                        cursor: idx === 0 ? 'default' : 'pointer', fontSize: 10, padding: '0 2px', lineHeight: 1,
                      }}
                      title="Move up"
                    >&#9650;</button>
                    <button
                      onClick={(e) => { e.stopPropagation(); moveRule(rule.id, 'down'); }}
                      disabled={idx === rules.length - 1}
                      style={{
                        background: 'transparent', border: 'none', color: idx === rules.length - 1 ? '#3a3a3a' : '#aaaaaa',
                        cursor: idx === rules.length - 1 ? 'default' : 'pointer', fontSize: 10, padding: '0 2px', lineHeight: 1,
                      }}
                      title="Move down"
                    >&#9660;</button>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: '#e0e0e0' }}>
                        {rule.name}
                        {rule.editable === false && (
                          <span title={READ_ONLY_TIP} style={{ marginLeft: 6, fontSize: 11 }}>🔒</span>
                        )}
                      </div>
                      <span style={{
                        fontSize: 11, padding: '2px 6px', borderRadius: 3, flexShrink: 0,
                        background: (EVENT_BADGE[rule.eventType] ?? EVENT_BADGE.once).bg,
                        color: (EVENT_BADGE[rule.eventType] ?? EVENT_BADGE.once).color,
                      }}>
                        {EVENT_LABEL[rule.eventType] ?? rule.eventType}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: '#aaaaaa', marginTop: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span>{rule.conditions.length} condition{rule.conditions.length !== 1 ? 's' : ''} → {rule.actions.length} action{rule.actions.length !== 1 ? 's' : ''}</span>
                      {/* DM Fire toggle — turns this rule into a button on the Live → Triggers panel */}
                      {(() => {
                        const hint = dmHints[String(rule.id)];
                        const on = !!hint?.dmFire;
                        return (
                          <button
                            onClick={(e) => { e.stopPropagation(); toggleDmFire(rule.id); }}
                            title={on
                              ? `DM-fireable via flag ${hint.flagIndex}. Add 'USER_FLAG ${hint.flagIndex} = 1' to this rule's conditions (OR-joined) to wire the loop.`
                              : "Tag as DM-fireable — surfaces a FIRE button on the Live → Triggers panel."}
                            style={{
                              background: on ? 'rgba(255,210,74,0.12)' : 'transparent',
                              border: `1px solid ${on ? '#ffd24a' : '#3a3a3a'}`,
                              color: on ? '#ffd24a' : '#888',
                              padding: '2px 7px', fontSize: 10, fontWeight: 700,
                              letterSpacing: 0.5, borderRadius: 3, cursor: 'pointer',
                            }}>
                            🎬 DM{on && hint ? ` · ${hint.flagIndex}` : ''}
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              ))}
              {rules.length === 0 && (
                <div style={{ color: '#4a4a4a', fontSize: 13, padding: 12, textAlign: 'center' }}>
                  No triggers found. Click + Add to create one.
                </div>
              )}
            </div>
          </div>

          {/* ── Center: Rule Editor ──────────────────────── */}
          <div style={{ flex: 1, overflow: 'auto' }}>
            {selectedRule ? (
              <RuleEditor
                rule={selectedRule}
                audioFiles={audioFiles}
                sessionId={sessionId!}
                onUpdate={(updates) => updateRule(selectedRule.id, updates)}
                onDelete={() => deleteRule(selectedRule.id)}
                onDuplicate={() => duplicateRule(selectedRule.id)}
              />
            ) : (
              <div style={{ color: '#4a4a4a', fontSize: 15, padding: 40, textAlign: 'center' }}>
                Select a trigger to edit, or click + Add to create one.
              </div>
            )}
          </div>

          {/* ── Right: Flags + Audio ─────────────────────── */}
          <div style={{ width: 280, minWidth: 280, display: 'flex', flexDirection: 'column', gap: 12, overflow: 'auto' }}>
            <ScriptsLibrary onAddScript={(name, lua, bundledFile) => {
              // Create a new trigger rule. When the script entry has a
              // bundledFile, use DO_SCRIPT_FILE — the backend auto-embeds
              // the file into the .miz on download. Otherwise fall back
              // to DO_SCRIPT with the inline Lua text.
              addRule();
              const newRules = useTriggerStore.getState().rules;
              const newest = newRules[newRules.length - 1];
              if (newest) {
                const action = bundledFile
                  ? { type: 'DO_SCRIPT_FILE' as const, params: { file: bundledFile } }
                  : { type: 'DO_SCRIPT' as const, params: { lua } };
                updateRule(newest.id, {
                  name: `Script: ${name}`,
                  eventType: 'onMissionStart',
                  enabled: true,
                  conditions: [],
                  actions: [action],
                });
                selectRule(newest.id);
              }
            }} />
            <FlagPanel flags={flags} />
            <AudioManager sessionId={sessionId!} audioFiles={audioFiles} onAdd={addAudioFile} onRemove={removeAudioFile} />
          </div>
        </div>
      )}

      {/* ── Builder Mode ─────────────────────────────── */}
      {viewMode === 'builder' && (
        <TriggerBuilder
          onAddRules={(newRules) => {
            let lastId = 0;
            for (const r of newRules) {
              // addRule creates a new rule and selects it
              addRule();
              const { rules: latest } = useTriggerStore.getState();
              const newest = latest[latest.length - 1];
              if (newest) {
                updateRule(newest.id, {
                  name: r.name,
                  eventType: r.eventType,
                  enabled: r.enabled,
                  oneTime: r.oneTime,
                  conditions: r.conditions,
                  actions: r.actions,
                });
                lastId = newest.id;
              }
            }
            if (lastId) selectRule(lastId);
            setViewMode('editor');
          }}
        />
      )}

      {/* ── F10 Menu Builder Mode (v0.9.33) ──────────────── */}
      {viewMode === 'f10menu' && (
        <F10MenuBuilder
          onAdded={() => {
            // After "Generate Trigger" the new rule is in the
            // store; flip to overview so the user sees it appear
            // in the list and can hit Save Triggers next.
            setViewMode('overview');
            // Briefly flash a status message so the user notices
            // the next step. Without this, in v0.9.33 testing the
            // user generated the rule, downloaded directly, and
            // got no triggers in the .miz because Save was never
            // hit. v0.9.34 makes the next step explicit.
            setStatusMsg('Trigger added — click Save Triggers, then Download.');
            setTimeout(() => setStatusMsg(null), 4000);
          }}
        />
      )}
    </div>
  );
}


// ── Trigger Overview ─────────────────────────────────────────────────────

const EVENT_BADGE: Record<string, { bg: string; color: string }> = {
  once:           { bg: '#3a3a3a', color: '#aaaaaa' },
  continuous:     { bg: '#1a3a2a', color: '#60c080' },
  switched:       { bg: '#1a2a3a', color: '#6ab4f0' },
  onMissionStart: { bg: '#3a2a1a', color: '#e0a040' },
};

const EVENT_LABEL: Record<string, string> = {
  once: 'Once', continuous: 'Continuous', switched: 'Switched', onMissionStart: 'Mission Start',
};

const READ_ONLY_TIP = 'Read-only contents — see the note in the editor.';

function TriggerOverview({ rules, flags, onEditRule }: {
  rules: TriggerRule[];
  flags: { flagId: string; setBy: string[]; readBy: string[] }[];
  onEditRule: (id: number) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'once' | 'continuous' | 'switched' | 'onMissionStart' | 'disabled'>('all');
  const [search, setSearch] = useState('');

  const filtered = rules.filter((r) => {
    if (filter === 'disabled') return !r.enabled;
    if (filter !== 'all' && r.eventType !== filter) return false;
    if (search) {
      const q = search.toLowerCase();
      return r.name.toLowerCase().includes(q) ||
        r.conditions.some((c) => conditionSummary(c).toLowerCase().includes(q)) ||
        r.actions.some((a) => actionSummary(a).toLowerCase().includes(q));
    }
    return true;
  });

  // Stats
  const onceCount = rules.filter((r) => r.eventType === 'once').length;
  const contCount = rules.filter((r) => r.eventType === 'continuous').length;
  const startCount = rules.filter((r) => r.eventType === 'onMissionStart').length;
  const switchedCount = rules.filter((r) => r.eventType === 'switched').length;
  const disabledCount = rules.filter((r) => !r.enabled).length;

  return (
    <div style={{ flex: 1, overflow: 'auto' }}>
      {/* Stats bar */}
      <div style={{
        display: 'flex', gap: 16, marginBottom: 12, padding: '10px 14px',
        background: '#1a1a1a', borderRadius: 6, border: '1px solid #3a3a3a', flexWrap: 'wrap',
      }}>
        <OverviewStat label="Total" value={rules.length} color="#e0e0e0" />
        <OverviewStat label="Once" value={onceCount} color="#aaaaaa" />
        <OverviewStat label="Continuous" value={contCount} color="#60c080" />
        {switchedCount > 0 && <OverviewStat label="Switched" value={switchedCount} color="#6ab4f0" />}
        <OverviewStat label="Mission Start" value={startCount} color="#e0a040" />
        {disabledCount > 0 && <OverviewStat label="Disabled" value={disabledCount} color="#e06060" />}
        <OverviewStat label="Flags" value={flags.length} color="#e0a040" />
      </div>

      {/* Filter + Search */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        {(['all', 'once', 'continuous', 'switched', 'onMissionStart', 'disabled'] as const).map((f) => {
          const labels: Record<string, string> = { all: 'All', ...EVENT_LABEL, disabled: 'Disabled' };
          return (
            <button
              key={f}
              onClick={() => setFilter(f)}
              style={{
                background: filter === f ? '#3a3a3a' : 'transparent',
                border: `1px solid ${filter === f ? '#4a8fd4' : '#3a3a3a'}`,
                borderRadius: 12, color: filter === f ? '#e0e0e0' : '#aaaaaa',
                cursor: 'pointer', fontSize: 12, padding: '4px 12px',
                fontWeight: filter === f ? 600 : 400,
              }}
            >
              {labels[f]}
            </button>
          );
        })}
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search triggers..."
          style={{ ...input, width: 200, fontSize: 12, padding: '4px 10px', marginLeft: 'auto' }}
        />
      </div>

      {/* Trigger table */}
      {filtered.length === 0 ? (
        <div style={{ color: '#4a4a4a', fontSize: 14, padding: 20, textAlign: 'center' }}>
          {rules.length === 0 ? 'No triggers in this mission.' : 'No triggers match your filter.'}
        </div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e0e0e0' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid #3a3a3a', background: '#1a1a1a' }}>
              <th style={{ ...overviewTh, width: 40 }}>#</th>
              <th style={overviewTh}>Name</th>
              <th style={{ ...overviewTh, width: 110 }}>Type</th>
              <th style={{ ...overviewTh, width: 50 }}>On</th>
              <th style={overviewTh}>Conditions</th>
              <th style={overviewTh}>Actions</th>
              <th style={{ ...overviewTh, width: 50 }}></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((rule, idx) => {
              const badge = EVENT_BADGE[rule.eventType] || EVENT_BADGE.once;
              return (
                <tr
                  key={rule.id}
                  style={{
                    borderBottom: '1px solid #0f1a24',
                    opacity: rule.enabled ? 1 : 0.5,
                    background: idx % 2 === 0 ? 'transparent' : '#0a1218',
                  }}
                >
                  <td style={{ ...overviewTd, fontFamily: "'B612 Mono', monospace", color: '#aaaaaa', textAlign: 'center' }}>
                    {rule.id}
                  </td>
                  <td style={{ ...overviewTd, fontWeight: 600 }}>
                    {rule.name}
                    {rule.editable === false && (
                      <span title={READ_ONLY_TIP} style={{ marginLeft: 6, fontSize: 11 }}>🔒</span>
                    )}
                  </td>
                  <td style={overviewTd}>
                    <span style={{
                      fontSize: 11, padding: '2px 8px', borderRadius: 3,
                      background: badge.bg, color: badge.color, fontWeight: 500,
                    }}>
                      {EVENT_LABEL[rule.eventType] ?? rule.eventType}
                    </span>
                  </td>
                  <td style={{ ...overviewTd, textAlign: 'center' }}>
                    <span style={{ color: rule.enabled ? '#60c080' : '#e06060', fontWeight: 600, fontSize: 12 }}>
                      {rule.enabled ? '✓' : '✕'}
                    </span>
                  </td>
                  <td style={overviewTd}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {rule.conditions.length === 0 ? (
                        <span style={{ color: '#4a4a4a', fontSize: 12, fontStyle: 'italic' }}>always</span>
                      ) : (
                        rule.conditions.map((c, ci) => (
                          <span key={ci} style={{ fontSize: 12, color: '#cccccc', lineHeight: 1.4 }}>
                            {conditionSummary(c)}
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                  <td style={overviewTd}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {rule.actions.length === 0 ? (
                        <span style={{ color: '#4a4a4a', fontSize: 12, fontStyle: 'italic' }}>none</span>
                      ) : (
                        rule.actions.map((a, ai) => (
                          <span key={ai} style={{ fontSize: 12, color: '#6ab4f0', lineHeight: 1.4 }}>
                            {actionSummary(a)}
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                  <td style={{ ...overviewTd, textAlign: 'center' }}>
                    <button
                      onClick={() => onEditRule(rule.id)}
                      style={{
                        background: 'transparent', border: '1px solid #3a3a3a', borderRadius: 4,
                        color: '#4a8fd4', cursor: 'pointer', fontSize: 11, padding: '3px 8px',
                      }}
                      title="Edit this trigger"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function OverviewStat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div>
      <div style={{ color: '#aaaaaa', fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}>{label}</div>
      <div style={{ color, fontSize: 18, fontWeight: 700, fontFamily: "'B612 Mono', monospace" }}>{value}</div>
    </div>
  );
}

const overviewTh: React.CSSProperties = {
  padding: '8px 10px', textAlign: 'left', fontWeight: 600, fontSize: 12,
  color: '#aaaaaa', whiteSpace: 'nowrap',
};
const overviewTd: React.CSSProperties = {
  padding: '8px 10px', verticalAlign: 'top',
};


function TriggerBuilder({ onAddRules }: {
  onAddRules: (rules: ParsedTrigger[]) => void;
}) {
  const [inputText, setInputText] = useState('');
  const [preview, setPreview] = useState<ParsedTrigger[]>([]);
  const [plan, setPlan] = useState<ScenarioPlan | null>(null);
  const [hasError, setHasError] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(new Set());

  // Mission data for validation
  const groups = useMissionStore((s) => s.groups);
  const triggerZones = useMissionStore((s) => s.triggerZones);
  const groupNames = new Set(groups.map((g) => g.groupName));
  const zoneNames = new Set(triggerZones.map((z) => z.name));

  const handleInputChange = useCallback((val: string) => {
    setInputText(val);
    if (!val.trim()) { setPreview([]); setPlan(null); setHasError(false); setExpandedSteps(new Set()); return; }
    const parsed = parseScenario(val);
    setPreview(parsed);
    setHasError(parsed.some((p) => p.name.startsWith('[Unparsed]')));
    const newPlan = buildPlan(parsed, groupNames, zoneNames);
    setPlan(newPlan);
    // Auto-expand all steps
    setExpandedSteps(new Set(newPlan.steps.map((_, i) => i)));
  }, [groupNames, zoneNames]);

  // Edit a trigger's field in preview — also rebuild plan
  const updateTrigger = useCallback((trigIdx: number, updates: Partial<ParsedTrigger>) => {
    setPreview((prev) => {
      const next = prev.map((t, i) => i === trigIdx ? { ...t, ...updates } : t);
      setPlan(buildPlan(next, groupNames, zoneNames));
      return next;
    });
  }, [groupNames, zoneNames]);

  // Edit a condition param
  const updateCondParam = useCallback((trigIdx: number, condIdx: number, key: string, value: unknown) => {
    setPreview((prev) => {
      const next = prev.map((t, ti) => {
        if (ti !== trigIdx) return t;
        const conditions = t.conditions.map((c, ci) => {
          if (ci !== condIdx) return c;
          return { ...c, params: { ...c.params, [key]: value } };
        });
        return { ...t, conditions };
      });
      setPlan(buildPlan(next, groupNames, zoneNames));
      return next;
    });
  }, [groupNames, zoneNames]);

  // Edit an action param
  const updateActionParam = useCallback((trigIdx: number, actIdx: number, key: string, value: unknown) => {
    setPreview((prev) => {
      const next = prev.map((t, ti) => {
        if (ti !== trigIdx) return t;
        const actions = t.actions.map((a, ai) => {
          if (ai !== actIdx) return a;
          return { ...a, params: { ...a.params, [key]: value } };
        });
        return { ...t, actions };
      });
      setPlan(buildPlan(next, groupNames, zoneNames));
      return next;
    });
  }, [groupNames, zoneNames]);

  const toggleStep = (idx: number) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx); else next.add(idx);
      return next;
    });
  };

  const previewInputStyle: React.CSSProperties = {
    background: '#1a1a1a', border: '1px solid #3a3a3a', borderRadius: 3,
    color: '#e0e0e0', fontSize: 12, padding: '3px 6px', fontFamily: "'B612 Mono', monospace",
    boxSizing: 'border-box' as const,
  };

  return (
    <div style={{ flex: 1, display: 'flex', gap: 16, minHeight: 0 }}>
      {/* Left: Input */}
      <div style={{ width: 360, minWidth: 320, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{
          padding: '12px 16px', background: '#1a1a1a', borderRadius: 6,
          border: '1px solid #3a3a3a',
        }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#e0e0e0', marginBottom: 4 }}>
            Trigger Builder
          </div>
          <div style={{ fontSize: 12, color: '#aaaaaa', lineHeight: 1.5 }}>
            Describe your scenario in plain language. Use quotes for group/zone names.
            Chain steps with newlines or semicolons.
          </div>
        </div>

        <textarea
          value={inputText}
          onChange={(e) => handleInputChange(e.target.value)}
          placeholder={'e.g. After 5 minutes, activate group "SA-6 Battery"\nWhen player enters zone "AO", send message "Warning"'}
          style={{
            background: '#1a1a1a', border: '1px solid #3a3a3a', borderRadius: 6,
            color: '#e0e0e0', fontSize: 14, padding: '14px 16px', width: '100%',
            boxSizing: 'border-box' as const,
            fontFamily: 'inherit', resize: 'vertical', minHeight: 120,
            lineHeight: 1.6, flex: 1,
          }}
        />

        {/* Examples */}
        <div style={{
          padding: '10px 14px', background: '#1a1a1a', borderRadius: 6,
          border: '1px solid #3a3a3a',
        }}>
          <div style={{ fontSize: 11, color: '#aaaaaa', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>
            Examples — click to try
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {BUILDER_EXAMPLES.map((ex, i) => (
              <button
                key={i}
                onClick={() => handleInputChange(ex)}
                style={{
                  background: 'transparent', border: '1px solid #222222',
                  borderRadius: 4, color: '#aaaaaa', fontSize: 12,
                  padding: '5px 10px', cursor: 'pointer', textAlign: 'left',
                  lineHeight: 1.4,
                }}
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Implementation Plan */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        {/* Header with complexity meter + Add button */}
        <div style={{
          padding: '12px 16px', background: '#1a1a1a', borderRadius: 6,
          border: '1px solid #3a3a3a',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#e0e0e0' }}>
                Implementation Plan
              </div>
              <div style={{ fontSize: 11, color: '#aaaaaa' }}>
                {!plan
                  ? 'Type a scenario to see the full plan'
                  : `${plan.steps.length} step${plan.steps.length !== 1 ? 's' : ''} · ${preview.length} trigger${preview.length !== 1 ? 's' : ''}`}
              </div>
            </div>
            {/* Complexity meter */}
            {plan && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ display: 'flex', gap: 2 }}>
                  {[1, 2, 3, 4, 5].map((lvl) => (
                    <div
                      key={lvl}
                      style={{
                        width: 6, height: 16 + lvl * 3, borderRadius: 2,
                        background: lvl <= plan.complexity ? plan.complexityColor : '#3a3a3a',
                        transition: 'background 0.2s',
                      }}
                    />
                  ))}
                </div>
                <span style={{ fontSize: 11, fontWeight: 600, color: plan.complexityColor }}>
                  {plan.complexityLabel}
                </span>
              </div>
            )}
          </div>
          {preview.length > 0 && !hasError && (
            <button
              onClick={() => onAddRules(preview)}
              style={{
                ...btnSuccess,
                padding: '7px 18px', fontSize: 13, fontWeight: 600,
              }}
            >
              Add {preview.length} Trigger{preview.length !== 1 ? 's' : ''}
            </button>
          )}
        </div>

        {/* Timeline steps */}
        <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 0 }}>
          {!plan && (
            <div style={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#3a3a3a', fontSize: 14,
            }}>
              Implementation plan will appear here
            </div>
          )}
          {plan && plan.steps.map((step, si) => {
            const stepMeta = STEP_ICONS[step.type];
            const isExpanded = expandedSteps.has(si);
            const isLast = si === plan.steps.length - 1;
            const isTriggerStep = step.type === 'create_trigger' && step.trigger;

            // Find the trigger index for this step (for editing)
            let trigIdx = -1;
            if (isTriggerStep && step.trigger) {
              trigIdx = preview.indexOf(step.trigger);
            }

            return (
              <div key={si} style={{ display: 'flex', gap: 0 }}>
                {/* Timeline spine */}
                <div style={{
                  width: 32, display: 'flex', flexDirection: 'column', alignItems: 'center',
                  flexShrink: 0,
                }}>
                  <div style={{
                    width: 24, height: 24, borderRadius: '50%',
                    background: step.warnings.length > 0 ? '#1a1a0e' : '#1a1a1a',
                    border: `2px solid ${step.warnings.length > 0 ? '#d29922' : stepMeta.color}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 12, flexShrink: 0,
                  }}>
                    {stepMeta.icon}
                  </div>
                  {!isLast && (
                    <div style={{
                      width: 2, flex: 1, minHeight: 8,
                      background: `linear-gradient(${stepMeta.color}40, ${STEP_ICONS[plan.steps[si + 1]?.type]?.color || '#3a3a3a'}40)`,
                    }} />
                  )}
                </div>

                {/* Step content */}
                <div style={{
                  flex: 1, minWidth: 0, paddingBottom: isLast ? 0 : 4,
                  marginLeft: 8,
                }}>
                  {/* Step header — clickable */}
                  <div
                    onClick={() => toggleStep(si)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      cursor: 'pointer', padding: '4px 0',
                      userSelect: 'none',
                    }}
                  >
                    <span style={{
                      fontSize: 9, color: '#555555', fontWeight: 600,
                      textTransform: 'uppercase', letterSpacing: 1, minWidth: 90,
                    }}>
                      {STEP_LABELS[step.type]}
                    </span>
                    <span style={{
                      fontSize: 13, color: '#e0e0e0', fontWeight: 500,
                      flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>
                      {step.label}
                    </span>
                    {step.warnings.length > 0 && (
                      <span style={{ fontSize: 10, color: '#d29922' }} title={step.warnings.join('\n')}>
                        {'\u26A0'} {step.warnings.length}
                      </span>
                    )}
                    <span style={{ fontSize: 10, color: '#4a4a4a', transition: 'transform 0.15s', transform: isExpanded ? 'rotate(90deg)' : 'rotate(0)' }}>
                      {'\u25B6'}
                    </span>
                  </div>

                  {/* Expanded details */}
                  {isExpanded && (
                    <div style={{
                      background: '#0a1218', borderRadius: 6, padding: '10px 12px',
                      border: '1px solid #222222', marginTop: 4, marginBottom: 8,
                    }}>
                      {/* Details key-value pairs */}
                      {!isTriggerStep && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {Object.entries(step.details).map(([k, v]) => (
                            <div key={k} style={{ display: 'flex', gap: 8, fontSize: 12 }}>
                              <span style={{ color: '#555555', fontWeight: 600, minWidth: 80, textTransform: 'uppercase', fontSize: 10, paddingTop: 2 }}>{k}</span>
                              <span style={{ color: v.includes('Needs') || v.includes('not exist') ? '#d29922' : v.includes('Already') ? '#60c080' : '#cccccc' }}>
                                {v}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* For trigger steps: show full editable conditions & actions */}
                      {isTriggerStep && step.trigger && trigIdx >= 0 && (() => {
                        const trigger = step.trigger!;
                        const badge = EVENT_BADGE[trigger.eventType] || EVENT_BADGE.once;
                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {/* Trigger name + type */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 6, borderBottom: '1px solid #222222' }}>
                              <input
                                value={trigger.name}
                                onChange={(e) => updateTrigger(trigIdx, { name: e.target.value })}
                                style={{
                                  ...previewInputStyle,
                                  fontWeight: 600, fontSize: 13, fontFamily: 'inherit',
                                  color: trigger.name.startsWith('[Unparsed]') ? '#e06060' : '#e0e0e0',
                                  background: 'transparent', border: '1px solid transparent',
                                  padding: '2px 6px', flex: 1,
                                }}
                                onFocus={(e) => { e.currentTarget.style.borderColor = '#4a4a4a'; }}
                                onBlur={(e) => { e.currentTarget.style.borderColor = 'transparent'; }}
                              />
                              <select
                                value={trigger.eventType}
                                onChange={(e) => updateTrigger(trigIdx, { eventType: e.target.value as ParsedTrigger['eventType'] })}
                                style={{
                                  background: badge.bg, border: `1px solid ${badge.color}30`,
                                  borderRadius: 3, color: badge.color, fontSize: 11,
                                  padding: '2px 6px', cursor: 'pointer', fontWeight: 500,
                                }}
                              >
                                <option value="once">once</option>
                                <option value="continuous">continuous</option>
                                <option value="onMissionStart">onMissionStart</option>
                              </select>
                              <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 11, color: '#aaaaaa', cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={trigger.enabled}
                                  onChange={(e) => updateTrigger(trigIdx, { enabled: e.target.checked })}
                                  style={{ accentColor: '#60c080' }}
                                />
                                On
                              </label>
                            </div>

                            {trigger.name.startsWith('[Unparsed]') && (
                              <div style={{ fontSize: 12, color: '#e06060', fontStyle: 'italic' }}>
                                Could not parse this line. Try rephrasing or check the examples.
                              </div>
                            )}

                            {/* Conditions */}
                            {trigger.conditions.length > 0 && (
                              <div>
                                <div style={{ fontSize: 10, fontWeight: 600, color: '#aaaaaa', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
                                  Conditions ({trigger.conditions.length})
                                </div>
                                {trigger.conditions.map((c, ci) => {
                                  const params = getParamEntries(c.params);
                                  return (
                                    <div key={ci} style={{
                                      background: '#1a1a1a', borderRadius: 4, padding: '6px 8px',
                                      marginBottom: ci < trigger.conditions.length - 1 ? 4 : 0,
                                      border: '1px solid #222222',
                                    }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: params.length > 0 ? 4 : 0 }}>
                                        <span style={{ fontSize: 12, color: '#cccccc', fontWeight: 600 }}>
                                          {conditionSummary(c)}
                                        </span>
                                        <span style={{ fontSize: 10, color: '#4a4a4a', fontFamily: "'B612 Mono', monospace" }}>
                                          {c.type}
                                        </span>
                                      </div>
                                      {params.length > 0 && (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                          {params.map(([k, v]) => (
                                            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                              <span style={{ fontSize: 10, color: '#555555', fontWeight: 600, textTransform: 'uppercase' }}>{k}</span>
                                              <input
                                                value={v}
                                                onChange={(e) => {
                                                  const raw = e.target.value;
                                                  const asNum = Number(raw);
                                                  updateCondParam(trigIdx, ci, k, !isNaN(asNum) && raw.trim() !== '' && k !== 'group' && k !== 'zone' && k !== 'unit' && k !== 'coalition' && k !== 'flag' && k !== 'flag2' ? asNum : raw);
                                                }}
                                                style={{ ...previewInputStyle, width: Math.max(50, v.length * 8 + 20) }}
                                              />
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Actions */}
                            {trigger.actions.length > 0 && (
                              <div>
                                <div style={{ fontSize: 10, fontWeight: 600, color: '#aaaaaa', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
                                  Actions ({trigger.actions.length})
                                </div>
                                {trigger.actions.map((a, ai) => {
                                  const params = getParamEntries(a.params);
                                  return (
                                    <div key={ai} style={{
                                      background: '#1a1a1a', borderRadius: 4, padding: '6px 8px',
                                      marginBottom: ai < trigger.actions.length - 1 ? 4 : 0,
                                      border: '1px solid #222222',
                                    }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: params.length > 0 ? 4 : 0 }}>
                                        <span style={{ fontSize: 12, color: '#6ab4f0', fontWeight: 600 }}>
                                          {actionSummary(a)}
                                        </span>
                                        <span style={{ fontSize: 10, color: '#4a4a4a', fontFamily: "'B612 Mono', monospace" }}>
                                          {a.type}
                                        </span>
                                      </div>
                                      {params.length > 0 && (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                          {params.map(([k, v]) => (
                                            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                              <span style={{ fontSize: 10, color: '#555555', fontWeight: 600, textTransform: 'uppercase' }}>{k}</span>
                                              {k === 'text' || k === 'lua' ? (
                                                <textarea
                                                  value={v}
                                                  onChange={(e) => updateActionParam(trigIdx, ai, k, e.target.value)}
                                                  rows={k === 'lua' ? 3 : 2}
                                                  style={{ ...previewInputStyle, width: '100%', resize: 'vertical', minHeight: 28 }}
                                                />
                                              ) : (
                                                <input
                                                  value={v}
                                                  onChange={(e) => {
                                                    const raw = e.target.value;
                                                    const asNum = Number(raw);
                                                    updateActionParam(trigIdx, ai, k, !isNaN(asNum) && raw.trim() !== '' && k !== 'group' && k !== 'file' && k !== 'coalition' && k !== 'flag' ? asNum : raw);
                                                  }}
                                                  style={{ ...previewInputStyle, width: Math.max(50, v.length * 8 + 20) }}
                                                />
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {trigger.conditions.length === 0 && trigger.actions.length === 0 && !trigger.name.startsWith('[Unparsed]') && (
                              <div style={{ fontSize: 12, color: '#4a4a4a', fontStyle: 'italic' }}>
                                No conditions or actions — will run on mission start
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Warnings */}
                      {step.warnings.length > 0 && (
                        <div style={{ marginTop: isTriggerStep ? 8 : 6, paddingTop: 6, borderTop: '1px solid #222222' }}>
                          {step.warnings.map((w, wi) => (
                            <div key={wi} style={{
                              fontSize: 11, color: '#d29922', display: 'flex', alignItems: 'flex-start', gap: 6,
                              marginBottom: wi < step.warnings.length - 1 ? 3 : 0, lineHeight: 1.4,
                            }}>
                              <span style={{ flexShrink: 0 }}>{'\u26A0'}</span>
                              <span>{w}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}


// ── Rule Editor ───────────────────────────────────────────────────────────

function RuleEditor({
  rule, audioFiles, sessionId, onUpdate, onDelete, onDuplicate,
}: {
  rule: TriggerRule;
  audioFiles: AudioFile[];
  sessionId: string;
  onUpdate: (updates: Partial<TriggerRule>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
}) {
  const locked = rule.editable === false;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {locked && (
        <div style={{
          background: 'rgba(106,180,240,0.08)', border: '1px solid #2a5a8a', borderRadius: 6,
          padding: '8px 12px', color: '#9cd0ff', fontSize: 13,
        }}>
          🔒 {rule.readOnlyReason || 'This rule is read-only here.'}
        </div>
      )}
      {/* Header */}
      <div style={{ ...card, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={label}>Name</div>
          <input
            style={input}
            value={rule.name}
            onChange={(e) => onUpdate({ name: e.target.value })}
          />
        </div>
        <div style={{ width: 140 }}>
          <div style={label}>Type</div>
          <select
            style={select}
            value={rule.eventType}
            disabled={locked}
            onChange={(e) => onUpdate({ eventType: e.target.value as TriggerRule['eventType'] })}
            title="Switched = fires each time the conditions go from false to true"
          >
            <option value="once">Once</option>
            <option value="continuous">Continuous</option>
            <option value="switched">Switched</option>
            <option value="onMissionStart">On Mission Start</option>
          </select>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 18 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, color: '#cccccc', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={rule.enabled}
              onChange={(e) => onUpdate({ enabled: e.target.checked })}
            />
            Enabled
          </label>
        </div>
        <div style={{ display: 'flex', gap: 6, paddingTop: 18 }}>
          <button style={btn} onClick={onDuplicate}>Duplicate</button>
          <button style={btnDanger} onClick={onDelete}>Delete</button>
        </div>
      </div>

      {/* Conditions + actions — locked for read-only rules (a disabled
          fieldset disables every control inside it). */}
      <fieldset disabled={locked} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0, opacity: locked ? 0.75 : 1 }}>
      {/* Conditions */}
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={label}>Conditions (ALL must be true)</div>
          <button style={btn} onClick={() => {
            onUpdate({ conditions: [...rule.conditions, { type: 'FLAG_IS_TRUE', params: { flag: '1' } }] });
          }}>+ Add</button>
        </div>
        {rule.conditions.length === 0 && (
          <div style={{ color: '#4a4a4a', fontSize: 13, padding: 8 }}>No conditions — trigger will always fire.</div>
        )}
        {rule.conditions.map((cond, i) => (
          <ConditionRow
            key={i}
            condition={cond}
            onChange={(updated) => {
              const newConds = [...rule.conditions];
              newConds[i] = updated;
              onUpdate({ conditions: newConds });
            }}
            onDelete={() => {
              onUpdate({ conditions: rule.conditions.filter((_, j) => j !== i) });
            }}
          />
        ))}
      </div>

      {/* Actions */}
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={label}>Actions</div>
          <button style={btn} onClick={() => {
            onUpdate({ actions: [...rule.actions, { type: 'SET_FLAG', params: { flag: '1', value: true } }] });
          }}>+ Add</button>
        </div>
        {rule.actions.length === 0 && (
          <div style={{ color: '#4a4a4a', fontSize: 13, padding: 8 }}>No actions defined.</div>
        )}
        {rule.actions.map((act, i) => (
          <ActionRow
            key={i}
            action={act}
            audioFiles={audioFiles}
            sessionId={sessionId}
            onChange={(updated) => {
              const newActs = [...rule.actions];
              newActs[i] = updated;
              onUpdate({ actions: newActs });
            }}
            onDelete={() => {
              onUpdate({ actions: rule.actions.filter((_, j) => j !== i) });
            }}
          />
        ))}
      </div>
      </fieldset>
    </div>
  );
}

// ── Items the editor has no form for (carrier lights, AI task, radio menu
// items, raw DCS actions…): show their fields read-only so the row never
// pretends to be something else.

const COND_EDITORS = new Set(CONDITION_TYPES.map((t) => t.value));
// SOUND_TO_COUNTRY shares the sound form below even though it isn't offered
// as a new-action choice.
const ACT_EDITORS = new Set([...ACTION_TYPES.map((t) => t.value), 'SOUND_TO_COUNTRY']);

function itemTypeLabel(item: TriggerCondition | TriggerAction): string {
  if (item.type === 'DCS_RAW') return `DCS: ${String(item.raw?.predicate ?? '?')}`;
  return item.type.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function typeOptions(list: { value: string; label: string }[], item: TriggerCondition | TriggerAction) {
  const known = list.some((t) => t.value === item.type);
  return [...(known ? [] : [{ value: item.type, label: itemTypeLabel(item) }]), ...list];
}

function fmtParam(v: unknown): string {
  if (Array.isArray(v)) return v.join(', ');
  if (v && typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function ParamReadout({ params }: { params: Record<string, unknown> }) {
  const entries = Object.entries(params);
  if (entries.length === 0) return null;
  return (
    <span
      title="Edit these fields in the DCS Mission Editor"
      style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 12, color: '#aaaaaa' }}
    >
      {entries.map(([k, v]) => (
        <span key={k} style={{ background: '#222222', border: '1px solid #3a3a3a', borderRadius: 3, padding: '2px 6px' }}>
          {k}: <span style={{ color: '#e0e0e0' }}>{fmtParam(v)}</span>
        </span>
      ))}
    </span>
  );
}


// ── Condition Row ───────────────���─────────────────────────────────────────

function ConditionRow({
  condition, onChange, onDelete,
}: {
  condition: TriggerCondition;
  onChange: (c: TriggerCondition) => void;
  onDelete: () => void;
}) {
  const updateParam = (key: string, value: unknown) => {
    onChange({ ...condition, params: { ...condition.params, [key]: value } });
  };

  return (
    <div style={{
      display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0',
      borderBottom: '1px solid #222222', flexWrap: 'wrap',
    }}>
      <select
        style={{ ...select, width: 180 }}
        value={condition.type}
        onChange={(e) => onChange({ type: e.target.value, params: getDefaultCondParams(e.target.value) })}
      >
        {typeOptions(CONDITION_TYPES, condition).map((ct) => (
          <option key={ct.value} value={ct.value}>{ct.label}</option>
        ))}
      </select>

      {!COND_EDITORS.has(condition.type) && <ParamReadout params={condition.params} />}

      {/* Type-specific params */}
      {(condition.type === 'TIME_MORE_THAN' || condition.type === 'TIME_LESS_THAN') && (
        <input
          style={{ ...input, width: 100 }}
          type="number"
          placeholder="Seconds"
          value={condition.params.seconds as number || ''}
          onChange={(e) => updateParam('seconds', parseInt(e.target.value) || 0)}
        />
      )}

      {(condition.type === 'FLAG_IS_TRUE' || condition.type === 'FLAG_IS_FALSE') && (
        <input
          style={{ ...input, width: 120 }}
          placeholder="Flag ID"
          value={(condition.params.flag as string) || ''}
          onChange={(e) => updateParam('flag', e.target.value)}
        />
      )}

      {(condition.type === 'FLAG_EQUALS' || condition.type === 'FLAG_LESS_THAN' || condition.type === 'FLAG_MORE_THAN') && (
        <>
          <input
            style={{ ...input, width: 100 }}
            placeholder="Flag"
            value={(condition.params.flag as string) || ''}
            onChange={(e) => updateParam('flag', e.target.value)}
          />
          <input
            style={{ ...input, width: 80 }}
            type="number"
            placeholder="Value"
            value={condition.params.value as number ?? ''}
            onChange={(e) => updateParam('value', parseInt(e.target.value) || 0)}
          />
        </>
      )}

      {condition.type === 'FLAG_EQUALS_FLAG' && (
        <>
          <input
            style={{ ...input, width: 100 }}
            placeholder="Flag 1"
            value={(condition.params.flag as string) || ''}
            onChange={(e) => updateParam('flag', e.target.value)}
          />
          <span style={{ color: '#aaaaaa', fontSize: 13 }}>=</span>
          <input
            style={{ ...input, width: 100 }}
            placeholder="Flag 2"
            value={(condition.params.flag2 as string) || ''}
            onChange={(e) => updateParam('flag2', e.target.value)}
          />
        </>
      )}

      {condition.type === 'UNIT_IN_ZONE' && (
        <>
          <input
            style={{ ...input, width: 130 }}
            placeholder="Unit ID"
            value={(condition.params.unit as string) || ''}
            onChange={(e) => updateParam('unit', e.target.value)}
          />
          <input
            style={{ ...input, width: 130 }}
            placeholder="Zone ID"
            value={(condition.params.zone as string) || ''}
            onChange={(e) => updateParam('zone', e.target.value)}
          />
        </>
      )}

      {condition.type === 'UNIT_ALIVE' && (
        <input
          style={{ ...input, width: 180 }}
          placeholder="Unit ID"
          value={(condition.params.unit as string) || ''}
          onChange={(e) => updateParam('unit', e.target.value)}
        />
      )}

      {(condition.type === 'GROUP_ALIVE' || condition.type === 'GROUP_DEAD') && (
        <input
          style={{ ...input, width: 180 }}
          placeholder="Group ID"
          value={(condition.params.group as string) || ''}
          onChange={(e) => updateParam('group', e.target.value)}
        />
      )}

      {condition.type === 'COALITION_IN_ZONE' && (
        <>
          <select
            style={{ ...select, width: 100 }}
            value={(condition.params.coalition as string) || 'blue'}
            onChange={(e) => updateParam('coalition', e.target.value)}
          >
            <option value="blue">Blue</option>
            <option value="red">Red</option>
          </select>
          <input
            style={{ ...input, width: 130 }}
            placeholder="Zone ID"
            value={(condition.params.zone as string) || ''}
            onChange={(e) => updateParam('zone', e.target.value)}
          />
        </>
      )}

      {condition.type === 'PART_OF_GROUP_IN_ZONE' && (
        <>
          <input
            style={{ ...input, width: 130 }}
            placeholder="Group ID"
            value={(condition.params.group as string) || ''}
            onChange={(e) => updateParam('group', e.target.value)}
          />
          <input
            style={{ ...input, width: 130 }}
            placeholder="Zone ID"
            value={(condition.params.zone as string) || ''}
            onChange={(e) => updateParam('zone', e.target.value)}
          />
        </>
      )}

      {condition.type === 'RANDOM_LESS_THAN' && (
        <input
          style={{ ...input, width: 80 }}
          type="number"
          placeholder="%"
          value={condition.params.percent as number ?? ''}
          onChange={(e) => updateParam('percent', parseInt(e.target.value) || 0)}
        />
      )}

      {condition.type === 'CUSTOM_LUA' && (
        <textarea
          style={{ ...input, flex: 1, minWidth: 200, minHeight: 34, fontFamily: "'B612 Mono', monospace", resize: 'vertical' }}
          placeholder="Lua expression"
          value={(condition.params.lua as string) || ''}
          onChange={(e) => updateParam('lua', e.target.value)}
        />
      )}

      <button style={{ ...btnDanger, padding: '4px 8px', fontSize: 12 }} onClick={onDelete}>✕</button>
    </div>
  );
}


// ── Action Row ────────���───────────────────────────���───────────────────────

function ActionRow({
  action, audioFiles, sessionId, onChange, onDelete,
}: {
  action: TriggerAction;
  audioFiles: AudioFile[];
  sessionId: string;
  onChange: (a: TriggerAction) => void;
  onDelete: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const updateParam = (key: string, value: unknown) => {
    onChange({ ...action, params: { ...action.params, [key]: value } });
  };

  const playPreview = (path: string) => {
    if (audioRef.current) audioRef.current.pause();
    const el = new Audio(audioStreamUrl(sessionId, path));
    audioRef.current = el;
    el.play().catch(() => {});
  };

  return (
    <div style={{
      display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0',
      borderBottom: '1px solid #222222', flexWrap: 'wrap',
    }}>
      <select
        style={{ ...select, width: 180 }}
        value={action.type}
        onChange={(e) => onChange({ type: e.target.value, params: getDefaultActParams(e.target.value) })}
      >
        {typeOptions(ACTION_TYPES, action).map((at) => (
          <option key={at.value} value={at.value}>{at.label}</option>
        ))}
      </select>

      {!ACT_EDITORS.has(action.type) && <ParamReadout params={action.params} />}

      {/* Flag actions */}
      {action.type === 'SET_FLAG' && (
        <>
          <input
            style={{ ...input, width: 100 }}
            placeholder="Flag"
            value={(action.params.flag as string) || ''}
            onChange={(e) => updateParam('flag', e.target.value)}
          />
          <select
            style={{ ...select, width: 80 }}
            value={String(action.params.value ?? 'true')}
            onChange={(e) => updateParam('value', e.target.value === 'true' ? true : e.target.value === 'false' ? false : parseInt(e.target.value))}
          >
            <option value="true">ON</option>
            <option value="false">OFF</option>
            {typeof action.params.value === 'number' && (
              <option value={String(action.params.value)}>= {String(action.params.value)}</option>
            )}
          </select>
        </>
      )}

      {action.type === 'CLEAR_FLAG' && (
        <input
          style={{ ...input, width: 100 }}
          placeholder="Flag"
          value={(action.params.flag as string) || ''}
          onChange={(e) => updateParam('flag', e.target.value)}
        />
      )}

      {(action.type === 'FLAG_INCREASE' || action.type === 'FLAG_DECREASE') && (
        <>
          <input
            style={{ ...input, width: 100 }}
            placeholder="Flag"
            value={(action.params.flag as string) || ''}
            onChange={(e) => updateParam('flag', e.target.value)}
          />
          <input
            style={{ ...input, width: 70 }}
            type="number"
            placeholder="By"
            value={action.params.value as number ?? 1}
            onChange={(e) => updateParam('value', parseInt(e.target.value) || 1)}
          />
        </>
      )}

      {/* Sound actions */}
      {(action.type === 'SOUND_TO_ALL' || action.type === 'SOUND_TO_COALITION' || action.type === 'SOUND_TO_GROUP' || action.type === 'SOUND_TO_COUNTRY') && (
        <>
          {(action.type === 'SOUND_TO_COALITION') && (
            <select
              style={{ ...select, width: 80 }}
              value={(action.params.coalition as string) || 'blue'}
              onChange={(e) => updateParam('coalition', e.target.value)}
            >
              <option value="blue">Blue</option>
              <option value="red">Red</option>
            </select>
          )}
          {action.type === 'SOUND_TO_GROUP' && (
            <input
              style={{ ...input, width: 130 }}
              placeholder="Group ID"
              value={(action.params.group as string) || ''}
              onChange={(e) => updateParam('group', e.target.value)}
            />
          )}
          {action.type === 'SOUND_TO_COUNTRY' && (
            <input
              style={{ ...input, width: 130 }}
              placeholder="Country"
              value={(action.params.country as string) || ''}
              onChange={(e) => updateParam('country', e.target.value)}
            />
          )}
          <select
            style={{ ...select, width: 200 }}
            value={(action.params.file as string) || ''}
            onChange={(e) => updateParam('file', e.target.value)}
          >
            <option value="">-- Select audio --</option>
            {typeof action.params.file === 'string' && action.params.file
              && !audioFiles.some((af) => af.path === action.params.file) && (
              <option value={action.params.file}>{action.params.file}</option>
            )}
            {audioFiles.map((af) => (
              <option key={af.path} value={af.path}>{af.filename}</option>
            ))}
          </select>
          {action.params.file && (
            <button style={{ ...btn, padding: '4px 8px', fontSize: 12 }}
              onClick={() => playPreview(action.params.file as string)}>
              ▶
            </button>
          )}
        </>
      )}

      {/* Message actions */}
      {(action.type === 'MESSAGE_TO_ALL' || action.type === 'MESSAGE_TO_COALITION') && (
        <>
          {action.type === 'MESSAGE_TO_COALITION' && (
            <select
              style={{ ...select, width: 80 }}
              value={(action.params.coalition as string) || 'blue'}
              onChange={(e) => updateParam('coalition', e.target.value)}
            >
              <option value="blue">Blue</option>
              <option value="red">Red</option>
            </select>
          )}
          <input
            style={{ ...input, flex: 1, minWidth: 180 }}
            placeholder="Message text"
            value={(action.params.text as string) || ''}
            onChange={(e) => updateParam('text', e.target.value)}
          />
          <input
            style={{ ...input, width: 60 }}
            type="number"
            placeholder="Sec"
            title="Display duration (seconds)"
            value={action.params.duration as number ?? 10}
            onChange={(e) => updateParam('duration', parseInt(e.target.value) || 10)}
          />
        </>
      )}

      {/* Group actions */}
      {(action.type === 'GROUP_ACTIVATE' || action.type === 'GROUP_DEACTIVATE' || action.type === 'AI_ON' || action.type === 'AI_OFF') && (
        <input
          style={{ ...input, width: 200 }}
          placeholder="Group ID"
          value={(action.params.group as string) || ''}
          onChange={(e) => updateParam('group', e.target.value)}
        />
      )}

      {/* Script actions */}
      {/* Textareas, not inputs: an <input> strips newlines, which would
          collapse a multi-line script (and its -- comments) onto one line. */}
      {action.type === 'DO_SCRIPT' && (
        <textarea
          style={{ ...input, flex: '1 1 100%', minHeight: 60, fontFamily: "'B612 Mono', monospace", fontSize: 12, resize: 'vertical' }}
          placeholder="Lua code"
          value={(action.params.lua as string) || ''}
          onChange={(e) => updateParam('lua', e.target.value)}
        />
      )}

      {action.type === 'DO_SCRIPT_FILE' && (
        <input
          style={{ ...input, width: 200 }}
          placeholder="Script filename"
          value={(action.params.file as string) || ''}
          onChange={(e) => updateParam('file', e.target.value)}
        />
      )}

      {action.type === 'CUSTOM_LUA' && (
        <textarea
          style={{ ...input, flex: '1 1 100%', minHeight: 60, fontFamily: "'B612 Mono', monospace", fontSize: 12, resize: 'vertical' }}
          placeholder="Lua code"
          value={(action.params.lua as string) || ''}
          onChange={(e) => updateParam('lua', e.target.value)}
        />
      )}

      <button style={{ ...btnDanger, padding: '4px 8px', fontSize: 12 }} onClick={onDelete}>✕</button>
    </div>
  );
}


// ── Flag Panel ────────────���───────────────────────────────────────────────

function FlagPanel({ flags }: { flags: { flagId: string; setBy: string[]; readBy: string[] }[] }) {
  return (
    <div style={card}>
      <div style={label}>Flags ({flags.length})</div>
      {flags.length === 0 ? (
        <div style={{ color: '#4a4a4a', fontSize: 13 }}>No flags in use.</div>
      ) : (
        <div style={{ maxHeight: 250, overflow: 'auto' }}>
          <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #3a3a3a' }}>
                <th style={{ textAlign: 'left', padding: 4, color: '#aaaaaa' }}>Flag</th>
                <th style={{ textAlign: 'left', padding: 4, color: '#aaaaaa' }}>Set By</th>
                <th style={{ textAlign: 'left', padding: 4, color: '#aaaaaa' }}>Read By</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((f) => (
                <tr key={f.flagId} style={{ borderBottom: '1px solid #1a1a1a' }}>
                  <td style={{ padding: 4, color: '#e0a040', fontWeight: 600 }}>{f.flagId}</td>
                  <td style={{ padding: 4, color: '#60c080', fontSize: 12 }}>{f.setBy.join(', ') || '—'}</td>
                  <td style={{ padding: 4, color: '#6ab4f0', fontSize: 12 }}>{f.readBy.join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}


// ── Audio Manager ─────────���───────────────────────────────────────────────

function AudioManager({
  sessionId, audioFiles, onAdd, onRemove,
}: {
  sessionId: string;
  audioFiles: AudioFile[];
  onAdd: (f: AudioFile) => void;
  onRemove: (path: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !sessionId) return;
    setUploading(true);
    setAudioError(null);
    try {
      const result = await uploadAudio(sessionId, file);
      onAdd({ filename: result.filename, path: result.path, sizeBytes: result.sizeBytes });
    } catch (err: any) {
      console.error('Audio upload failed:', err);
      setAudioError(err.message || 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleDelete = async (path: string) => {
    setAudioError(null);
    try {
      await deleteAudio(sessionId, path);
      onRemove(path);
    } catch (err: any) {
      console.error('Audio delete failed:', err);
      setAudioError(err.message || 'Delete failed');
    }
  };

  const handlePlay = (path: string) => {
    if (audioRef.current) audioRef.current.pause();
    const el = new Audio(audioStreamUrl(sessionId, path));
    audioRef.current = el;
    el.play().catch(() => {});
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  };

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div style={label}>Audio Files ({audioFiles.length})</div>
        <button style={btn} onClick={() => fileRef.current?.click()} disabled={uploading}>
          {uploading ? '...' : '+ Upload'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".wav,.ogg,.mp3"
          style={{ display: 'none' }}
          onChange={handleUpload}
        />
      </div>

      {audioError && <div style={{ color: '#e06060', fontSize: 12, marginBottom: 6 }}>{audioError}</div>}

      {audioFiles.length === 0 ? (
        <div style={{ color: '#4a4a4a', fontSize: 13 }}>No audio files in .miz</div>
      ) : (
        <div style={{ maxHeight: 300, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {audioFiles.map((af) => (
            <div key={af.path} style={{
              display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px',
              background: '#1a1a1a', borderRadius: 4, fontSize: 13,
            }}>
              <button
                style={{ ...btn, padding: '2px 6px', fontSize: 11 }}
                onClick={() => handlePlay(af.path)}
                title="Preview"
              >▶</button>
              <div style={{ flex: 1, color: '#e0e0e0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {af.filename}
              </div>
              <span style={{ color: '#aaaaaa', fontSize: 11 }}>{formatSize(af.sizeBytes)}</span>
              <button
                style={{ ...btnDanger, padding: '2px 6px', fontSize: 11 }}
                onClick={() => handleDelete(af.path)}
                title="Remove"
              >✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


// ── Default params helpers ────────────────���───────────────────────────────

function ScriptsLibrary({ onAddScript }: { onAddScript: (name: string, lua: string, bundledFile?: string) => void }) {
  const [expanded, setExpanded] = useState(true);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);

  const filtered = filter
    ? SCRIPT_LIBRARY.filter((s) => s.category === filter)
    : SCRIPT_LIBRARY;

  return (
    <div style={card}>
      <div
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
        onClick={() => setExpanded(!expanded)}
      >
        <div style={label}>Scripts Library ({SCRIPT_LIBRARY.length})</div>
        <span style={{ color: '#aaaaaa', fontSize: 12 }}>{expanded ? '▼' : '▶'}</span>
      </div>

      {expanded && (
        <>
          {/* Category filter pills */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8, marginTop: 4 }}>
            <button
              onClick={() => setFilter(null)}
              style={{
                ...btn, padding: '3px 8px', fontSize: 11,
                background: !filter ? '#4a4a4a' : '#262626',
                borderColor: !filter ? '#4a8fd4' : '#3a3a3a',
                color: !filter ? '#e0e0e0' : '#aaaaaa',
              }}
            >All</button>
            {Object.entries(CATEGORY_META).map(([id, meta]) => (
              <button
                key={id}
                onClick={() => setFilter(filter === id ? null : id)}
                style={{
                  ...btn, padding: '3px 8px', fontSize: 11,
                  background: filter === id ? 'rgba(255,255,255,0.06)' : '#262626',
                  borderColor: filter === id ? meta.color : '#3a3a3a',
                  color: filter === id ? meta.color : '#aaaaaa',
                }}
              >{meta.label}</button>
            ))}
          </div>

          {/* Script entries */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 400, overflow: 'auto' }}>
            {filtered.map((script) => {
              const cat = CATEGORY_META[script.category];
              const isPreview = previewId === script.id;
              return (
                <div key={script.id} style={{
                  background: '#1a1a1a', borderRadius: 6, padding: '8px 10px',
                  border: '1px solid #222222',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{
                      fontSize: 10, padding: '1px 6px', borderRadius: 3,
                      background: 'rgba(255,255,255,0.04)',
                      color: cat.color, border: `1px solid ${cat.color}33`,
                      fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5,
                    }}>{cat.label}</span>
                    <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#e0e0e0' }}>{script.name}</span>
                    {script.url && (
                      <a
                        href={script.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: 11, color: '#4a8fd4', textDecoration: 'none' }}
                        onClick={(e) => e.stopPropagation()}
                      >docs</a>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: '#aaaaaa', marginTop: 4, lineHeight: 1.4 }}>
                    {script.description}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <button
                      style={{ ...btnPrimary, padding: '4px 10px', fontSize: 12 }}
                      onClick={() => onAddScript(script.name, script.lua, script.bundledFile)}
                    >+ Add to Triggers</button>
                    <button
                      style={{ ...btn, padding: '4px 10px', fontSize: 12 }}
                      onClick={() => setPreviewId(isPreview ? null : script.id)}
                    >{isPreview ? 'Hide Code' : 'Preview'}</button>
                  </div>
                  {isPreview && (
                    <pre style={{
                      marginTop: 6, padding: 8, background: '#060d16', borderRadius: 4,
                      fontSize: 11, color: '#cccccc', overflow: 'auto', maxHeight: 200,
                      border: '1px solid #222222', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
                    }}>{script.lua}</pre>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}


// ── Default params helpers ───────────────────────────────────────────────

function getDefaultCondParams(type: string): Record<string, unknown> {
  switch (type) {
    case 'TIME_MORE_THAN':
    case 'TIME_LESS_THAN':
      return { seconds: 300 };
    case 'FLAG_IS_TRUE':
    case 'FLAG_IS_FALSE':
      return { flag: '1' };
    case 'FLAG_EQUALS':
    case 'FLAG_LESS_THAN':
    case 'FLAG_MORE_THAN':
      return { flag: '1', value: 0 };
    case 'FLAG_EQUALS_FLAG':
      return { flag: '1', flag2: '2' };
    case 'UNIT_IN_ZONE':
      return { unit: '', zone: '' };
    case 'UNIT_ALIVE':
      return { unit: '' };
    case 'GROUP_ALIVE':
    case 'GROUP_DEAD':
      return { group: '' };
    case 'COALITION_IN_ZONE':
      return { coalition: 'blue', zone: '' };
    case 'PART_OF_GROUP_IN_ZONE':
      return { group: '', zone: '' };
    case 'RANDOM_LESS_THAN':
      return { percent: 50 };
    case 'CUSTOM_LUA':
      return { lua: '' };
    default:
      return {};
  }
}

function getDefaultActParams(type: string): Record<string, unknown> {
  switch (type) {
    case 'SET_FLAG':
      return { flag: '1', value: true };
    case 'CLEAR_FLAG':
      return { flag: '1' };
    case 'FLAG_INCREASE':
    case 'FLAG_DECREASE':
      return { flag: '1', value: 1 };
    case 'SOUND_TO_ALL':
      return { file: '' };
    case 'SOUND_TO_COALITION':
      return { coalition: 'blue', file: '' };
    case 'SOUND_TO_GROUP':
      return { group: '', file: '' };
    case 'SOUND_TO_COUNTRY':
      return { country: '', file: '' };
    case 'MESSAGE_TO_ALL':
      return { text: '', duration: 10 };
    case 'MESSAGE_TO_COALITION':
      return { coalition: 'blue', text: '', duration: 10 };
    case 'GROUP_ACTIVATE':
    case 'GROUP_DEACTIVATE':
    case 'AI_ON':
    case 'AI_OFF':
      return { group: '' };
    case 'DO_SCRIPT':
      return { lua: '' };
    case 'DO_SCRIPT_FILE':
      return { file: '' };
    case 'CUSTOM_LUA':
      return { lua: '' };
    default:
      return {};
  }
}
