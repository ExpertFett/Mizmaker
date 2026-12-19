/**
 * Short / Full wing brief: the part the Brief tab has to know.
 *
 * The trimming itself is the backend's (services/brief_trim.py). The tab only
 * sends `length`, and for a Short deck the mission-text headings to leave off.
 * It lists those headings from the text as it stands in the editor, so the
 * rules for what is a heading are repeated here from services/brief_flow.py.
 * Both sides are tested against utils/__fixtures__/briefHeadings.json.
 */

export type BriefLength = 'short' | 'full';

const LENGTH_KEY = 'brief_length';

export function loadBriefLength(): BriefLength {
  try { return localStorage.getItem(LENGTH_KEY) === 'full' ? 'full' : 'short'; }
  catch { return 'short'; }
}

export function saveBriefLength(v: BriefLength): void {
  try { localStorage.setItem(LENGTH_KEY, v); } catch { /* private window */ }
}

const HEAD_RE = /^[A-Z][A-Z0-9 '’&/.:-]*$/;

/** brief_flow.is_heading: a line at the left margin after a blank line, whose
 *  words before any " - " or "(" are all capitals. */
function isHeading(line: string, prevBlank: boolean): boolean {
  if (!prevBlank || !line || /^\s/.test(line) || line.length > 110) return false;
  let head = line.split(/ - |\(/)[0].trim();
  if (head.includes(':')) head = line.trim();
  return (head.match(/[A-Z]/g) || []).length >= 3 && HEAD_RE.test(head);
}

/** brief_trim.heading_key: a heading as `situation_off` stores it. */
export function headingKey(head: string): string {
  return head.trim().split(/\s+/).join(' ');
}

const countWords = (s: string) => (s.match(/\S+/g) || []).length;

export interface SituationPart { key: string; words: number }

/** The mission text as the tick list shows it: one entry per heading, in
 *  order, with the words under it. `loose` counts the words before the first
 *  heading, which always print. */
export function situationParts(text: string): { parts: SituationPart[]; loose: number } {
  const parts: SituationPart[] = [];
  let loose = 0;
  let cur: SituationPart | null = null;
  let prevBlank = true;
  for (const raw of (text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (isHeading(line, prevBlank)) {
      const key = headingKey(line);
      cur = parts.find((p) => p.key === key) ?? null;
      if (!cur) { cur = { key, words: 0 }; parts.push(cur); }
    } else if (cur) {
      cur.words += countWords(line);
    } else {
      loose += countWords(line);
    }
    prevBlank = !line.trim();
  }
  return { parts, loose };
}

/** brief_trim.has_own_roe: the mission text that prints has a ROE section, so
 *  the standard Rules of Engagement page is left off. */
export function hasOwnRoe(text: string, off: readonly string[] = []): boolean {
  return situationParts(text).parts.some((p) => p.words > 0 && !off.includes(p.key)
    && /\b(ROE|RULES OF ENGAGEMENT)\b/.test(p.key.split(/ - |\(/)[0].toUpperCase()));
}

/** A steady briefing voice, and the time to talk through one map or table.
 *  Both are rules of thumb, not measured. */
const WORDS_PER_MINUTE = 140;
const MINUTES_PER_SLIDE = 0.75;
const FULL_FLIGHTS_PER_SLIDE = 12;

interface TimedBrief {
  scenario?: string;
  situation_off?: string[] | null;
  commanders_intent?: string;
  threat_narrative?: string;
  mission_flow?: string;
  mission_flow_auto?: string;
  notes?: string;
  weather_brief?: string;
  control_measures?: { kind: string }[];
  air_threats?: unknown[];
  flights?: unknown[];
  package_timeline?: unknown[];
  comms?: unknown[];
  tanker_assignments?: unknown[];
  timeline?: { estimated?: boolean }[];
  roe?: { stock?: boolean } | null;
}

/** About how long the deck takes to brief out loud, in minutes: the words on
 *  the text slides, plus a fixed time for every map and table. `slidesOff` are
 *  the slides unticked in the Brief tab. */
export function briefMinutes(b: TimedBrief, length: BriefLength, slidesOff: ReadonlySet<string> = new Set()): number {
  const short = length === 'short';
  let words = 0;
  let slides = 0;
  const text = (id: string, s?: string) => { if (!slidesOff.has(id)) words += countWords(s ?? ''); };
  const table = (id: string, n: number) => { if (!slidesOff.has(id)) slides += n; };
  const some = (a?: unknown[]) => (a?.length ? 1 : 0);

  const off = short ? b.situation_off ?? [] : [];
  if (!slidesOff.has('situation')) {
    const { parts, loose } = situationParts(b.scenario ?? '');
    words += parts.reduce((n, p) => n + (off.includes(p.key) ? 0 : p.words), loose);
  }
  text('intent', b.commanders_intent);
  text('threat_brief', b.threat_narrative);
  text('notes', b.notes);
  if (!short || (b.mission_flow ?? '').trim() !== (b.mission_flow_auto ?? '').trim()) text('mission_flow', b.mission_flow);

  const timeline = (b.timeline ?? []).filter((r) => !short || !r.estimated);
  const measures = (b.control_measures ?? []).filter((c) => !short || !['TANKER TRACK', 'BULLSEYE'].includes(c.kind));
  table('weather', b.weather_brief ? 1 : 0);
  table('control_measures', some(measures));
  table('route_overview', 1);
  table('threats', 1);
  table('air_threats', some(b.air_threats));
  table('flights', short ? 1 : Math.max(1, Math.ceil((b.flights?.length ?? 0) / FULL_FLIGHTS_PER_SLIDE)));
  table('package_timeline', short && timeline.length ? 0 : some(b.package_timeline));
  table('comms', some(b.comms));
  table('aar_plan', some(b.tanker_assignments));
  table('timeline', some(timeline));
  table('roe', b.roe && !(b.roe.stock && hasOwnRoe(b.scenario ?? '', off)) ? 1 : 0);
  return Math.round(words / WORDS_PER_MINUTE + slides * MINUTES_PER_SLIDE);
}

/** `off` with one heading ticked or unticked. */
export function toggleHeading(off: readonly string[], key: string): string[] {
  return off.includes(key) ? off.filter((k) => k !== key) : [...off, key];
}

/** A table row after the planner typed in it.
 *
 *  The builder marks rows it guessed (`estimated`), aircraft with nothing to
 *  shoot (`unarmed`) and the system a SAM site is named by (`system`), and a
 *  Short deck drops or regroups by those marks. Once the planner writes the
 *  words the mark is about, the row is theirs and prints as they wrote it. */
export function ownedRow<T extends object>(field: string, prev: T, next: T): T {
  const changed = (k: string) => (prev as Record<string, unknown>)[k] !== (next as Record<string, unknown>)[k];
  if (field === 'timeline') return { ...next, estimated: false };
  if (field === 'air_threats' && changed('weapons')) return { ...next, unarmed: false };
  if (field === 'threats' && changed('name')) {
    return { ...next, composition: '', system: '', system_tier: '', also: [], guns: [] };
  }
  // The table edits kilometres; the slides print the nautical miles too.
  if (field === 'threats' && changed('range_km')) {
    const km = Number((next as Record<string, unknown>).range_km) || 0;
    return { ...next, range_nm: Math.round((km / 1.852) * 10) / 10 };
  }
  return next;
}
