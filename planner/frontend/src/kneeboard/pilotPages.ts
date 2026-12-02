/**
 * What each aircraft gets (v1.19.177): the kneeboard pages a pilot will
 * find in the mission, per aircraft type.
 *
 * DCS keeps mission kneeboards per aircraft TYPE, not per flight: a page in
 * KNEEBOARD/<type>/IMAGES is shown to every pilot of that type, and a page
 * in KNEEBOARD/IMAGES to everyone. So eight Hornet flights with four pages
 * each give every Hornet pilot 32 flight pages, on top of the pages the
 * mission already carries. This file puts the two sources together:
 *
 *   existing  the pages already in the uploaded .miz (backend
 *             services/kneeboard_pages.py)
 *   planned   the pages the download will add (kneeboard/injectedCards.ts,
 *             the same list the download renders)
 *
 * Pages are listed in file-name order within each folder, which is the
 * order DCS shows them in. Pure functions, no stores.
 */

import { SHARED_FOLDER } from './injectedCards';

export interface ExistingPages { shared: string[]; byType: Record<string, string[]> }
export interface PlannedPage { folder: string; filename: string }

export interface PilotPage {
  name: string;
  /** 'mission' = already in the .miz, 'added' = the download adds it,
   *  'replaced' = the download overwrites a page of the same name. */
  source: 'mission' | 'added' | 'replaced';
  /** The flight a generated page belongs to, when its name says so. */
  flight?: string;
}

export interface AircraftPages {
  type: string;
  /** Client flights of this type, by group name. */
  flights: string[];
  /** KNEEBOARD/<type>/IMAGES */
  own: PilotPage[];
  /** KNEEBOARD/IMAGES */
  shared: PilotPage[];
  total: number;
  added: number;
}

/** DCS order: by file name, ignoring case. */
export function pageOrder(a: string, b: string): number {
  const x = a.toUpperCase(), y = b.toUpperCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

function merge(existing: string[], planned: string[], flightOf: (name: string) => string | undefined): PilotPage[] {
  const have = new Map(existing.map((n) => [n.toUpperCase(), n]));
  const out = new Map<string, PilotPage>();
  for (const n of existing) out.set(n.toUpperCase(), { name: n, source: 'mission' });
  for (const n of planned) {
    out.set(n.toUpperCase(), { name: n, source: have.has(n.toUpperCase()) ? 'replaced' : 'added', flight: flightOf(n) });
  }
  return [...out.values()].sort((a, b) => pageOrder(a.name, b.name));
}

/**
 * Per aircraft type flown by clients in the mission: its own pages and the
 * pages everyone gets. `flights` is [group name, aircraft type] for every
 * client flight.
 */
export function pilotPages(
  existing: ExistingPages | null,
  planned: PlannedPage[],
  flights: { name: string; type: string }[],
): AircraftPages[] {
  const ex: ExistingPages = existing ?? { shared: [], byType: {} };
  // Generated flight pages start with the group name, spaces as underscores.
  const stems = flights.map((f) => ({ stem: `${f.name.replace(/\s+/g, '_')}_`.toUpperCase(), name: f.name }))
    .sort((a, b) => b.stem.length - a.stem.length);
  const flightOf = (file: string) => stems.find((s) => file.toUpperCase().startsWith(s.stem))?.name;

  // The mission's folder names are matched without regard to case.
  const existingFor = (type: string) =>
    Object.entries(ex.byType).filter(([k]) => k.toUpperCase() === type.toUpperCase()).flatMap(([, v]) => v);
  const plannedFor = (folder: string) => planned.filter((p) => p.folder === folder).map((p) => p.filename);

  const shared = merge(ex.shared, plannedFor(SHARED_FOLDER), () => undefined);
  const types = [...new Set(flights.map((f) => f.type))].sort((a, b) => a.localeCompare(b));
  return types.map((type) => {
    const own = merge(existingFor(type), plannedFor(type), flightOf);
    const all = [...own, ...shared];
    return {
      type,
      flights: flights.filter((f) => f.type === type).map((f) => f.name),
      own,
      shared,
      total: all.length,
      added: all.filter((p) => p.source !== 'mission').length,
    };
  });
}

/** Mission folders for aircraft types no client flies here: pages nobody will see. */
export function unusedTypeFolders(existing: ExistingPages | null, flights: { type: string }[]): { type: string; pages: number }[] {
  const flown = new Set(flights.map((f) => f.type.toUpperCase()));
  return Object.entries(existing?.byType ?? {})
    .filter(([type]) => !flown.has(type.toUpperCase()))
    .map(([type, pages]) => ({ type, pages: pages.length }));
}

/** Generated pages per flight, for "this flight adds n pages". */
export function pagesPerFlight(pages: PilotPage[]): { flight: string; pages: number }[] {
  const count = new Map<string, number>();
  for (const p of pages) if (p.flight && p.source !== 'mission') count.set(p.flight, (count.get(p.flight) ?? 0) + 1);
  return [...count.entries()].map(([flight, n]) => ({ flight, pages: n }))
    .sort((a, b) => a.flight.localeCompare(b.flight, undefined, { numeric: true }));
}
