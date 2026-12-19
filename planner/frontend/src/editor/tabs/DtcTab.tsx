import { useState, useCallback, useMemo, Fragment } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { useEffectiveGroups } from '../../store/effectiveGroups';
import { isParked } from '../../utils/groups';
import { useSopStore } from '../../sop/sopStore';
import type { SOP } from '../../sop/types';
import { dtcPreview, dtcGenerate, dtcBatch } from '../../api/client';
import { TabHelp } from '../components/TabHelp';
import {
  type CommChannel, type CommRadio, type NavPoint, type NavSettings, type RwrEntry,
  type RwrTable, type CmThreatEntry, type CmdsProgram, type MezThreat,
  type CorridorPoint, type Corridor, type CapPoint, type SaWaypoint, type SaData,
  type DtcData, DCLTR_ORDER, DCLTR_LABELS, type SubTab, COMM_CHANNELS, channelLabel,
  CMDS_PROGRAMS, programLabel, normalizeLoadedDtc, buildCommsFromPlan, buildSopComms,
  type FreqPresetPack, FREQ_PRESET_PACKS, DEFAULT_FUEL_BURN, HORNET_INTERNAL_FUEL,
  HORNET_BINGO_DEFAULT, BURN_PRESETS, type DtcTemplate, DTC_TEMPLATES,
} from './dtc/dtcModel';
import { Icon } from '../../ui/Icon';

/* ------------------------------------------------------------------ */
/* Main component                                                      */
/* ------------------------------------------------------------------ */

export function DtcTab() {
  const dtcFlights = useMissionStore((s) => s.dtcFlights);
  const sessionId = useMissionStore((s) => s.sessionId);

  // SOP integration — when active, the "Apply SOP" buttons in COMM and
  // Presets subtabs synthesize both Hornet radios from this. We read
  // sops + activeId as scalars (React 19 / useSyncExternalStore won't
  // tolerate object-returning selectors).
  const sops = useSopStore((s) => s.sops);
  const activeSopId = useSopStore((s) => s.activeId);
  const activeSop = useMemo(
    () => (activeSopId ? sops.find((s) => s.id === activeSopId) ?? null : null),
    [activeSopId, sops],
  );

  const [selectedFlight, setSelectedFlight] = useState<string>(dtcFlights[0] ?? '');
  const [dtcData, setDtcData] = useState<DtcData | null>(null);

  // DTC clipboard for cross-flight copy/paste (v0.9.38). Lives in
  // tab-level state so the buffer survives switching between
  // flights, but resets when the user leaves the DTC tab. Stores
  // the source flight name alongside the data so the paste UI
  // can show "Pasted from Bengal 1" feedback.
  const [dtcClipboard, setDtcClipboard] = useState<{
    sourceFlight: string;
    data: DtcData;
  } | null>(null);
  const [clipboardMsg, setClipboardMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<SubTab>('comm');
  const [exporting, setExporting] = useState(false);
  const [steerNotes, setSteerNotes] = useState<Record<number, string>>({});
  const [templateMsg, setTemplateMsg] = useState('');
  const [sopApplyMsg, setSopApplyMsg] = useState('');

  const handleLoad = useCallback(async () => {
    if (!sessionId || !selectedFlight) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await dtcPreview(sessionId, selectedFlight);
      const raw = resp.dtc?.data;
      setDtcData(raw ? normalizeLoadedDtc(raw) : null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load DTC');
    } finally {
      setLoading(false);
    }
  }, [sessionId, selectedFlight]);

  const updateComm = useCallback((radio: 'COMM1' | 'COMM2', channelKey: string, field: keyof CommChannel, value: string) => {
    setDtcData((prev) => {
      if (!prev) return prev;
      const radioData = { ...prev.COMM[radio] };
      radioData[channelKey] = { ...radioData[channelKey], [field]: value };
      return { ...prev, COMM: { ...prev.COMM, [radio]: radioData } };
    });
  }, []);

  const updateCmds = useCallback((program: string, field: keyof CmdsProgram, value: number) => {
    setDtcData((prev) => {
      if (!prev) return prev;
      const cmds = { ...prev.CMDS };
      cmds[program] = { ...cmds[program], [field]: value };
      return { ...prev, CMDS: cmds };
    });
  }, []);

  const updateNav = useCallback((section: 'TACAN' | 'ICLS' | 'ACLS', field: string, value: unknown) => {
    setDtcData((prev) => {
      if (!prev) return prev;
      const settings = { ...prev.WYPT.NAV_SETTINGS };
      if (section === 'TACAN') {
        settings.TACAN = { ...settings.TACAN, [field]: value };
      } else if (section === 'ICLS') {
        settings.ICLS = { ...settings.ICLS, [field]: value };
      } else if (section === 'ACLS') {
        settings.ACLS = { ...(settings.ACLS ?? { frequency: '', enabled: false }), [field]: value };
      }
      return { ...prev, WYPT: { ...prev.WYPT, NAV_SETTINGS: settings } };
    });
  }, []);

  // NAV extras (Altitude Warning / Home WP / A-A WP) — real-keyed sub-objects on
  // NAV_SETTINGS that the builder emits and the export reconcile merges back.
  const updateNavExtra = useCallback((section: 'Altitude_Warning' | 'Home_Waypoint' | 'AA_Waypoint', field: string, value: unknown) => {
    setDtcData((prev) => {
      if (!prev) return prev;
      const ns = prev.WYPT.NAV_SETTINGS as NavSettings;
      const cur = (ns[section] ?? {}) as Record<string, unknown>;
      return {
        ...prev,
        WYPT: { ...prev.WYPT, NAV_SETTINGS: { ...ns, [section]: { ...cur, [field]: value } } },
      };
    });
  }, []);

  /**
   * Overwrites both COMM radios with channels synthesized from the active
   * SOP. Existing channels not produced by the SOP are preserved on each
   * radio so a partial SOP doesn't blow away pilot edits.
   */
  const applySopComms = useCallback(
    (target: 'both' | 'COMM1' | 'COMM2' = 'both') => {
      if (!activeSop) return;
      // v1.19.77 — comm plan button maps win over the legacy synthesis
      // so the DTC and the Radio tab generate the SAME ladder.
      const built = buildCommsFromPlan(activeSop) ?? buildSopComms(activeSop);
      setDtcData((prev) => {
        if (!prev) return prev;
        const nextComm1 =
          target === 'both' || target === 'COMM1'
            ? { ...prev.COMM.COMM1, ...built.COMM1 }
            : prev.COMM.COMM1;
        const nextComm2 =
          target === 'both' || target === 'COMM2'
            ? { ...prev.COMM.COMM2, ...built.COMM2 }
            : prev.COMM.COMM2;
        return { ...prev, COMM: { COMM1: nextComm1, COMM2: nextComm2 } };
      });
      const summary =
        target === 'both'
          ? `COMM1 (${built.filledCh1} ch) + COMM2 (${built.filledCh2} ch)`
          : target === 'COMM1'
          ? `COMM1 (${built.filledCh1} ch)`
          : `COMM2 (${built.filledCh2} ch)`;
      setSopApplyMsg(`Applied SOP "${activeSop.name}" → ${summary}`);
      setTemplateMsg('');
      setTimeout(() => setSopApplyMsg(''), 3500);
    },
    [activeSop],
  );

  /**
   * One-click "Auto-Setup DTC" (v0.9.78). Fills everything we can derive
   * for the loaded flight in a single action, so the pilot doesn't have
   * to walk every subtab:
   *   COMM  — from the active SOP (both radios) if one is loaded, else a
   *           sensible default frequency pack on COMM1.
   *   CMDS  — a balanced default chaff/flare program set, but only when
   *           CMDS is still empty/all-zero (never clobbers tuned programs).
   *   NAV   — flips TACAN/ICLS on when a channel is present but disabled
   *           (the backend usually fills the channel from the carrier;
   *           this just switches it on).
   * Everything MERGES over existing values — it won't wipe pilot edits.
   * Waypoints already come from the mission route, so they're untouched.
   */
  const handleAutoSetup = useCallback(() => {
    if (!dtcData) return;
    const did: string[] = [];
    let next: DtcData = {
      ...dtcData,
      COMM: { ...dtcData.COMM },
      CMDS: { ...(dtcData.CMDS ?? {}) },
    };

    // 1) COMM — comm plan wins over legacy synthesis (v1.19.77)
    if (activeSop) {
      const built = buildCommsFromPlan(activeSop) ?? buildSopComms(activeSop);
      next.COMM = {
        COMM1: { ...next.COMM.COMM1, ...built.COMM1 },
        COMM2: { ...next.COMM.COMM2, ...built.COMM2 },
      };
      did.push(`COMM ← SOP "${activeSop.name}" (${built.filledCh1}+${built.filledCh2} ch)`);
    } else {
      const pack = FREQ_PRESET_PACKS[0]; // Carrier Strike — broad default
      const radio = { ...next.COMM.COMM1 };
      for (const ch of pack.channels) {
        radio[`Channel_${ch.ch}`] = { frequency: ch.freq, modulation: ch.mod, name: ch.name };
      }
      next.COMM = { ...next.COMM, COMM1: radio };
      did.push(`COMM1 ← "${pack.name}" pack (no SOP active)`);
    }

    // 2) CMDS — only fill when nothing meaningful is set yet
    const cmds = next.CMDS ?? {};
    const cmdsEmpty = Object.keys(cmds).length === 0
      || Object.values(cmds).every((p) => !p || (p.chaffQty === 0 && p.flareQty === 0));
    if (cmdsEmpty) {
      const tpl = DTC_TEMPLATES[0]; // Carrier Day Strike — balanced
      next.CMDS = { ...cmds, ...(tpl.data.CMDS as Record<string, CmdsProgram>) };
      did.push(`CMDS ← "${tpl.name}"`);
    } else {
      did.push('CMDS kept (already set)');
    }

    // 3) NAV — switch on TACAN/ICLS that have a channel but are off
    const nav = next.WYPT?.NAV_SETTINGS;
    if (nav) {
      const ns = { ...nav };
      let navTouched = false;
      if (ns.TACAN && ns.TACAN.channel > 0 && !ns.TACAN.enabled) {
        ns.TACAN = { ...ns.TACAN, enabled: true }; navTouched = true;
      }
      if (ns.ICLS && ns.ICLS.channel > 0 && !ns.ICLS.enabled) {
        ns.ICLS = { ...ns.ICLS, enabled: true }; navTouched = true;
      }
      if (navTouched) {
        next = { ...next, WYPT: { ...next.WYPT, NAV_SETTINGS: ns } };
        did.push('NAV TACAN/ICLS enabled');
      }
    }

    setDtcData(next);
    setSopApplyMsg(`Auto-Setup: ${did.join(' · ')}`);
    setTemplateMsg('');
    setTimeout(() => setSopApplyMsg(''), 6000);
  }, [dtcData, activeSop]);

  const handleExport = useCallback(async () => {
    if (!sessionId || !selectedFlight || !dtcData) return;
    setExporting(true);
    setError(null);
    try {
      const blob = await dtcGenerate(sessionId, selectedFlight, dtcData);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedFlight}.dtc`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }, [sessionId, selectedFlight, dtcData]);

  // One .dtc per player flight in a single zip, built server-side in one call
  // with a deconflicted A/A (Y-band) TACAN auto-assigned per flight. (v1.19.155)
  // Batch is the "all flights, hands-off" path — per-flight hand edits still
  // go through the single-flight Generate button.
  const [exportingAll, setExportingAll] = useState(false);
  const handleExportAll = useCallback(async () => {
    if (!sessionId || dtcFlights.length === 0) return;
    setExportingAll(true);
    setError(null);
    try {
      const blob = await dtcBatch(sessionId, dtcFlights);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'DTC_all_flights.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Batch export failed');
    } finally {
      setExportingAll(false);
    }
  }, [sessionId, dtcFlights]);

  if (dtcFlights.length === 0) {
    return (
      <div style={{ color: '#9ba5b2', fontSize: 15, padding: 20 }}>
        No F/A-18C flights found in this mission for DTC generation.
      </div>
    );
  }

  return (
    <div>
      <TabHelp tabKey="dtc">
        The <b>Data Transfer Cartridge</b> pre-loads your F/A-18C's mission computer — waypoints & sequences, comm presets, TACAN, CMDS programs, RWR priorities, and the SA / threat picture. It's built here from your route + active SOP; <b>download the .dtc</b> and import it in-jet so you spawn already programmed. The sub-tabs group it by system.
      </TabHelp>
      {/* Header */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: '#e4e8ed' }}>
            F/A-18C DTC Builder
          </h2>
          {activeSop && (
            <span
              title={`Active SOP: ${activeSop.name}. Use "Apply SOP" on the COMM tab to fill both radios.`}
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                background: '#1a3a1a',
                border: '1px solid #2a5a2a',
                color: '#3fb950',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: 0.5,
              }}
            >
              SOP
            </span>
          )}
        </div>
        <p style={{ margin: '4px 0 0', fontSize: 13, color: '#9ba5b2' }}>
          Load, edit, and export Data Transfer Cartridge files for Hornet flights.
        </p>
      </div>

      {/* Flight selector + Load */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <label style={{ color: '#c1c8d1', fontSize: 14 }}>Flight:</label>
        <select
          value={selectedFlight}
          onChange={(e) => { setSelectedFlight(e.target.value); setDtcData(null); }}
          style={selectStyle}
        >
          {dtcFlights.map((f) => (
            <option key={f} value={f}>{f}</option>
          ))}
        </select>
        <button onClick={handleLoad} disabled={loading} style={btnStyle}>
          {loading ? 'Loading...' : 'Load DTC'}
        </button>
        {dtcData && (
          <>
            <button onClick={handleExportAll} disabled={exportingAll}
                    title="Build a .dtc for every player flight in one zip, each with a deconflicted A/A (Y-band) TACAN auto-assigned"
                    style={{ ...btnStyle }}>
              {exportingAll ? 'Exporting all…' : 'Export all + auto-TACAN (.zip)'}
            </button>
            <button onClick={handleExport} disabled={exporting} style={{ ...btnStyle, background: '#1a4a2a', borderColor: '#2a6a3a' }}>
              {exporting ? 'Exporting...' : 'Export .dtc'}
            </button>
          </>
        )}

        {/* Copy/Paste DTC across flights (v0.9.38). Copy stages
            the current dtcData in a tab-scoped clipboard;
            Paste applies it to the currently-loaded flight,
            wholesale. Useful for "I already configured Bengal 1
            with all my COMMs / CMDS / waypoints — copy that
            same setup to Hawk 2 / 3 / 4 instead of re-typing." */}
        {dtcData && (
          <button
            onClick={() => {
              setDtcClipboard({ sourceFlight: selectedFlight, data: dtcData });
              setClipboardMsg(`Copied DTC from ${selectedFlight}`);
              setTimeout(() => setClipboardMsg(null), 3000);
            }}
            style={{ ...btnStyle, background: '#191e26', borderColor: '#4a9eff', color: '#4a9eff' }}
            title="Copy this flight's full DTC (COMM, CMDS, waypoints, NAV) to the clipboard"
          >
            <Icon name="clipboard" /> Copy DTC
          </button>
        )}
        {dtcData && dtcClipboard && dtcClipboard.sourceFlight !== selectedFlight && (
          <button
            onClick={() => {
              if (!confirm(
                `Paste DTC from "${dtcClipboard.sourceFlight}" onto "${selectedFlight}"?\n\n` +
                `This replaces COMM, CMDS, waypoints, and NAV settings on the current flight.`,
              )) return;
              setDtcData(dtcClipboard.data);
              setClipboardMsg(`Pasted DTC from ${dtcClipboard.sourceFlight} → ${selectedFlight}`);
              setTimeout(() => setClipboardMsg(null), 3000);
            }}
            style={{ ...btnStyle, background: '#191e26', borderColor: '#3fb950', color: '#3fb950' }}
            title={`Paste the DTC copied from "${dtcClipboard.sourceFlight}"`}
          >
            <Icon name="download" /> Paste DTC
          </button>
        )}
        {clipboardMsg && (
          <span style={{ color: '#3fb950', fontSize: 12, marginLeft: 8 }}>
            ✓ {clipboardMsg}
          </span>
        )}
      </div>

      {error && (
        <div style={{ color: '#d95050', fontSize: 14, marginBottom: 12 }}>{error}</div>
      )}

      {sopApplyMsg && (
        <div
          style={{
            color: '#3fb950',
            fontSize: 12,
            padding: '6px 12px',
            background: '#0b0e12',
            borderRadius: 8,
            border: '1px solid #1a3a1a',
            marginBottom: 12,
          }}
        >
          ✓ {sopApplyMsg}
        </div>
      )}

      {!dtcData && !loading && (
        <div style={{ color: '#9ba5b2', fontSize: 14, padding: 20 }}>
          Select a flight and click "Load DTC" to begin editing.
        </div>
      )}

      {dtcData && (
        <>
          {/* Auto-Setup — one click fills COMM + CMDS (+ enables nav) so
              the pilot doesn't have to walk every subtab. Merges over
              existing values; never wipes edits. (v0.9.78) */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12,
            padding: '8px 12px', background: 'rgba(74, 158, 255, 0.06)',
            border: '1px solid rgba(74, 158, 255, 0.28)', borderRadius: 8,
          }}>
            <button
              onClick={handleAutoSetup}
              style={{ ...btnStyle, background: '#4a9eff', borderColor: '#4a9eff', color: '#06121f', fontWeight: 600 }}
              title="Fill COMM (from the active SOP, or a default pack), a balanced CMDS program, and switch on TACAN/ICLS — in one click. Merges over existing values; doesn't wipe your edits."
            >
              <Icon name="bolt" /> Auto-Setup DTC
            </button>
            <span style={{ fontSize: 12, color: '#c1c8d1', flex: 1 }}>
              Fills COMM + CMDS and enables nav from{' '}
              <strong style={{ color: '#e4e8ed' }}>
                {activeSop ? `SOP "${activeSop.name}"` : 'sensible defaults'}
              </strong>{' '}
              in one click. Merges — won't overwrite channels/programs you've already set.
            </span>
          </div>

          {/* Sub-tab navigation */}
          <div style={{ display: 'flex', gap: 0, marginBottom: 16, borderBottom: '1px solid #28303b', flexWrap: 'wrap' }}>
            {([
              { key: 'comm', label: 'COMM' },
              { key: 'cmds', label: 'CMDS' },
              { key: 'waypoints', label: 'Waypoints' },
              { key: 'nav', label: 'NAV' },
              { key: 'fuel', label: 'Fuel' },
              { key: 'sa', label: 'SA' },
              { key: 'rwr', label: 'RWR' },
              { key: 'autocm', label: 'Auto-CM' },
              { key: 'tools', label: 'Tools' },
              { key: 'presets', label: 'Presets' },
            ] as { key: SubTab; label: string }[]).map((t) => (
              <button
                key={t.key}
                onClick={() => setSubTab(t.key)}
                style={{
                  background: subTab === t.key ? '#191e26' : 'transparent',
                  border: 'none',
                  borderBottom: subTab === t.key ? '2px solid #4a9eff' : '2px solid transparent',
                  color: subTab === t.key ? '#e4e8ed' : '#9ba5b2',
                  cursor: 'pointer',
                  fontSize: 14,
                  fontFamily: 'inherit',
                  padding: '8px 16px',
                  fontWeight: subTab === t.key ? 600 : 400,
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* v1.19.67 — display:none so sub-tab state survives switching.
              Particularly important for CommSubTab + WaypointsSubTab which
              carry steer-notes / preset-form state that's annoying to
              re-enter after a stray click on a sibling sub-tab. */}
          <div style={{ display: subTab === 'comm' ? 'block' : 'none' }}>
            <CommSubTab
              data={dtcData.COMM}
              onUpdate={updateComm}
              activeSop={activeSop}
              onApplySop={applySopComms}
            />
          </div>
          <div style={{ display: subTab === 'cmds' ? 'block' : 'none' }}>
            <CmdsSubTab data={dtcData.CMDS ?? {}} onUpdate={updateCmds} />
          </div>
          <div style={{ display: subTab === 'waypoints' ? 'block' : 'none' }}>
            <WaypointsSubTab data={dtcData.WYPT?.NAV_PTS ?? []} steerNotes={steerNotes} setSteerNotes={setSteerNotes} setDtcData={setDtcData} />
          </div>
          <div style={{ display: subTab === 'nav' ? 'block' : 'none' }}>
            <NavSubTab data={dtcData.WYPT?.NAV_SETTINGS ?? { TACAN: { channel: 1, band: 'X', mode: 'T-R', enabled: false }, ICLS: { channel: 1, enabled: false } }} onUpdate={updateNav} onUpdateExtra={updateNavExtra} selectedFlight={selectedFlight} />
          </div>
          <div style={{ display: subTab === 'fuel' ? 'block' : 'none' }}>
            <FuelPlannerSubTab waypoints={dtcData.WYPT?.NAV_PTS ?? []} />
          </div>
          <div style={{ display: subTab === 'sa' ? 'block' : 'none' }}>
            <SaSubTab data={dtcData.SA} navPts={(dtcData.WYPT?.NAV_PTS ?? []) as unknown as SaWaypoint[]} setDtcData={setDtcData} />
          </div>
          <div style={{ display: subTab === 'rwr' ? 'block' : 'none' }}>
            <RwrSubTab data={dtcData.ALR67?.RWR} setDtcData={setDtcData} />
          </div>
          <div style={{ display: subTab === 'autocm' ? 'block' : 'none' }}>
            <AutoCmSubTab data={dtcData.ALR67?.CMDS?.CMDS_Threat_table} setDtcData={setDtcData} />
          </div>
          <div style={{ display: subTab === 'tools' ? 'block' : 'none' }}>
            <ToolsSubTab waypoints={dtcData.WYPT?.NAV_PTS ?? []} dtcData={dtcData} setDtcData={setDtcData} selectedFlight={selectedFlight} />
          </div>
          <div style={{ display: subTab === 'presets' ? 'block' : 'none' }}>
            <PresetsSubTab
              setDtcData={setDtcData}
              templateMsg={templateMsg}
              setTemplateMsg={setTemplateMsg}
              activeSop={activeSop}
              onApplySop={applySopComms}
            />
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* COMM sub-tab                                                        */
/* ------------------------------------------------------------------ */

function CommSubTab({ data, onUpdate, activeSop, onApplySop }: {
  data: { COMM1: CommRadio; COMM2: CommRadio };
  onUpdate: (radio: 'COMM1' | 'COMM2', channelKey: string, field: keyof CommChannel, value: string) => void;
  activeSop: SOP | null;
  onApplySop: (target?: 'both' | 'COMM1' | 'COMM2') => void;
}) {
  return (
    <div>
      {/* SOP auto-fill row — only shows when an SOP is active. Three buttons:
          fill both radios, just COMM1, or just COMM2. Buttons merge over
          existing channels rather than wiping them. */}
      {activeSop && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 12px',
            marginBottom: 12,
            background: '#0b0e12',
            border: '1px solid #1a3a1a',
            borderRadius: 8,
          }}
        >
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 6,
              background: '#1a3a1a',
              border: '1px solid #2a5a2a',
              color: '#3fb950',
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: 0.5,
            }}
          >
            SOP
          </span>
          <span style={{ color: '#c1c8d1', fontSize: 12, flex: 1 }}>
            Apply <strong style={{ color: '#e4e8ed' }}>{activeSop.name}</strong> — COMM1 = squadron flights + tanker, COMM2 = mission services. GUARD anchored on Ch 20 of both.
          </span>
          <button
            onClick={() => onApplySop('both')}
            style={{
              background: '#1a3a1a',
              border: '1px solid #2a5a2a',
              borderRadius: 6,
              color: '#3fb950',
              cursor: 'pointer',
              fontSize: 12,
              padding: '5px 12px',
              fontWeight: 600,
            }}
          >
            Apply SOP (Both)
          </button>
          <button
            onClick={() => onApplySop('COMM1')}
            style={{
              background: '#191e26',
              border: '1px solid #28303b',
              borderRadius: 6,
              color: '#9ba5b2',
              cursor: 'pointer',
              fontSize: 11,
              padding: '5px 10px',
            }}
          >
            COMM1 only
          </button>
          <button
            onClick={() => onApplySop('COMM2')}
            style={{
              background: '#191e26',
              border: '1px solid #28303b',
              borderRadius: 6,
              color: '#9ba5b2',
              cursor: 'pointer',
              fontSize: 11,
              padding: '5px 10px',
            }}
          >
            COMM2 only
          </button>
        </div>
      )}

      {/* Radio tables */}
      <div style={{ display: 'flex', gap: 24 }}>
        {(['COMM1', 'COMM2'] as const).map((radio) => (
          <div key={radio} style={{ flex: 1 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 600, color: '#c1c8d1' }}>{radio}</h3>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e4e8ed' }}>
              <thead>
                <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116' }}>
                  <th style={thStyle}>Ch</th>
                  <th style={thStyle}>Name</th>
                  <th style={thStyle}>Freq (MHz)</th>
                  <th style={thStyle}>Mod</th>
                </tr>
              </thead>
              <tbody>
                {COMM_CHANNELS.map((chKey) => {
                  const ch = data[radio]?.[chKey] ?? { frequency: '', modulation: 'AM', name: '' };
                  return (
                    <tr key={chKey} style={{ borderBottom: '1px solid #191e26' }}>
                      <td style={{ ...tdStyle, color: '#9ba5b2', fontFamily: "'B612 Mono', monospace", width: 40 }}>
                        {channelLabel(chKey)}
                      </td>
                      <td style={tdStyle}>
                        <input
                          value={ch.name ?? ''}
                          onChange={(e) => onUpdate(radio, chKey, 'name', e.target.value)}
                          style={{ ...monoInputStyle, width: '100%' }}
                        />
                      </td>
                      <td style={tdStyle}>
                        <input
                          value={ch.frequency ?? ''}
                          onChange={(e) => onUpdate(radio, chKey, 'frequency', e.target.value)}
                          style={{ ...monoInputStyle, width: 90 }}
                        />
                      </td>
                      <td style={tdStyle}>
                        <select
                          value={ch.modulation ?? 'AM'}
                          onChange={(e) => onUpdate(radio, chKey, 'modulation', e.target.value)}
                          style={{ ...selectStyle, fontSize: 13, padding: '3px 4px' }}
                        >
                          <option value="AM">AM</option>
                          <option value="FM">FM</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* CMDS sub-tab                                                        */
/* ------------------------------------------------------------------ */

const CMDS_AUTOFILL: Record<string, CmdsProgram> = {
  AUTO_1: { chaffQty: 2, chaffInterval: 0.5, flareQty: 2, flareInterval: 0.5 },
  AUTO_2: { chaffQty: 4, chaffInterval: 1.0, flareQty: 4, flareInterval: 1.0 },
  AUTO_3: { chaffQty: 1, chaffInterval: 1.0, flareQty: 1, flareInterval: 1.0 },
  MAN_1: { chaffQty: 1, chaffInterval: 0.2, flareQty: 1, flareInterval: 0.2 },
  MAN_2: { chaffQty: 6, chaffInterval: 0.5, flareQty: 0, flareInterval: 0 },
  MAN_3: { chaffQty: 0, chaffInterval: 0, flareQty: 6, flareInterval: 0.5 },
  MAN_4: { chaffQty: 10, chaffInterval: 0.2, flareQty: 0, flareInterval: 0 },
  MAN_5: { chaffQty: 0, chaffInterval: 0, flareQty: 10, flareInterval: 0.2 },
  MAN_6: { chaffQty: 2, chaffInterval: 0.5, flareQty: 2, flareInterval: 0.5 },
  BYP: { chaffQty: 1, chaffInterval: 0.5, flareQty: 1, flareInterval: 0.5 },
};

function CmdsSubTab({ data, onUpdate }: {
  data: Record<string, CmdsProgram>;
  onUpdate: (program: string, field: keyof CmdsProgram, value: number) => void;
}) {
  const handleAutoFill = () => {
    for (const [prog, vals] of Object.entries(CMDS_AUTOFILL)) {
      onUpdate(prog, 'chaffQty', vals.chaffQty);
      onUpdate(prog, 'chaffInterval', vals.chaffInterval);
      onUpdate(prog, 'flareQty', vals.flareQty);
      onUpdate(prog, 'flareInterval', vals.flareInterval);
    }
  };

  return (
    <>
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
      <button onClick={handleAutoFill} style={{
        background: '#37414f', border: '1px solid #2a5a8a', borderRadius: 6,
        color: '#6ab4f0', padding: '5px 14px', fontSize: 12, cursor: 'pointer',
        fontWeight: 600,
      }}>
        Auto Fill
      </button>
    </div>
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e4e8ed', maxWidth: 760 }}>
      <thead>
        <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116' }}>
          <th style={thStyle}>Program</th>
          <th style={thStyle}>Chaff Qty</th>
          <th style={thStyle}>Chaff Interval</th>
          <th style={thStyle}>Flare Qty</th>
          <th style={thStyle}>Flare Interval</th>
          {/* v0.9.37 — total expendables per program button-press
              (chaff + flare). Helps the user see at a glance how
              loud each program is before settling on the loadout. */}
          <th style={thStyle} title="Chaff + Flare per program activation">Total</th>
        </tr>
      </thead>
      <tbody>
        {CMDS_PROGRAMS.map((prog) => {
          const p = data[prog] ?? { chaffQty: 0, chaffInterval: 0, flareQty: 0, flareInterval: 0 };
          const rowTotal = (p.chaffQty || 0) + (p.flareQty || 0);
          return (
            <tr key={prog} style={{ borderBottom: '1px solid #191e26' }}>
              <td style={{ ...tdStyle, color: '#c1c8d1', fontWeight: 600 }}>{programLabel(prog)}</td>
              <td style={tdStyle}>
                <input
                  type="number"
                  value={p.chaffQty}
                  onChange={(e) => onUpdate(prog, 'chaffQty', Number(e.target.value))}
                  style={{ ...monoInputStyle, width: 60 }}
                />
              </td>
              <td style={tdStyle}>
                <input
                  type="number"
                  step="0.1"
                  value={p.chaffInterval}
                  onChange={(e) => onUpdate(prog, 'chaffInterval', Number(e.target.value))}
                  style={{ ...monoInputStyle, width: 70 }}
                />
              </td>
              <td style={tdStyle}>
                <input
                  type="number"
                  value={p.flareQty}
                  onChange={(e) => onUpdate(prog, 'flareQty', Number(e.target.value))}
                  style={{ ...monoInputStyle, width: 60 }}
                />
              </td>
              <td style={tdStyle}>
                <input
                  type="number"
                  step="0.1"
                  value={p.flareInterval}
                  onChange={(e) => onUpdate(prog, 'flareInterval', Number(e.target.value))}
                  style={{ ...monoInputStyle, width: 70 }}
                />
              </td>
              <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace",
                color: rowTotal === 0 ? '#56616f' : '#e4e8ed', fontWeight: 600 }}>
                {rowTotal}
              </td>
            </tr>
          );
        })}
        {/* Column totals row — sum across every program. Useful for
            "if I burn through every program once, here's the ammo
            cost" quick math. Right-aligned faded for visual weight. */}
        <tr style={{ borderTop: '2px solid #28303b', background: '#0b0e12' }}>
          <td style={{ ...tdStyle, color: '#7d8795', fontWeight: 600,
            textTransform: 'uppercase', fontSize: 11, letterSpacing: 0.5 }}>
            Total
          </td>
          {(() => {
            const sumChaff = CMDS_PROGRAMS.reduce(
              (s, prog) => s + (data[prog]?.chaffQty || 0), 0);
            const sumFlare = CMDS_PROGRAMS.reduce(
              (s, prog) => s + (data[prog]?.flareQty || 0), 0);
            return (
              <>
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace",
                  color: '#e4e8ed', fontWeight: 600 }}>{sumChaff}</td>
                <td style={tdStyle} />
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace",
                  color: '#e4e8ed', fontWeight: 600 }}>{sumFlare}</td>
                <td style={tdStyle} />
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace",
                  color: '#fbb941', fontWeight: 700 }}>{sumChaff + sumFlare}</td>
              </>
            );
          })()}
        </tr>
      </tbody>
    </table>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Waypoints sub-tab — name + offset-aimpoint editor                   */
/* ------------------------------------------------------------------ */

/** Leg distance in nm between two NAV points using DCS world x/y (metres). */
function wpLegNm(a: NavPoint, b: NavPoint): number {
  if (a?.x == null || a?.y == null || b?.x == null || b?.y == null) return 0;
  return Math.hypot((b.x as number) - (a.x as number), (b.y as number) - (a.y as number)) / 1852;
}
const wpNumOf = (wp: NavPoint, i: number) => wp.wypt_num ?? wp.number ?? i + 1;
const wpNameOf = (wp: NavPoint) => wp.text_note ?? wp.name ?? '';

function WaypointsSubTab({ data, steerNotes, setSteerNotes, setDtcData }: {
  data: NavPoint[];
  steerNotes: Record<number, string>;
  setSteerNotes: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  setDtcData: React.Dispatch<React.SetStateAction<DtcData | null>>;
}) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  // Leg distances from world x/y (the old lat/lon path was always blank because
  // real NAV_PTS carry x/y, not lat/lon). Hook runs before any early return.
  const distances = useMemo(() => {
    const dists: number[] = [0];
    for (let i = 1; i < data.length; i++) dists.push(wpLegNm(data[i - 1], data[i]));
    return dists;
  }, [data]);

  if (data.length === 0) {
    return <div style={{ color: '#9ba5b2', fontSize: 14 }}>No waypoints in DTC data.</div>;
  }

  const totalDist = distances.reduce((s, d) => s + d, 0);

  // Patch one waypoint (matched by wypt_num) in the shared dtcData NAV_PTS.
  const patchWp = (wnum: number, patch: Partial<NavPoint>) =>
    setDtcData((prev) => {
      if (!prev?.WYPT?.NAV_PTS) return prev;
      const nav = prev.WYPT.NAV_PTS.map((wp, i) =>
        wpNumOf(wp, i) === wnum ? { ...wp, ...patch } : wp,
      );
      return { ...prev, WYPT: { ...prev.WYPT, NAV_PTS: nav } };
    });

  const toggle = (wnum: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(wnum)) next.delete(wnum); else next.add(wnum);
      return next;
    });

  return (
    <div>
      <div style={{ display: 'flex', gap: 16, marginBottom: 12 }}>
        <span style={{ color: '#9ba5b2', fontSize: 12 }}>
          {data.length} waypoints · Total: <strong style={{ color: '#e4e8ed' }}>{totalDist.toFixed(1)} nm</strong>
          {' '}· click <strong style={{ color: '#d29922' }}>OA</strong> to set an offset aimpoint / sensor slave
        </span>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e4e8ed' }}>
        <thead>
          <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116' }}>
            <th style={{ ...thStyle, width: 36 }}>#</th>
            <th style={thStyle}>Name</th>
            <th style={thStyle}>Alt (ft)</th>
            <th style={{ ...thStyle, width: 70 }}>Leg nm</th>
            <th style={{ ...thStyle, width: 60 }}>OA</th>
            <th style={thStyle}>Notes</th>
          </tr>
        </thead>
        <tbody>
          {data.map((wp, i) => {
            const wpNum = wpNumOf(wp, i);
            const isOpen = expanded.has(wpNum);
            const oaActive = !!wp.isOA || !!wp.R1 || !!wp.R2 || !!wp.R3;
            return (
              <Fragment key={wpNum}>
                <tr style={{ borderBottom: isOpen ? 'none' : '1px solid #191e26' }}>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#9ba5b2' }}>{wpNum}</td>
                  <td style={tdStyle}>
                    <input
                      value={wpNameOf(wp)}
                      onChange={(e) => patchWp(wpNum, { text_note: e.target.value })}
                      style={{ ...monoInputStyle, width: '100%', fontFamily: 'inherit' }}
                    />
                  </td>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace" }}>{wp.alt}</td>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: distances[i] > 0 ? '#d29922' : '#28303b', fontSize: 12 }}>
                    {distances[i] > 0 ? distances[i].toFixed(1) : '—'}
                  </td>
                  <td style={tdStyle}>
                    <button
                      onClick={() => toggle(wpNum)}
                      title="Offset aimpoint + sensor-slave (R1/R2/R3)"
                      style={{
                        background: oaActive ? '#3a3018' : '#191e26',
                        border: `1px solid ${oaActive ? '#fbb941' : '#28303b'}`,
                        borderRadius: 6, color: oaActive ? '#fbb941' : '#9ba5b2',
                        cursor: 'pointer', fontSize: 11, padding: '3px 8px', fontWeight: 600,
                      }}
                    >
                      OA {isOpen ? '▲' : '▼'}
                    </button>
                  </td>
                  <td style={tdStyle}>
                    <input
                      value={steerNotes[wpNum] ?? ''}
                      onChange={(e) => setSteerNotes((prev) => ({ ...prev, [wpNum]: e.target.value }))}
                      placeholder="IP, push, fence in..."
                      style={{ ...monoInputStyle, width: '100%', fontSize: 11, fontFamily: 'inherit', color: '#c1c8d1' }}
                    />
                  </td>
                </tr>
                {isOpen && (
                  <tr style={{ borderBottom: '1px solid #191e26', background: '#0b0e12' }}>
                    <td />
                    <td colSpan={5} style={{ padding: '8px 6px' }}>
                      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                        <label style={{ ...fieldLabelStyle, cursor: 'pointer', flexDirection: 'row', gap: 4 }}>
                          <input type="checkbox" checked={!!wp.isOA} onChange={(e) => patchWp(wpNum, { isOA: e.target.checked })} />
                          Offset
                        </label>
                        <label style={fieldLabelStyle}>
                          Brg °
                          <input type="number" value={wp.OA_Bearing ?? 0}
                            onChange={(e) => patchWp(wpNum, { OA_Bearing: Number(e.target.value) })}
                            style={{ ...monoInputStyle, width: 60 }} />
                        </label>
                        <label style={fieldLabelStyle}>
                          Rng
                          <input type="number" value={wp.OA_Range ?? 0}
                            onChange={(e) => patchWp(wpNum, { OA_Range: Number(e.target.value) })}
                            style={{ ...monoInputStyle, width: 60 }} />
                        </label>
                        <label style={fieldLabelStyle}>
                          Elev ft
                          <input type="number" value={wp.OA_Alt ?? 0}
                            onChange={(e) => patchWp(wpNum, { OA_Alt: Number(e.target.value) })}
                            style={{ ...monoInputStyle, width: 70 }} />
                        </label>
                        <span style={{ color: '#56616f', fontSize: 11, borderLeft: '1px solid #28303b', paddingLeft: 12 }}>Slave</span>
                        {(['R1', 'R2', 'R3'] as const).map((r) => (
                          <label key={r} style={{ ...fieldLabelStyle, cursor: 'pointer', flexDirection: 'row', gap: 4 }}>
                            <input type="checkbox" checked={!!wp[r]} onChange={(e) => patchWp(wpNum, { [r]: e.target.checked })} />
                            {r}
                          </label>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* NAV sub-tab                                                         */
/* ------------------------------------------------------------------ */

function NavSubTab({ data, onUpdate, onUpdateExtra, selectedFlight }: {
  data: NavSettings;
  onUpdate: (section: 'TACAN' | 'ICLS' | 'ACLS', field: string, value: unknown) => void;
  onUpdateExtra: (section: 'Altitude_Warning' | 'Home_Waypoint' | 'AA_Waypoint', field: string, value: unknown) => void;
  selectedFlight: string;
}) {
  // v1.19.66 — overlay staged TACAN/ICLS/frequency edits so this tab
  // reflects what the Carriers / Comm Cards panels have queued.
  const groups = useEffectiveGroups();
  const tacan = data.TACAN;
  const icls = data.ICLS;
  const acls = data.ACLS ?? { frequency: '', enabled: false };
  const altWarn = data.Altitude_Warning ?? { Warn_Alt_Baro: 0, Warn_Alt_Rdr: 0 };
  const homeWp = data.Home_Waypoint ?? { FPAS_HOME_WP: 1 };
  const aaWp = data.AA_Waypoint ?? { AA_WP_Enabled: false, AA_WP_Number: 0 };

  // Collect nav-relevant data from all mission groups
  const navRefs = useMemo(() => {
    const refs: { name: string; type: string; freq?: string; tacan?: string; icls?: string; isSelected?: boolean }[] = [];
    for (const g of groups) {
      const hasNav = g.tacan || g.icls || g.frequency;
      if (!hasNav) continue;
      const entry: typeof refs[0] = { name: g.groupName, type: g.category || '' };
      if (g.frequency) {
        const freqMhz = g.frequency >= 1e6 ? (g.frequency / 1e6).toFixed(3) : g.frequency.toFixed(3);
        entry.freq = `${freqMhz} ${g.modulation === 1 ? 'FM' : 'AM'}`;
      }
      if (g.tacan) entry.tacan = `${g.tacan.channel}${g.tacan.band}${g.tacan.callsign ? ' ' + g.tacan.callsign : ''}`;
      if (g.icls) entry.icls = `CH ${g.icls.channel}`;
      if (g.groupName === selectedFlight) entry.isSelected = true;
      refs.push(entry);
    }
    return refs;
  }, [groups, selectedFlight]);

  return (
    <div style={{ display: 'flex', gap: 20 }}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 500, flex: '1 1 auto' }}>
      {/* TACAN */}
      <fieldset style={fieldsetStyle}>
        <legend style={legendStyle}>TACAN</legend>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={fieldLabelStyle}>
            Channel
            <input
              type="number"
              min={1}
              max={126}
              value={tacan.channel}
              onChange={(e) => onUpdate('TACAN', 'channel', Number(e.target.value))}
              style={{ ...monoInputStyle, width: 60 }}
            />
          </label>
          <label style={fieldLabelStyle}>
            Band
            <select
              value={tacan.band}
              onChange={(e) => onUpdate('TACAN', 'band', e.target.value)}
              style={{ ...selectStyle, fontSize: 13, padding: '3px 4px' }}
            >
              <option value="X">X</option>
              <option value="Y">Y</option>
            </select>
          </label>
          <label style={fieldLabelStyle}>
            Mode
            <select
              value={tacan.mode}
              onChange={(e) => onUpdate('TACAN', 'mode', e.target.value)}
              style={{ ...selectStyle, fontSize: 13, padding: '3px 4px' }}
            >
              <option value="T-R">T-R</option>
              <option value="A-A">A-A</option>
            </select>
          </label>
          <label style={{ ...fieldLabelStyle, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={tacan.enabled}
              onChange={(e) => onUpdate('TACAN', 'enabled', e.target.checked)}
              style={{ marginRight: 4 }}
            />
            On
          </label>
        </div>
      </fieldset>

      {/* ICLS */}
      <fieldset style={fieldsetStyle}>
        <legend style={legendStyle}>ICLS</legend>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <label style={fieldLabelStyle}>
            Channel
            <input
              type="number"
              min={1}
              max={20}
              value={icls.channel}
              onChange={(e) => onUpdate('ICLS', 'channel', Number(e.target.value))}
              style={{ ...monoInputStyle, width: 60 }}
            />
          </label>
          <label style={{ ...fieldLabelStyle, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={icls.enabled}
              onChange={(e) => onUpdate('ICLS', 'enabled', e.target.checked)}
              style={{ marginRight: 4 }}
            />
            On
          </label>
        </div>
      </fieldset>

      {/* ACLS */}
      <fieldset style={fieldsetStyle}>
        <legend style={legendStyle}>ACLS</legend>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <label style={fieldLabelStyle}>
            Frequency
            <input
              value={acls.frequency}
              onChange={(e) => onUpdate('ACLS', 'frequency', e.target.value)}
              style={{ ...monoInputStyle, width: 100 }}
            />
          </label>
          <label style={{ ...fieldLabelStyle, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={acls.enabled}
              onChange={(e) => onUpdate('ACLS', 'enabled', e.target.checked)}
              style={{ marginRight: 4 }}
            />
            On
          </label>
        </div>
      </fieldset>

      {/* Altitude Warning — baro + radar altitude floors (ft). */}
      <fieldset style={fieldsetStyle}>
        <legend style={legendStyle}>Altitude Warning</legend>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={fieldLabelStyle}>
            Baro (ft)
            <input
              type="number"
              value={altWarn.Warn_Alt_Baro}
              onChange={(e) => onUpdateExtra('Altitude_Warning', 'Warn_Alt_Baro', Number(e.target.value))}
              style={{ ...monoInputStyle, width: 80 }}
            />
          </label>
          <label style={fieldLabelStyle}>
            Radar (ft)
            <input
              type="number"
              value={altWarn.Warn_Alt_Rdr}
              onChange={(e) => onUpdateExtra('Altitude_Warning', 'Warn_Alt_Rdr', Number(e.target.value))}
              style={{ ...monoInputStyle, width: 80 }}
            />
          </label>
        </div>
      </fieldset>

      {/* Home Waypoint + A-A Waypoint (datalink). */}
      <fieldset style={fieldsetStyle}>
        <legend style={legendStyle}>Home / A-A Waypoint</legend>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={fieldLabelStyle}>
            Home WP #
            <input
              type="number"
              min={0}
              value={homeWp.FPAS_HOME_WP}
              onChange={(e) => onUpdateExtra('Home_Waypoint', 'FPAS_HOME_WP', Number(e.target.value))}
              style={{ ...monoInputStyle, width: 60 }}
            />
          </label>
          <label style={fieldLabelStyle}>
            A-A WP #
            <input
              type="number"
              min={0}
              value={aaWp.AA_WP_Number}
              onChange={(e) => onUpdateExtra('AA_Waypoint', 'AA_WP_Number', Number(e.target.value))}
              style={{ ...monoInputStyle, width: 60 }}
            />
          </label>
          <label style={{ ...fieldLabelStyle, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={aaWp.AA_WP_Enabled}
              onChange={(e) => onUpdateExtra('AA_Waypoint', 'AA_WP_Enabled', e.target.checked)}
              style={{ marginRight: 4 }}
            />
            A-A On
          </label>
        </div>
      </fieldset>
    </div>

    {/* Mission Nav Reference */}
    {navRefs.length > 0 && (
      <div style={{
        flex: '1 1 300px', maxWidth: 420, background: '#0e1116',
        border: '1px solid #28303b', borderRadius: 8, padding: 12,
        maxHeight: 400, overflowY: 'auto', alignSelf: 'flex-start',
      }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#9ba5b2', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>
          Mission Nav Data
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b' }}>
              <th style={{ textAlign: 'left', padding: '4px 6px', fontWeight: 600 }}>Unit</th>
              <th style={{ textAlign: 'left', padding: '4px 6px', fontWeight: 600 }}>Freq</th>
              <th style={{ textAlign: 'left', padding: '4px 6px', fontWeight: 600 }}>TACAN</th>
              <th style={{ textAlign: 'left', padding: '4px 6px', fontWeight: 600 }}>ICLS</th>
            </tr>
          </thead>
          <tbody>
            {navRefs.map((r) => (
              <tr key={r.name} style={{
                borderBottom: '1px solid #191e26',
                background: r.isSelected ? 'rgba(74, 158, 255, 0.08)' : 'transparent',
              }}>
                <td style={{ padding: '4px 6px', color: r.isSelected ? '#6ab4f0' : '#c1c8d1', fontWeight: r.isSelected ? 600 : 400 }}>
                  {r.name}
                </td>
                <td style={{ padding: '4px 6px', color: '#e4e8ed', fontFamily: "'B612 Mono', monospace" }}>{r.freq || '-'}</td>
                <td style={{ padding: '4px 6px', color: '#d29922', fontFamily: "'B612 Mono', monospace" }}>{r.tacan || '-'}</td>
                <td style={{ padding: '4px 6px', color: '#3fb950', fontFamily: "'B612 Mono', monospace" }}>{r.icls || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Fuel Planner sub-tab                                                */
/* ------------------------------------------------------------------ */

function FuelPlannerSubTab({ waypoints }: { waypoints: NavPoint[] }) {
  // v1.19.66 — overlay staged TACAN/ICLS/frequency edits so this tab
  // reflects what the Carriers / Comm Cards panels have queued.
  const groups = useEffectiveGroups();

  // Find tankers in mission (groups with task "Refueling" or "Tanker")
  const tankers = useMemo(() => {
    return groups.filter((g) => !isParked(g) && (
      g.task === 'Refueling' || g.task === 'Tanker' ||
      g.groupName.toLowerCase().includes('tanker') || g.groupName.toLowerCase().includes('texaco') ||
      g.groupName.toLowerCase().includes('shell') || g.groupName.toLowerCase().includes('arco')
    )).map((g) => ({
      name: g.groupName,
      freq: g.frequency ? (g.frequency >= 1e6 ? (g.frequency / 1e6).toFixed(3) : g.frequency.toFixed(3)) + (g.modulation === 1 ? ' FM' : ' AM') : null,
      tacan: g.tacan ? `${g.tacan.channel}${g.tacan.band}${g.tacan.callsign ? ' ' + g.tacan.callsign : ''}` : null,
    }));
  }, [groups]);
  const [startFuel, setStartFuel] = useState(HORNET_INTERNAL_FUEL);
  const [bingo, setBingo] = useState(HORNET_BINGO_DEFAULT);
  const [groundSpeed, setGroundSpeed] = useState(420);
  const [burnRate, setBurnRate] = useState(DEFAULT_FUEL_BURN);

  const fuelPlan = useMemo(() => {
    const plan: { wpNum: number; name: string; legNm: number; legMin: number; fuelUsed: number; fuelRemaining: number }[] = [];
    let remaining = startFuel;

    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      // Real NAV_PTS carry world x/y, not lat/lon — leg from euclidean metres.
      const legNm = i > 0 ? wpLegNm(waypoints[i - 1], wp) : 0;
      const legMin = groundSpeed > 0 ? (legNm / groundSpeed) * 60 : 0;
      const fuelUsed = (burnRate / 60) * legMin;
      remaining -= fuelUsed;

      plan.push({
        wpNum: wpNumOf(wp, i),
        name: wpNameOf(wp) || `WP ${i + 1}`,
        legNm,
        legMin,
        fuelUsed,
        fuelRemaining: remaining,
      });
    }
    return plan;
  }, [waypoints, startFuel, groundSpeed, burnRate]);

  const totalDist = fuelPlan.reduce((s, p) => s + p.legNm, 0);
  const totalTime = fuelPlan.reduce((s, p) => s + p.legMin, 0);
  const totalBurn = startFuel - (fuelPlan.length > 0 ? fuelPlan[fuelPlan.length - 1].fuelRemaining : startFuel);

  return (
    <div>
      {/* Settings row */}
      <div style={{
        display: 'flex', gap: 16, marginBottom: 14, padding: '10px 12px',
        background: '#0b0e12', borderRadius: 8, border: '1px solid #14181f',
        flexWrap: 'wrap', alignItems: 'center',
      }}>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          Start Fuel (lbs)
          <input type="number" value={startFuel} onChange={(e) => setStartFuel(Number(e.target.value))}
            style={{ ...monoInputStyle, width: 80 }} />
        </label>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          Bingo (lbs)
          <input type="number" value={bingo} onChange={(e) => setBingo(Number(e.target.value))}
            style={{ ...monoInputStyle, width: 70 }} />
        </label>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          GS (kts)
          <input type="number" value={groundSpeed} onChange={(e) => setGroundSpeed(Number(e.target.value))}
            style={{ ...monoInputStyle, width: 60 }} />
        </label>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          Burn (lbs/hr)
          <input type="number" value={burnRate} onChange={(e) => setBurnRate(Number(e.target.value))}
            style={{ ...monoInputStyle, width: 70 }} />
        </label>
        <div style={{ display: 'flex', gap: 3, marginLeft: 4 }}>
          {BURN_PRESETS.map((p) => (
            <button key={p.label} onClick={() => setBurnRate(p.rate)}
              style={{
                background: burnRate === p.rate ? '#37414f' : '#191e26',
                border: `1px solid ${burnRate === p.rate ? '#2a5a8a' : '#28303b'}`,
                borderRadius: 4, color: burnRate === p.rate ? '#6ab4f0' : '#9ba5b2',
                fontSize: 10, padding: '3px 7px', cursor: 'pointer', fontWeight: 600,
              }}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary bar */}
      <div style={{
        display: 'flex', gap: 20, marginBottom: 14, padding: '8px 12px',
        background: '#191e26', borderRadius: 6, border: '1px solid #28303b',
      }}>
        <FuelStat label="Total Dist" value={`${totalDist.toFixed(1)} nm`} />
        <FuelStat label="Total Time" value={`${totalTime.toFixed(0)} min`} />
        <FuelStat label="Total Burn" value={`${totalBurn.toFixed(0)} lbs`} />
        <FuelStat label="Landing Fuel" value={`${(startFuel - totalBurn).toFixed(0)} lbs`}
          color={(startFuel - totalBurn) < bingo ? '#d95050' : (startFuel - totalBurn) < bingo * 1.3 ? '#d29922' : '#3fb950'} />
      </div>

      {/* Fuel plan table */}
      {waypoints.length === 0 ? (
        <div style={{ color: '#9ba5b2', fontSize: 14 }}>No waypoints — load DTC with waypoints first.</div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e4e8ed', maxWidth: 800 }}>
          <thead>
            <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116' }}>
              <th style={{ ...thStyle, width: 36 }}>#</th>
              <th style={thStyle}>Name</th>
              <th style={thStyle}>Leg (nm)</th>
              <th style={thStyle}>Time (min)</th>
              <th style={thStyle}>Fuel Used</th>
              <th style={thStyle}>Fuel Rem.</th>
            </tr>
          </thead>
          <tbody>
            {fuelPlan.map((leg) => {
              const belowBingo = leg.fuelRemaining < bingo;
              const nearBingo = leg.fuelRemaining < bingo * 1.3;
              return (
                <tr key={leg.wpNum} style={{ borderBottom: '1px solid #191e26' }}>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#9ba5b2' }}>{leg.wpNum}</td>
                  <td style={tdStyle}>{leg.name}</td>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace" }}>{leg.legNm > 0 ? leg.legNm.toFixed(1) : '—'}</td>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace" }}>{leg.legMin > 0 ? leg.legMin.toFixed(1) : '—'}</td>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace" }}>{leg.fuelUsed > 0 ? leg.fuelUsed.toFixed(0) : '—'}</td>
                  <td style={{
                    ...tdStyle, fontFamily: "'B612 Mono', monospace", fontWeight: 600,
                    color: belowBingo ? '#d95050' : nearBingo ? '#d29922' : '#3fb950',
                  }}>
                    {leg.fuelRemaining.toFixed(0)}
                    {belowBingo && <> <Icon name="warning" /> BINGO</>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {/* Visual fuel gauge */}
      <div style={{ marginTop: 16 }}>
        <div style={{ color: '#9ba5b2', fontSize: 12, marginBottom: 6 }}>Fuel Gauge</div>
        <div style={{
          height: 24, background: '#0b0e12', borderRadius: 6,
          border: '1px solid #28303b', position: 'relative', overflow: 'hidden',
        }}>
          {/* Bingo line */}
          <div style={{
            position: 'absolute', left: `${(bingo / startFuel) * 100}%`, top: 0, bottom: 0,
            width: 2, background: '#d95050', zIndex: 2,
          }} />
          <div style={{
            position: 'absolute', left: `${(bingo / startFuel) * 100}%`, top: -2,
            color: '#d95050', fontSize: 9, transform: 'translateX(-50%)',
          }}>BINGO</div>
          {/* Current fuel */}
          {fuelPlan.length > 0 && (
            <div style={{
              height: '100%',
              width: `${Math.max(0, (fuelPlan[fuelPlan.length - 1].fuelRemaining / startFuel) * 100)}%`,
              background: fuelPlan[fuelPlan.length - 1].fuelRemaining < bingo
                ? 'linear-gradient(90deg, #d95050, #d95050aa)'
                : fuelPlan[fuelPlan.length - 1].fuelRemaining < bingo * 1.3
                ? 'linear-gradient(90deg, #d29922, #d29922aa)'
                : 'linear-gradient(90deg, #3fb950, #3fb950aa)',
              borderRadius: 4,
              transition: 'width 0.3s',
            }} />
          )}
        </div>
      </div>

      {/* Tanker reference */}
      {tankers.length > 0 && (
        <div style={{
          marginTop: 16, padding: 12, background: '#0e1116',
          border: '1px solid #28303b', borderRadius: 8,
        }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#9ba5b2', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>
            Tankers in Mission
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {tankers.map((t) => (
              <div key={t.name} style={{
                padding: '8px 12px', background: '#191e26', borderRadius: 6,
                border: '1px solid #28303b', fontSize: 12,
              }}>
                <div style={{ color: '#e4e8ed', fontWeight: 600, marginBottom: 4 }}>{t.name}</div>
                <div style={{ display: 'flex', gap: 12 }}>
                  {t.freq && <span style={{ color: '#c1c8d1', fontFamily: "'B612 Mono', monospace" }}>{t.freq}</span>}
                  {t.tacan && <span style={{ color: '#d29922', fontFamily: "'B612 Mono', monospace" }}>TCN {t.tacan}</span>}
                  {!t.freq && !t.tacan && <span style={{ color: '#37414f' }}>No freq/TACAN set</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FuelStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div>
      <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600, textTransform: 'uppercase' as const }}>{label}</div>
      <div style={{ color: color || '#e4e8ed', fontSize: 14, fontWeight: 600, fontFamily: "'B612 Mono', monospace" }}>{value}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tools sub-tab                                                       */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* SA sub-tab — SA-page setup (2026 radar/SA DTC update).               */
/* Edits dtcData.SA in place; the full SA object flows to the backend   */
/* on export (build_dtc_from_edits accepts the uppercase "SA" object).  */
/* ------------------------------------------------------------------ */
function SaSubTab({ data, navPts, setDtcData }: {
  data?: SaData;
  navPts: SaWaypoint[];
  setDtcData: React.Dispatch<React.SetStateAction<DtcData | null>>;
}) {
  if (!data || !data.SETTINGS) {
    return <div style={{ color: '#9ba5b2', fontSize: 13, padding: 12 }}>Load a flight's DTC to set up its SA page.</div>;
  }
  const mutate = (fn: (sa: SaData) => SaData) =>
    setDtcData((prev) => (prev && prev.SA ? { ...prev, SA: fn(prev.SA) } : prev));
  const sensors = data.SETTINGS.SENSORS_SETTINGS;
  type SensorKey = keyof SaData['SETTINGS']['SENSORS_SETTINGS'];
  const setSensor = (k: SensorKey, v: boolean | number) =>
    mutate((sa) => ({ ...sa, SETTINGS: { ...sa.SETTINGS, SENSORS_SETTINGS: { ...sa.SETTINGS.SENSORS_SETTINGS, [k]: v } } }));
  const toggleDcltr = (mrej: 'MREJ1' | 'MREJ2', k: string) =>
    mutate((sa) => ({ ...sa, SETTINGS: { ...sa.SETTINGS, DCLTR_SETTINGS: { ...sa.SETTINGS.DCLTR_SETTINGS, [mrej]: { ...sa.SETTINGS.DCLTR_SETTINGS[mrej], [k]: !sa.SETTINGS.DCLTR_SETTINGS[mrej][k] } } } }));
  const renumber = (arr: MezThreat[]) => arr.map((m, i) => ({ ...m, num: i + 1, id: `MEZ_THRTS_${i + 1}` }));
  const setMez = (i: number, k: keyof MezThreat, v: string | number) =>
    mutate((sa) => ({ ...sa, MEZ_THRTS: sa.MEZ_THRTS.map((m, idx) => (idx === i ? ({ ...m, [k]: v } as MezThreat) : m)) }));
  const addMez = () =>
    mutate((sa) => ({ ...sa, MEZ_THRTS: renumber([...sa.MEZ_THRTS, { text: 'NEW', threat_level: 1, threat_ring_radius: 1, threat_type: 'Custom', x: 0, y: 0 }]) }));
  const removeMez = (i: number) =>
    mutate((sa) => ({ ...sa, MEZ_THRTS: renumber(sa.MEZ_THRTS.filter((_, idx) => idx !== i)) }));

  // --- CAP points (manual: anchored at a picked waypoint, editable orbit) ---
  const caps: CapPoint[] = data.CAP_PTS ?? [];
  const wpLabel = (w: SaWaypoint, i: number) => (w.text_note && w.text_note.trim()) || `WP${w.wypt_num ?? i + 1}`;
  const renumberCaps = (arr: CapPoint[]) => arr.map((c, i) => ({ ...c, num: i + 1, id: `CAP_PTS_${i + 1}` }));
  const mutateCaps = (fn: (arr: CapPoint[]) => CapPoint[]) =>
    mutate((sa) => ({ ...sa, CAP_PTS: renumberCaps(fn(sa.CAP_PTS ?? [])) }));
  const addCapAt = (w: SaWaypoint) =>
    mutateCaps((arr) => [...arr, { note: 'CAP', x: w.x ?? 0, y: w.y ?? 0, course: 0, diameter: 9260, length: 37040, turn_direction: 'Left' as const }]);
  const setCap = (i: number, k: keyof CapPoint, v: string | number) =>
    mutateCaps((arr) => arr.map((c, idx) => (idx === i ? ({ ...c, [k]: v } as CapPoint) : c)));
  const removeCap = (i: number) => mutateCaps((arr) => arr.filter((_, idx) => idx !== i));

  const card: React.CSSProperties = { background: '#14181f', border: '1px solid #28303b', borderRadius: 6, padding: 12, marginBottom: 14 };
  const head: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: '#e4e8ed', marginBottom: 8 };
  const chk = (on: boolean): React.CSSProperties => ({ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: on ? '#cfe6ff' : '#7d8795', cursor: 'pointer', padding: '3px 0' });
  const numIn: React.CSSProperties = { width: 64, background: '#191e26', border: '1px solid #28303b', borderRadius: 4, color: '#e4e8ed', fontSize: 12, padding: '3px 5px', fontFamily: 'inherit' };
  const txtIn: React.CSSProperties = { ...numIn, width: 130 };

  const trackToggles: [SensorKey, string][] = [
    ['FF_tracks', 'Fighter-to-fighter'], ['PPLI_tracks', 'PPLI (own flight)'],
    ['SURV_tracks', 'Surveillance'], ['UNK_tracks', 'Unknown'],
  ];

  return (
    <div>
      <p style={{ fontSize: 12, color: '#9ba5b2', marginTop: 0, marginBottom: 14, lineHeight: 1.5 }}>
        SA-page setup written onto the cartridge (2026 radar/SA DTC). Threat rings auto-fill from the mission's enemy SAMs — rename, retune, or add your own markers below.
      </p>

      <div style={card}>
        <div style={head}>Track display</div>
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          {trackToggles.map(([k, label]) => (
            <label key={k} style={chk(!!sensors[k])}>
              <input type="checkbox" checked={!!sensors[k]} onChange={() => setSensor(k, !sensors[k])} />
              {label}
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 18, marginTop: 8 }}>
          <label style={{ fontSize: 12, color: '#9ba5b2', display: 'flex', flexDirection: 'column', gap: 3 }}>Friend symbols
            <input type="number" min={0} max={5} style={numIn} value={sensors.FRIEND_Symbols} onChange={(e) => setSensor('FRIEND_Symbols', Number(e.target.value))} /></label>
          <label style={{ fontSize: 12, color: '#9ba5b2', display: 'flex', flexDirection: 'column', gap: 3 }}>RWR symbols
            <input type="number" min={0} max={5} style={numIn} value={sensors.RWR_Symbols} onChange={(e) => setSensor('RWR_Symbols', Number(e.target.value))} /></label>
        </div>
      </div>

      <div style={card}>
        <div style={head}>Declutter (master reject levels)</div>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          {(['MREJ1', 'MREJ2'] as const).map((mrej) => (
            <div key={mrej} style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#4a9eff', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>{mrej === 'MREJ1' ? 'Reject 1' : 'Reject 2'}</div>
              {DCLTR_ORDER.map((k) => (
                <label key={k} style={chk(!!data.SETTINGS.DCLTR_SETTINGS[mrej][k])}>
                  <input type="checkbox" checked={!!data.SETTINGS.DCLTR_SETTINGS[mrej][k]} onChange={() => toggleDcltr(mrej, k)} />
                  {DCLTR_LABELS[k] ?? k}
                </label>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={head}>Threat rings / markers ({data.MEZ_THRTS.length})</div>
          <button onClick={addMez} style={{ background: '#1a2a1a', border: '1px solid #3fb950', color: '#3fb950', borderRadius: 4, fontSize: 12, padding: '4px 10px', cursor: 'pointer', fontFamily: 'inherit' }}>+ Add marker</button>
        </div>
        {data.MEZ_THRTS.length === 0 ? (
          <div style={{ fontSize: 12, color: '#7d8795' }}>No enemy SAMs in this mission — add markers by hand, or they'll auto-fill when the mission has threats.</div>
        ) : (
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12 }}>
            <thead><tr style={{ textAlign: 'left', color: '#7d8795' }}>
              <th style={{ padding: '4px 6px' }}>#</th><th style={{ padding: '4px 6px' }}>Name</th><th style={{ padding: '4px 6px' }}>Level</th><th style={{ padding: '4px 6px' }}>Radius</th><th style={{ padding: '4px 6px' }}>Position</th><th />
            </tr></thead>
            <tbody>
              {data.MEZ_THRTS.map((m, i) => (
                <tr key={i} style={{ borderTop: '1px solid #202731' }}>
                  <td style={{ padding: '4px 6px', color: '#7d8795' }}>{i + 1}</td>
                  <td style={{ padding: '4px 6px' }}><input style={txtIn} value={m.text} onChange={(e) => setMez(i, 'text', e.target.value)} /></td>
                  <td style={{ padding: '4px 6px' }}><input type="number" style={numIn} value={m.threat_level} onChange={(e) => setMez(i, 'threat_level', Number(e.target.value))} /></td>
                  <td style={{ padding: '4px 6px' }}><input type="number" style={numIn} value={m.threat_ring_radius} onChange={(e) => setMez(i, 'threat_ring_radius', Number(e.target.value))} /></td>
                  <td style={{ padding: '4px 6px', color: '#7d8795', fontFamily: "'B612 Mono', monospace", fontSize: 11 }}>{Math.round(m.x)}, {Math.round(m.y)}</td>
                  <td style={{ padding: '4px 6px' }}><button onClick={() => removeMez(i)} title="Remove" style={{ background: 'none', border: 'none', color: '#e0554f', cursor: 'pointer', fontSize: 14 }}><Icon name="x" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={{ fontSize: 11, color: '#6a7482', marginTop: 8, lineHeight: 1.5 }}>
          Level/radius mirror a hand-built DTC (Custom type). Confirm the radius unit in-jet and we'll size rings to real SAM ranges automatically.
        </div>
      </div>

      {/* Corridors / FAOR / FLOT — all named polylines (same DCS shape),
          built by picking the flight's waypoints. */}
      <SaLineEditor title="Corridors" addLabel="+ Corridor" idPrefix="CORR" navPts={navPts}
        lines={data.CORRIDORS ?? []}
        onChange={(l) => mutate((sa) => ({ ...sa, CORRIDORS: l }))}
        emptyHint="No corridors. Add one, then pick waypoints to draw the lane (e.g. ingress → egress)." />
      <SaLineEditor title="FAOR lines" addLabel="+ FAOR" idPrefix="FAOR" navPts={navPts}
        lines={data.FAOR_FLOT?.FAOR ?? []}
        onChange={(l) => mutate((sa) => ({ ...sa, FAOR_FLOT: { FAOR: l, FLOT: sa.FAOR_FLOT?.FLOT ?? [] } }))}
        emptyHint="No FAOR boundaries. Add one and pick waypoints to outline the area of responsibility." />
      <SaLineEditor title="FLOT / LOA lines" addLabel="+ FLOT" idPrefix="FLOT" navPts={navPts}
        lines={data.FAOR_FLOT?.FLOT ?? []}
        onChange={(l) => mutate((sa) => ({ ...sa, FAOR_FLOT: { FAOR: sa.FAOR_FLOT?.FAOR ?? [], FLOT: l } }))}
        emptyHint="No FLOT/LOA lines. Add one and pick waypoints to mark the forward line." />

      {/* CAP points — racetrack orbits anchored at a waypoint. */}
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={head}>CAP points ({caps.length})</div>
          <select value="" onChange={(e) => { if (e.target.value === '') return; const wi = Number(e.target.value); if (navPts[wi]) addCapAt(navPts[wi]); }}
                  style={{ background: '#191e26', border: '1px solid #4a9eff', color: '#cfe6ff', borderRadius: 4, fontSize: 12, padding: '4px 8px', fontFamily: 'inherit' }}>
            <option value="">+ CAP at waypoint…</option>
            {navPts.map((w, wi) => (w.x != null && w.y != null ? <option key={wi} value={wi}>{wpLabel(w, wi)}</option> : null))}
          </select>
        </div>
        {caps.length === 0 ? (
          <div style={{ fontSize: 12, color: '#7d8795' }}>No CAP points. Add one anchored at a waypoint, then set the orbit course / length / diameter.</div>
        ) : (
          caps.map((c, i) => (
            <div key={i} style={{ borderTop: i ? '1px solid #202731' : 'none', padding: '8px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input style={{ ...txtIn, width: 110 }} value={c.note} onChange={(e) => setCap(i, 'note', e.target.value)} placeholder="Name" />
              <label style={{ fontSize: 11, color: '#9ba5b2' }}>Crs° <input type="number" style={{ ...numIn, width: 54 }} value={c.course} onChange={(e) => setCap(i, 'course', Number(e.target.value))} /></label>
              <label style={{ fontSize: 11, color: '#9ba5b2' }}>Len(m) <input type="number" style={{ ...numIn, width: 72 }} value={c.length} onChange={(e) => setCap(i, 'length', Number(e.target.value))} /></label>
              <label style={{ fontSize: 11, color: '#9ba5b2' }}>Dia(m) <input type="number" style={{ ...numIn, width: 64 }} value={c.diameter} onChange={(e) => setCap(i, 'diameter', Number(e.target.value))} /></label>
              <select value={c.turn_direction} onChange={(e) => setCap(i, 'turn_direction', e.target.value)} style={{ ...numIn, width: 68 }}>
                <option value="Left">Left</option><option value="Right">Right</option>
              </select>
              <span style={{ fontSize: 11, color: '#7d8795', fontFamily: "'B612 Mono', monospace" }}>@ {Math.round(c.x)}, {Math.round(c.y)}</span>
              <button onClick={() => removeCap(i)} title="Remove" style={{ background: 'none', border: 'none', color: '#e0554f', cursor: 'pointer', fontSize: 14, marginLeft: 'auto' }}><Icon name="x" /></button>
            </div>
          ))
        )}
        <div style={{ fontSize: 11, color: '#6a7482', marginTop: 8, lineHeight: 1.5 }}>
          Anchored at the picked waypoint; length/diameter in metres (9260 m ≈ 5 nm). Auto-fill from Mission-Editor orbit tasks lands once we map an orbit sample.
        </div>
      </div>
    </div>
  );
}

/* SA polyline editor — shared by Corridors, FAOR, and FLOT (identical DCS
   shape: a named line of points). Points are picked from the flight's
   waypoints so nobody hand-types world coords. Re-ids to <PREFIX>_n /
   <PREFIX>_n_PT_m on every change. */
function SaLineEditor({ title, addLabel, lines, idPrefix, navPts, onChange, emptyHint }: {
  title: string;
  addLabel: string;
  lines: Corridor[];
  idPrefix: string;
  navPts: SaWaypoint[];
  onChange: (lines: Corridor[]) => void;
  emptyHint: string;
}) {
  const wpLabel = (w: SaWaypoint, i: number) => (w.text_note && w.text_note.trim()) || `WP${w.wypt_num ?? i + 1}`;
  const renumber = (arr: Corridor[]): Corridor[] =>
    arr.map((c, ci) => ({
      ...c, num: ci + 1, id: `${idPrefix}_${ci + 1}`,
      points: c.points.map((p, pi) => ({ ...p, id: `${idPrefix}_${ci + 1}_PT_${pi + 1}` })),
    }));
  const set = (fn: (arr: Corridor[]) => Corridor[]) => onChange(renumber(fn(lines)));
  const defaultNote = title.replace(/ lines$/i, '').replace(/s$/, '');
  const addLine = () => set((arr) => [...arr, { note: defaultNote, points: [] }]);
  const removeLine = (ci: number) => set((arr) => arr.filter((_, i) => i !== ci));
  const setNote = (ci: number, note: string) => set((arr) => arr.map((c, i) => (i === ci ? { ...c, note } : c)));
  const addPt = (ci: number, w: SaWaypoint) => set((arr) => arr.map((c, i) => (i === ci ? { ...c, points: [...c.points, { x: w.x ?? 0, y: w.y ?? 0 }] } : c)));
  const removePt = (ci: number, pi: number) => set((arr) => arr.map((c, i) => (i === ci ? { ...c, points: c.points.filter((_, j) => j !== pi) } : c)));
  const pointLabel = (p: CorridorPoint) => {
    const w = navPts.find((n) => n.x === p.x && n.y === p.y);
    return w ? wpLabel(w, 0) : `${Math.round(p.x)}, ${Math.round(p.y)}`;
  };

  const card: React.CSSProperties = { background: '#14181f', border: '1px solid #28303b', borderRadius: 6, padding: 12, marginBottom: 14 };
  const head: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: '#e4e8ed' };
  const txtIn: React.CSSProperties = { background: '#191e26', border: '1px solid #28303b', borderRadius: 4, color: '#e4e8ed', fontSize: 12, padding: '3px 5px', fontFamily: 'inherit' };

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div style={head}>{title} ({lines.length})</div>
        <button onClick={addLine} style={{ background: '#191e26', border: '1px solid #4a9eff', color: '#cfe6ff', borderRadius: 4, fontSize: 12, padding: '4px 10px', cursor: 'pointer', fontFamily: 'inherit' }}>{addLabel}</button>
      </div>
      {lines.length === 0 ? (
        <div style={{ fontSize: 12, color: '#7d8795' }}>{emptyHint}</div>
      ) : (
        lines.map((c, ci) => (
          <div key={ci} style={{ borderTop: ci ? '1px solid #202731' : 'none', padding: '8px 0' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
              <input style={{ ...txtIn, flex: 1 }} value={c.note} onChange={(e) => setNote(ci, e.target.value)} placeholder="Name" />
              <span style={{ fontSize: 11, color: '#7d8795' }}>{c.points.length} pt{c.points.length === 1 ? '' : 's'}</span>
              <button onClick={() => removeLine(ci)} title="Remove" style={{ background: 'none', border: 'none', color: '#e0554f', cursor: 'pointer', fontSize: 14 }}><Icon name="x" /></button>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {c.points.map((p, pi) => (
                <span key={pi} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#191e26', border: '1px solid #28303b', borderRadius: 4, padding: '2px 6px', fontSize: 11, color: '#c1c8d1' }}>
                  {pi + 1}. {pointLabel(p)}
                  <button onClick={() => removePt(ci, pi)} style={{ background: 'none', border: 'none', color: '#e0554f', cursor: 'pointer', fontSize: 12, padding: 0, lineHeight: 1 }}><Icon name="x" /></button>
                </span>
              ))}
              <select value="" onChange={(e) => { if (e.target.value === '') return; const wi = Number(e.target.value); if (navPts[wi]) addPt(ci, navPts[wi]); }}
                      style={{ ...txtIn, width: 160 }}>
                <option value="">+ add waypoint…</option>
                {navPts.map((w, wi) => (w.x != null && w.y != null
                  ? <option key={wi} value={wi}>{wpLabel(w, wi)}</option>
                  : null))}
              </select>
            </div>
          </div>
        ))
      )}
      <div style={{ fontSize: 11, color: '#6a7482', marginTop: 8, lineHeight: 1.5 }}>
        {navPts.length === 0
          ? 'No waypoints on this flight yet — points are picked from the route.'
          : 'Points come from this flight’s waypoints (DCS coords). Add them in order; fine-tune the exact path in the DCS DTC Manager if needed.'}
      </div>
    </div>
  );
}

function ToolsSubTab({ waypoints, dtcData, setDtcData, selectedFlight }: {
  waypoints: NavPoint[];
  dtcData: DtcData;
  setDtcData: React.Dispatch<React.SetStateAction<DtcData | null>>;
  selectedFlight: string;
}) {
  const [toolSection, setToolSection] = useState<'bullseye' | 'speedtime' | 'wingman'>('bullseye');

  return (
    <div>
      {/* Tool selector pills */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {([
          { key: 'bullseye', label: 'Bullseye Ref' },
          { key: 'speedtime', label: 'Speed/Time' },
          { key: 'wingman', label: 'Copy to Wingman' },
        ] as { key: typeof toolSection; label: string }[]).map((t) => (
          <button
            key={t.key}
            onClick={() => setToolSection(t.key)}
            style={{
              background: toolSection === t.key ? '#4a4a4a20' : 'transparent',
              border: `1px solid ${toolSection === t.key ? '#4a9eff' : '#28303b'}`,
              borderRadius: 999, color: toolSection === t.key ? '#4a9eff' : '#9ba5b2',
              cursor: 'pointer', fontSize: 12, padding: '5px 14px',
              fontWeight: toolSection === t.key ? 600 : 400,
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {toolSection === 'bullseye' && <BullseyeRef waypoints={waypoints} />}
      {toolSection === 'speedtime' && <SpeedTimeCalc waypoints={waypoints} />}
      {toolSection === 'wingman' && <CopyToWingman dtcData={dtcData} setDtcData={setDtcData} selectedFlight={selectedFlight} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bullseye Reference                                                  */
/* ------------------------------------------------------------------ */

function BullseyeRef({ waypoints }: { waypoints: NavPoint[] }) {
  const [beLat, setBeLat] = useState('');
  const [beLon, setBeLon] = useState('');

  const beLatNum = parseCoord(beLat);
  const beLonNum = parseCoord(beLon);

  const results = useMemo(() => {
    if (beLatNum === null || beLonNum === null) return [];
    return waypoints.map((wp, i) => {
      const wLat = parseCoord(wp.lat);
      const wLon = parseCoord(wp.lon);
      if (wLat === null || wLon === null) return { wpNum: wp.number ?? i + 1, name: wp.name, bearing: 0, range: 0, valid: false };
      const range = haversineNm(beLatNum, beLonNum, wLat, wLon);
      const bearing = calcBearing(beLatNum, beLonNum, wLat, wLon);
      return { wpNum: wp.number ?? i + 1, name: wp.name, bearing, range, valid: true };
    });
  }, [waypoints, beLatNum, beLonNum]);

  return (
    <div>
      <h4 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 600, color: '#c1c8d1' }}>
        Bullseye Reference
      </h4>
      <p style={{ color: '#9ba5b2', fontSize: 12, margin: '0 0 12px' }}>
        Enter bullseye coordinates to see bearing/range from each waypoint.
      </p>
      <div style={{ display: 'flex', gap: 12, marginBottom: 14, alignItems: 'center' }}>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          BE Lat
          <input value={beLat} onChange={(e) => setBeLat(e.target.value)} placeholder="N41°15'30&quot;"
            style={{ ...monoInputStyle, width: 130 }} />
        </label>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          BE Lon
          <input value={beLon} onChange={(e) => setBeLon(e.target.value)} placeholder="E044°30'00&quot;"
            style={{ ...monoInputStyle, width: 130 }} />
        </label>
      </div>

      {results.length > 0 && beLatNum !== null && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e4e8ed', maxWidth: 500 }}>
          <thead>
            <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116' }}>
              <th style={{ ...thStyle, width: 36 }}>#</th>
              <th style={thStyle}>Name</th>
              <th style={thStyle}>Bearing</th>
              <th style={thStyle}>Range (nm)</th>
              <th style={thStyle}>Bullseye Call</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.wpNum} style={{ borderBottom: '1px solid #191e26' }}>
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#9ba5b2' }}>{r.wpNum}</td>
                <td style={tdStyle}>{r.name || '-'}</td>
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace" }}>{r.valid ? `${r.bearing.toFixed(0)}°` : '—'}</td>
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace" }}>{r.valid ? r.range.toFixed(1) : '—'}</td>
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#d29922', fontWeight: 600 }}>
                  {r.valid ? `${r.bearing.toFixed(0).padStart(3, '0')}/${r.range.toFixed(0)}` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Speed / Time Calculator                                             */
/* ------------------------------------------------------------------ */

function zuluToMinutes(zulu: string): number | null {
  const m = zulu.match(/^(\d{1,2}):?(\d{2})$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

function minutesToZulu(min: number): string {
  const h = Math.floor(((min % 1440) + 1440) % 1440 / 60);
  const m = Math.round(((min % 1440) + 1440) % 1440 % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}Z`;
}

function SpeedTimeCalc({ waypoints }: { waypoints: NavPoint[] }) {
  const [mode, setMode] = useState<'minutes' | 'zulu_tot' | 'zulu_speed'>('zulu_tot');
  const [tosMinutes, setTosMinutes] = useState(30);
  const [targetWp, setTargetWp] = useState(1);
  const [departZulu, setDepartZulu] = useState('');
  const [totZulu, setTotZulu] = useState('');
  const [inputSpeed, setInputSpeed] = useState(420);

  // Distance from WP1 to target WP (world x/y, not lat/lon).
  const totalNm = useMemo(() => {
    let nm = 0;
    const targetIdx = waypoints.findIndex((wp, i) => wpNumOf(wp, i) === targetWp);
    if (targetIdx <= 0) return 0;
    for (let i = 1; i <= targetIdx; i++) nm += wpLegNm(waypoints[i - 1], waypoints[i]);
    return nm;
  }, [waypoints, targetWp]);

  const result = useMemo(() => {
    if (totalNm <= 0) return null;

    if (mode === 'minutes') {
      if (tosMinutes <= 0) return null;
      const gs = (totalNm / tosMinutes) * 60;
      return { gs, mach: gs / 590, enrouteMin: tosMinutes, arrivalZulu: null, departureZulu: null };
    }

    if (mode === 'zulu_tot') {
      const dep = zuluToMinutes(departZulu);
      const tot = zuluToMinutes(totZulu);
      if (dep === null || tot === null) return null;
      let enroute = tot - dep;
      if (enroute <= 0) enroute += 1440; // next day
      const gs = (totalNm / enroute) * 60;
      return { gs, mach: gs / 590, enrouteMin: enroute, arrivalZulu: minutesToZulu(tot), departureZulu: minutesToZulu(dep) };
    }

    if (mode === 'zulu_speed') {
      const dep = zuluToMinutes(departZulu);
      if (dep === null || inputSpeed <= 0) return null;
      const enroute = (totalNm / inputSpeed) * 60;
      const arrival = dep + enroute;
      return { gs: inputSpeed, mach: inputSpeed / 590, enrouteMin: enroute, arrivalZulu: minutesToZulu(arrival), departureZulu: minutesToZulu(dep) };
    }

    return null;
  }, [mode, totalNm, tosMinutes, departZulu, totZulu, inputSpeed]);

  const modeLabel = { minutes: 'Minutes', zulu_tot: 'Zulu TOT', zulu_speed: 'Zulu + Speed' };

  return (
    <div>
      <h4 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 600, color: '#c1c8d1' }}>
        Speed / Time Calculator
      </h4>
      <p style={{ color: '#9ba5b2', fontSize: 12, margin: '0 0 12px' }}>
        Compute required ground speed or arrival time for a waypoint.
      </p>

      {/* Mode selector */}
      <div style={{ display: 'flex', gap: 3, marginBottom: 14 }}>
        {(['zulu_tot', 'zulu_speed', 'minutes'] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} style={{
            background: mode === m ? '#37414f' : '#191e26',
            border: `1px solid ${mode === m ? '#2a5a8a' : '#28303b'}`,
            borderRadius: 4, color: mode === m ? '#6ab4f0' : '#9ba5b2',
            fontSize: 11, padding: '4px 10px', cursor: 'pointer', fontWeight: 600,
          }}>
            {modeLabel[m]}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 12, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          Target WP
          <select value={targetWp} onChange={(e) => setTargetWp(Number(e.target.value))}
            style={{ ...selectStyle, fontSize: 13, padding: '3px 6px' }}>
            {waypoints.map((wp, i) => (
              <option key={wpNumOf(wp, i)} value={wpNumOf(wp, i)}>
                WP {wpNumOf(wp, i)} — {wpNameOf(wp) || 'unnamed'}
              </option>
            ))}
          </select>
        </label>

        {mode === 'minutes' && (
          <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            Enroute (min)
            <input type="number" value={tosMinutes} onChange={(e) => setTosMinutes(Number(e.target.value))}
              min={1} max={300} style={{ ...monoInputStyle, width: 60 }} />
          </label>
        )}

        {(mode === 'zulu_tot' || mode === 'zulu_speed') && (
          <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            Depart (Zulu)
            <input value={departZulu} onChange={(e) => setDepartZulu(e.target.value)}
              placeholder="08:00" style={{ ...monoInputStyle, width: 70 }} />
          </label>
        )}

        {mode === 'zulu_tot' && (
          <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            TOT (Zulu)
            <input value={totZulu} onChange={(e) => setTotZulu(e.target.value)}
              placeholder="08:45" style={{ ...monoInputStyle, width: 70 }} />
          </label>
        )}

        {mode === 'zulu_speed' && (
          <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            GS (kts)
            <input type="number" value={inputSpeed} onChange={(e) => setInputSpeed(Number(e.target.value))}
              min={50} max={1200} style={{ ...monoInputStyle, width: 70 }} />
          </label>
        )}
      </div>

      {totalNm > 0 && (
        <div style={{ color: '#9ba5b2', fontSize: 12, marginBottom: 8 }}>
          Distance to target: <span style={{ color: '#e4e8ed', fontFamily: "'B612 Mono', monospace" }}>{totalNm.toFixed(1)} nm</span>
        </div>
      )}

      {result && (
        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12,
          padding: '12px', background: '#0b0e12', borderRadius: 8, border: '1px solid #14181f',
        }}>
          <div>
            <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600 }}>DISTANCE</div>
            <div style={{ color: '#e4e8ed', fontSize: 16, fontWeight: 600, fontFamily: "'B612 Mono', monospace" }}>{totalNm.toFixed(1)} nm</div>
          </div>
          <div>
            <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600 }}>{mode === 'zulu_speed' ? 'GS' : 'REQ GS'}</div>
            <div style={{ color: '#4a9eff', fontSize: 16, fontWeight: 600, fontFamily: "'B612 Mono', monospace" }}>{result.gs.toFixed(0)} kts</div>
          </div>
          <div>
            <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600 }}>~MACH</div>
            <div style={{ color: '#d29922', fontSize: 16, fontWeight: 600, fontFamily: "'B612 Mono', monospace" }}>{result.mach.toFixed(2)}</div>
          </div>
          <div>
            <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600 }}>ENROUTE</div>
            <div style={{ color: '#e4e8ed', fontSize: 16, fontWeight: 600, fontFamily: "'B612 Mono', monospace" }}>{result.enrouteMin.toFixed(0)} min</div>
          </div>
          {result.departureZulu && (
            <div>
              <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600 }}>DEPART</div>
              <div style={{ color: '#3fb950', fontSize: 16, fontWeight: 600, fontFamily: "'B612 Mono', monospace" }}>{result.departureZulu}</div>
            </div>
          )}
          {result.arrivalZulu && (
            <div>
              <div style={{ color: '#9ba5b2', fontSize: 10, fontWeight: 600 }}>{mode === 'zulu_speed' ? 'ETA' : 'TOT'}</div>
              <div style={{ color: '#3fb950', fontSize: 16, fontWeight: 600, fontFamily: "'B612 Mono', monospace" }}>{result.arrivalZulu}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Copy DTC to Wingman                                                 */
/* ------------------------------------------------------------------ */

function CopyToWingman({ dtcData, setDtcData, selectedFlight: _selectedFlight }: {
  dtcData: DtcData;
  setDtcData: React.Dispatch<React.SetStateAction<DtcData | null>>;
  selectedFlight: string;
}) {
  const [freqOffset, setFreqOffset] = useState(0.5);
  const [copied, setCopied] = useState(false);

  const wingmanPreview = useMemo(() => {
    if (!dtcData?.COMM?.COMM1) return [];
    const channels: { ch: string; origFreq: string; newFreq: string; name: string }[] = [];
    for (const chKey of COMM_CHANNELS.slice(0, 20)) {
      const ch = dtcData.COMM.COMM1[chKey];
      if (ch && ch.frequency && parseFloat(ch.frequency) > 0) {
        const orig = parseFloat(ch.frequency);
        const newFreq = (orig + freqOffset).toFixed(3);
        channels.push({ ch: channelLabel(chKey), origFreq: ch.frequency, newFreq, name: ch.name ?? '' });
      }
    }
    return channels;
  }, [dtcData, freqOffset]);

  const applyWingmanOffset = () => {
    setDtcData((prev) => {
      if (!prev) return prev;
      const comm1 = { ...prev.COMM.COMM1 };
      for (const chKey of COMM_CHANNELS.slice(0, 20)) {
        const ch = comm1[chKey];
        if (ch && ch.frequency && parseFloat(ch.frequency) > 0) {
          const newFreq = (parseFloat(ch.frequency) + freqOffset).toFixed(3);
          comm1[chKey] = { ...ch, frequency: newFreq };
        }
      }
      return { ...prev, COMM: { ...prev.COMM, COMM1: comm1 } };
    });
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
  };

  return (
    <div>
      <h4 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 600, color: '#c1c8d1' }}>
        Copy DTC to Wingman
      </h4>
      <p style={{ color: '#9ba5b2', fontSize: 12, margin: '0 0 12px' }}>
        Offset COMM1 frequencies for wingman DTC. Waypoints and CMDS are copied as-is.
      </p>

      <div style={{ display: 'flex', gap: 12, marginBottom: 14, alignItems: 'center' }}>
        <label style={{ color: '#9ba5b2', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          Freq Offset (MHz)
          <input type="number" value={freqOffset} step={0.025} min={-5} max={5}
            onChange={(e) => setFreqOffset(Number(e.target.value))}
            style={{ ...monoInputStyle, width: 80 }} />
        </label>
        <button onClick={applyWingmanOffset} style={{
          ...btnStyle, background: '#37414f', color: '#4a9eff',
        }}>
          Apply Offset to COMM1
        </button>
        {copied && <span style={{ color: '#3fb950', fontSize: 12 }}>✓ Offset applied!</span>}
      </div>

      {wingmanPreview.length > 0 && (
        <div style={{ maxWidth: 500 }}>
          <div style={{ color: '#9ba5b2', fontSize: 11, marginBottom: 6 }}>Preview (COMM1 offset +{freqOffset} MHz):</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, color: '#e4e8ed' }}>
            <thead>
              <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116' }}>
                <th style={{ ...thStyle, fontSize: 11 }}>Ch</th>
                <th style={{ ...thStyle, fontSize: 11 }}>Name</th>
                <th style={{ ...thStyle, fontSize: 11 }}>Original</th>
                <th style={{ ...thStyle, fontSize: 11 }}>→ Wingman</th>
              </tr>
            </thead>
            <tbody>
              {wingmanPreview.map((p) => (
                <tr key={p.ch} style={{ borderBottom: '1px solid #191e26' }}>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#9ba5b2' }}>{p.ch}</td>
                  <td style={tdStyle}>{p.name}</td>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace" }}>{p.origFreq}</td>
                  <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#d29922' }}>{p.newFreq}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* RWR sub-tab — per-emitter display / priority / ASPJ                  */
/* ------------------------------------------------------------------ */

function RwrSubTab({ data, setDtcData }: {
  data?: Record<string, RwrTable>;
  setDtcData: React.Dispatch<React.SetStateAction<DtcData | null>>;
}) {
  const tableKeys = useMemo(() => (data ? Object.keys(data) : []), [data]);
  const [table, setTable] = useState<string>('');
  const [filter, setFilter] = useState('');
  const activeKey = data && table && table in data ? table : tableKeys[0] ?? '';
  const active: RwrTable = (data?.[activeKey] ?? {}) as RwrTable;

  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return Object.entries(active)
      .filter(([name]) => !f || name.toLowerCase().includes(f))
      .sort((a, b) => (a[1]?.PRI ?? 999) - (b[1]?.PRI ?? 999));
  }, [active, filter]);

  if (!data || tableKeys.length === 0) {
    return <div style={{ color: '#9ba5b2', fontSize: 14 }}>No RWR table in this DTC.</div>;
  }

  const patch = (emitter: string, field: keyof RwrEntry, value: boolean | number) =>
    setDtcData((prev) => {
      const rwr = prev?.ALR67?.RWR;
      if (!rwr?.[activeKey]?.[emitter]) return prev;
      const tbl = { ...rwr[activeKey], [emitter]: { ...rwr[activeKey][emitter], [field]: value } };
      return { ...prev!, ALR67: { ...prev!.ALR67, RWR: { ...rwr, [activeKey]: tbl } } };
    });

  const bulkDisplay = (value: boolean) =>
    setDtcData((prev) => {
      const rwr = prev?.ALR67?.RWR;
      if (!rwr?.[activeKey]) return prev;
      const visible = new Set(rows.map(([n]) => n));  // only the filtered set
      const tbl: RwrTable = {};
      for (const [n, e] of Object.entries(rwr[activeKey])) tbl[n] = visible.has(n) ? { ...e, display: value } : e;
      return { ...prev!, ALR67: { ...prev!.ALR67, RWR: { ...rwr, [activeKey]: tbl } } };
    });

  return (
    <div>
      <p style={{ margin: '0 0 10px', fontSize: 12, color: '#9ba5b2' }}>
        ALR-67 threat library — toggle which emitters show on the RWR, set priority (lower = higher),
        and flag ASPJ jam-assignment. Pick the threat page below.
      </p>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 0, border: '1px solid #28303b', borderRadius: 6, overflow: 'hidden' }}>
          {tableKeys.map((k) => (
            <button key={k} onClick={() => setTable(k)} style={{
              background: k === activeKey ? '#2b333f' : '#0e1116',
              color: k === activeKey ? '#6ab4f0' : '#9ba5b2',
              border: 'none', cursor: 'pointer', fontSize: 13, padding: '5px 14px', fontWeight: 600,
            }}>{k}</button>
          ))}
        </div>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter emitters…"
          style={{ ...monoInputStyle, width: 180, fontFamily: 'inherit' }} />
        <span style={{ flex: 1 }} />
        <button onClick={() => bulkDisplay(true)} style={{ ...btnStyle, fontSize: 12, padding: '4px 10px' }}>Show all</button>
        <button onClick={() => bulkDisplay(false)} style={{ ...btnStyle, fontSize: 12, padding: '4px 10px' }}>Hide all</button>
      </div>
      <div style={{ maxHeight: 460, overflowY: 'auto', border: '1px solid #191e26', borderRadius: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e4e8ed' }}>
          <thead>
            <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116', position: 'sticky', top: 0 }}>
              <th style={{ ...thStyle, textAlign: 'left' }}>Emitter</th>
              <th style={{ ...thStyle, width: 70 }}>Display</th>
              <th style={{ ...thStyle, width: 70 }}>PRI</th>
              <th style={{ ...thStyle, width: 70 }}>ASPJ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, e]) => (
              <tr key={name} style={{ borderBottom: '1px solid #12151c', opacity: e.display ? 1 : 0.5 }}>
                <td style={{ ...tdStyle, textAlign: 'left' }}>{name}</td>
                <td style={tdStyle}>
                  <input type="checkbox" checked={!!e.display} onChange={(ev) => patch(name, 'display', ev.target.checked)} />
                </td>
                <td style={tdStyle}>
                  <input type="number" value={e.PRI ?? 0} onChange={(ev) => patch(name, 'PRI', Number(ev.target.value))}
                    style={{ ...monoInputStyle, width: 52 }} />
                </td>
                <td style={tdStyle}>
                  <input type="checkbox" checked={!!e.aspj_xmit} onChange={(ev) => patch(name, 'aspj_xmit', ev.target.checked)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Auto-CM sub-tab — per-threat countermeasure program + trigger       */
/* ------------------------------------------------------------------ */

const AUTOCM_CATS = ['Air', 'Ground', 'Naval', 'Other'];

function AutoCmSubTab({ data, setDtcData }: {
  data?: Record<string, unknown>;
  setDtcData: React.Dispatch<React.SetStateAction<DtcData | null>>;
}) {
  const cats = useMemo(
    () => (data ? AUTOCM_CATS.filter((c) => data[c] && typeof data[c] === 'object' && !Array.isArray(data[c])) : []),
    [data],
  );
  const [cat, setCat] = useState('');
  const [filter, setFilter] = useState('');
  const activeCat = data && cat && cat in data ? cat : cats[0] ?? '';
  const entries: Record<string, CmThreatEntry> = (data?.[activeCat] ?? {}) as Record<string, CmThreatEntry>;

  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return Object.entries(entries).filter(([name]) => !f || name.toLowerCase().includes(f)).sort();
  }, [entries, filter]);

  if (!data || cats.length === 0) {
    return <div style={{ color: '#9ba5b2', fontSize: 14 }}>No CMDS threat table in this DTC.</div>;
  }

  const setEntry = (emitter: string, patch: Partial<CmThreatEntry>) =>
    setDtcData((prev) => {
      const tt = prev?.ALR67?.CMDS?.CMDS_Threat_table as Record<string, Record<string, CmThreatEntry>> | undefined;
      if (!tt?.[activeCat]?.[emitter]) return prev;
      const catObj = { ...tt[activeCat], [emitter]: { ...tt[activeCat][emitter], ...patch } };
      return {
        ...prev!,
        ALR67: { ...prev!.ALR67, CMDS: { ...prev!.ALR67!.CMDS, CMDS_Threat_table: { ...tt, [activeCat]: catObj } } },
      };
    });

  return (
    <div>
      <p style={{ margin: '0 0 10px', fontSize: 12, color: '#9ba5b2' }}>
        Auto countermeasures — for each threat, which CMDS program dispenses and at which RWR state it
        triggers. <strong style={{ color: '#c1c8d1' }}>Program 0 = off</strong> (no auto-dispense). Program
        number matches the CMDS program slot.
      </p>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 0, border: '1px solid #28303b', borderRadius: 6, overflow: 'hidden' }}>
          {cats.map((c) => (
            <button key={c} onClick={() => setCat(c)} style={{
              background: c === activeCat ? '#2b333f' : '#0e1116',
              color: c === activeCat ? '#6ab4f0' : '#9ba5b2',
              border: 'none', cursor: 'pointer', fontSize: 13, padding: '5px 14px', fontWeight: 600,
            }}>{c}</button>
          ))}
        </div>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter threats…"
          style={{ ...monoInputStyle, width: 180, fontFamily: 'inherit' }} />
      </div>
      <div style={{ maxHeight: 460, overflowY: 'auto', border: '1px solid #191e26', borderRadius: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e4e8ed' }}>
          <thead>
            <tr style={{ color: '#9ba5b2', borderBottom: '1px solid #28303b', background: '#0e1116', position: 'sticky', top: 0 }}>
              <th style={{ ...thStyle, textAlign: 'left' }}>Threat</th>
              <th style={{ ...thStyle, width: 90 }}>Program</th>
              <th style={{ ...thStyle, width: 130 }}>Trigger at</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, e]) => {
              const levels = e.thresholds ?? [];
              const curIdx = e.default_threshold?.index ?? 0;
              return (
                <tr key={name} style={{ borderBottom: '1px solid #12151c', opacity: e.program ? 1 : 0.55 }}>
                  <td style={{ ...tdStyle, textAlign: 'left' }}>{name}</td>
                  <td style={tdStyle}>
                    <input type="number" min={0} value={e.program ?? 0}
                      onChange={(ev) => setEntry(name, { program: Number(ev.target.value) })}
                      style={{ ...monoInputStyle, width: 60 }} />
                  </td>
                  <td style={tdStyle}>
                    {levels.length > 0 ? (
                      <select value={curIdx}
                        onChange={(ev) => {
                          const lvl = levels.find((l) => l.index === Number(ev.target.value));
                          if (lvl) setEntry(name, { default_threshold: lvl });
                        }}
                        style={{ ...selectStyle, fontSize: 12, padding: '3px 4px' }}>
                        {levels.map((l) => <option key={l.index} value={l.index}>{l.label}</option>)}
                      </select>
                    ) : <span style={{ color: '#56616f' }}>—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Coordinate & navigation helpers                                     */
/* ------------------------------------------------------------------ */

/** Parse a DCS-style coordinate string (e.g. "N41°15'30\"" or decimal) to decimal degrees */
function parseCoord(raw: string): number | null {
  if (!raw) return null;
  // Try decimal first
  const dec = parseFloat(raw);
  if (!isNaN(dec) && raw.match(/^-?\d+(\.\d+)?$/)) return dec;

  // DMS: N41°15'30" or similar
  const m = raw.match(/([NSEW]?)(\d+)[°]?\s*(\d+)?[']?\s*(\d+\.?\d*)?["]?/i);
  if (m) {
    const dir = (m[1] || '').toUpperCase();
    const deg = parseInt(m[2], 10);
    const min = parseInt(m[3] || '0', 10);
    const sec = parseFloat(m[4] || '0');
    let result = deg + min / 60 + sec / 3600;
    if (dir === 'S' || dir === 'W') result = -result;
    return result;
  }
  return null;
}

/** Haversine distance in nautical miles */
function haversineNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3440.065; // Earth radius in nm
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Calculate bearing from point 1 to point 2 in degrees */
function calcBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const y = Math.sin(dLon) * Math.cos(lat2 * Math.PI / 180);
  const x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
    Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos(dLon);
  const brng = Math.atan2(y, x) * 180 / Math.PI;
  return (brng + 360) % 360;
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const thStyle: React.CSSProperties = {
  padding: '6px 10px',
  textAlign: 'left',
  fontWeight: 600,
  fontSize: 13,
  whiteSpace: 'nowrap',
};

const tdStyle: React.CSSProperties = {
  padding: '4px 10px',
  verticalAlign: 'middle',
};

const monoInputStyle: React.CSSProperties = {
  background: '#191e26',
  border: '1px solid #28303b',
  borderRadius: 4,
  color: '#e4e8ed',
  fontFamily: "'B612 Mono', monospace",
  fontSize: 14,
  padding: '4px 6px',
  boxSizing: 'border-box',
};

const selectStyle: React.CSSProperties = {
  background: '#191e26',
  border: '1px solid #28303b',
  borderRadius: 4,
  color: '#e4e8ed',
  fontSize: 14,
  padding: '4px 8px',
  fontFamily: 'inherit',
};

const btnStyle: React.CSSProperties = {
  background: '#1f2630',
  border: '1px solid #37414f',
  borderRadius: 6,
  color: '#e4e8ed',
  cursor: 'pointer',
  fontSize: 14,
  padding: '6px 14px',
  fontFamily: 'inherit',
};

const fieldsetStyle: React.CSSProperties = {
  border: '1px solid #28303b',
  borderRadius: 6,
  padding: '12px 16px',
  margin: 0,
};

const legendStyle: React.CSSProperties = {
  color: '#c1c8d1',
  fontSize: 14,
  fontWeight: 600,
  padding: '0 6px',
};

const fieldLabelStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  color: '#c1c8d1',
  fontSize: 13,
};

/* ------------------------------------------------------------------ */
/* Presets sub-tab                                                      */
/* ------------------------------------------------------------------ */

function PresetsSubTab({ setDtcData, templateMsg, setTemplateMsg, activeSop, onApplySop }: {
  setDtcData: React.Dispatch<React.SetStateAction<DtcData | null>>;
  templateMsg: string;
  setTemplateMsg: (msg: string) => void;
  activeSop: SOP | null;
  onApplySop: (target?: 'both' | 'COMM1' | 'COMM2') => void;
}) {
  const applyTemplate = (tpl: DtcTemplate) => {
    setDtcData((prev) => {
      if (!prev) return prev;
      const next = { ...prev };
      if (tpl.data.CMDS) next.CMDS = { ...prev.CMDS, ...tpl.data.CMDS };
      if (tpl.data.COMM) next.COMM = { ...prev.COMM, ...tpl.data.COMM };
      return next;
    });
    setTemplateMsg(`Applied "${tpl.name}" template`);
    setTimeout(() => setTemplateMsg(''), 3000);
  };

  const applyPresetPack = (pack: FreqPresetPack, radio: 'COMM1' | 'COMM2') => {
    setDtcData((prev) => {
      if (!prev) return prev;
      const radioData = { ...prev.COMM[radio] };
      for (const ch of pack.channels) {
        const chKey = `Channel_${ch.ch}`;
        radioData[chKey] = { frequency: ch.freq, modulation: ch.mod, name: ch.name };
      }
      return { ...prev, COMM: { ...prev.COMM, [radio]: radioData } };
    });
    setTemplateMsg(`Loaded "${pack.name}" → ${radio}`);
    setTimeout(() => setTemplateMsg(''), 3000);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {templateMsg && <div style={{ color: '#3fb950', fontSize: 12, padding: '6px 12px', background: '#0b0e12', borderRadius: 8, border: '1px solid #14181f' }}>✓ {templateMsg}</div>}

      {/* Active SOP — synthesized COMM pack. Same wiring as the COMM tab's
          inline button, mirrored here so pilots can find it next to the
          other preset packs. */}
      {activeSop && (
        <div style={{ padding: '12px 14px', background: '#0b0e12', borderRadius: 8, border: '1px solid #1a3a1a' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <span
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                background: '#1a3a1a',
                border: '1px solid #2a5a2a',
                color: '#3fb950',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: 0.5,
              }}
            >
              SOP
            </span>
            <div style={{ fontSize: 12, color: '#9ba5b2', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
              Active SOP — {activeSop.name}
            </div>
          </div>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            background: '#191e26', border: '1px solid #37414f', borderRadius: 8,
            padding: '8px 12px',
          }}>
            <span style={{ flex: 1, color: '#e4e8ed', fontSize: 13, fontWeight: 600 }}>{activeSop.name}</span>
            <span style={{ color: '#9ba5b2', fontSize: 11, flex: 2 }}>
              COMM1: {activeSop.flights?.length ?? 0} flight callsigns + tanker · COMM2: {activeSop.comms?.length ?? 0} comms + {activeSop.supportAssets?.length ?? 0} support
            </span>
            <button
              onClick={() => onApplySop('both')}
              style={{
                background: '#1a3a1a', border: '1px solid #2a5a2a', borderRadius: 6,
                color: '#3fb950', cursor: 'pointer', fontSize: 11, padding: '3px 10px',
                fontWeight: 600,
              }}
            >
              → Both
            </button>
            <button
              onClick={() => onApplySop('COMM1')}
              style={{
                background: '#37414f', border: '1px solid #2a5a8a', borderRadius: 6,
                color: '#6ab4f0', cursor: 'pointer', fontSize: 11, padding: '3px 10px',
              }}
            >
              → COMM1
            </button>
            <button
              onClick={() => onApplySop('COMM2')}
              style={{
                background: '#1f2630', border: '1px solid #37414f', borderRadius: 6,
                color: '#c1c8d1', cursor: 'pointer', fontSize: 11, padding: '3px 10px',
              }}
            >
              → COMM2
            </button>
          </div>
        </div>
      )}

      {/* DTC Templates */}
      <div style={{ padding: '12px 14px', background: '#0b0e12', borderRadius: 8, border: '1px solid #14181f' }}>
        <div style={{ fontSize: 12, color: '#9ba5b2', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 }}>
          DTC Templates
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {DTC_TEMPLATES.map((tpl) => (
            <button
              key={tpl.name}
              onClick={() => applyTemplate(tpl)}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                background: '#191e26', border: '1px solid #37414f', borderRadius: 8,
                color: '#e4e8ed', cursor: 'pointer', fontSize: 13, padding: '8px 12px',
                textAlign: 'left',
              }}
            >
              <span style={{ fontWeight: 600 }}>{tpl.name}</span>
              <span style={{ color: '#9ba5b2', fontSize: 11 }}>{tpl.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* COMM Frequency Preset Packs */}
      <div style={{ padding: '12px 14px', background: '#0b0e12', borderRadius: 8, border: '1px solid #14181f' }}>
        <div style={{ fontSize: 12, color: '#9ba5b2', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 }}>
          COMM Frequency Packs
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {FREQ_PRESET_PACKS.map((pack) => (
            <div key={pack.name} style={{
              display: 'flex', alignItems: 'center', gap: 8,
              background: '#191e26', border: '1px solid #37414f', borderRadius: 8,
              padding: '8px 12px',
            }}>
              <span style={{ flex: 1, color: '#e4e8ed', fontSize: 13, fontWeight: 600 }}>{pack.name}</span>
              <span style={{ color: '#9ba5b2', fontSize: 11, flex: 2 }}>{pack.description}</span>
              <button
                onClick={() => applyPresetPack(pack, 'COMM1')}
                style={{
                  background: '#37414f', border: '1px solid #2a5a8a', borderRadius: 6,
                  color: '#6ab4f0', cursor: 'pointer', fontSize: 11, padding: '3px 10px',
                }}
              >
                → COMM1
              </button>
              <button
                onClick={() => applyPresetPack(pack, 'COMM2')}
                style={{
                  background: '#1f2630', border: '1px solid #37414f', borderRadius: 6,
                  color: '#c1c8d1', cursor: 'pointer', fontSize: 11, padding: '3px 10px',
                }}
              >
                → COMM2
              </button>
            </div>
          ))}
        </div>
      </div>

    </div>
  );
}

