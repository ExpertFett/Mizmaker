/**
 * Kneeboard tab, print look: which pack cards to print, and the button that
 * has the AI write the plan (execution card, targets, jobs, rules).
 */

import { useState } from 'react';
import type { ClientUnit, MissionGroup, MissionOverviewData } from '../../types/mission';
import type { KneeboardOptions, PrintPackCards } from '../options';
import { useAiStore, getActiveAiCreds } from '../../ai/aiStore';
import { useMissionStore } from '../../store/missionStore';
import { getTriggers } from '../../api/client';
import { getOriginalMiz } from '../../store/originalMiz';
import { usePackPlanStore, planFor } from './packPlanStore';
import { currentPackPlanKey } from './packSources';
import { scriptsFromMiz, writePackPlan } from './packWriter';

const CARDS: { key: keyof PrintPackCards; label: string; desc: string }[] = [
  { key: 'threat', label: 'Threat / target', desc: 'Paper map of the route, enemy air defence and targets' },
  { key: 'execution', label: 'Execution', desc: 'Sequence, red reaction, calls, contingencies (needs the AI plan)' },
  { key: 'targets', label: 'Target cards', desc: 'Points for precise entry, rules, BDA (AI plan targets and DMPIs)' },
  { key: 'lineup', label: 'Lineup', desc: 'Every player slot, type, deck, role and job' },
  { key: 'carrier', label: 'Carrier', desc: 'Ship data, the case by the book, departure and recovery' },
  { key: 'checklist', label: 'Checklists', desc: 'Start to launch, from the airframe manual (F/A-18C so far)' },
];

export function PrintPackPanel({ opts, setOptions, groups, clientUnits, overview, coalition, hidden }: {
  opts: KneeboardOptions;
  setOptions: (next: KneeboardOptions) => void;
  groups: MissionGroup[];
  clientUnits: ClientUnit[];
  overview: MissionOverviewData | null | undefined;
  coalition: string;
  hidden: ReadonlySet<number>;
}) {
  const plans = usePackPlanStore((s) => s.plans);
  const setPlan = usePackPlanStore((s) => s.setPlan);
  const clearPlan = usePackPlanStore((s) => s.clearPlan);
  const ai = useAiStore();
  const creds = getActiveAiCreds(ai);
  const sessionId = useMissionStore((s) => s.sessionId);
  const key = currentPackPlanKey();
  const plan = planFor(plans, key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pc = opts.layout.printCards;

  const write = async () => {
    setBusy(true);
    setError(null);
    try {
      const rules = sessionId ? await getTriggers(sessionId).then((t) => t.rules ?? []).catch(() => []) : [];
      const scripts = await scriptsFromMiz(getOriginalMiz()?.blob);
      const p = await writePackPlan(creds.provider, creds.key, creds.model, {
        overview, coalition, groups, clientUnits, hidden, rules, scripts,
      });
      setPlan(key, p);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const btn = { padding: '3px 10px', fontSize: 12, borderRadius: 4, border: '1px solid #3a4452', background: '#1a212b', color: '#e4e8ed', cursor: 'pointer' };
  return (
    <div style={{ margin: '4px 0 12px' }}>
      <div style={{ fontSize: 11, color: '#5a8a6a', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 1 }}>
        Print pack
        <span style={{ textTransform: 'none', letterSpacing: 0, color: '#7d8795', marginLeft: 8 }}>
          after the Data and Comm cards; each prints only when the mission has something for it
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '6px 24px', marginBottom: 10 }}>
        {CARDS.map((c) => (
          <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#e4e8ed', cursor: 'pointer', padding: '3px 0' }}>
            <input type="checkbox" checked={pc[c.key]} style={{ accentColor: '#4a9eff', flexShrink: 0 }}
              onChange={(e) => setOptions({ ...opts, layout: { ...opts.layout, printCards: { ...pc, [c.key]: e.target.checked } } })} />
            <span style={{ whiteSpace: 'nowrap' }}>{c.label}</span>
            <span style={{ fontSize: 11, color: '#434e5c' }}>{c.desc}</span>
          </label>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12, color: '#aab4c0' }}>
        <span style={{ fontWeight: 600, color: '#e4e8ed' }}>Plan</span>
        {plan
          ? <span>{`Written ${new Date(plan.writtenAt).toLocaleString()} by ${plan.model}: ${plan.execution.sequence.length} steps, ${plan.targets.length} targets.`}</span>
          : <span>No plan yet. Execution and the plan's target cards need one.</span>}
        <button type="button" style={btn} disabled={busy || !creds.key} onClick={write}
          title={creds.key ? 'Reads the briefing, trigger rules and the mission\'s own scripts' : 'Add an AI key in AI Settings first'}>
          {busy ? 'Writing...' : plan ? 'Rewrite with AI' : 'Write the plan with AI'}
        </button>
        {plan && !busy && <button type="button" style={btn} onClick={() => clearPlan(key)}>Clear</button>}
      </div>
      <div style={{ fontSize: 11, color: '#5f6b7a', marginTop: 4 }}>
        {creds.key
          ? `Sends the briefing, the trigger rules and the mission's own scripts (not libraries such as MOOSE) to ${creds.provider === 'gemini' ? 'Gemini' : 'Anthropic'} with your key. Points always come from the mission, never from the AI.`
          : 'Needs an AI key: open AI Settings.'}
      </div>
      {error && <div style={{ fontSize: 12, color: '#ff8a80', marginTop: 4 }}>{error}</div>}
    </div>
  );
}
