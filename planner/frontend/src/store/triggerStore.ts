import { create } from 'zustand';
import type { TriggerRule, FlagInfo, AudioFile, SaveTriggersResult } from '../types/mission';

interface TriggerState {
  rules: TriggerRule[];
  flags: FlagInfo[];
  audioFiles: AudioFile[];
  loaded: boolean;
  isDirty: boolean;
  selectedRuleId: number | null;

  loadTriggers: (rules: TriggerRule[], flags: FlagInfo[], audioFiles: AudioFile[]) => void;
  addRule: () => void;
  updateRule: (id: number, updates: Partial<TriggerRule>) => void;
  deleteRule: (id: number) => void;
  duplicateRule: (id: number) => void;
  moveRule: (id: number, direction: 'up' | 'down') => void;
  selectRule: (id: number | null) => void;
  setAudioFiles: (files: AudioFile[]) => void;
  addAudioFile: (file: AudioFile) => void;
  removeAudioFile: (path: string) => void;
  markClean: () => void;
  /** Adopt a /api/triggers save result. The server renumbers rule ids to
   *  trigger positions, so:
   *   - `fromStore` save whose list was edited while in flight → keep the
   *     local edits (still dirty) but follow `idMap`;
   *   - otherwise → take the server's rules (fresh editable/raw data). */
  applySaveResult: (sent: TriggerRule[], res: SaveTriggersResult, fromStore: boolean) => void;
  /** Mission Library restore — rules from a saved snapshot, kept dirty
   *  so they get written on the next save/download. */
  restoreRules: (rules: TriggerRule[]) => void;
  clear: () => void;
}

export const useTriggerStore = create<TriggerState>((set, get) => ({
  rules: [],
  flags: [],
  audioFiles: [],
  loaded: false,
  isDirty: false,
  selectedRuleId: null,

  loadTriggers: (rules, flags, audioFiles) =>
    set({ rules, flags, audioFiles, loaded: true, isDirty: false, selectedRuleId: null }),

  addRule: () => {
    const { rules } = get();
    const maxId = rules.reduce((max, r) => Math.max(max, r.id), 0);
    const newRule: TriggerRule = {
      id: maxId + 1,
      name: `New Trigger ${maxId + 1}`,
      enabled: true,
      oneTime: true,
      eventType: 'once',
      conditions: [],
      actions: [],
    };
    set({ rules: [...rules, newRule], selectedRuleId: newRule.id, isDirty: true });
  },

  updateRule: (id, updates) => {
    const { rules } = get();
    set({
      rules: rules.map((r) => (r.id === id ? { ...r, ...updates } : r)),
      isDirty: true,
      flags: recomputeFlags(rules.map((r) => (r.id === id ? { ...r, ...updates } : r))),
    });
  },

  deleteRule: (id) => {
    const { rules, selectedRuleId } = get();
    const newRules = rules.filter((r) => r.id !== id);
    set({
      rules: newRules,
      selectedRuleId: selectedRuleId === id ? null : selectedRuleId,
      isDirty: true,
      flags: recomputeFlags(newRules),
    });
  },

  duplicateRule: (id) => {
    const { rules } = get();
    const source = rules.find((r) => r.id === id);
    if (!source) return;
    const maxId = rules.reduce((max, r) => Math.max(max, r.id), 0);
    const newRule: TriggerRule = {
      ...structuredClone(source),
      id: maxId + 1,
      name: `${source.name} (copy)`,
    };
    set({ rules: [...rules, newRule], selectedRuleId: newRule.id, isDirty: true });
  },

  moveRule: (id, direction) => {
    const { rules } = get();
    const idx = rules.findIndex((r) => r.id === id);
    if (idx === -1) return;
    const newIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (newIdx < 0 || newIdx >= rules.length) return;
    const next = [...rules];
    [next[idx], next[newIdx]] = [next[newIdx], next[idx]];
    set({ rules: next, isDirty: true });
  },

  selectRule: (id) => set({ selectedRuleId: id }),

  setAudioFiles: (files) => set({ audioFiles: files }),

  addAudioFile: (file) =>
    set((s) => ({ audioFiles: [...s.audioFiles, file] })),

  removeAudioFile: (path) =>
    set((s) => ({ audioFiles: s.audioFiles.filter((f) => f.path !== path) })),

  markClean: () => set({ isDirty: false }),

  applySaveResult: (sent, res, fromStore) =>
    set((s) => {
      const map = (id: number | null) =>
        id == null ? null : (res.idMap[String(id)] ?? null);
      if (fromStore && s.rules !== sent) {
        // Rules added locally during the save weren't in `sent`: give them
        // ids clear of everything the server just assigned.
        const taken = new Set<number>(Object.values(res.idMap));
        let next = Math.max(0, ...taken, ...s.rules.map((r) => r.id)) + 1;
        const moved = new Map<number, number>();
        const rules = s.rules.map((r) => {
          const nid = res.idMap[String(r.id)] ?? next++;
          moved.set(r.id, nid);
          return { ...r, id: nid };
        });
        const sel = s.selectedRuleId == null ? null : (moved.get(s.selectedRuleId) ?? null);
        return { rules, selectedRuleId: sel };
      }
      return {
        rules: res.rules,
        flags: res.flags,
        isDirty: false,
        selectedRuleId: map(s.selectedRuleId),
      };
    }),

  restoreRules: (rules) =>
    set({ rules, loaded: true, isDirty: rules.length > 0 }),

  clear: () =>
    set({
      rules: [], flags: [], audioFiles: [],
      loaded: false, isDirty: false, selectedRuleId: null,
    }),
}));


function recomputeFlags(rules: TriggerRule[]): FlagInfo[] {
  const flagMap: Record<string, { setBy: string[]; readBy: string[] }> = {};

  for (const rule of rules) {
    for (const cond of rule.conditions) {
      const f = cond.params?.flag as string | undefined;
      if (f != null) {
        if (!flagMap[f]) flagMap[f] = { setBy: [], readBy: [] };
        if (!flagMap[f].readBy.includes(rule.name)) flagMap[f].readBy.push(rule.name);
      }
      const f2 = cond.params?.flag2 as string | undefined;
      if (f2 != null) {
        if (!flagMap[f2]) flagMap[f2] = { setBy: [], readBy: [] };
        if (!flagMap[f2].readBy.includes(rule.name)) flagMap[f2].readBy.push(rule.name);
      }
    }
    for (const act of rule.actions) {
      const f = act.params?.flag as string | undefined;
      if (f != null) {
        if (!flagMap[f]) flagMap[f] = { setBy: [], readBy: [] };
        if (!flagMap[f].setBy.includes(rule.name)) flagMap[f].setBy.push(rule.name);
      }
    }
  }

  return Object.entries(flagMap)
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([flagId, info]) => ({ flagId, ...info }));
}
