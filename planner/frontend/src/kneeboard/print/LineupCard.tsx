/**
 * Lineup and manning — every player slot on the side, who flies what from
 * where, and the job each jet has when the plan gives one.
 */

import { titleLine } from './printData';
import { fitLineup, type LineupCardProps } from './packLayout';
import { PrintPage, PrintSection, PTable, PrintNote, type PCol } from './PrintParts';
import { INK } from './printStyles';

export function LineupCard(p: LineupCardProps) {
  const { group, allGroups, airbases, overview, plan, page = 1, pages = 1 } = p;
  const { m, othersShown } = fitLineup(p);
  const slotCols: PCol[] = [
    { head: '#', width: 20, align: 'center', mono: true },
    { head: 'SLOT', width: 92, bold: true },
    { head: 'TYPE', width: 56 },
    { head: 'FROM', width: 58, mono: true },
    { head: 'ROLE', width: 56, bold: true, align: 'center' },
    { head: 'JOB', width: 130 },
    { head: 'PILOT' },
    { head: 'MODEX', width: 44, mono: true, align: 'center' },
  ];
  const otherCols: PCol[] = [
    { head: 'FLIGHT', width: 104, bold: true },
    { head: 'TYPE', width: 64 },
    { head: 'FROM', width: 64, mono: true },
    { head: 'JETS', width: 38, mono: true, align: 'center' },
    { head: 'ROLE', width: 64, bold: true, align: 'center' },
    { head: 'JOB' },
  ];
  const others = m.others.slice(0, othersShown);
  const hidden = m.others.length - others.length;
  return (
    <PrintPage title="LINEUP AND MANNING" line={titleLine(group, overview, airbases, allGroups)} page={page} pages={pages}
      scope={`${m.totalJets} PLAYER JET${m.totalJets === 1 ? '' : 'S'}`}>
      {m.slots.length > 0 && (
        <>
          <PrintSection title="SLOTS" note={plan ? '(jobs: suggested split, change at the brief)' : undefined} />
          <PTable cols={slotCols} rows={m.slots.map((s) => ({
            key: s.key, highlight: s.own,
            cells: [String(s.n), s.slot, s.type, s.from, s.role, s.job, '', s.modex],
          }))} />
        </>
      )}
      {others.length > 0 && (
        <>
          <PrintSection title="OTHER FLIGHTS" note={hidden > 0 ? `(${hidden} more flight${hidden === 1 ? '' : 's'} not shown)` : undefined} />
          <PTable cols={otherCols} rows={others.map((o) => ({
            key: o.key, cells: [o.callsign, o.type, o.from, String(o.jets), o.role, o.job],
          }))} />
        </>
      )}
      {m.loadouts.length > 0 && (
        <>
          <PrintSection title="LOADOUTS" note="(as set in the mission)" />
          <div style={{ border: `1.4px solid ${INK}`, padding: '3px 6px', fontSize: 9, lineHeight: '12px', flexShrink: 0 }}>
            {m.loadouts.map((l) => <div key={l.key}><b>{l.type}:</b> {l.text}</div>)}
          </div>
        </>
      )}
      {m.slots.length === 0 && others.length === 0 && <PrintNote>No player slots on this side.</PrintNote>}
    </PrintPage>
  );
}
