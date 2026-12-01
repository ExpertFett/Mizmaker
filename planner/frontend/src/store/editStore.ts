import { create } from 'zustand';
import type { WaypointEdit, UnitEdit } from '../types/mission';
import type { PopupAttackInput } from '../utils/popupAttack';
import { DEFAULT_OPTIONS, type KneeboardOptions } from '../kneeboard/options';

export interface KneeboardCards {
  // Per-flight cards
  lineup: boolean;
  flight: boolean;
  comms: boolean;
  routeDetail: boolean;
  fuelLadder: boolean;
  homePlate: boolean;
  // Shared mission cards
  supportAssets: boolean;
  radioLadder: boolean;
  airbaseRef: boolean;
  bullseyeRef: boolean;
  threatCard: boolean;
  weatherBrief: boolean;
  /** SOP Comms Card — synthesised from the active SOP. Emits a placeholder
   *  if no SOP is active so the checkbox doesn't silently produce nothing. */
  sopComms: boolean;
  /** Mission Goals Card — squadron objective list grouped by side.
   *  Pulls from useGoalsStore. Renders an empty-state placeholder when
   *  the goals list is empty so an enabled checkbox can't silently
   *  produce a blank card. */
  goalsCard: boolean;
  /** DMPI Card — target list with coordinates / elevation / weapon
   *  delivery. Pulls from useDmpiStore. Renders an empty-state
   *  placeholder when the DMPI list is empty. (v0.9.16) */
  dmpiCard: boolean;
  /** One overhead satellite chip per DMPI, aim point marked. Built from the
   *  DMPI list — no upload needed. */
  targetImagery: boolean;
  /** Per-flight station loadout diagram — stores drawn on the airframe.
   *  (v1.19.122) */
  stationLoadout: boolean;
  /** Per-flight vertical route profile with terrain + per-leg MSA.
   *  (v1.19.122) */
  routeProfile: boolean;
  /** Generated airfield diagrams for home plate + nearest usable diverts.
   *  (v1.19.122) */
  airfieldDiagram: boolean;
  /** Squadron-format flight card ("Camelot Kneeboards"). (v1.19.132) */
  camelot: boolean;
  /** Recon prints — monochrome satellite of picked groups with numbered
   *  targets. (v1.19.132) */
  reconImagery: boolean;
  /** Notes Card — free-text mission notes the planner types in the
   *  Kneeboard tab. Renders the planner's notesText verbatim as a
   *  printable card. Empty-state placeholder when no text. (v0.9.69) */
  notesCard: boolean;
  /** Weapon-employment reference card(s) — one page per selected store
   *  (envelope, profile, switchology, mistakes). Which stores appear is
   *  driven by KneeboardSettings.weaponIds. Defaults OFF. */
  weaponsRef: boolean;
  /** Auto-inject the weapon-employment cards PER FLIGHT based on each
   *  flight's actual loadout (pylon item names matched via WeaponSpec.matches).
   *  Independent of weaponsRef. Defaults OFF. Lands the right cards in each
   *  aircraft's KNEEBOARD folder on .miz download — no manual picking. */
  weaponsAuto: boolean;
  /** Popup-attack reference card(s) — one card per profile defined in
   *  KneeboardSettings.popupAttacks (see utils/popupAttack.ts). Side profile
   *  + parameter table + reference points. Defaults OFF. (v1.17.x) */
  popupAttack: boolean;
  /** Strip Map Card (v1.19.72, task #50) — north-up route map with a
   *  per-leg doghouse showing TC / DIST / TIME / ALT. One card per
   *  player flight. Renders to PNG via SVG → renderCardToBlob. Tier
   *  B follow-up (route rotation, fuel/threat doghouse fields) is
   *  task #50's deferred section. */
  stripMap: boolean;
  /** Radio Preset Card (v1.19.77) — per-airframe button-map card
   *  generated from the active SOP's comm plan, in the squadron's
   *  two-column Button|Freq|ID format. Emits only for airframes the
   *  plan carries maps for; silently skipped otherwise (the card is
   *  meaningless without a plan). */
  radioPresets: boolean;
  /** Transponder / IFF Card (v1.19.82) — per-flight Mode 1/2/3 squawk
   *  plan from the active SOP's transponder block. Reference only;
   *  silently skipped when the SOP carries no transponder plan. */
  transponder: boolean;
  /** Lean set (v1.19.170) — Flight + comms page: crew, fuel, home plate,
   *  stores and every frequency once. Replaces Flight Card, Station Loadout,
   *  Comms Card, Radio Ladder and Support Assets. */
  leanFlight: boolean;
  /** Lean set — Route page (map + one table with course, time, MSA and
   *  fuel), or a Steerpoints list when the waypoints are reference points.
   *  Emitted only when the flight has a route. */
  leanRoute: boolean;
  /** Lean set — Diverts + weather page. Replaces Home Plate / Divert,
   *  Airfield Diagrams, Bullseye Reference and Weather Briefing. */
  leanDiverts: boolean;
}

export interface KneeboardSettings {
  /** Which card set is built. 'lean' packs a flight into three or four
   *  pages and never emits an empty one; 'classic' is the original
   *  one-topic-per-card set. Absent = lean. (v1.19.170) */
  deck?: 'lean' | 'classic';
  /** Lean Route page, per flight by group name: print the waypoints as a
   *  route to fly or as a steerpoint list. Absent = decide from the route
   *  (see classifyRoute). */
  routeModes?: Record<string, 'route' | 'list'>;
  /** Page size on export (v1.19.175): 1 = Standard 600 x 850 (default),
   *  2 = Sharp 1200 x 1700, same layout, about three times the file size.
   *  Applies to the .zip download and the .miz injection alike.
   *  Read it through exportScaleOf() (kneeboard/exportScale.ts). */
  exportScale?: 1 | 2;
  coordFormat: 'mgrs' | 'latlon';
  speedRef: 'auto' | 'cas' | 'tas' | 'gs' | 'mach';
  machThreshold: number;
  cards: KneeboardCards;
  /** Threat card information density. 'full' = every system named,
   *  MGRS, exact rings (mission-debrief / mission-design view).
   *  'operational' = rings + sizes shown but no designations /
   *  MGRS. 'realistic' = vague clustered threat zones, intel-summary
   *  inventory (default — printed kneeboards shouldn't spoil the
   *  mission for training pilots). Drives the ThreatCard's
   *  `fidelity` prop. */
  threatFidelity: 'full' | 'operational' | 'realistic';
  /** When true, the threat card draws its map (rings in full /
   *  operational, fuzzy blobs in realistic). When false, the map
   *  is suppressed entirely — pilots see only the inventory /
   *  expected-resistance summary text and a "positions withheld"
   *  notice. Independent of fidelity so the user can pick
   *  "realistic + map" or "realistic + no map" without changing
   *  the inventory presentation. (v0.9.23) */
  threatMapVisible: boolean;
  /** Free-text mission notes the planner types in the Kneeboard tab.
   *  Rendered by the Notes card (when enabled). Persists in the
   *  settings object so it survives tab switches. (v0.9.69) */
  notesText: string;
  /** Optional heading shown at the top of the Notes card. Defaults
   *  to "MISSION NOTES" when blank. (v0.9.69) */
  notesTitle: string;
  /** Per-card planner notes, keyed by card type (lineup, flight,
   *  comms, fuelLadder, routeDetail, weatherBrief, threatCard,
   *  airbaseRef, radioLadder, bullseyeRef, supportAssets). The text
   *  for a key is rendered inside that card's existing NOTES box.
   *  Lets the planner write a different note per card type rather
   *  than only the standalone Notes card. (v0.9.70) */
  cardNotes: Record<string, string>;
  /** Per-flight Fuel Ladder overrides, keyed by group name (v1.19.108).
   *  Any of start/joker/bingo (absolute LBS) overrides the card's
   *  auto-computed value; unset fields fall back to the loadout fuel and
   *  the 35%/20%-of-start defaults. Lets the planner pin a real Bingo
   *  instead of being locked to a percentage. */
  fuelOverrides: Record<string, { start?: number; joker?: number; bingo?: number }>;
  /** Planner's custom Radio Ladder rung order — a list of row ids from
   *  radioLadder.ts, set by dragging rows in the Kneeboard tab. Empty or
   *  absent means the derived phase order stands. Ids that no longer exist
   *  are ignored at render, so a stale order never drops a rung. (v1.19.119) */
  radioLadderOrder: string[];
  /** Per-flight Camelot card fields the mission cannot answer (event name,
   *  MIDS channels, push time, M1/M3 base), keyed by group name. (v1.19.132) */
  camelotOverrides: Record<string, {
    event?: string; midsA?: string; midsB?: string;
    push?: string; m3Base?: string; m1?: string;
  }>;
  /** Groups picked for recon imagery cards. (v1.19.132) */
  reconGroupIds: number[];
  /** Flight lead controls — the doctrine and presentation numbers the cards
   *  used to hardcode. Stored partial so a settings blob saved before an
   *  option existed still loads; resolveOptions() fills the gaps. See
   *  kneeboard/options.ts. (v1.19.126) */
  options?: Partial<KneeboardOptions>;
  /** Per-flight card overrides, keyed by group name. A key present here
   *  replaces the global `cards` set for that flight only — a tanker does not
   *  need a popup attack card and an Apache does not need a carrier
   *  recovery. Absent = the flight uses the global set. (v1.19.126) */
  cardsPerFlight: Record<string, Partial<KneeboardCards>>;
  /** Per-flight Flight Card "Flight Data" overrides, keyed by group name
   *  (v1.19.109). Fill TACAN / ICLS / IFF M1 / IFF M3 on the card. IFF codes
   *  especially — DCS doesn't store them in the .miz, so this is the only way
   *  to get them onto the kneeboard. TACAN/ICLS overrides only fill the card;
   *  the TACAN tab is what actually sets them in the jet. */
  flightDataOverrides: Record<string, { tacan?: string; icls?: string; iffM1?: string; iffM3?: string }>;
  /** Selected weapon ids for the Weapon Reference card (see weaponData.ts).
   *  Empty = card produces nothing even when cards.weaponsRef is on. */
  weaponIds: string[];
  /** Popup-attack profiles defined for this mission (one card per profile
   *  when cards.popupAttack is on). Empty = card produces nothing. */
  popupAttacks: PopupAttackInput[];
  /** Kneeboard color scheme. 'night' = dark background (default,
   *  cockpit-at-night), 'day' = white background (daylight / printing),
   *  'custom' = use the customThemeVars map. Drives the --kb-* CSS
   *  variables the cards resolve. (v0.9.74, custom mode v1.19.37) */
  theme: 'night' | 'day' | 'custom';
  /** Effective CSS-variable map when theme === 'custom'. Keys match
   *  KB_VAR_NAMES from kneeboard/cardStyles.ts. Empty / missing keys
   *  fall through to the dark-mode fallbacks built into each var()
   *  expression, so a partial custom theme degrades gracefully. */
  customThemeVars?: Record<string, string>;
}

interface EditState {
  edits: (WaypointEdit | UnitEdit)[];
  isDirty: boolean;
  /** Session ID this edit list belongs to. Tracked so the localStorage
   *  persistence layer can key entries per-session — and so that if
   *  the user uploads a different mission, we don't restore the prior
   *  mission's edits onto the new groups. (v1.19.21 audit fix #B) */
  sessionId: string | null;
  injectKneeboards: boolean;
  /** When true, the download path empties the .miz's
   *  `["requiredModules"]` block so anyone can load the mission
   *  regardless of which DCS mods they have installed. Defaults
   *  to true — most squadron missions want to be playable by all
   *  members, and stripping is reversible (DCS-ME re-adds entries
   *  when the user opens the mission and re-saves). v0.9.32. */
  stripRequiredModules: boolean;
  kneeboardSettings: KneeboardSettings;
  addEdit: (edit: WaypointEdit | UnitEdit) => void;
  /** Remove a single queued edit by its index. Used by the Edits
   *  preview panel; existing tabs use addEdit/clearEdits and don't
   *  need to know about indices. */
  removeEditAt: (index: number) => void;
  clearEdits: () => void;
  /** Replace the whole queue — Mission Library restore. */
  replaceEdits: (edits: (WaypointEdit | UnitEdit)[]) => void;
  /** Adopt a new session. Loads any persisted edits for that session
   *  from localStorage (so a browser refresh / accidental F5 doesn't
   *  wipe pending work) and prunes stale entries for missions the
   *  user is no longer working on. Called by the App / JoinSession
   *  pipeline whenever the missionStore.sessionId changes.
   *  (v1.19.21 audit fix #B) */
  setSessionForEdits: (sid: string | null) => void;
  setInjectKneeboards: (v: boolean) => void;
  setStripRequiredModules: (v: boolean) => void;
  setKneeboardSettings: (s: Partial<KneeboardSettings>) => void;
}

// localStorage-backed survival for popup-attack profiles (v1.17.8). Pilots
// who tune a profile for one mission usually want it next session too —
// without persistence the array resets every page-refresh / mission re-upload.
// Tucked OUTSIDE the store so the read happens once at module-init.
const POPUP_ATTACKS_LS_KEY = 'dcsopt.kneeboard.popupAttacks';
function loadPopupAttacks(): PopupAttackInput[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(POPUP_ATTACKS_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PopupAttackInput[]) : [];
  } catch { return []; }
}
function savePopupAttacks(p: PopupAttackInput[]): void {
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(POPUP_ATTACKS_LS_KEY, JSON.stringify(p)); }
  catch { /* quota / private mode — best effort */ }
}

// ── Edit-queue persistence (audit fix #B, v1.19.21) ────────────────────
// Without this, a browser refresh / accidental F5 wipes every pending
// edit silently — no warning, no recovery. Edits are keyed by sessionId
// so a planner working on Mission A then uploading Mission B doesn't
// see ghost edits from Mission A leak onto the new groups.
const EDITS_LS_PREFIX = 'dcsopt.edits.';

// Kneeboard settings persist beside the edit queue: card notes, fuel
// overrides, per-flight card sets and the flight lead controls are exactly
// the "previous work" a refresh used to eat even once the session itself
// became resumable. Same lifecycle as the edit queue — keyed by session,
// pruned with it. (v1.19.129)
const KBSET_LS_PREFIX = 'dcsopt.kbset.';
const KBSET_LS_KEY = (sid: string) => `${KBSET_LS_PREFIX}${sid}`;

function loadSettingsForSession(sid: string): Partial<KneeboardSettings> | null {
  if (!sid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(KBSET_LS_KEY(sid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch { return null; }
}

function saveSettingsForSession(sid: string, settings: KneeboardSettings): void {
  if (!sid || typeof localStorage === 'undefined') return;
  try { localStorage.setItem(KBSET_LS_KEY(sid), JSON.stringify(settings)); }
  catch { /* quota / private mode — best-effort */ }
}
const EDITS_LS_KEY = (sid: string) => `${EDITS_LS_PREFIX}${sid}`;

function loadEditsForSession(sid: string): (WaypointEdit | UnitEdit)[] {
  if (!sid || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(EDITS_LS_KEY(sid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function saveEditsForSession(sid: string, edits: (WaypointEdit | UnitEdit)[]): void {
  if (!sid || typeof localStorage === 'undefined') return;
  try {
    if (edits.length === 0) localStorage.removeItem(EDITS_LS_KEY(sid));
    else localStorage.setItem(EDITS_LS_KEY(sid), JSON.stringify(edits));
  } catch { /* quota / private mode — best-effort */ }
}

/** Drop any persisted edit queues for sessions other than the current
 *  one. Keeps localStorage from accumulating 50-KB chunks for every
 *  mission the user has touched. Called on session adoption. */
function pruneStaleEditQueues(currentSid: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const isEdits = k?.startsWith(EDITS_LS_PREFIX);
      const isKbset = k?.startsWith(KBSET_LS_PREFIX);
      if (!k || (!isEdits && !isKbset)) continue;
      if (currentSid && (k === EDITS_LS_KEY(currentSid) || k === KBSET_LS_KEY(currentSid))) continue;
      stale.push(k);
    }
    stale.forEach((k) => localStorage.removeItem(k));
  } catch { /* swallow */ }
}

export const useEditStore = create<EditState>((set) => ({
  edits: [],
  isDirty: false,
  sessionId: null,
  injectKneeboards: false,
  stripRequiredModules: true,  // squadron-friendly default (v0.9.32)
  kneeboardSettings: {
    deck: 'lean', routeModes: {},
    coordFormat: 'mgrs', speedRef: 'auto', machThreshold: 18000,
    // Default to 'realistic' fog-of-war so a fresh setup never
    // spoils a training mission. Mission designers / instructors
    // can switch to 'full' for their own debrief copy.
    threatFidelity: 'realistic',
    threatMapVisible: true,
    notesText: '',
    notesTitle: '',
    cardNotes: {},
    fuelOverrides: {},
    radioLadderOrder: [],
    camelotOverrides: {},
    reconGroupIds: [],
    options: DEFAULT_OPTIONS,
    cardsPerFlight: {},
    flightDataOverrides: {},
    weaponIds: [],
    popupAttacks: loadPopupAttacks(),
    theme: 'night',
    cards: {
      lineup: true, flight: true, comms: true, routeDetail: true, fuelLadder: true, homePlate: true,
      supportAssets: true, radioLadder: true, airbaseRef: true, bullseyeRef: true, threatCard: true, weatherBrief: true,
      // Notes + weapon-reference + popup-attack cards default OFF — only emit
      // them when the planner has opted in (notes written / weapons picked /
      // profiles defined), so an empty card doesn't ride along every download.
      sopComms: true, goalsCard: true, dmpiCard: true, targetImagery: true,
      stationLoadout: true, routeProfile: true, airfieldDiagram: true, camelot: false, reconImagery: false, notesCard: false, weaponsRef: false, weaponsAuto: false, popupAttack: false,
      // Strip Map defaults ON for player flights — it's the kind of card
      // every aviator wants in the kneeboard pack by default. Mission
      // makers who don't want it can untick.
      stripMap: true,
      // Radio Preset card defaults ON — it self-skips when the active
      // SOP has no comm plan maps, so the default costs nothing for
      // users without a plan.
      radioPresets: true,
      // Transponder card defaults ON — self-skips when the active SOP
      // has no transponder plan, so it costs nothing without one.
      transponder: true,
      leanFlight: true, leanRoute: true, leanDiverts: true,
    },
  },

  addEdit: (edit) =>
    set((s) => ({ edits: [...s.edits, edit], isDirty: true })),

  removeEditAt: (index) =>
    set((s) => {
      if (index < 0 || index >= s.edits.length) return s;
      const next = s.edits.slice(0, index).concat(s.edits.slice(index + 1));
      return { edits: next, isDirty: next.length > 0 };
    }),

  clearEdits: () => set({ edits: [], isDirty: false }),

  replaceEdits: (edits) => set({ edits, isDirty: edits.length > 0 }),

  setSessionForEdits: (sid) =>
    set((s) => {
      // Adopting a new session — load its persisted queue (if any) and
      // prune any old session blobs we no longer need. If sid is null
      // (logout / mission close) we keep the current edits in memory
      // for the user but stop persisting; next session adoption resets.
      if (sid === s.sessionId) return s;
      pruneStaleEditQueues(sid);
      const restored = sid ? loadEditsForSession(sid) : [];
      // Merge, not replace: a blob saved before a settings field existed
      // must not strip the newer defaults.
      const restoredSettings = sid ? loadSettingsForSession(sid) : null;
      return {
        sessionId: sid,
        edits: restored,
        isDirty: restored.length > 0,
        ...(restoredSettings
          ? {
            kneeboardSettings: {
              ...s.kneeboardSettings,
              ...restoredSettings,
              // The card flags are their own object, so the spread above
              // replaces them whole — and a blob saved before a card type
              // existed would switch that card off.
              cards: { ...s.kneeboardSettings.cards, ...(restoredSettings.cards ?? {}) },
            },
          }
          : {}),
      };
    }),

  setInjectKneeboards: (v) => set({ injectKneeboards: v }),

  setStripRequiredModules: (v) => set({ stripRequiredModules: v }),

  setKneeboardSettings: (s) =>
    set((prev) => ({ kneeboardSettings: { ...prev.kneeboardSettings, ...s } })),
}));

// Mirror popup-attack profile changes into localStorage so they survive
// page reloads + mission re-uploads. Selector subscription (vs. a full
// subscribe) means we only write when the array reference actually
// changes — not on every unrelated edit-store mutation.
//
// Same subscribe also mirrors the edit queue to localStorage keyed by
// session — covers the audit-fix-#B case where a browser refresh would
// silently wipe pending edits. Writes are skipped when sessionId isn't
// set (e.g. between mission unload + new upload).
if (typeof window !== 'undefined') {
  useEditStore.subscribe((s, prev) => {
    if (s.kneeboardSettings.popupAttacks !== prev.kneeboardSettings.popupAttacks) {
      savePopupAttacks(s.kneeboardSettings.popupAttacks);
    }
    if (s.edits !== prev.edits && s.sessionId) {
      saveEditsForSession(s.sessionId, s.edits);
    }
    if (s.kneeboardSettings !== prev.kneeboardSettings && s.sessionId) {
      saveSettingsForSession(s.sessionId, s.kneeboardSettings);
    }
  });
}
