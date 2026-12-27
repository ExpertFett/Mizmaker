/**
 * Checklist card — the airframe's start-to-launch checklist from its own
 * manual (checklists.ts). Only for airframes with a set written.
 */

import type { Airbase, MissionGroup, MissionOverviewData } from '../../types/mission';
import { titleLine } from './printData';
import type { Checklist, ClBox, ClTrim } from './checklists';
import { PrintPage, PrintNote } from './PrintParts';
import { INK, HEAD_BG, MONO, NOTE } from './printStyles';

function Box({ box }: { box: ClBox }) {
  let n = box.start ?? 1;
  return (
    <div style={{ border: `1.4px solid ${INK}`, marginBottom: 8, flexShrink: 0 }}>
      <div style={{ background: '#151515', color: '#fff', fontWeight: 'bold', fontSize: 9.6, letterSpacing: 0.4, padding: '3px 6px' }}>{box.title}</div>
      {box.items.map((it, i) => {
        if ('note' in it) {
          return <div key={i} style={{ background: HEAD_BG, fontSize: 8.2, fontWeight: 'bold', lineHeight: '10.5px', padding: '2.5px 6px', borderTop: `0.7px solid #9a9a96` }}>{it.note}</div>;
        }
        if ('sub' in it) {
          return <div key={i} style={{ fontSize: 8.2, fontStyle: 'italic', color: NOTE, textAlign: 'right', padding: '1.5px 6px', borderTop: `0.7px solid #c8c8c4` }}>{it.sub}</div>;
        }
        const no = n++;
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'baseline', fontSize: 9.2, lineHeight: '13.5px', padding: '0 6px', borderTop: i === 0 ? undefined : `0.7px solid #c8c8c4` }}>
            <span style={{ width: 15, flexShrink: 0, fontSize: 7.6, color: NOTE, fontFamily: MONO }}>{no}</span>
            <span style={{ whiteSpace: 'nowrap' }}>{it.item}</span>
            <span style={{ flex: 1, minWidth: 6, borderBottom: `1.1px dotted ${INK}`, margin: '0 3px', transform: 'translateY(-3px)' }} />
            <span style={{ fontWeight: 'bold', whiteSpace: 'nowrap' }}>{it.value}</span>
          </div>
        );
      })}
    </div>
  );
}

function Trim({ t }: { t: ClTrim }) {
  const cell = { border: `0.7px solid #3a3a3a`, padding: '2.5px 4px', fontSize: 9, textAlign: 'center' as const };
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', border: `1.4px solid ${INK}`, marginBottom: 8, tableLayout: 'fixed' }}>
      <thead>
        <tr>
          <th style={{ ...cell, background: HEAD_BG, textAlign: 'left', width: 62 }}>{t.title}</th>
          {t.heads.map((h) => <th key={h} style={{ ...cell, background: HEAD_BG }}>{h}</th>)}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style={{ ...cell, textAlign: 'left', fontWeight: 'bold' }}>{t.rowLabel}</td>
          {t.cells.map((c, i) => <td key={i} style={{ ...cell, fontFamily: MONO }}>{c}</td>)}
        </tr>
      </tbody>
    </table>
  );
}

export interface ChecklistCardProps {
  group: MissionGroup;
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  checklist: Checklist;
  page?: number;
  pages?: number;
}

export function ChecklistCard({ group, allGroups, airbases, overview, checklist, page = 1, pages = 1 }: ChecklistCardProps) {
  const [first, ...rest] = checklist.right;
  return (
    <PrintPage title="CHECKLISTS" line={titleLine(group, overview, airbases, allGroups)} page={page} pages={pages}
      scope={`${checklist.airframe}  |  ${checklist.scope}`}>
      <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start', marginTop: 8, flexShrink: 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>{checklist.left.map((b) => <Box key={b.title} box={b} />)}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          {first && <Box box={first} />}
          {checklist.trim && <Trim t={checklist.trim} />}
          {rest.map((b) => <Box key={b.title} box={b} />)}
        </div>
      </div>
      <PrintNote>{checklist.source}</PrintNote>
    </PrintPage>
  );
}
