/** TypeScript interfaces aligned to airboss DcsWaypoint/DcsGroup/DcsUnit schema */

export interface Waypoint {
  waypoint_number: number;
  waypoint_name: string;
  waypoint_type: string;
  waypoint_action: string;
  x: number;
  y: number;
  lat?: number;
  lon?: number;
  altitude_m: number;
  altitude_type: 'BARO' | 'RADIO';
  speed_ms: number;           // DCS ground speed (what gets written to .miz)
  speed_ref?: 'gs' | 'cas' | 'tas' | 'mach';  // pilot's chosen speed reference
  speed_input?: number;       // pilot's entered value in their chosen reference
  eta_seconds: number;
  eta_locked: boolean;
  speed_locked: boolean;
  airdrome_id?: number;
  /** Unit id of the ship this waypoint is tied to — set on a deck-launched
   *  flight's start waypoint, naming its actual mother. Missions with more
   *  than one carrier need this to tell which deck a flight belongs to. */
  link_unit?: number;
  task?: unknown;             // preserved original task data
  // Computed client-side
  leg_distance_nm?: number;
  leg_bearing_deg?: number;
  cumulative_eta?: number;
}

export interface MissionUnit {
  unitId: number;
  name: string;
  type: string;
  x: number;
  y: number;
  lat?: number;
  lon?: number;
  skill: string;
  category: string;
  coalition: string;
  country: string;
  groupName: string;
  groupId: number;
  /** Unit radio in MHz, normalised at the parser. Ships carry their radio
   *  here rather than on the group — a carrier's group frequency is 0 while
   *  the unit holds the real number. 0 when the unit has none. (v1.19.123) */
  frequency?: number;
  /** Facing in degrees true (0 = north) — orients the unit silhouettes on
   *  target imagery. (v1.19.136) */
  heading_deg?: number;
}

export interface MissionGroup {
  groupId: number;
  groupName: string;
  coalition: string;
  country: string;
  category: string;
  task: string;
  frequency: number;
  modulation: number;
  tacan?: { channel: number; band: string; callsign: string } | null;
  icls?: { channel: number } | null;
  units: MissionUnit[];
  waypoints: Waypoint[];
}

export interface ThreatRing {
  name: string;
  type: string;
  x: number;
  y: number;
  lat?: number;
  lon?: number;
  range: number;
  coalition: string;
  /** Originating group's ID. Populated by the backend (v0.9.27)
   *  so the visibility filter can drop threat rings for hidden
   *  groups on the flight-lead map. Optional because older payloads
   *  pre-dating the change may not include it. */
  groupId?: number;
  /** 'ew' = early-warning radar (ewRadars[]); range is NOMINAL detection,
   *  not a weapon ring. Absent on SAM/AAA threats. */
  role?: 'ew';
}

export interface Airbase {
  name: string;
  coalition: string;
  x: number;
  y: number;
  lat?: number;
  lon?: number;
  /** Numeric airfield ID from pydcs — stable per-theater. Optional
   *  because the JSON / LotATC fallbacks don't carry it. */
  id?: number;
  /** ATC tower / approach / departure radio channels in MHz, sourced
   *  from pydcs's atc_radio. Any of the four may be absent on small
   *  fields. (v1.19.28) */
  atc_radio?: {
    hf_mhz?: number;
    vhf_low_mhz?: number;
    vhf_high_mhz?: number;
    uhf_mhz?: number;
  };
  /** Fuel / munitions / airframe availability, from the .miz warehouses
   *  file. Absent when the mission ships no warehouses entry. (v1.19.119) */
  supplies?: {
    fuel: boolean;
    munitions: boolean;
    aircraft: boolean;
  };
  /** Runway list per pydcs. `ends` is the two-end naming (e.g. ["22",
   *  "04"]) and `headings` is the matching magnetic headings in degrees.
   *  (v1.19.28) */
  runways?: Array<{
    name: string;
    ends: string[];
    headings: number[];
  }>;
}

export interface MissionWeather {
  wind: {
    atGround: { speed: number; dir: number };
    at2000: { speed: number; dir: number };
    at8000: { speed: number; dir: number };
  };
  temperature_c: number;
  qnh_mmhg: number;
  qnh_inhg: number;
  qnh_hpa: number;
  clouds_base_m: number;
  clouds_density: number;
  clouds_thickness: number;
  clouds_precipitation: number;
  clouds_preset: string;
  visibility_m: number;
  fog_enabled: boolean;
  fog_visibility: number;
  fog_thickness: number;
  dust_enabled: boolean;
  dust_density: number;
  turbulence: number;
  halo_preset: string;
}

export interface MissionOverviewData {
  theater: string;
  sortie: string;
  date: string;
  start_time: number;
  description: string;
  descriptionBlueTask: string;
  descriptionRedTask: string;
  weather: MissionWeather;
  /** DCS bullseye per coalition. Extracted from `coalition.{side}.bullseye`
   *  in the mission Lua and converted to lat/lon by the backend. Empty
   *  object when the .miz didn't define one. */
  bullseye?: {
    blue?: { x: number; y: number; lat?: number; lon?: number };
    red?:  { x: number; y: number; lat?: number; lon?: number };
  };
}

export interface MissionDrawing {
  type: string;
  name: string;
  layer: string;
  color: string;
  fillColor?: string;
  thickness: number;
  text?: string;
  fontSize?: number;
  lat?: number;
  lon?: number;
  coords?: [number, number][];
  closed?: boolean;
  style?: string;
  polygonMode?: string;
  radius?: number;
}

export interface TriggerZone {
  zoneId: number;
  name: string;
  x: number;
  y: number;
  lat?: number;
  lon?: number;
  radius: number;
  color: string;
  hidden: boolean;
  type: number;           // 0=circle, 2=polygon
  vertices?: [number, number][];  // lat/lon pairs for polygon zones
}

/** DCS Mission Options: the mission's forcedOptions block and nothing else.
 *  A key that is present is forced on every player; an absent key is each
 *  player's own choice. Never fill this from the options/difficulty values
 *  (`missionOptionDefaults`): whatever is in here gets written as forced. */
export interface MissionOptions {
  // Booleans
  padlock?: boolean;
  permitCrash?: boolean;
  immortal?: boolean;
  fuel?: boolean;
  weapons?: boolean;                          // Unlimited Weapons
  miniHUD?: boolean;
  easyRadar?: boolean;
  easyFlight?: boolean;
  externalViews?: boolean;
  spectatorExternalViews?: boolean;           // External views for MP spectators
  birds?: boolean;                            // a number in DCS (0 = off); the backend writes a number back
  userMarks?: boolean;
  wakeTurbulence?: boolean;
  accidental_failures?: boolean;
  easyCommunication?: boolean;                // DCS's key for easy comms ("easyComms" is not one)
  RBDAI?: boolean;
  helicopterSimplifiedFlightModel?: boolean;  // SFM toggle on helos
  // Enums / numbers (DCS sometimes ships these as string enums; backend
  // normalises optionsView and civTraffic to numbers before sending).
  labels?: number;        // 0=Full, 1=Abbreviated, 2=Dot Only, 3=Neutral Dot, 4=Off
  civTraffic?: number;    // 0=Off, 1=Low, 2=Medium, 3=High
  geffect?: number;       // 0=None, 1=Realistic with recovery, 2=Realistic lethal
  optionsView?: number;   // 0=All, 1=Friendly, 2=Map Only, 3=MyAircraft
  // String enums
  iconsTheme?: string;    // "nato" | "russian" | "generic"
  // Catch-all for any other options
  [key: string]: unknown;
}

export interface UploadResponse {
  sessionId: string;
  filename: string;
  theater: string;
  overview: MissionOverviewData;
  groups: MissionGroup[];
  units: MissionUnit[];
  threats: ThreatRing[];
  /** Early-warning radars — kept OUT of threats[] so briefs / route exposure /
   *  MEZ auto-fill only ever see things that shoot. Older payloads omit it. */
  ewRadars?: ThreatRing[];
  airbases: Airbase[];
  drawings: MissionDrawing[];
  triggerZones: TriggerZone[];
  missionOptions: MissionOptions;
  /** options/difficulty values (the mission maker's own settings at save
   *  time) for the options the mission does NOT force. Display only. */
  missionOptionDefaults?: MissionOptions;
  /** The forcedOptions table exactly as the mission stores it (DCS's own
   *  types: geffect is a name, birds a number). The Options panel works on
   *  this; `missionOptions` above is the older, simplified view. Absent in
   *  sessions parsed before v1.19.177. */
  forcedOptionsRaw?: Record<string, unknown>;
  /** IGRF-12 coefficients for the mission date, the model DCS uses for
   *  magnetic variation (utils/magvar.ts evaluates it). Absent in sessions
   *  parsed before v1.19.177 and for missions with no date. */
  magModel?: import('../utils/magvar').MagModel | null;
  /** Kneeboard pages already in the .miz: `shared` is KNEEBOARD/IMAGES
   *  (every aircraft), `byType` is KNEEBOARD/<type>/IMAGES. File names,
   *  in the order DCS shows them. Absent before v1.19.177. */
  kneeboardPages?: { shared: string[]; byType: Record<string, string[]> };
  clientUnits: ClientUnit[];
  allUnitsDonor: { unitId: number; name: string; type: string; groupName: string; coalition: string }[];
  pylonOptions: Record<string, Record<string, PylonInfo[]>>;
  suggestions: UnitEdit[];
  allGroupsRenamer: GroupRenamerData[];
  liveryData: unknown[];
  laserClsids: string[];
  dtcFlights: string[];
  statistics: unknown;
  countries: CountryInfo[];
  taskLists: { air: string[]; ground: string[]; ship: string[] };
  /** Parsed `["goals"]` block (v0.9.14). Empty array when the mission
   *  has no goals or the parser couldn't read them. Frontend seeds
   *  useGoalsStore so re-uploaded planner-generated missions show
   *  their existing goals. Same shape as the goalsStore MissionGoal
   *  interface; structural typing means we don't need to import it
   *  here. */
  missionGoals: { id: string; text: string; side: 'blue' | 'red' | 'neutral' | 'all'; points: number; notes: string }[];
  /** Parsed planner-private `["plannerDmpis"]` block (v0.9.15).
   *  Empty array for DCS-ME-authored missions (no key) and for
   *  planner missions that haven't touched the DMPI tab yet. Same
   *  shape as the dmpiStore Dmpi interface. */
  plannerDmpis: { id: string; name: string; lat: number; lon: number; elevation: number; description: string; weaponDelivery: string; notes: string }[];
  /** Group IDs the mission maker had marked hidden from flight
   *  leads (v0.9.26). Frontend seeds useVisibilityStore on session
   *  load. Empty for DCS-ME-authored / un-touched missions. */
  plannerHiddenGroups: number[];
}

export interface ClientUnit {
  unitId: number;
  name: string;
  type: string;
  groupName: string;
  coalition: string;
  voiceCallsignLabel: string;
  voiceCallsignNumber: string;
  stnL16: string;
  /** Tail number (modex) painted on the jet — "200", "218". (v1.19.132) */
  onboardNum?: string;
  donors: DonorInfo[];
  teamMembers: DonorInfo[];
  hasDatalinks: boolean;
  pylons: PylonInfo[];
  laserCode: number | null;
  fuel: number;
  flare: number;
  chaff: number;
  gun: number;
  /** Radio presets parsed from the unit's Radio[] block in the .miz.
   *  Empty when the mission designer never programmed any. The frontend
   *  RadioPresetsSection prefers these over auto-derived defaults. */
  radioPresets?: RadioPresetRadio[];
}

export interface RadioPresetRadio {
  radio: number;          // 1, 2, …
  channels: RadioPresetChannel[];
}

export interface RadioPresetChannel {
  ch: number;             // 1–20 typically
  freq_mhz: number;       // 251.000, 305.000, etc.
  modulation: number;     // 0=AM, 1=FM
  name: string;
}

/** Laser-capable unit (client or AI). Shape subset of ClientUnit for the LaserTab. */
export interface LaserCapableUnit {
  unitId: number;
  name: string;
  type: string;
  groupName: string;
  coalition: string;
  isClient: boolean;
  pylons: PylonInfo[];
  laserCode: number | null;
}

export interface DonorInfo {
  missionUnitId: number;
  name: string;
  type: string;
}

export interface PylonInfo {
  number: number;
  clsid: string;
  name: string;
  shortName: string;
  category: string;
  /** Laser code set on THIS station. A jet can carry a pod on one code and
   *  an LGB on another, which the unit-level laserCode cannot express.
   *  Null when the store does not use one. (v1.19.122) */
  laserCode?: number | null;
}

export interface GroupRenamerData {
  groupId: number;
  groupName: string;
  coalition: string;
  category: string;
  unitCount: number;
  units: { unitId: number; name: string; type: string }[];
}

/**
 * Literal union of every `field` value the planner dispatches via
 * `editStore.addEdit`. Centralised so TS catches dispatcher↔consumer
 * skew at compile time — when a consumer reads `field === 'tacan'`
 * but a dispatcher accidentally types `'tcan'`, the typo surfaces
 * here instead of as a silently-dropped edit at runtime.
 *
 * Adding a new field is a deliberate two-step:
 *   1. Add the literal here.
 *   2. Wire backend handler (unit_editor.py) + frontend dispatcher.
 *
 * If you find yourself wanting to `as any` past this type, that's the
 * signal to extend the union — not to bypass it.
 *
 * Grouped by edit scope for readability; TS treats them all as one
 * union. Verified against every `field: '…'` dispatch site by
 * grep at the v1.19.71 cutover (Fable audit follow-up #54).
 */
export type UnitEditField =
  // Mission-level edits — value applies to the whole .miz
  | 'briefing'
  | 'coalitionReassign'
  | 'findReplace'
  | 'forcedOptions'
  | 'forcedOptionsExact'
  | 'missionGoals'
  | 'plannerDmpis'
  | 'plannerHiddenGroups'
  | 'stripRequiredModules'
  | 'weather'
  // Group-level edits — keyed by groupId
  | 'callsign'
  | 'groupFrequency'
  | 'groupModulation'
  | 'groupRename'
  | 'groupWrappedActions'
  | 'heading'
  | 'icls'
  | 'lateActivation'
  | 'speed'
  | 'tacan'
  | 'waypointTasks'
  // Unit-level edits — keyed by unitId
  | 'addDonor'
  | 'addTeamMember'
  | 'copyLoadout'
  | 'fuel'
  | 'laserCode'
  | 'livery'
  | 'onboard_num'
  | 'pylonChange'
  | 'radioFrequency'
  | 'radioPresets'
  | 'removeDonor'
  | 'removeTeamMember'
  | 'skill'
  | 'stnL16'
  | 'unitRename'
  | 'voiceCallsignLabel'
  | 'voiceCallsignNumber';

export interface UnitEdit {
  unitId?: number;
  groupId?: number;
  field: UnitEditField;
  value: unknown;
}

export interface WaypointEdit {
  type: 'waypointMove' | 'waypointProp' | 'waypointInsert' | 'waypointDelete';
  groupId: number;
  wpIndex?: number;
  x?: number;
  y?: number;
  field?: string;
  value?: unknown;
  afterIndex?: number;
  waypointData?: Partial<Waypoint>;
}

export interface CountryInfo {
  name: string;
  coalition: string;
  unitCount: number;
  unitTypes: string[];
}

export type Coalition = 'blue' | 'red' | 'neutrals';
export type UnitCategory = 'plane' | 'helicopter' | 'vehicle' | 'ship' | 'static';

// ── Planner Drawings (user-created overlays) ─────────────────────────────

export type PlannerDrawingType = 'corridor' | 'threatRing' | 'referenceLine' | 'racetrack' | 'highlight';

export interface PlannerDrawing {
  id: string;
  type: PlannerDrawingType;
  name: string;
  color: string;
  visible: boolean;
  coords: [number, number][];        // [lon, lat] pairs
  widthNm?: number;                  // corridor / racetrack width in NM
  radiusNm?: number;                 // threatRing radius in NM
  lineStyle?: 'solid' | 'dashed';    // referenceLine style
  /** v1.19.74 — who drew this (highlights). Display name of the
   *  session participant, so a flight lead can see WHICH wingman
   *  marked the SAM site. Older drawings without the field render
   *  with no author label. */
  author?: string;
}

// ── Trigger & Audio types ─────────────────────────────────────────────────

export interface TriggerCondition {
  type: string;
  params: Record<string, unknown>;
  rawLua?: string;
  /** The original DCS inline dict (DCS field names + `predicate`). Sent
   *  back untouched so fields the editor doesn't model survive a save. */
  raw?: Record<string, unknown>;
}

export interface TriggerAction {
  type: string;
  params: Record<string, unknown>;
  rawLua?: string;
  raw?: Record<string, unknown>;
}

export interface TriggerRule {
  /** Position in the mission's trigger list (1-based). Renumbered by the
   *  server when rules are deleted or reordered — follow `idMap`. */
  id: number;
  name: string;
  enabled: boolean;
  oneTime: boolean;
  /** 'switched' = DCS "switched condition" (triggerFront). */
  eventType: 'once' | 'continuous' | 'switched' | 'onMissionStart';
  conditions: TriggerCondition[];
  actions: TriggerAction[];
  predicate?: string;
  /** False when DCS:OPT can't recompile this rule exactly as DCS did —
   *  its conditions/actions are then read-only (rename, reorder,
   *  enable/disable and delete still work). Absent = editable. */
  editable?: boolean;
  readOnlyReason?: string;
}

/** POST /api/triggers response. */
export interface SaveTriggersResult {
  rules: TriggerRule[];
  flags: FlagInfo[];
  /** Names of rules saved to the editor list that DCS:OPT couldn't
   *  compile — DCS won't run them until the mission is re-saved in the ME. */
  warnings: string[];
  /** Sent rule id → saved rule id (string keys). */
  idMap: Record<string, number>;
}

export interface FlagInfo {
  flagId: string;
  setBy: string[];
  readBy: string[];
}

export interface AudioFile {
  filename: string;
  path: string;
  sizeBytes: number;
}

export interface TriggerData {
  rules: TriggerRule[];
  flags: FlagInfo[];
  audioFiles: AudioFile[];
  /** Basenames (lowercased) of .lua scripts already bundled in the .miz — used
   *  to avoid re-adding a framework load (e.g. MOOSE) the mission already has. */
  loadedScripts?: string[];
}
