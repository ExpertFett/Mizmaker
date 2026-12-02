import type { MissionOptions } from '../types/mission';

/** JSON with object keys in a fixed order, so two option values compare
 *  equal whatever order their keys arrived in (some values are nested
 *  tables, e.g. `Supercarrier`). */
export function canon(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
}

/**
 * The forced options that differ between what a mission was loaded with
 * and what is set now: changed, newly forced, or no longer forced.
 *
 * The download sends a `forcedOptions` edit only when this is non-empty.
 * It used to send the options on every download, and the backend then
 * rewrote the mission's whole forcedOptions block.
 */
export function changedMissionOptionKeys(loaded: MissionOptions, current: MissionOptions): string[] {
  const keys = new Set([...Object.keys(loaded), ...Object.keys(current)]);
  return [...keys].filter((k) => canon(loaded[k]) !== canon(current[k])).sort();
}
