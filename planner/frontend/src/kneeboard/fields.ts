/**
 * Home plate and divert selection, shared by every card that lists fields.
 *
 * Lifted out of HomePlateCard so the lean Diverts card ranks fields the same
 * way. Two cards working this out independently is how they end up naming
 * different home plates for the same flight.
 */

import type { Airbase, MissionGroup } from '../types/mission';
import { getAirbaseComms } from '../data/airbaseComms';

/** Haversine distance in nm */
export function distNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const R = 3440.065; // earth radius in nm
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** True bearing from p1 to p2 */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLon = (lon2 - lon1) * toRad;
  const y = Math.sin(dLon) * Math.cos(lat2 * toRad);
  const x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) - Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

type RunwayLike = { name?: string; ends?: string[]; headings?: number[] };

/** One runway as "05/23". */
function oneRunway(rw: RunwayLike): string {
  // `ends` is pydcs's own naming and survives suffixed runways ("22L"); the
  // headings are only a fallback for records that omit it.
  // Pad to the two-digit form a pilot reads on the plate: pydcs hands back
  // "4" for runway 04. Suffixed ends ("22L") pass through untouched.
  if (rw.ends && rw.ends.length >= 2) {
    return rw.ends.map((e) => (/^\d$/.test(e) ? `0${e}` : e)).join('/');
  }
  if (rw.headings && rw.headings.length >= 2) {
    return rw.headings.map((h) => Math.round(h / 10).toString().padStart(2, '0')).join('/');
  }
  return rw.name || '—';
}

/** "28/10" — both ends of the field's first runway. */
export function rwyLabel(a: { runways?: RunwayLike[] }): string {
  const rw = a.runways || [];
  return rw.length ? oneRunway(rw[0]) : '—';
}

/** Every runway on the field: "12/30 · 14/32". */
export function allRunwaysLabel(a: { runways?: RunwayLike[] }, max = 2): string {
  const rw = a.runways || [];
  if (!rw.length) return '—';
  return rw.slice(0, max).map(oneRunway).join(' · ');
}

/** Tower frequency. UHF is what a Hornet reaches for; VHF is the fallback. */
export function twrLabel(a: { atc_radio?: { uhf_mhz?: number; vhf_high_mhz?: number } }): string {
  const r = a.atc_radio;
  if (!r) return '—';
  const f = r.uhf_mhz ?? r.vhf_high_mhz;
  return f != null ? f.toFixed(2) : '—';
}

/** ILS from the curated per-field DB (theater data has none). */
export function ilsLabel(name: string): string {
  return getAirbaseComms(name)?.ils || '—';
}

/** Published field elevation (ft) from the curated per-field DB, if any. */
export function publishedElevationFt(name: string): number | null {
  const e = getAirbaseComms(name)?.elevation;
  return e != null ? e : null;
}

/** Field elevation (ft) from the curated per-field DB. */
export function elevLabel(name: string): string {
  const e = publishedElevationFt(name);
  return e != null ? `${e.toLocaleString()}` : '—';
}

/** Who holds each airfield, derived from who is based there.
 *
 *  DCS mission files leave `airbase.coalition` as "neutral" for every field —
 *  it is not where ownership is recorded — so a Kola strike package was being
 *  handed Severomorsk-1 and Kilpyavr as valid diverts. What does carry the
 *  answer is which coalition's groups start ON the field: a waypoint's
 *  `airdrome_id` matches `airbase.id`. Checked across Kola M4, no field came
 *  back contested, so first writer wins is good enough. */
export function ownershipByAirfield(groups: MissionGroup[]): Map<number, string> {
  const owner = new Map<number, string>();
  for (const g of groups) {
    for (const w of g.waypoints || []) {
      if (w.airdrome_id == null) continue;
      if (!owner.has(w.airdrome_id)) owner.set(w.airdrome_id, g.coalition);
    }
  }
  return owner;
}

export type FieldUse = 'yes' | 'no' | 'unknown';

/** Can this field actually service a jet?
 *
 *  DCS rearm/refuel needs a real airfield the coalition can use. Ownership is
 *  the other half of that test, but every field in the missions checked so far
 *  parses as `neutral` — usable by anyone — so the discriminator that carries
 *  real signal is whether there is a runway at all. Helipads and FARPs come
 *  through with none and cannot take fixed wing. */
export function canService(
  a: Airbase,
  owner: Map<number, string>,
  side: string,
): FieldUse {
  if ((a.runways?.length ?? 0) === 0) return 'no';

  // The warehouses overlay is authoritative when present: it is where DCS
  // records who holds the field, and whether it has fuel and munitions.
  // Fall back to who is based there for missions that ship no warehouses.
  const held = a.coalition !== 'neutral' ? a.coalition
    : (a.id != null ? owner.get(a.id) : undefined);
  if (!held) return 'unknown';                       // nobody there — can't tell
  if (held !== side && held !== 'neutrals' && held !== 'neutral') return 'no';

  // Friendly field, but a field stripped of fuel cannot turn a jet around.
  if (a.supplies && !a.supplies.fuel) return 'no';
  return 'yes';
}

export type RankedField = Airbase & { dist: number; brg: number };

export interface FlightFields {
  /** The field the flight launches from, when its first waypoint sits on one. */
  home: RankedField | null;
  /** Nearest alternatives, usable ones first. */
  diverts: RankedField[];
  owner: Map<number, string>;
  side: string;
}

/**
 * Home plate and the nearest diverts for a flight.
 *
 * `count` is how many diverts to return, not counting home plate.
 */
export function rankFields(
  group: MissionGroup,
  airbases: Airbase[],
  allGroups: MissionGroup[] | undefined,
  count: number,
): FlightFields {
  // Home plate = first waypoint (parking/departure)
  const wp0 = group.waypoints[0];
  const homeLat = wp0?.lat;
  const homeLon = wp0?.lon;

  // Theater data carries a second, bare record for many fields — an ICAO-keyed
  // stub with no runways and no ATC ("Koshka Yavr" AND "Koshka Yavr (XLMY)").
  // The stub's position does not agree with the real record (those two sit 37nm
  // apart on Kola), so the pair cannot be collapsed on name or coordinate. What
  // separates them reliably is that the stub has no runway data at all — and a
  // field with no known runway is not a divert for a jet regardless. Filter on
  // that, then collapse anything still co-located as a final guard.
  const owner = ownershipByAirfield(allGroups ?? [group]);
  const side = group.coalition;

  const withRunway = airbases.filter((a) => (a.runways?.length ?? 0) > 0);
  // Fall back to the raw list if a theater ships no runway data, so the card
  // degrades to its old behaviour instead of going blank.
  const usable = withRunway.length > 0 ? withRunway : airbases;

  const byField = new Map<string, Airbase>();
  for (const a of usable) {
    if (a.lat == null || a.lon == null) continue;
    const key = `${a.lat.toFixed(2)},${a.lon.toFixed(2)}`;
    const prev = byField.get(key);
    if (!prev || (prev.runways?.length ?? 0) < (a.runways?.length ?? 0)) byField.set(key, a);
  }

  // Find the nearest airbases to home position, sorted by distance
  const ranked = [...byField.values()]
    .map((a) => {
      const dist = (homeLat != null && homeLon != null)
        ? distNm(homeLat, homeLon, a.lat!, a.lon!)
        : 9999;
      const brg = (homeLat != null && homeLon != null)
        ? bearing(homeLat, homeLon, a.lat!, a.lon!)
        : 0;
      return { ...a, dist, brg };
    })
    // Nearest first, but an enemy field is a last resort no matter how close,
    // so it sorts below anything usable rather than crowding the list.
    .sort((a, b) => {
      const rank = (x: Airbase) => (canService(x, owner, side) === 'no' ? 1 : 0);
      return (rank(a) - rank(b)) || (a.dist - b.dist);
    })
    // +1 because the closest field is usually home plate, which comes out
    // of the list into its own section above.
    .slice(0, count + 1);

  // Mark the closest as "HOME PLATE" (within 5nm of departure)
  const home = ranked.length > 0 && ranked[0].dist < 5 ? ranked[0] : null;
  const diverts = home ? ranked.slice(1) : ranked;
  return { home, diverts, owner, side };
}
