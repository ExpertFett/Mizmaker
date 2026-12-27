/**
 * Target cards — one per flight and task (SEAD, strike, CAS), plus one for
 * the DMPI tab's points.
 *
 * The plan says which groups are the targets and who has them; the points
 * are the mission's own unit positions, printed in deg-min-sec to
 * hundredths for precise-point entry, with terrain elevation. A target the
 * mission makes the players find is printed with its points left blank.
 */

import type { ReactNode } from 'react';
import type { Airbase, MissionGroup, MissionOverviewData } from '../../types/mission';
import { printName, titleLine } from './printData';
import { dms, findGroup, ptKey, slotTag, type PackPlan } from './packData';
import { leadText, planTargetPages, WRITE_ROW_H, type TargetCardSpec } from './packLayout';
import { PrintPage, PrintSection, PTable, PrintNote, PrintLead, PrintBullets, type PCol, type PRow } from './PrintParts';
import { NOTE } from './printStyles';

const FT_PER_M = 3.28084;
export interface TargetCardProps {
  group: MissionGroup;
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  spec: TargetCardSpec;
  plan: PackPlan | null;
  /** Terrain at the target points, feet, by ptKey. */
  elevFt?: Record<string, number | null>;
  part?: number;
  page?: number;
  pages?: number;
}

const ftOf = (elevFt: Record<string, number | null> | undefined, lat: number, lon: number): string => {
  const v = elevFt?.[ptKey(lat, lon)];
  return v == null ? '' : Math.round(v).toLocaleString('en-US');
};

const blank = <span style={{ color: NOTE }}>&nbsp;</span>;

export function TargetCard({ group, allGroups, airbases, overview, spec, plan, elevFt, part = 0, page = 1, pages = 1 }: TargetCardProps) {
  const all = planTargetPages(spec, allGroups, plan);
  const blocks = all[Math.min(part, all.length - 1)] ?? [];
  const flight = spec.flight ? findGroup(allGroups, spec.flight) : undefined;
  const scope = spec.flight ? printName(spec.flight) : (spec.entries[0]?.dmpis ? 'DMPI TAB' : 'UNASSIGNED');
  const title = all.length > 1 ? `${spec.title} (${part + 1}/${all.length})` : spec.title;

  const unitCols: PCol[] = [
    { head: '#', width: 18, align: 'center' },
    { head: 'UNIT', width: 118, bold: true },
    { head: 'LAT', width: 108, mono: true },
    { head: 'LON', width: 116, mono: true },
    { head: 'FT', width: 42, mono: true, align: 'right' },
    { head: 'WHO', width: 52, bold: true, align: 'center' },
    { head: 'WEAPON' },
  ];
  const out: ReactNode[] = [];
  for (const [bi, b] of blocks.entries()) {
    if (b.kind === 'fmt') {
      out.push(<PrintNote key={bi}>
        {'Points in deg-min-sec to hundredths for precise-point entry; FT is the terrain. '}
        {b.unknown ? 'Where the mission does not brief a target, its points are left to write in as they come.' : 'Weapons at the brief.'}
      </PrintNote>);
    } else if (b.kind === 'lead') {
      out.push(<div key={bi} style={{ flexShrink: 0 }}>
        <PrintLead>{leadText(b.entry)}</PrintLead>
        {!b.entry.known && b.entry.where && <PrintNote>{`Not briefed: ${b.entry.where}`}</PrintNote>}
      </div>);
    } else if (b.kind === 'section') {
      const rows: PRow[] = b.section.units.map((u, i) => {
        const has = u.lat != null && u.lon != null;
        const [la, lo] = has ? dms(u.lat!, u.lon!) : ['', ''];
        return {
          key: `${bi}-${i}`,
          cells: [
            String(b.first + i + 1),
            `${u.type}${u.count > 1 ? ` x${u.count}` : ''}`,
            has ? la : blank, has ? lo : blank,
            has ? ftOf(elevFt, u.lat!, u.lon!) : blank,
            slotTag(flight, b.first + i), '',
          ],
        };
      });
      out.push(<div key={bi} style={{ flexShrink: 0 }}>
        <PrintSection title={`${b.tag}  ${b.section.label}`} note={`(${b.section.summary})`} />
        <PTable cols={unitCols} rows={rows} rowH={b.entry.known ? undefined : WRITE_ROW_H} />
      </div>);
    } else if (b.kind === 'dmpi') {
      const cols: PCol[] = [
        { head: '#', width: 20, align: 'center' },
        { head: 'DMPI', width: 104, bold: true },
        { head: 'LAT', width: 108, mono: true },
        { head: 'LON', width: 116, mono: true },
        { head: 'FT', width: 42, mono: true, align: 'right' },
        { head: 'DELIVERY / NOTES' },
      ];
      const rows: PRow[] = b.dmpis.map((d, i) => {
        const [la, lo] = dms(d.lat, d.lon);
        const ft = d.elevation ? Math.round(d.elevation * FT_PER_M).toLocaleString('en-US') : ftOf(elevFt, d.lat, d.lon);
        return { key: d.id, cells: [String(b.first + i + 1), (d.name || 'DMPI').toUpperCase(), la, lo, ft, [d.weaponDelivery, d.notes || d.description].filter(Boolean).join('. ')] };
      });
      out.push(<div key={bi} style={{ flexShrink: 0 }}>
        <PrintSection title="DMPIS" note="(from the DMPI tab)" />
        <PTable cols={cols} rows={rows} />
      </div>);
    } else if (b.kind === 'rules') {
      out.push(<div key={bi} style={{ flexShrink: 0 }}>
        <PrintSection title="RULES" />
        <PrintBullets items={b.lines} />
      </div>);
    } else if (b.kind === 'bda') {
      out.push(<div key={bi} style={{ flexShrink: 0 }}>
        <PrintSection title="BDA" />
        <PTable rowH={WRITE_ROW_H} cols={[
          { head: 'JET', width: 46, bold: true }, { head: 'TARGET', width: 290 },
          { head: 'DOWN (TIME)', width: 90 }, { head: 'NOTES' },
        ]} rows={b.rows.map((r, i) => ({ key: `bda${i}`, cells: [r.jet, r.target, '', ''] }))} />
      </div>);
    }
  }
  return (
    <PrintPage title={title} line={titleLine(group, overview, airbases, allGroups)} page={page} pages={pages} scope={scope}>
      {out}
    </PrintPage>
  );
}
