/**
 * Forced-options presets (v1.19.177): named tables kept in this browser, so a
 * group's standard set can be applied to a mission or a mission checked
 * against it. Presets are the user's own; the app ships none. They travel
 * between people as a small JSON file (Export / Import).
 */

import type { ForcedTable } from './forcedOptions';

export interface OptionPreset {
  id: string;
  name: string;
  table: ForcedTable;
  /** ISO date the preset was saved. */
  savedAt: string;
}

const LS_KEY = 'dcsopt.forcedOptionPresets.v1';
const STANDARD_KEY = 'dcsopt.forcedOptionPresets.standard';
const FILE_MARK = 'dcsoptForcedOptionPresets';
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_DEPTH = 6;
const MAX_NAME = 60;

/** A value the backend will accept: true/false, a finite number, text, or a
 *  table of those under plain keys. Anything else returns undefined. */
function cleanValue(v: unknown, depth: number): unknown {
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'object' || v === null || Array.isArray(v) || depth >= MAX_DEPTH) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, inner] of Object.entries(v)) {
    if (!KEY_RE.test(k)) return undefined;
    const c = cleanValue(inner, depth + 1);
    if (c === undefined) return undefined;
    out[k] = c;
  }
  return out;
}

/** The table if it is one the backend can write, otherwise null. */
export function cleanTable(v: unknown): ForcedTable | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const c = cleanValue(v, 0);
  return c === undefined ? null : (c as ForcedTable);
}

function cleanName(v: unknown): string {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) : '';
}

let seq = 0;
function newId(): string {
  seq += 1;
  return `p${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function makePreset(name: string, table: ForcedTable): OptionPreset {
  return { id: newId(), name: cleanName(name), table, savedAt: new Date().toISOString() };
}

function readList(v: unknown): OptionPreset[] {
  if (!Array.isArray(v)) return [];
  const out: OptionPreset[] = [];
  for (const item of v) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    const name = cleanName(o.name);
    const table = cleanTable(o.table);
    if (!name || !table) continue;
    out.push({
      id: typeof o.id === 'string' && o.id ? o.id : newId(),
      name,
      table,
      savedAt: typeof o.savedAt === 'string' ? o.savedAt : new Date().toISOString(),
    });
  }
  return out;
}

export function loadPresets(): OptionPreset[] {
  try {
    const text = localStorage.getItem(LS_KEY);
    return text ? readList(JSON.parse(text)) : [];
  } catch {
    return [];
  }
}

/** False when the browser would not keep them (private window, storage full). */
export function savePresets(list: OptionPreset[]): boolean {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** The id of the preset the SOP Check holds missions to, or null. */
export function loadStandardId(): string | null {
  try {
    return localStorage.getItem(STANDARD_KEY) || null;
  } catch {
    return null;
  }
}

export function saveStandardId(id: string | null): void {
  try {
    if (id) localStorage.setItem(STANDARD_KEY, id);
    else localStorage.removeItem(STANDARD_KEY);
  } catch { /* the choice then lasts for this visit only */ }
}

/** The list with `preset` added. A preset of the same name is replaced, so
 *  saving "Squadron standard" twice keeps one. */
export function upsertPreset(list: OptionPreset[], preset: OptionPreset): OptionPreset[] {
  const same = (p: OptionPreset) => p.name.toLowerCase() === preset.name.toLowerCase();
  return list.some(same) ? list.map((p) => (same(p) ? { ...preset, id: p.id } : p)) : [...list, preset];
}

export function presetFileText(list: OptionPreset[]): string {
  return JSON.stringify({
    [FILE_MARK]: 1,
    presets: list.map((p) => ({ name: p.name, savedAt: p.savedAt, table: p.table })),
  }, null, 2);
}

/** The presets in an exported file. Throws an Error that says what is wrong. */
export function parsePresetFile(text: string): OptionPreset[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not JSON.');
  }
  const o = data as Record<string, unknown> | null;
  const list = o && typeof o === 'object' && !Array.isArray(o) && FILE_MARK in o ? o.presets : null;
  if (!Array.isArray(list)) throw new Error('That file is not a DCS:OPT forced-options preset file.');
  const presets = readList(list).map((p) => ({ ...p, id: newId() }));
  if (presets.length === 0) throw new Error('No usable presets in that file.');
  return presets;
}
