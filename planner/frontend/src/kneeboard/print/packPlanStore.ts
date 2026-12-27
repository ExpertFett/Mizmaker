/**
 * The AI-written plan for the print pack, kept per mission.
 *
 * Saved in the browser (localStorage) under a key made from the mission's
 * file name, map, date and start time, so the plan survives a reload and
 * comes back when the same mission is opened again. The last few missions
 * are kept; older ones fall off.
 */

import { create } from 'zustand';
import type { PackPlan } from './packData';

const STORAGE = 'dcsopt.printPackPlans.v1';
const KEEP = 12;

interface Saved { key: string; plan: PackPlan }

function load(): Saved[] {
  try {
    const raw = localStorage.getItem(STORAGE);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x) => x && typeof x.key === 'string' && x.plan?.version === 1) : [];
  } catch {
    return [];
  }
}

function save(list: Saved[]) {
  try { localStorage.setItem(STORAGE, JSON.stringify(list)); } catch { /* full or blocked: the plan lives for this visit */ }
}

/** The key a mission's plan is filed under. */
export function packPlanKey(m: {
  filename?: string | null;
  theater?: string | null;
  date?: string | null;
  startTime?: number | null;
}): string {
  return [m.filename || '', m.theater || '', m.date || '', m.startTime ?? ''].join('|');
}

interface PackPlanState {
  plans: Saved[];
  setPlan: (key: string, plan: PackPlan) => void;
  clearPlan: (key: string) => void;
}

export const usePackPlanStore = create<PackPlanState>((set) => ({
  plans: load(),
  setPlan: (key, plan) => set((s) => {
    const plans = [{ key, plan }, ...s.plans.filter((p) => p.key !== key)].slice(0, KEEP);
    save(plans);
    return { plans };
  }),
  clearPlan: (key) => set((s) => {
    const plans = s.plans.filter((p) => p.key !== key);
    save(plans);
    return { plans };
  }),
}));

export function planFor(plans: Saved[], key: string): PackPlan | null {
  return plans.find((p) => p.key === key)?.plan ?? null;
}
