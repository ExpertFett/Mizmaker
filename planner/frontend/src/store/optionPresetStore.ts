/**
 * Forced-options presets, shared between the Options panel (which makes and
 * applies them) and the SOP Check (which holds a mission to one of them).
 * Kept in this browser by utils/forcedOptionPresets.ts. (v1.19.177)
 */

import { create } from 'zustand';
import {
  loadPresets, loadStandardId, savePresets, saveStandardId, type OptionPreset,
} from '../utils/forcedOptionPresets';

interface OptionPresetState {
  presets: OptionPreset[];
  /** The preset the SOP Check compares missions against. null = none chosen. */
  standardId: string | null;
  /** Replace the list. Returns false when the browser would not keep it
   *  (the list still applies for this visit). */
  setPresets: (next: OptionPreset[]) => boolean;
  setStandardId: (id: string | null) => void;
}

export const useOptionPresetStore = create<OptionPresetState>((set, get) => ({
  presets: loadPresets(),
  standardId: loadStandardId(),
  setPresets: (next) => {
    // A deleted preset cannot stay the standard.
    const standardId = get().standardId;
    if (standardId && !next.some((p) => p.id === standardId)) {
      saveStandardId(null);
      set({ presets: next, standardId: null });
    } else {
      set({ presets: next });
    }
    return savePresets(next);
  },
  setStandardId: (id) => {
    saveStandardId(id);
    set({ standardId: id });
  },
}));

/** The preset chosen as the standard, if it still exists. */
export function standardPreset(s: Pick<OptionPresetState, 'presets' | 'standardId'>): OptionPreset | null {
  return s.standardId ? s.presets.find((p) => p.id === s.standardId) ?? null : null;
}
