/**
 * Civilian Ship Traffic setup — a Scripts-tab framework (v1.19.111).
 *
 * Sister of CivTrafficSetupPanel for SHIPPING: one self-contained .lua per
 * water map (lane config + spawn engine inline; no MOOSE/MIST). Real-world
 * lanes as TSS-style one-way pairs, pre-seeded along their length at mission
 * start (ships are slow — the sea starts populated), anchorage queues at
 * ports, fishing fleets inshore. STOCK DCS ships — no mods required.
 */
import { useCallback, useState } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { applyFrameworkTriggers, shipTrafficScriptForTheater } from './frameworkTriggers';
import { Icon } from '../../ui/Icon';

const SUPPORTED = [
  'Caucasus', 'Persian Gulf', 'Syria', 'Sinai', 'Mariana Islands',
  'Kola', 'South Atlantic (Falklands)', 'Germany Cold War',
];

export function ShipTrafficSetupPanel() {
  const overview = useMissionStore((s) => s.overview);
  const sessionId = useMissionStore((s) => s.sessionId);
  const theater = overview?.theater;
  const script = shipTrafficScriptForTheater(theater);
  const [applied, setApplied] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const apply = useCallback(async () => {
    if (!script) return;
    if (!sessionId) { setMsg('Load a mission first.'); return; }
    try {
      const added = await applyFrameworkTriggers(sessionId, [script]);
      setApplied(true);
      setMsg(added.length
        ? `Load trigger added — ${script.bundledFile} bundles on download.`
        : 'Load trigger was already present (nothing to add).');
    } catch (e) {
      setMsg(`Failed to add trigger: ${e instanceof Error ? e.message : 'error'}`);
    }
  }, [script, sessionId]);

  const card: React.CSSProperties = {
    background: '#14181f', border: '1px solid #28303b', borderRadius: 8,
    padding: '12px 14px', marginBottom: 14, fontSize: 13, color: '#d6dbe2', lineHeight: 1.55,
  };

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: '#e4e8ed' }}>
          Civilian Ship Traffic — curated shipping lanes
        </h3>
        <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9ba5b2' }}>
          Real-world shipping lanes (TSS-style one-way pairs), anchorage queues at the ports, fishing fleets inshore. Lanes <b>pre-seed at mission start</b> — ships are slow, so the sea starts populated instead of filling over hours. Every hull is placed on water at runtime (no beached ships). Tuned busy — the Hormuz Strait runs ~30+ vessels — while staying inside a shared air+ship budget so servers cope. <b>Fire-and-forget</b> — no in-game menu; players can't touch it. Runs happily alongside Civ Traffic.
        </p>
      </div>

      {/* One requirement (vs Civ Traffic's two — stock ships need no mod) */}
      <div style={{ ...card, background: 'rgba(210,153,34,0.06)', border: '1px solid rgba(210,153,34,0.3)' , borderRadius: 6,}}>
        <div style={{ color: '#e0b24a', fontWeight: 600, marginBottom: 6 }}><Icon name="warning" /> One setup requirement</div>
        <div>
          Country <b>EGYPT</b> placed in the <b>NEUTRALS</b> coalition — dynamic spawns join whatever coalition owns their spawn country. Set this in the Mission Editor's coalition setup. <b>No mods needed</b> — all vessels are stock DCS (bulkers, cargo ships, tankers incl. the Seawise Giant, Zvezdny boats).
        </div>
      </div>

      {!script ? (
        <div style={{ ...card, background: 'rgba(217,80,80,0.06)', border: '1px solid rgba(217,80,80,0.3)', borderRadius: 6, color: '#e8b4b4' }}>
          {theater
            ? <>No shipping lanes for <b>{theater}</b> — landlocked or not covered yet.</>
            : <>Load a mission first so the theater can be detected.</>}
          <div style={{ marginTop: 8, fontSize: 12, color: '#c8b0b0' }}>
            Supported maps: {SUPPORTED.join(' · ')}. (Nevada and Afghanistan have no sea; Iraq's coastal sliver isn't covered yet.)
          </div>
        </div>
      ) : (
        <>
          <div style={card}>
            Detected theater: <b style={{ color: '#9cd0ff' }}>{theater}</b>. Applying wires a
            <b> MISSION START → DO SCRIPT FILE</b> trigger that loads
            <code style={{ color: '#cfe6d6', margin: '0 4px' }}>{script.bundledFile}</code>
            — the file bundles into the .miz automatically on download, same as AEGIS / TIC / Civ Traffic.
          </div>

          <button
            onClick={apply}
            style={{
              background: applied ? '#1e3a28' : '#1a3a2a',
              border: `1px solid ${applied ? '#3fb950' : '#2f5f43'}`,
              borderRadius: 6, color: applied ? '#8fe0a6' : '#cfe6d6',
              fontSize: 13, fontWeight: 600, padding: '8px 18px', cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            {applied ? '✓ Applied' : 'Apply — wire load trigger'}
          </button>

          {msg && (
            <div style={{ marginTop: 10, fontSize: 12, color: '#97a1ae' }}>{msg} Verify it on the <b>Triggers</b> tab.</div>
          )}
        </>
      )}
    </div>
  );
}
