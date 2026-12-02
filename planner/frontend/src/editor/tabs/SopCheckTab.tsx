/**
 * SOP Check sub-tab — discrepancy report + Apply button.
 *
 * Compares the loaded mission against the active SOP and shows every
 * place they disagree. The Apply button (v1.19.57, tester ask) runs
 * the autoSetup orchestrator — same engine as the sidebar's
 * ⚡AUTO-SETUP button — so a single click stages edits for Renamer /
 * Datalink / Radio / Carriers SOP areas. The user reviews on the
 * Edits tab before downloading.
 *
 * The comparison engine (buildReport + per-category checks) lives in
 * src/sop/discrepancy.ts so it can be unit-tested without mounting
 * React. This file is just the UI layer over it.
 *
 * v1.19.177 — two more checks from sop/complianceChecks.ts (radio preset
 * buttons against the comm plan; forced options against a preset named as
 * the standard) and a Copy report button. Tanker speeds against the SOP's
 * speed table come from sop/tankerSpeeds.ts.
 *
 * History: pre-v1.19.57 this was a separate top-level "SOP Check" tab
 * sibling to SOP. Fett folded it back as a sub-tab under SOP since
 * "checking against SOP" is a SOP-tab activity.
 */

import { useMemo, useState, useCallback } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { useSopStore } from '../../sop/sopStore';
import { useEditStore } from '../../store/editStore';
import { buildReport, type DiscrepancyRow, type Severity } from '../../sop/discrepancy';
import { runAutoSetup } from '../../sop/autoSetup';
import { checkForcedOptions, checkRadioPresets, reportText, stagedRadioPresets } from '../../sop/complianceChecks';
import { TANKER_SPEED_CATEGORY, checkTankerSpeeds, tankersChecked } from '../../sop/tankerSpeeds';
import { useOptionPresetStore, standardPreset } from '../../store/optionPresetStore';
import { stagedForcedOptions, withForcedOptions } from '../../utils/forcedOptions';
import { notifyError, notifyInfo } from '../../store/notifyStore';

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */

function severityChip(sev: Severity): React.CSSProperties {
  const palette: Record<Severity, { bg: string; border: string; fg: string }> = {
    red: { bg: '#3a1a1a', border: '#5a2a2a', fg: '#d95050' },
    yellow: { bg: '#3a2e1a', border: '#5a4a2a', fg: '#d29922' },
    gray: { bg: '#0e1116', border: '#28303b', fg: '#7d8795' },
  };
  const c = palette[sev];
  return {
    padding: '2px 8px',
    borderRadius: 6,
    background: c.bg,
    border: `1px solid ${c.border}`,
    color: c.fg,
    fontSize: 10,
    fontWeight: 700,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    flexShrink: 0,
  };
}

const severityLabel: Record<Severity, string> = {
  red: 'Issue',
  yellow: 'Warn',
  gray: 'Info',
};

export function SopCheckTab() {
  const groups = useMissionStore((s) => s.groups);
  const clientUnits = useMissionStore((s) => s.clientUnits);
  const laserCapableUnits = useMissionStore((s) => s.laserCapableUnits);
  const sops = useSopStore((s) => s.sops);
  const activeSopId = useSopStore((s) => s.activeId);
  const addEdit = useEditStore((s) => s.addEdit);
  const edits = useEditStore((s) => s.edits);
  const filename = useMissionStore((s) => s.filename);
  const forcedLoaded = useMissionStore((s) => s.forcedOptionsRaw);
  const presets = useOptionPresetStore((s) => s.presets);
  const standardId = useOptionPresetStore((s) => s.standardId);
  const setStandardId = useOptionPresetStore((s) => s.setStandardId);
  const standard = useMemo(() => standardPreset({ presets, standardId }), [presets, standardId]);
  const activeSop = useMemo(
    () => (activeSopId ? sops.find((s) => s.id === activeSopId) ?? null : null),
    [activeSopId, sops],
  );

  // v1.19.57 — Apply SOP. Reuses the autoSetup orchestrator (the same
  // engine the sidebar's ⚡AUTO-SETUP button runs) so per-area
  // appliers (Renamer / Datalink / Radio / Carriers) stay the single
  // source of truth for "what does applying this SOP mean?". Each
  // action's edits get dispatched into editStore. Status note tells
  // the user what fired vs what was skipped vs how many discrepancies
  // remain after the pass.
  const [applyBusy, setApplyBusy] = useState(false);
  const [applyNote, setApplyNote] = useState<string | null>(null);
  const handleApply = useCallback(() => {
    if (!activeSop) return;
    setApplyBusy(true);
    setApplyNote(null);
    try {
      const report = runAutoSetup(groups, clientUnits, activeSop, laserCapableUnits);
      for (const action of report.actions) {
        for (const edit of action.edits) {
          addEdit(edit as never);
        }
      }
      const fired = report.actions.filter((a) => a.edits.length > 0);
      const skipped = report.actions.filter((a) => a.edits.length === 0);
      const summary: string[] = [];
      if (fired.length > 0) {
        summary.push(
          'Applied: '
          + fired.map((a) => `${a.category} (${a.itemsAffected})`).join(', '),
        );
      }
      if (skipped.length > 0) {
        summary.push(
          'Skipped: '
          + skipped.map((a) => a.skippedReason
            ? `${a.category} (${a.skippedReason})`
            : a.category).join(', '),
        );
      }
      summary.push(
        `${report.totalEdits} edit${report.totalEdits === 1 ? '' : 's'} queued. Review on the Edits tab before downloading.`,
      );
      setApplyNote(summary.join(' · '));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Apply failed';
      setApplyNote(`✗ ${msg}`);
    } finally {
      setApplyBusy(false);
    }
  }, [activeSop, groups, clientUnits, laserCapableUnits, addEdit]);

  const rows = useMemo(() => {
    if (!activeSop) return [];
    // v1.19.177 — two more checks. Both look at edits already staged, so
    // a row goes away as soon as its fix is queued.
    const forcedNow = forcedLoaded ? stagedForcedOptions(edits) ?? forcedLoaded : null;
    return [
      ...buildReport(groups, activeSop, laserCapableUnits),
      ...checkRadioPresets(clientUnits, activeSop, stagedRadioPresets(edits, groups)),
      ...checkTankerSpeeds(groups, activeSop),
      ...(standard && forcedNow ? checkForcedOptions(forcedNow, standard.name, standard.table) : []),
    ];
  }, [groups, activeSop, laserCapableUnits, clientUnits, edits, forcedLoaded, standard]);

  const forcedRows = useMemo(() => rows.filter((r) => r.category.startsWith('Forced options')).length, [rows]);
  // Tanker speeds: how many tankers the SOP's table was held against, how
  // many are off it, how many fly above or below the altitudes it covers.
  const hasSpeedTable = (activeSop?.tankerSpeeds?.columns.length ?? 0) > 0;
  const tankerCount = useMemo(() => (activeSop ? tankersChecked(groups, activeSop) : 0), [groups, activeSop]);
  const tankerOff = useMemo(() => rows.filter((r) => r.category === TANKER_SPEED_CATEGORY && r.severity === 'yellow').length, [rows]);
  const tankerOutside = useMemo(() => rows.filter((r) => r.category === TANKER_SPEED_CATEGORY && r.severity === 'gray').length, [rows]);
  const applyStandard = useCallback(() => {
    if (!standard || !forcedLoaded) return;
    const store = useEditStore.getState();
    store.replaceEdits(withForcedOptions(store.edits, forcedLoaded, standard.table));
    notifyInfo(`Forced options set to \u201c${standard.name}\u201d. Written when you download the mission.`);
  }, [standard, forcedLoaded]);
  const copyReport = useCallback(async () => {
    if (!activeSop) return;
    try {
      await navigator.clipboard.writeText(reportText(rows, filename || 'mission', activeSop.name));
      notifyInfo('Report copied.');
    } catch {
      notifyError('Could not copy: the browser refused access to the clipboard.');
    }
  }, [rows, filename, activeSop]);

  // Group rows by category for visual scanning. JS Map preserves insert
  // order so the report sections come out in checkPlayerFlightFreqs →
  // checkLaserCodes order.
  const byCategory = useMemo(() => {
    const m = new Map<string, DiscrepancyRow[]>();
    for (const r of rows) {
      if (!m.has(r.category)) m.set(r.category, []);
      m.get(r.category)!.push(r);
    }
    return m;
  }, [rows]);

  const counts = useMemo(() => {
    const c = { red: 0, yellow: 0, gray: 0 };
    for (const r of rows) c[r.severity]++;
    return c;
  }, [rows]);

  if (!activeSop) {
    return (
      <div style={{ color: '#9ba5b2', fontSize: 14, padding: 24, maxWidth: 600 }}>
        <h2 style={{ color: '#e4e8ed', fontSize: 18, margin: '0 0 12px', fontWeight: 600 }}>
          SOP Check
        </h2>
        <p>
          Activate a SOP on the SOP tab first. This panel reports where the loaded
          mission disagrees with the active SOP — flight frequencies, tanker
          TACANs, carrier channels, and so on.
        </p>
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div style={{ color: '#9ba5b2', fontSize: 14, padding: 24 }}>
        Load a mission to compare against SOP "{activeSop.name}".
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1100, padding: '0 4px' }}>
      <h2 style={{ color: '#e4e8ed', fontSize: 18, margin: '0 0 10px', fontWeight: 600 }}>
        SOP Check
      </h2>

      {/* Active-SOP banner — green accent strip with the SOP name in
          large readable text, the squadron underneath if defined. The
          point of this tab is to compare against this SOP, so making
          which one is active visible at a glance matters. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          padding: '10px 14px',
          marginBottom: 14,
          background: '#0d2818',
          border: '1px solid #2a5a2a',
          borderLeft: '4px solid #3fb950',
          borderRadius: 8,
        }}
      >
        <span
          style={{
            padding: '4px 10px',
            borderRadius: 6,
            background: '#1a3a1a',
            border: '1px solid #2a5a2a',
            color: '#3fb950',
            fontSize: 11,
            fontWeight: 800,
            letterSpacing: 1,
            flexShrink: 0,
          }}
        >
          SOP ACTIVE
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              color: '#e4e8ed',
              fontSize: 16,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {activeSop.name}
          </div>
          {activeSop.squadron && (
            <div style={{ color: '#7d8795', fontSize: 12, marginTop: 1 }}>
              {activeSop.squadron}
            </div>
          )}
        </div>
        <div style={{ color: '#5a8a6a', fontSize: 11, fontWeight: 600, letterSpacing: 0.5 }}>
          {activeSop.flights?.length ?? 0} flights · {activeSop.comms?.length ?? 0} comms · {activeSop.tankers?.length ?? 0} tankers
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, margin: '0 0 14px', flexWrap: 'wrap' }}>
        <p style={{ color: '#7d8795', fontSize: 12, margin: 0, maxWidth: 540, flex: 1 }}>
          Discrepancy report. Compares the loaded mission against the active SOP.
          Clicking <strong style={{ color: '#3fb950' }}>Apply SOP</strong> runs the
          Renamer / Datalink / Radio / Carriers appliers and stages the edits —
          review on the Edits tab before downloading.
        </p>
        <button
          onClick={handleApply}
          disabled={applyBusy || rows.length === 0}
          style={{
            padding: '8px 18px',
            fontFamily: 'inherit',
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: 0.5,
            background: applyBusy ? '#1a2a18' : 'rgba(63,185,80,0.18)',
            color: applyBusy ? '#5a8a6a' : '#3fb950',
            border: `1px solid ${applyBusy ? '#2a4a2a' : '#3fb95066'}`,
            borderRadius: 6,
            cursor: (applyBusy || rows.length === 0) ? 'not-allowed' : 'pointer',
            opacity: rows.length === 0 ? 0.5 : 1,
          }}
          title={rows.length === 0
            ? 'No discrepancies to apply — mission already matches SOP'
            : 'Stage edits that bring the mission into agreement with this SOP'}
        >
          {applyBusy ? 'Applying…' : 'Apply SOP'}
        </button>
        <button className="btn" onClick={() => { void copyReport(); }} title="Copy the whole report as text, to paste into Discord or a mission log">
          Copy report
        </button>
      </div>

      {/* v1.19.177 — forced options are held to a preset the user names
          as the standard (presets are made on Mission → Options). */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 14px', flexWrap: 'wrap', fontSize: 12, color: '#9ba5b2' }}>
        <label htmlFor="sop-check-standard">Forced options standard</label>
        <select id="sop-check-standard" value={standard?.id ?? ''} disabled={presets.length === 0}
                onChange={(e) => setStandardId(e.target.value || null)} style={{ minWidth: 220 }}>
          <option value="">{presets.length === 0 ? 'No presets yet' : 'None: do not check forced options'}</option>
          {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {presets.length === 0 && <span>Save one on Mission → Options, then choose it here.</span>}
        {standard && !forcedLoaded && <span>Upload the mission again to check its forced options.</span>}
        {standard && forcedLoaded && forcedRows === 0 && <span style={{ color: '#3fb950' }}>Forced options match.</span>}
        {standard && forcedRows > 0 && (
          <button className="btn" onClick={applyStandard} title="Stage the standard preset as this mission's forced options">
            Set the {forcedRows} forced option{forcedRows === 1 ? '' : 's'} to the standard
          </button>
        )}
      </div>
      {/* v1.19.177 — tanker speeds against the SOP's speed table. Reported
          only: nothing stages an orbit speed, it is set in the Mission Editor. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 14px', flexWrap: 'wrap', fontSize: 12, color: '#9ba5b2' }}>
        <span>Tanker speeds</span>
        {!hasSpeedTable && <span>No speed table in this SOP. Add one under Tanker speeds on the SOP tab to have them checked.</span>}
        {hasSpeedTable && tankerCount === 0 && <span>No tanker in this mission the table applies to.</span>}
        {hasSpeedTable && tankerCount > 0 && tankerOff === 0 && tankerOutside === 0 && (
          <span style={{ color: '#3fb950' }}>{tankerCount === 1 ? 'The tanker is' : `All ${tankerCount} tankers are`} on the table.</span>
        )}
        {hasSpeedTable && (tankerOff > 0 || tankerOutside > 0) && (
          <span style={{ color: tankerOff > 0 ? '#d29922' : '#9ba5b2' }}>
            {tankerCount} checked: {tankerOff} off the table{tankerOutside > 0 ? `, ${tankerOutside} outside its altitudes` : ''}.
            {' '}Listed below; set the speed in the tanker's own task (Orbit or Recovery Tanker) in the Mission Editor.
          </span>
        )}
      </div>
      {applyNote && (
        <div style={{
          marginBottom: 14,
          padding: '8px 12px',
          background: applyNote.startsWith('✗') ? 'rgba(217,80,80,0.10)' : 'rgba(63,185,80,0.10)',
          border: `1px solid ${applyNote.startsWith('✗') ? '#5a2a2a' : '#2a5a2a'}`,
          borderRadius: 6,
          color: applyNote.startsWith('✗') ? '#d95050' : '#9cd0ff',
          fontSize: 12,
          lineHeight: 1.5,
        }}>
          {applyNote}
        </div>
      )}

      {/* Summary strip */}
      <div
        style={{
          display: 'flex',
          gap: 10,
          marginBottom: 16,
          padding: '8px 12px',
          background: '#0b0e12',
          border: '1px solid #14181f',
          borderRadius: 8,
          fontSize: 12,
        }}
      >
        <SummaryChip label="Issues" count={counts.red} color="#d95050" />
        <SummaryChip label="Warnings" count={counts.yellow} color="#d29922" />
        <SummaryChip label="Info" count={counts.gray} color="#7d8795" />
        <span style={{ marginLeft: 'auto', color: '#7d8795' }}>
          {rows.length === 0 ? 'No discrepancies — mission matches SOP.' :
            `${rows.length} row${rows.length !== 1 ? 's' : ''}`}
        </span>
      </div>

      {/* Sections */}
      {rows.length === 0 ? (
        <div
          style={{
            padding: 24,
            textAlign: 'center',
            color: '#3fb950',
            background: '#0b0e12',
            border: '1px solid #1a3a1a',
            borderRadius: 8,
          }}
        >
          ✓ Mission is consistent with SOP "{activeSop.name}". No discrepancies found.
        </div>
      ) : (
        Array.from(byCategory.entries()).map(([cat, catRows]) => (
          <div key={cat} style={{ marginBottom: 18 }}>
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: '#5a8a6a',
                textTransform: 'uppercase',
                letterSpacing: 1,
                marginBottom: 6,
              }}
            >
              {cat} ({catRows.length})
            </div>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 13,
                color: '#e4e8ed',
                background: '#0e1116',
                border: '1px solid #28303b',
                borderRadius: 6,
              }}
            >
              <thead>
                <tr style={{ background: '#14181f', color: '#9ba5b2' }}>
                  <th style={thStyle}>Field</th>
                  <th style={thStyle}>Mission has</th>
                  <th style={thStyle}>Should be</th>
                  <th style={{ ...thStyle, width: 70, textAlign: 'center' }}>Severity</th>
                </tr>
              </thead>
              <tbody>
                {catRows.map((r, i) => (
                  <tr key={i} style={{ borderTop: '1px solid #1c222b' }}>
                    <td style={tdStyle}>
                      <div style={{ color: '#c1c8d1', fontWeight: 600 }}>{r.field}</div>
                      {r.reason && (
                        <div style={{ color: '#56616f', fontSize: 11, marginTop: 2 }}>{r.reason}</div>
                      )}
                    </td>
                    <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#e4e8ed' }}>
                      {r.missionValue}
                    </td>
                    <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#3fb950' }}>
                      {r.sopValue}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      <span style={severityChip(r.severity)}>{severityLabel[r.severity]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
    </div>
  );
}

function SummaryChip({ label, count, color }: { label: string; count: number; color: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#9ba5b2' }}>
      <span style={{ color, fontWeight: 700, fontSize: 14 }}>{count}</span>
      {label}
    </span>
  );
}

const thStyle: React.CSSProperties = {
  padding: '6px 10px',
  textAlign: 'left',
  fontWeight: 600,
  fontSize: 12,
  letterSpacing: 0.3,
  textTransform: 'uppercase',
};

const tdStyle: React.CSSProperties = {
  padding: '8px 10px',
  verticalAlign: 'top',
};
