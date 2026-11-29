/**
 * Save the mission's trigger list and keep the trigger store in step.
 *
 * Every trigger save goes through here (Triggers tab, download flush,
 * ATIS / carrier / framework generators). The server treats the list as
 * the full desired state and renumbers rule ids to trigger positions, so
 * the store must adopt the result — otherwise its next save would match
 * rules by stale ids.
 */
import { saveTriggers } from '../api/client';
import type { SaveTriggersResult, TriggerRule } from '../types/mission';
import { useTriggerStore } from './triggerStore';
import { notifyError } from './notifyStore';

export interface PersistOptions {
  /** `rules` is the trigger store's own list (Triggers tab / download
   *  flush). Edits made while the save is in flight are kept. */
  fromStore?: boolean;
  /** User-driven save of a loaded list: allow deleting most rules. */
  allowMassDelete?: boolean;
}

export async function persistTriggers(
  sessionId: string,
  rules: TriggerRule[],
  opts: PersistOptions = {},
): Promise<SaveTriggersResult> {
  const res = await saveTriggers(sessionId, { rules }, { allowMassDelete: opts.allowMassDelete });
  useTriggerStore.getState().applySaveResult(rules, res, !!opts.fromStore);
  if (res.warnings?.length) {
    const names = res.warnings.map((n) => `"${n}"`).join(', ');
    notifyError(
      `Saved ${names}, but DCS:OPT can't compile ${res.warnings.length === 1 ? 'it' : 'them'} ` +
      'for DCS to run. Open the mission in the DCS Mission Editor and save it once, ' +
      'or change the unsupported action.',
    );
  }
  return res;
}
