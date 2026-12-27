/**
 * Layout and "does this card print?" for the print pack's cards: what fits
 * on a page, worked out before a card is drawn so the deck can number its
 * pages. The card components draw what these return.
 */

import type { Airbase, ClientUnit, MissionGroup, MissionOverviewData } from '../../types/mission';
import { ddm, printName } from './printData';
import {
  carrierModel, findGroup, lineupModel, nearUnbriefed, relevantThreats, slotTag, targetEntries, threatRows, unbriefedSpots,
  type LL, type LineupModel, type PackDmpi, type PackPlan, type PackSource, type PlanLine, type PlanRed,
  type PlanRow, type TargetEntry, type TargetSection, type ThreatRow,
} from './packData';
import { BODY_H, SECTION_H, TH_ROW_H, ROW_H } from './printStyles';

/* ======================================================== threat / target */

export const MAX_THREAT_ROWS = 8;
export const MAX_TARGET_ROWS = 7;
export interface ThreatTargetProps {
  group: MissionGroup;
  allGroups: MissionGroup[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  pack: PackSource;
  page?: number;
  pages?: number;
}

export interface TargetRowM { key: string; name: string; where: string; kill: string; who: string; nostrike?: boolean }
export interface TargetMark { key: string; lat: number; lon: number; label: string; nostrike?: boolean }

function locatedWps(group: MissionGroup): LL[] {
  return (group.waypoints || []).filter((w) => w.lat != null && w.lon != null).map((w) => ({ lat: w.lat!, lon: w.lon! }));
}

export function threatTargetModel(p: ThreatTargetProps) {
  const { group, allGroups, pack } = p;
  const route = locatedWps(group);
  // Anything at a place the players must find stays off the map and out of
  // the points; the table still says it is there.
  const spots = unbriefedSpots(allGroups, pack.plan);
  const threats = relevantThreats(pack.threats, group.coalition, pack.hidden, route).filter((t) => !nearUnbriefed(t, spots));
  const unbriefed = spots.length ? relevantThreats(pack.threats, group.coalition, pack.hidden, []).filter((t) => nearUnbriefed(t, spots)) : [];
  const ewr = relevantThreats(pack.ewRadars, group.coalition, pack.hidden, route, 30).filter((t) => !nearUnbriefed(t, spots));
  const rows: ThreatRow[] = [
    ...threatRows(threats, route),
    ...threatRows(unbriefed, []).map((r) => ({ ...r, key: `u-${r.key}`, notes: `${r.count} at the place to be found (not briefed).` })),
  ].slice(0, MAX_THREAT_ROWS);

  const entries = targetEntries(allGroups, pack);
  const targetRows: TargetRowM[] = [];
  const marks: TargetMark[] = [];
  for (const e of entries) {
    if (e.dmpis) {
      for (const d of e.dmpis) {
        const [la, lo] = ddm(d.lat, d.lon);
        targetRows.push({ key: `dmpi-${d.id}`, name: (d.name || 'DMPI').toUpperCase(), where: `${la}  ${lo}`, kill: d.weaponDelivery || '', who: '—' });
        marks.push({ key: `dmpi-${d.id}`, lat: d.lat, lon: d.lon, label: (d.name || 'DMPI').toUpperCase() });
      }
      continue;
    }
    const c = e.sections.find((s) => s.center)?.center;
    const where = e.known && c ? `${ddm(c.lat, c.lon).join('  ')}${e.sections.length > 1 ? ' +' : ''}` : (e.where || 'Not briefed: write it in');
    targetRows.push({ key: e.key, name: e.name, where, kill: e.kill || '', who: e.flight ? printName(e.flight) : '—' });
    if (e.known && c) marks.push({ key: e.key, lat: c.lat, lon: c.lon, label: e.name });
  }
  for (const [i, n] of (pack.plan?.noStrike ?? []).entries()) {
    const g = n.group ? findGroup(allGroups, n.group) : undefined;
    const u = g?.units.find((x) => x.lat != null && x.lon != null);
    const known = n.known !== false && u && !pack.hidden.has(g!.groupId) && !nearUnbriefed({ lat: u.lat!, lon: u.lon! }, spots);
    targetRows.push({ key: `ns-${i}`, name: n.name.toUpperCase(), where: known && u ? ddm(u.lat!, u.lon!).join('  ') : (n.note || ''), kill: 'NO-STRIKE', who: '—', nostrike: true });
    if (known && u) marks.push({ key: `ns-${i}`, lat: u.lat!, lon: u.lon!, label: n.name.toUpperCase(), nostrike: true });
  }
  const shownTargets = targetRows.slice(0, MAX_TARGET_ROWS);

  const tablesH = (rows.length ? SECTION_H + TH_ROW_H + ROW_H * rows.length : 0)
    + (shownTargets.length ? SECTION_H + TH_ROW_H + ROW_H * shownTargets.length : 0);
  const mapH = Math.round(Math.max(300, Math.min(470, BODY_H - tablesH - 10)));
  return {
    route, threats, ewr, rows, targetRows: shownTargets, moreTargets: targetRows.length - shownTargets.length,
    marks, mapH, hasContent: rows.length > 0 || targetRows.length > 0,
  };
}

/** Does this flight get a threat / target card? */
export function hasThreatTargetCard(p: ThreatTargetProps): boolean {
  return threatTargetModel(p).hasContent;
}


/* ============================================================== execution */

/** Rough characters per line of 9.4 px Verdana in a column `px` wide. */
function cpl(px: number): number {
  return Math.max(10, Math.floor((px - 8) / 5.5));
}

/** Lines a string wraps to, by words. */
export function wrapLines(text: string, px: number): number {
  const max = cpl(px);
  let lines = 1;
  let cur = 0;
  for (const w of (text || '').split(/\s+/).filter(Boolean)) {
    const add = cur === 0 ? w.length : w.length + 1;
    if (cur + add > max && cur > 0) { lines += 1; cur = w.length; } else cur += add;
  }
  return lines;
}

const rowH = (lines: number) => Math.max(18, 6.6 + 11.5 * lines);

export const SEQ_W = { n: 18, when: 64, who: 78, action: 564 - 18 - 64 - 78 };
export const RED_W = { when: 92, what: 112, notes: 564 - 92 - 112 };
export const CALL_W = { label: 86, text: 564 - 86 };
export const CON_W = { label: 112, text: 564 - 112 };

export interface ExecutionFit {
  sequence: PlanRow[];
  red: PlanRed[];
  calls: PlanLine[];
  contingencies: PlanLine[];
  dropped: number;
}

function heights(p: { sequence: PlanRow[]; red: PlanRed[]; calls: PlanLine[]; contingencies: PlanLine[] }, note: string): number {
  let h = 0;
  if (p.sequence.length) h += SECTION_H + TH_ROW_H + p.sequence.reduce((s, r) => s + rowH(Math.max(wrapLines(r.action, SEQ_W.action), wrapLines(r.who, SEQ_W.who))), 0);
  if (p.red.length) h += SECTION_H + TH_ROW_H + p.red.reduce((s, r) => s + rowH(Math.max(wrapLines(r.notes, RED_W.notes), wrapLines(r.what, RED_W.what))), 0);
  if (note) h += 4 + 11 * wrapLines(note, 564);
  if (p.calls.length) h += SECTION_H + 2 + p.calls.reduce((s, r) => s + rowH(wrapLines(r.text, CALL_W.text)), 0);
  if (p.contingencies.length) h += SECTION_H + 2 + p.contingencies.reduce((s, r) => s + rowH(wrapLines(r.text, CON_W.text)), 0);
  return h + 30; // the footer line
}

/** Trim the plan to one page: contingencies, calls and red reaction give
 *  way first, the sequence last. */
export function fitExecution(plan: PackPlan): ExecutionFit {
  const ex = plan.execution;
  const cur = {
    sequence: ex.sequence.slice(0, 14), red: ex.red.slice(0, 8),
    calls: ex.calls.slice(0, 8), contingencies: ex.contingencies.slice(0, 8),
  };
  const start = cur.sequence.length + cur.red.length + cur.calls.length + cur.contingencies.length;
  const order: (keyof typeof cur)[] = ['contingencies', 'calls', 'red', 'sequence'];
  const floor: Record<keyof typeof cur, number> = { contingencies: 3, calls: 2, red: 2, sequence: 4 };
  while (heights(cur, ex.note) > BODY_H) {
    const k = order.find((x) => cur[x].length > floor[x]) ?? order.find((x) => cur[x].length > 0);
    if (!k) break;
    (cur[k] as unknown[]).pop();
  }
  return { ...cur, dropped: start - (cur.sequence.length + cur.red.length + cur.calls.length + cur.contingencies.length) };
}

export function hasExecutionCard(plan: PackPlan | null | undefined): plan is PackPlan {
  return !!plan && plan.execution.sequence.length > 0;
}


/* ================================================================ targets */

export const WRITE_ROW_H = 21;

export interface TargetCardSpec {
  key: string;
  title: string;
  flight?: string;
  entries: TargetEntry[];
}

export type Block =
  | { kind: 'fmt'; h: number; unknown: boolean }
  | { kind: 'lead'; h: number; entry: TargetEntry }
  | { kind: 'section'; h: number; entry: TargetEntry; section: TargetSection; tag: string; first: number }
  | { kind: 'dmpi'; h: number; dmpis: PackDmpi[]; first: number }
  | { kind: 'rules'; h: number; lines: string[] }
  | { kind: 'bda'; h: number; rows: { jet: string; target: string }[] };

export function leadText(e: TargetEntry): string {
  const kill = e.kill ? `kill ${e.kill.replace(/^kill\s+/i, '')}.` : '';
  return [`${e.name}:`, kill, e.notes || ''].filter(Boolean).join(' ');
}

/** Lay the card's blocks onto pages. */
export function planTargetPages(spec: TargetCardSpec, allGroups: MissionGroup[], plan: PackPlan | null): Block[][] {
  const flight = spec.flight ? findGroup(allGroups, spec.flight) : undefined;
  const blocks: Block[] = [];
  const unknown = spec.entries.some((e) => !e.known);
  blocks.push({ kind: 'fmt', h: 28, unknown });
  let unitNo = 0;
  const bda: { jet: string; target: string }[] = [];
  const byJet = new Map<string, Map<string, number>>();
  spec.entries.forEach((e, ei) => {
    if (e.dmpis) {
      for (let i = 0; i < e.dmpis.length; i += 18) {
        const chunk = e.dmpis.slice(i, i + 18);
        blocks.push({ kind: 'dmpi', h: SECTION_H + TH_ROW_H + ROW_H * chunk.length, dmpis: chunk, first: i });
      }
      return;
    }
    blocks.push({ kind: 'lead', h: 7 + 12.5 * wrapLines(leadText(e), 600) + (!e.known && e.where ? 14 : 0), entry: e });
    e.sections.forEach((s, si) => {
      const rows = s.units.length;
      blocks.push({
        kind: 'section', entry: e, section: s, tag: `${ei + 1}-${si + 1}`, first: unitNo,
        h: SECTION_H + TH_ROW_H + rows * (e.known ? ROW_H : WRITE_ROW_H),
      });
      s.units.forEach((u) => {
        const jet = slotTag(flight, unitNo);
        bda.push({ jet, target: `${u.type}${u.count > 1 ? ` x${u.count}` : ''}` });
        const m = byJet.get(jet) ?? new Map<string, number>();
        m.set(u.type, (m.get(u.type) ?? 0) + Math.max(1, u.count));
        byJet.set(jet, m);
        unitNo += 1;
      });
    });
  });
  const rules = [
    ...(plan?.rules ?? []),
    ...(plan?.noStrike ?? []).map((n) => `NO-STRIKE: ${n.name}${n.note ? `. ${n.note}` : ''}`),
  ].slice(0, 7);
  if (rules.length) blocks.push({ kind: 'rules', h: SECTION_H + rules.reduce((s, r) => s + 13.5 * wrapLines(r, 600), 0), lines: rules });
  // One line per jet when the flight is known (everything it has), else
  // one per target.
  const bdaRows = (flight
    ? [...byJet].map(([jet, m]) => ({ jet, target: [...m].map(([t, n]) => (n > 1 ? `${t} x${n}` : t)).join(', ') }))
    : bda).slice(0, 8);
  if (bdaRows.length && spec.entries.some((e) => !e.dmpis)) {
    blocks.push({ kind: 'bda', h: SECTION_H + TH_ROW_H + WRITE_ROW_H * bdaRows.length, rows: bdaRows });
  }

  const pages: Block[][] = [[]];
  let used = 0;
  for (const b of blocks) {
    if (used + b.h > BODY_H - 6 && pages[pages.length - 1].length > 0) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push(b);
    used += b.h;
  }
  return pages;
}


/* ================================================================= lineup */

export interface LineupCardProps {
  group: MissionGroup;
  allGroups: MissionGroup[];
  clientUnits: ClientUnit[];
  airbases: Airbase[];
  overview?: MissionOverviewData;
  plan: PackPlan | null;
  page?: number;
  pages?: number;
}

const LOAD_LINE_H = 13;

function loadoutLines(m: LineupModel): number {
  return m.loadouts.reduce((n, l) => n + wrapLines(`${l.type}: ${l.text}`, 540), 0);
}

function heightOf(m: LineupModel, othersShown: number, moreNote: boolean): number {
  return (m.slots.length ? SECTION_H + TH_ROW_H + ROW_H * m.slots.length : 0)
    + (othersShown ? SECTION_H + TH_ROW_H + ROW_H * othersShown + (moreNote ? 16 : 0) : 0)
    + (m.loadouts.length ? SECTION_H + 10 + loadoutLines(m) * LOAD_LINE_H : 0)
    + 18;
}

/** The lineup that fits one page: the most slot rows that still leave room
 *  for every other flight's line; failing that, the most other flights. */
export function fitLineup(p: LineupCardProps): { m: LineupModel; othersShown: number } {
  let best: { m: LineupModel; othersShown: number } | null = null;
  for (let rows = 30; rows >= 4; rows--) {
    const m = lineupModel({ group: p.group, allGroups: p.allGroups, clientUnits: p.clientUnits, airbases: p.airbases, plan: p.plan, maxSlotRows: rows });
    if (m.others.length === 0 && heightOf(m, 0, false) <= BODY_H) return { m, othersShown: 0 };
    let shown = m.others.length;
    while (shown > 0 && heightOf(m, shown, shown < m.others.length) > BODY_H) shown--;
    if (heightOf(m, shown, shown < m.others.length) > BODY_H) continue;
    if (shown === m.others.length) return { m, othersShown: shown };
    if (!best || shown > best.othersShown) best = { m, othersShown: shown };
  }
  return best ?? { m: lineupModel({ ...p, maxSlotRows: 4 }), othersShown: 0 };
}

export function hasLineupCard(p: LineupCardProps): boolean {
  return p.clientUnits.some((cu) => p.allGroups.some((g) => g.groupName === cu.groupName && g.coalition === p.group.coalition));
}


/* ================================================================ carrier */

export function hasCarrierCard(p: Parameters<typeof carrierModel>[0]): boolean {
  return carrierModel(p) != null;
}
