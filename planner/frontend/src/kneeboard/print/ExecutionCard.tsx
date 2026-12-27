/**
 * Execution card — the plan in order: who does what when, how the enemy
 * reacts, the calls to listen for and what to do when it goes wrong.
 *
 * This is the one card written by the AI step (packWriter.ts), from the
 * mission's briefing, triggers and scripts. Without a plan there is no
 * execution card: DCS:OPT does not guess a plan.
 */

import type { Airbase, MissionGroup, MissionOverviewData } from '../../types/mission';
import { titleLine } from './printData';
import type { PackPlan } from './packData';
import { fitExecution, SEQ_W, RED_W, CALL_W, CON_W } from './packLayout';
import { PrintPage, PrintSection, PTable, PrintNote, type PCol } from './PrintParts';

export interface ExecutionCardProps {
  group: MissionGroup;
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  plan: PackPlan;
  page?: number;
  pages?: number;
}

function writtenOn(ms: number): string {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : '';
}

export function ExecutionCard({ group, allGroups, airbases, overview, plan, page = 1, pages = 1 }: ExecutionCardProps) {
  const f = fitExecution(plan);
  const ex = plan.execution;
  const seqCols: PCol[] = [
    { head: '#', width: SEQ_W.n, align: 'center' },
    { head: 'WHEN', width: SEQ_W.when, mono: true, wrap: true },
    { head: 'WHO', width: SEQ_W.who, bold: true, wrap: true },
    { head: 'ACTION', wrap: true },
  ];
  const redCols: PCol[] = [
    { head: 'WHEN', width: RED_W.when, mono: true, wrap: true },
    { head: 'WHAT', width: RED_W.what, bold: true, wrap: true },
    { head: 'NOTES', wrap: true },
  ];
  return (
    <PrintPage title="EXECUTION" line={titleLine(group, overview, airbases, allGroups)} page={page} pages={pages} scope="ALL FLIGHTS">
      {f.sequence.length > 0 && (
        <>
          <PrintSection title="SEQUENCE" />
          <PTable cols={seqCols} rows={f.sequence.map((r, i) => ({ key: `s${i}`, cells: [String(i + 1), r.when, r.who.toUpperCase(), r.action] }))} />
        </>
      )}
      {f.red.length > 0 && (
        <>
          <PrintSection title="RED REACTION" />
          <PTable cols={redCols} rows={f.red.map((r, i) => ({ key: `r${i}`, cells: [r.when, r.what, r.notes] }))} />
        </>
      )}
      {ex.note && <PrintNote>{ex.note}</PrintNote>}
      {f.calls.length > 0 && (
        <>
          <PrintSection title={(ex.callsTitle || 'KEY CALLS').toUpperCase()} />
          <PTable hideHead cols={[{ head: '', width: CALL_W.label, bold: true, wrap: true }, { head: '', wrap: true }]}
            rows={f.calls.map((r, i) => ({ key: `c${i}`, cells: [r.label.toUpperCase(), r.text] }))} />
        </>
      )}
      {f.contingencies.length > 0 && (
        <>
          <PrintSection title="CONTINGENCIES" />
          <PTable hideHead cols={[{ head: '', width: CON_W.label, bold: true, wrap: true }, { head: '', wrap: true }]}
            rows={f.contingencies.map((r, i) => ({ key: `k${i}`, cells: [r.label.toUpperCase(), r.text] }))} />
        </>
      )}
      <div style={{ flex: 1 }} />
      <PrintNote>
        {`Written by AI (${plan.model}) from the mission's briefing, triggers and scripts${writtenOn(plan.writtenAt) ? ` on ${writtenOn(plan.writtenAt)}` : ''}. Check it at the brief.`}
        {f.dropped > 0 ? ` ${f.dropped} more line${f.dropped === 1 ? '' : 's'} did not fit.` : ''}
      </PrintNote>
    </PrintPage>
  );
}
