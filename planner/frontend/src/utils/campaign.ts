/**
 * Campaign workspace, the parts with no UI (v1.19.177): what one change means
 * for one mission, and what the changed file is called.
 *
 * The workspace makes the same change to several missions. Each mission goes
 * through the ordinary upload → edits → download path, so a change made here
 * is exactly the change the editor would make.
 */

import { runAutoSetup } from '../sop/autoSetup';
import type { SOP } from '../sop/types';
import type { ClientUnit, LaserCapableUnit, MissionGroup, UnitEdit, UploadResponse } from '../types/mission';
import { sameTable, tableChanges } from './forcedOptions';
import type { OptionPreset } from './forcedOptionPresets';

export interface CampaignChange {
  /** Force exactly this preset's options. null = leave forced options alone. */
  preset: OptionPreset | null;
  /** Apply this SOP the way "Apply SOP" does. null = do not. */
  sop: SOP | null;
  /** Find and replace in group and unit names. Empty `find` = off. */
  find: string;
  replace: string;
  useRegex: boolean;
  stripModules: boolean;
  /** Raise the version in the name of every file that changed. */
  bump: boolean;
}

export function changeIsEmpty(c: CampaignChange): boolean {
  return !c.preset && !c.sop && !c.find && !c.stripModules;
}

const VERSION_RE = /(^|[_\-\s.(])([vV])(\d+(?:\.\d+)*)(?=$|[_\-\s.)])/g;

/**
 * The file name with its version raised by one step: `_v1.14.miz` becomes
 * `_v1.15.miz`, `v1.9` becomes `v1.10`, `v2` becomes `v3`. The last version
 * in the name is the one that counts. A name with no version is returned
 * as it is.
 */
export function bumpVersion(name: string): { name: string; bumped: boolean } {
  let last: RegExpExecArray | null = null;
  VERSION_RE.lastIndex = 0;
  for (let m = VERSION_RE.exec(name); m; m = VERSION_RE.exec(name)) last = m;
  if (!last) return { name, bumped: false };
  const parts = last[3].split('.');
  const tail = parts[parts.length - 1];
  parts[parts.length - 1] = String(Number(tail) + 1).padStart(tail.length, '0');
  const start = last.index + last[1].length + 1;
  return { name: name.slice(0, start) + parts.join('.') + name.slice(start + last[3].length), bumped: true };
}

/** Names for a zip: two files may not share one, so later duplicates get
 *  " (2)", " (3)" before the extension. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const key = n.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count === 1) return n;
    const dot = n.lastIndexOf('.');
    return dot > 0 ? `${n.slice(0, dot)} (${count})${n.slice(dot)}` : `${n} (${count})`;
  });
}

const byGroup = <T extends { groupName: string }>(list: T[] | undefined): T[] =>
  [...(list ?? [])].sort((a, b) => a.groupName.localeCompare(b.groupName));

/**
 * The edits one change means for one mission, with a line per part saying
 * what it will do (or why it does nothing here).
 */
export function planEdits(change: CampaignChange, up: UploadResponse): { edits: UnitEdit[]; notes: string[] } {
  const edits: UnitEdit[] = [];
  const notes: string[] = [];

  if (change.preset) {
    const now = up.forcedOptionsRaw ?? {};
    if (sameTable(now, change.preset.table)) {
      notes.push(`Forced options already match “${change.preset.name}”`);
    } else {
      const n = tableChanges(now, change.preset.table).length;
      edits.push({ field: 'forcedOptionsExact', value: change.preset.table });
      notes.push(`Forced options: ${n} set to “${change.preset.name}”`);
    }
  }

  if (change.sop) {
    // Same order the editor's store gives the appliers (sorted by group).
    const groups: MissionGroup[] = byGroup(up.groups);
    const clientUnits: ClientUnit[] = byGroup(up.clientUnits);
    const lasers: LaserCapableUnit[] = byGroup((up as { laserCapableUnits?: LaserCapableUnit[] }).laserCapableUnits);
    const report = runAutoSetup(groups, clientUnits, change.sop, lasers);
    const fired = report.actions.filter((a) => a.edits.length > 0);
    for (const a of fired) edits.push(...(a.edits as UnitEdit[]));
    notes.push(fired.length > 0
      ? `SOP “${change.sop.name}”: ${fired.map((a) => `${a.category} (${a.itemsAffected})`).join(', ')}`
      : `SOP “${change.sop.name}”: nothing to apply`);
  }

  if (change.find) {
    edits.push({ field: 'findReplace', value: { find: change.find, replace: change.replace, useRegex: change.useRegex } });
    notes.push(`Names: ${change.useRegex ? 'pattern ' : ''}“${change.find}” → “${change.replace}”`);
  }

  if (change.stripModules) {
    edits.push({ field: 'stripRequiredModules', value: true });
    notes.push('Required modules removed');
  }

  return { edits, notes };
}
