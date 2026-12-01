/**
 * API client for the ATC tab (backend services/atc_link.py).
 *
 * The group's ATC listener (the DCS-ATC project, running beside the DCS
 * server) dials out to DCS:OPT with a pairing key. These calls read what it
 * last reported and queue AI on/off switches for it. Same login and group
 * membership as the Live terminal.
 */

import { req } from './groups';

/** One line of a frequency's radio log, as the listener heard it. */
export interface AtcLogEntry {
  t: number;
  /** pilot = heard and recognised, atc = the AI's call, aipilot = an AI
   *  pilot's call, key = someone keyed up on a held frequency. */
  kind: string;
  who: string;
  text: string;
  secs: number;
}

/** One frequency at an airfield. Positions sharing it go together. */
export interface AtcRow {
  /** `<field>@<mhz to 3 places>`: what a switch names. */
  key: string;
  mhz: number;
  /** "Tower" or "Final (PAR) / Approach". */
  titles: string;
  /** true = a human has it: the AI is off on this frequency. */
  held: boolean;
  who: string;
  /** Unix seconds when it was taken, 0 when the AI has it. */
  since: number;
  log: AtcLogEntry[];
  /** SRS client names tuned to this frequency. */
  tuned: string[];
}

export interface AtcAtis {
  letter: string;
  mhz: number[];
  text: string;
  /** [label, value] pairs: runway, wind, altimeter... */
  card: string[][];
}

export interface AtcField {
  field: string;
  /** Somebody is near this airfield in the running mission. */
  live: boolean;
  rows: AtcRow[];
  atis: AtcAtis | null;
}

export interface AtcState {
  fields: AtcField[];
  srs_port?: number;
}

export interface AtcView {
  /** The listener checked in within the last 45 s. */
  online: boolean;
  lastSeenS: number | null;
  rev: string;
  version: string;
  /** Absent when `unchanged` (the caller keeps what it has). */
  state?: AtcState | null;
  unchanged?: boolean;
  /** A pairing key exists for this server. */
  paired: boolean;
  canSwitch: boolean;
  canPair: boolean;
  /** The name that goes on a position this user takes. */
  me: string;
}

export interface AtcSwitchResult {
  ok: boolean;
  applied: boolean;
  /** Handed to the listener, not yet confirmed. */
  pending: boolean;
  changed?: number;
}

export function getAtc(gid: string, pid: string, rev = '') {
  const q = rev ? `?rev=${encodeURIComponent(rev)}` : '';
  return req<AtcView>(`/api/groups/${gid}/profiles/${pid}/atc${q}`);
}

/** AI off (`on: true` = a human takes it) or back on, for some frequencies or
 *  for every one. Resolves when the listener has confirmed, or throws. */
export function atcHold(gid: string, pid: string, body: { rows?: string[]; all?: boolean; on: boolean }) {
  return req<AtcSwitchResult>(`/api/groups/${gid}/profiles/${pid}/atc/hold`, {
    method: 'POST', body: JSON.stringify(body),
  });
}

/** New pairing key. Shown once; it replaces any earlier key at once. */
export function atcNewKey(gid: string, pid: string) {
  return req<{ ok: true; paired: true; key: string }>(`/api/groups/${gid}/profiles/${pid}/atc/key`, { method: 'POST' });
}

export function atcUnpair(gid: string, pid: string) {
  return req<{ ok: true; paired: false }>(`/api/groups/${gid}/profiles/${pid}/atc/key`, { method: 'DELETE' });
}
