/**
 * Where the print pack's extra data comes from when a caller of the deck
 * builder does not hand it over: the stores. The Kneeboard tab passes its
 * own (so the preview redraws when the plan arrives); the .miz injection
 * and other callers get the same data from here.
 */

import { useMissionStore } from '../../store/missionStore';
import { useDmpiStore } from '../../store/dmpiStore';
import { useVisibilityStore } from '../../store/visibilityStore';
import { packPlanKey, planFor, usePackPlanStore } from './packPlanStore';
import { ptKey, type PackSource } from './packData';

export function currentPackPlanKey(): string {
  const m = useMissionStore.getState();
  return packPlanKey({
    filename: m.filename, theater: m.theater || m.overview?.theater,
    date: m.overview?.date, startTime: m.overview?.start_time,
  });
}

export function packFromStores(): PackSource {
  const m = useMissionStore.getState();
  return {
    threats: m.threats ?? [],
    ewRadars: m.ewRadars ?? [],
    dmpis: useDmpiStore.getState().dmpis ?? [],
    hidden: useVisibilityStore.getState().hiddenForParticipants ?? new Set(),
    plan: planFor(usePackPlanStore.getState().plans, currentPackPlanKey()),
  };
}

const FT_PER_M = 3.28084;
const elevCache = new Map<string, number | null>();

/** Terrain under points, feet, by ptKey. Cached; never throws. */
export async function fetchPointElevations(points: { lat: number; lon: number }[]): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  const need: { lat: number; lon: number; k: string }[] = [];
  for (const p of points) {
    const k = ptKey(p.lat, p.lon);
    if (elevCache.has(k)) out[k] = elevCache.get(k)!;
    else if (!need.some((n) => n.k === k)) need.push({ ...p, k });
  }
  if (need.length === 0) return out;
  try {
    const res = await fetch('/api/elevation/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: need.map((p) => [p.lat, p.lon]) }),
    });
    if (!res.ok) throw new Error(`elevation ${res.status}`);
    const { elevations } = await res.json() as { elevations: (number | null)[] };
    need.forEach((p, i) => {
      const m = elevations?.[i];
      const ft = typeof m === 'number' ? Math.max(0, m) * FT_PER_M : null;
      elevCache.set(p.k, ft);
      out[p.k] = ft;
    });
  } catch {
    // A target with no elevation is a blank FT cell, not a broken card.
    for (const p of need) out[p.k] = null;
  }
  return out;
}
