/**
 * Carrier card — for a flight that launches from or recovers to a deck.
 *
 * The ship's navaids and course from the mission, the recovery case the
 * weather calls for by the book, the departure and recovery for that case
 * (DCS Supercarrier manual), a recovery log to fill in and where to go when
 * the deck is not there.
 */

import type { Airbase, MissionGroup, MissionOverviewData } from '../../types/mission';
import type { MagModel } from '../../utils/magvar';
import { titleLine } from './printData';
import { CASE_TEXT, carrierModel } from './packData';
import { PrintPage, PrintSection, PTable, PrintBullets, PrintNote, type PCol } from './PrintParts';
import { INK, PAPER } from './printStyles';

export interface CarrierCardProps {
  group: MissionGroup;
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  magModel?: MagModel | null;
  sopComms?: { role: string; frequency: number }[];
  page?: number;
  pages?: number;
}

export function CarrierCard(p: CarrierCardProps) {
  const { group, allGroups, airbases, overview, page = 1, pages = 1 } = p;
  const m = carrierModel(p);
  if (!m) return null;
  const c = m.caseCall;
  const text = CASE_TEXT[c?.value ?? 'III'];
  const line = titleLine(group, overview, airbases, allGroups);
  const dataCols: PCol[] = [
    { head: 'ITEM', width: 104, bold: true }, { head: 'VALUE', width: 178, mono: true },
    { head: 'ITEM', width: 104, bold: true }, { head: 'VALUE', mono: true },
  ];
  const homeRows = [
    { k: 'HOME', v: m.home },
    ...(m.divert ? [{ k: 'DIVERT', v: m.divert }] : []),
    ...m.otherDecks.map((d, i) => ({ k: i === 0 ? 'OTHER DECK' : '', v: d })),
  ];
  return (
    <PrintPage title="CARRIER CARD" line={line} page={page} pages={pages}
      scope={line.includes(m.label) && c ? `CASE ${c.value} BY THE BOOK` : m.label}>
      {m.rows.length > 0 && (
        <>
          <PrintSection title="SHIP DATA" note={`(from the mission; courses ${m.courseRef === 'M' ? 'magnetic' : 'true'})`} />
          <PTable cols={dataCols} rows={m.rows.map(([l, r], i) => ({
            key: `d${i}`, cells: [l.label, l.value, r?.label ?? '', r?.value ?? ''],
          }))} />
        </>
      )}
      {c && (
        <div style={{ display: 'flex', border: `2.4px solid ${INK}`, marginTop: 8, flexShrink: 0, background: PAPER }}>
          <div style={{ fontSize: 17, fontWeight: 'bold', padding: '6px 12px', borderRight: `1.4px solid ${INK}`, whiteSpace: 'nowrap', display: 'flex', alignItems: 'center' }}>
            {`CASE ${c.value}`}
          </div>
          <div style={{ fontSize: 9.2, lineHeight: '12px', padding: '6px 8px' }}>
            <b>By the book from the mission weather: </b>{c.why}
          </div>
        </div>
      )}
      <PrintSection title={`CASE ${c?.value ?? 'III'} DEPARTURE`} />
      <PrintBullets items={text.departure} />
      <PrintSection title="RECOVERY" note={m.brcMag != null ? `(final bearing ${String(Math.round(((m.finalBearing! % 360) + 360) % 360)).padStart(3, '0')}, marshal on the ${String(Math.round(((m.marshalRadial! % 360) + 360) % 360)).padStart(3, '0')} radial)` : undefined} />
      <PrintBullets items={text.recovery} />
      <PrintSection title="RECOVERY LOG" />
      <PTable rowH={21} cols={[
        { head: 'CALLSIGN', width: 104 }, { head: 'STATE AT MARSHAL', width: 186 },
        { head: 'APPROACH TIME', width: 150 }, { head: 'WIRE / GRADE' },
      ]} rows={[0, 1, 2, 3].map((i) => ({ key: `l${i}`, cells: ['', '', '', ''] }))} />
      <div style={{ height: 8, flexShrink: 0 }} />
      <PTable hideHead cols={[{ head: '', width: 104, bold: true }, { head: '' }]}
        rows={homeRows.map((r, i) => ({ key: `h${i}`, cells: [r.k, r.v] }))} />
      {m.brcMag == null && <PrintNote>The ship has no route in the mission, so no BRC: get it from Marshal.</PrintNote>}
    </PrintPage>
  );
}
