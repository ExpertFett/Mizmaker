/**
 * Pure helpers for the ATC tab: what to show, and the wording of it.
 * No React, no fetch; tested in atcModel.test.ts.
 */

import type { AtcAtis, AtcField, AtcRow, AtcState } from '../../api/atc';

export interface AtcCounts {
  /** Frequencies in total. */
  rows: number;
  /** Frequencies a human has (AI off). */
  off: number;
  fields: number;
  liveFields: number;
}

export function countAtc(state: AtcState | null | undefined): AtcCounts {
  const fields = state?.fields ?? [];
  let rows = 0;
  let off = 0;
  for (const f of fields) {
    rows += f.rows.length;
    off += f.rows.filter((r) => r.held).length;
  }
  return { rows, off, fields: fields.length, liveFields: fields.filter((f) => f.live).length };
}

export interface HeldRow { field: string; row: AtcRow }

/** Every frequency a human has, oldest hold first. */
export function heldRows(state: AtcState | null | undefined): HeldRow[] {
  const out: HeldRow[] = [];
  for (const f of state?.fields ?? []) {
    for (const r of f.rows) if (r.held) out.push({ field: f.field, row: r });
  }
  return out.sort((a, b) => (a.row.since - b.row.since) || a.row.key.localeCompare(b.row.key));
}

export function fmtMhz(mhz: number): string {
  return Number.isFinite(mhz) ? mhz.toFixed(3) : '?';
}

function matches(f: AtcField, q: string): boolean {
  if (f.field.toLowerCase().includes(q)) return true;
  return f.rows.some((r) => fmtMhz(r.mhz).includes(q) || r.titles.toLowerCase().includes(q)
    || (r.held && r.who.toLowerCase().includes(q)));
}

/**
 * The airfields to list. Quiet ones (nobody near them in the mission) are left
 * out unless asked for, with two exceptions: a search looks everywhere, and an
 * airfield where the AI is off somewhere always shows, so a hold is never
 * out of sight.
 */
export function visibleFields(state: AtcState | null | undefined, query: string, showQuiet: boolean): AtcField[] {
  const q = query.trim().toLowerCase();
  const fields = state?.fields ?? [];
  if (q) return fields.filter((f) => matches(f, q));
  return fields.filter((f) => showQuiet || f.live || f.rows.some((r) => r.held));
}

/** "just now", "4 min", "1 h 20 min": how long a human has had a position. */
export function heldFor(since: number, nowS: number): string {
  if (!since) return '';
  const s = Math.max(0, Math.round(nowS - since));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** "3 s ago", "2 min ago", "1 h ago": when the listener last checked in. */
export function agoLabel(secs: number | null | undefined): string {
  if (secs == null) return 'never';
  if (secs < 60) return `${Math.max(0, Math.round(secs))} s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)} min ago`;
  return `${Math.floor(secs / 3600)} h ago`;
}

/** One line for an airfield's weather: "Info B · Runway 05 · Wind 100/08 · Altimeter 29.92". */
export function atisLine(atis: AtcAtis | null | undefined): string {
  if (!atis) return '';
  const parts: string[] = [];
  if (atis.letter) parts.push(`Info ${atis.letter}`);
  for (const pair of atis.card ?? []) {
    const [label, value] = pair;
    if (label && value) parts.push(`${label} ${value}`);
  }
  return parts.join(' · ');
}

export type LinkStatus = 'unpaired' | 'waiting' | 'online' | 'offline';

/**
 * unpaired: no pairing key yet. waiting: a key exists but the listener has
 * never checked in. offline: it did, and has gone quiet.
 */
export function linkStatus(v: { paired: boolean; online: boolean; lastSeenS: number | null } | null): LinkStatus {
  if (!v || !v.paired) return 'unpaired';
  if (v.online) return 'online';
  return v.lastSeenS == null ? 'waiting' : 'offline';
}

/** The two lines an admin pastes into the listener's config. */
export function configSnippet(origin: string, key: string): string {
  return `"opt_url": ${JSON.stringify(origin)},\n"opt_key": ${JSON.stringify(key)}`;
}
