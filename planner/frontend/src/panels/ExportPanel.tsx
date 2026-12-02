import { useState } from 'react';
import { useMissionStore } from '../store/missionStore';
import { TOP_BAR_H } from './MissionDataStrip';
import { EditsTab } from '../editor/tabs/EditsTab';
import { useEditStore } from '../store/editStore';
import { closeSession } from '../api/client';
import { persistTriggers } from '../store/persistTriggers';
import { useTriggerStore } from '../store/triggerStore';
import { saveCurrentMission } from '../store/missionLibraryActions';
import { getOriginalMiz } from '../store/originalMiz';
import type { WaypointEdit } from '../types/mission';

import { renderCardToBlob } from '../kneeboard/renderCard';
import { exportScaleOf } from '../kneeboard/exportScale';
import { forEachInjectedCard } from '../kneeboard/injectedCards';
import { useSopStore } from '../sop/sopStore';
import { useGoalsStore } from '../store/goalsStore';
import { useDmpiStore } from '../store/dmpiStore';
import { useVisibilityStore } from '../store/visibilityStore';
import type { AppMode } from '../plannerMode';
import { resolveOptions, NOTES_FRACTION } from '../kneeboard/options';
import { notifyError } from '../store/notifyStore';
import { changedMissionOptionKeys } from '../utils/missionOptions';
import { Icon } from '../ui/Icon';

/** Mirrors the backend's EditResult shape returned in the X-Edit-Results header. */
interface EditResult {
  field: string;
  status: 'applied' | 'noop' | 'skipped' | 'invalid';
  unitId?: number;
  groupId?: number;
  reason?: string;
  textDelta?: number;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1]); // strip data:...;base64, prefix
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function ExportPanel({ mode }: { mode: AppMode }) {
  const [editsOpen, setEditsOpen] = useState(false);
  const { sessionId, filename, clear, groups, overview, clientUnits, threats, airbases, missionOptions, loadedMissionOptions } = useMissionStore();
  const { edits, isDirty, clearEdits, injectKneeboards, stripRequiredModules, setStripRequiredModules, kneeboardSettings } = useEditStore();
  // Active SOP — needed if the user has the SOP Comms kneeboard card
  // enabled and wants it injected into the .miz on download.
  const sopList = useSopStore((s) => s.sops);
  const activeSopId = useSopStore((s) => s.activeId);
  const activeSop = activeSopId ? sopList.find((s) => s.id === activeSopId) ?? null : null;
  // Goals feed the Mission Goals kneeboard card on inject. Read directly
  // from the store rather than via store-action prop drilling — this
  // panel is small and the card has its own empty-state placeholder.
  const goals = useGoalsStore((s) => s.goals);
  // DMPIs ride into the .miz under a planner-private `["plannerDmpis"]`
  // key (v0.9.15). Read here so the dispatch below can include them.
  const dmpis = useDmpiStore((s) => s.dmpis);
  // Visibility filter — group IDs hidden from flight leads (v0.9.26).
  // Read as a Set; dispatch as a sorted unique array.
  const hiddenForParticipants = useVisibilityStore((s) => s.hiddenForParticipants);

  const handleDownload = async () => {
    if (!sessionId) { notifyError('No session'); return; }

    const isWaypointEdit = (e: any): e is WaypointEdit =>
      'type' in e && typeof e.type === 'string' && e.type.startsWith('waypoint');
    const unitEdits = edits.filter((e) => !isWaypointEdit(e));

    // Mission options go along only when one differs from what the mission
    // was loaded with. They used to be sent on every download, and the
    // backend then rewrote the whole forcedOptions block: options the
    // mission maker had left to each player came back forced for everyone.
    // (v1.19.173)
    if (changedMissionOptionKeys(loadedMissionOptions, missionOptions).length > 0) {
      unitEdits.push({ field: 'forcedOptions', value: missionOptions });
    }

    // Persist Mission Goals into the .miz on download. We always emit
    // the missionGoals edit when the user has at least one non-blank
    // goal staged — the backend handler tolerates an empty payload
    // (writes an empty goals block) but we'd rather avoid touching
    // the goals block at all when the user hasn't engaged with the
    // tab. That keeps the diff minimal for missions where the goals
    // tab was never opened.
    const validGoals = goals.filter((g) => g.text.trim().length > 0);
    if (validGoals.length > 0) {
      unitEdits.push({ field: 'missionGoals', value: validGoals });
    }

    // Same shape for DMPIs (v0.9.15). Only dispatch when at least
    // one named DMPI is staged — keeps the .miz untouched when the
    // user hasn't engaged with the DMPI tab.
    const validDmpis = dmpis.filter((d) => d.name.trim().length > 0);
    if (validDmpis.length > 0) {
      unitEdits.push({ field: 'plannerDmpis', value: validDmpis });
    }

    // Visibility filter (v0.9.26) — dispatch when the mission
    // maker has any groups marked hidden from flight leads.
    // Empty set leaves the .miz alone so a user who never opens
    // the Visibility tab gets no spurious diff.
    if (hiddenForParticipants.size > 0) {
      unitEdits.push({
        field: 'plannerHiddenGroups',
        value: Array.from(hiddenForParticipants),
      });
    }

    // Strip required modules (v0.9.32) — empties the .miz's
    // requiredModules block so anyone can load the mission
    // regardless of which mods they have. Default ON; user can
    // opt out via the toggle on the Mission tab.
    if (stripRequiredModules) {
      unitEdits.push({ field: 'stripRequiredModules', value: true });
    }

    // Render kneeboard PNGs if inject is enabled
    // The page list itself is built in kneeboard/injectedCards.ts, shared
    // with the "what each aircraft gets" view. (v1.19.177)
    const kneeboards: { aircraft_type: string; filename: string; data: string }[] = [];
    if (injectKneeboards) {
      const opts = resolveOptions(kneeboardSettings.options);
      const theme = kneeboardSettings.theme ?? 'night';
      const customThemeVars = {
        ...(kneeboardSettings.customThemeVars ?? {}),
        '--kb-notes-max-h': `${Math.round(850 * NOTES_FRACTION[opts.layout.notesSize])}px`,
      };
      await forEachInjectedCard(
        { groups, clientUnits, airbases, overview, threats, drawings: useMissionStore.getState().drawings,
          magModel: useMissionStore.getState().magModel, kneeboardSettings, activeSop, dmpis },
        async (aircraftType, filename, el) => {
          // Same page size as the Kneeboard tab's own download. (v1.19.175)
          const blob = await renderCardToBlob(el, theme, customThemeVars, exportScaleOf(kneeboardSettings.exportScale));
          kneeboards.push({ aircraft_type: aircraftType, filename, data: await blobToBase64(blob) });
        },
      );
    }

    // v1.19.65 — pre-download trigger flush. Several paths mutate the
    // trigger store WITHOUT calling saveTriggers: AEGIS / TIC / JTAC
    // Apply, the F10 Menu Builder, and the Triggers tab's own edits
    // until the user clicks "Save Triggers". Without this flush, a
    // user who applies a framework and immediately downloads gets a
    // .miz with none of the new trigger rules. Fett report:
    // "make sure that on our triggers page that everything is saving
    // properly". Flush is gated on isDirty so the round-trip cost is
    // zero when there's nothing pending.
    const triggerStore = useTriggerStore.getState();
    if (triggerStore.isDirty && triggerStore.loaded && sessionId) {
      try {
        await persistTriggers(sessionId, triggerStore.rules, { fromStore: true, allowMassDelete: true });
      } catch (e) {
        console.error('Pre-download trigger flush failed:', e);
        const proceed = window.confirm(
          'Warning: failed to save pending trigger edits before download. ' +
          'The downloaded .miz may be missing recent trigger changes. ' +
          'Continue downloading anyway?',
        );
        if (!proceed) return;
      }
    }

    try {
      const res = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, unitEdits, kneeboards }),
      });

      if (!res.ok) {
        const err = await res.text();
        notifyError(`Download failed: ${res.status} ${err}`);
        return;
      }

      // Parse edit-results header (silent-failure surfacing)
      const resultsHeader = res.headers.get('X-Edit-Results');
      let editResults: EditResult[] = [];
      if (resultsHeader) {
        try {
          const decoded = atob(resultsHeader);
          const parsed = JSON.parse(decoded);
          editResults = parsed.results || [];
        } catch (e) {
          console.warn('Failed to parse X-Edit-Results header:', e);
        }
      }

      const blob = await res.blob();
      console.log('Blob:', blob.size, 'bytes', blob.type);

      if (blob.size === 0) { notifyError('Empty file returned'); return; }

      // v1.19.73 — auto-save to the mission library. Persists the
      // ORIGINAL .miz blob + a snapshot of every relevant store so
      // the user can reopen exactly where they left off via the
      // Recent Missions panel on the upload screen. Idempotent by
      // filename (re-downloading updates the same row instead of
      // stacking). Fails silently — a library-write error must
      // never block a download the user actually asked for.
      const original = getOriginalMiz();
      if (original) {
        try {
          await saveCurrentMission(original.blob, original.name);
        } catch (e) {
          console.warn('Mission library auto-save failed:', e);
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // Append _edited to filename so users don't confuse original and modified .miz
      const baseName = (filename || 'mission.miz').replace(/\.miz$/i, '');
      a.download = `${baseName}_edited.miz`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      clearEdits();

      // Surface only dropped / invalid edits in a popup. Noops are
      // logged to the console but not alerted — earlier the popup also
      // listed every "value already matched, no-op" edit, which was
      // noisy (Auto Deconflict in the comms tab generated tons of them
      // for unchanged modulation fields). Real anomalies that the user
      // needs to see still surface as a popup.
      const dropped = editResults.filter(
        (r) => r.status === 'skipped' || r.status === 'invalid',
      );
      const noops = editResults.filter((r) => r.status === 'noop');
      if (noops.length > 0) {
        console.info(`[edits] ${noops.length} no-op edit(s) — value already matched or target absent:`,
          noops);
      }
      if (dropped.length > 0) {
        const lines: string[] = [];
        lines.push(`${dropped.length} edit${dropped.length !== 1 ? 's' : ''} were DROPPED:`);
        for (const r of dropped.slice(0, 8)) {
          const tag = r.unitId ? `unit ${r.unitId}` : r.groupId ? `group ${r.groupId}` : '';
          lines.push(`  • ${r.field} ${tag} — ${r.reason || r.status}`);
        }
        if (dropped.length > 8) lines.push(`  …and ${dropped.length - 8} more`);
        notifyError(lines.join('\n'));
      }
    } catch (e: any) {
      console.error('Download error:', e);
      notifyError(`Download error: ${e.message}`);
    }
  };


  const handleNewFile = async () => {
    if (sessionId) {
      await closeSession(sessionId);
    }
    clearEdits();
    clear();
  };

  return (
    <div style={{ padding: '10px 12px 12px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {/* Only Editing mode writes back to the .miz. Planning / Live are
            planning-only — the modified-.miz download is hidden; planning
            artefacts (kneeboards, brief, DTC, planning JSON) come from their
            own tabs. */}
        {mode === 'editing' && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={handleDownload} className="btn btn-primary" style={{ flex: 1, minWidth: 0, padding: '6px 8px' }}>
              <Icon name="download" /> {isDirty ? 'Download .miz *' : 'Download .miz'}
            </button>
            {/* v1.19.74 PREVIEW — Edits drawer chip beside Download.
                Counts queued edits, opens an inline review panel. */}
            <button
              onClick={() => setEditsOpen((v) => !v)}
              title="Review the edit queue before download"
              className="btn"
              style={{
                gap: 6, padding: '6px 9px',
                ...(edits.length > 0 ? { borderColor: 'rgba(210, 153, 34, 0.6)' } : { color: 'var(--text-2)' }),
              }}
            >
              Edits
              <span style={{
                fontSize: 11, fontWeight: 600, borderRadius: 999, padding: '0 6px',
                background: edits.length > 0 ? 'rgba(210, 153, 34, 0.2)' : 'var(--bg)',
                color: edits.length > 0 ? '#f0b840' : 'var(--text-3)',
              }}>
                {edits.length}
              </span>
            </button>
          </div>
        )}
        {/* v1.19.110 — strip-required-modules toggle relocated here from the
            (removed) Mission → Options sub-tab. It's a download-time option,
            so it belongs beside Download. */}
        {mode === 'editing' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-2)', cursor: 'pointer', padding: '1px 2px' }}>
            <input
              type="checkbox"
              checked={stripRequiredModules}
              onChange={(e) => setStripRequiredModules(e.target.checked)}
              style={{ accentColor: '#4a9eff' }}
            />
            <span title="Empties the .miz requiredModules block so players missing a module (mod / map / DLC) can still load the mission.">
              Strip required modules
            </span>
          </label>
        )}
        {editsOpen && (
          <div style={{
            position: 'fixed',
            top: TOP_BAR_H, right: 0, bottom: 0, width: 520,
            background: 'var(--bg)', borderLeft: '1px solid var(--border)',
            boxShadow: '-8px 0 28px rgba(0,0,0,0.45)',
            zIndex: 200, padding: '12px 16px', overflowY: 'auto',
          }}>
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              borderBottom: '1px solid #1c222b', paddingBottom: 8, marginBottom: 12,
            }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>
                Edit queue <span style={{ color: 'var(--text-3)', fontWeight: 500 }}>({edits.length})</span>
              </div>
              <button onClick={() => setEditsOpen(false)} className="btn" style={{ fontSize: 12, padding: '4px 10px' }}>Close</button>
            </div>
            <EditsTab />
          </div>
        )}
        <div style={{ display: 'flex', gap: 6 }}>
          <button onClick={handleNewFile} className="btn btn-ghost" style={{ flex: 1, fontSize: 12.5 }}
            title="Close this mission and go back to the start page">
            <Icon name="plus" /> New mission
          </button>
        </div>
      </div>
    </div>
  );
}
