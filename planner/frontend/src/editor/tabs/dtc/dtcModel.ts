/**
 * Split out of DtcTab.tsx (pure data / logic, no component state).
 */

import type { SOP } from '../../../sop/types';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface CommChannel {
  frequency: string;
  modulation: string;
  name: string;
}

export interface CommRadio {
  [channelKey: string]: CommChannel;
}

export interface NavPoint {
  number: number;
  name: string;
  lat: string;
  lon: string;
  alt: number;
  // Real .dtc NAV_PTS fields (preview returns these; the display-only lat/lon
  // above never exist on a real point, which is why legs/coords used to be blank).
  wypt_num?: number;
  text_note?: string;
  x?: number;
  y?: number;
  altitudeType?: number;
  // Offset Aimpoint + sensor-slave fields.
  isOA?: boolean;
  OA_Bearing?: number;
  OA_Bearing_Units?: number;
  OA_Range?: number;
  OA_Range_Units?: number;
  OA_Alt?: number;
  OA_Elevation_Units?: number;
  OA_DeltaX?: number;
  OA_DeltaY?: number;
  R1?: boolean;
  R2?: boolean;
  R3?: boolean;
}

export interface TacanSettings {
  channel: number;
  band: string;
  mode: string;
  enabled: boolean;
}

export interface IclsSettings {
  channel: number;
  enabled: boolean;
}

export interface AclsSettings {
  frequency: string;
  enabled: boolean;
}

// NAV extras that live on the real NAV_SETTINGS alongside TACAN/ICLS/ACLS.
export interface AltWarn { Warn_Alt_Baro: number; Warn_Alt_Rdr: number; }
export interface HomeWp { FPAS_HOME_WP: number; }
export interface AaWp { AA_WP_Enabled: boolean; AA_WP_Number: number; }

export interface NavSettings {
  TACAN: TacanSettings;
  ICLS: IclsSettings;
  ACLS?: AclsSettings;
  Altitude_Warning?: AltWarn;
  Home_Waypoint?: HomeWp;
  AA_Waypoint?: AaWp;
}

// ALR67 RWR threat-table entry (one emitter on one of the AAA/AI/FRND pages).
export interface RwrEntry { display: boolean; friend: boolean; aspj_xmit: boolean; PRI: number; }
export type RwrTable = Record<string, RwrEntry>;
// ALR67 CMDS auto-dispense entry (per threat: which CM program fires + the RWR
// state that triggers it). `program` 0 = no auto-dispense.
export interface ThreatLevel { index: number; label: string; }
export interface CmThreatEntry { program: number; default_threshold?: ThreatLevel; thresholds?: ThreatLevel[]; }

export interface CmdsProgram {
  chaffQty: number;
  chaffInterval: number;
  flareQty: number;
  flareInterval: number;
}

// SA page (2026 radar/SA DTC update). Mirrors data.SA in the .dtc.
export interface MezThreat {
  id?: string;
  num?: number;
  text: string;
  threat_level: number;
  threat_ring_radius: number;
  threat_type: string;
  x: number;
  y: number;
}
export type Dcltr = Record<string, boolean>;
export interface CorridorPoint { id?: string; x: number; y: number; }
export interface Corridor { id?: string; num?: number; note: string; points: CorridorPoint[]; }
export interface CapPoint {
  id?: string; num?: number; note: string;
  x: number; y: number;
  course: number; diameter: number; length: number;  // course °, diameter/length metres
  turn_direction: 'Left' | 'Right';
}
/** Minimal runtime waypoint shape from the backend NAV_PTS — x/y DCS world
 *  coords + a label. (The display-oriented NavPoint interface omits these; the
 *  corridor editor needs the world coords.) */
export interface SaWaypoint { x?: number; y?: number; text_note?: string; wypt_num?: number; }

export interface SaData {
  MEZ_THRTS: MezThreat[];
  mirror_MEZ_THRTS?: boolean;
  CAP_PTS?: CapPoint[];
  CORRIDORS?: Corridor[];
  FAOR_FLOT?: { FAOR: Corridor[]; FLOT: Corridor[] };
  Default_CAP_Point?: number;
  Default_CORRIDORS_Point?: number;
  Default_FAOR_Line?: number;
  Default_FLOT_Line?: number;
  Default_MEZ_THRTS_Level?: number;
  SETTINGS: {
    DCLTR_SETTINGS: { MREJ1: Dcltr; MREJ2: Dcltr };
    SENSORS_SETTINGS: {
      FF_tracks: boolean; FRIEND_Symbols: number; PPLI_tracks: boolean;
      RWR_Symbols: number; SURV_tracks: boolean; UNK_tracks: boolean;
    };
  };
}

export interface DtcData {
  COMM: { COMM1: CommRadio; COMM2: CommRadio };
  WYPT: { NAV_PTS: NavPoint[]; NAV_SETTINGS: NavSettings };
  CMDS: Record<string, CmdsProgram>;
  SA?: SaData;
  ALR67?: {
    RWR?: Record<string, RwrTable>;
    CMDS?: {
      CMDSProgramSettings?: unknown;
      // category → emitter → entry, plus a CMDS_Avionics_Threat_Table list we leave alone.
      CMDS_Threat_table?: Record<string, unknown>;
    };
    [k: string]: unknown;
  };
  TCN?: unknown[];
}

export const DCLTR_ORDER = [
  'Bullseye_TDC_Info', 'CAP', 'CORR', 'Compase_Rose', 'Countermeasure_Inventory',
  'FAOR', 'FLOT', 'Ground_Speed', 'MEZ_Names', 'MEZ_Rings', 'SEQ', 'Waypoint_Info',
];
export const DCLTR_LABELS: Record<string, string> = {
  Bullseye_TDC_Info: 'Bullseye / TDC info', CAP: 'CAP points', CORR: 'Corridors',
  Compase_Rose: 'Compass rose', Countermeasure_Inventory: 'CM inventory',
  FAOR: 'FAOR line', FLOT: 'FLOT line', Ground_Speed: 'Ground speed',
  MEZ_Names: 'MEZ names', MEZ_Rings: 'MEZ rings', SEQ: 'Sequence', Waypoint_Info: 'Waypoint info',
};

export type SubTab = 'comm' | 'cmds' | 'waypoints' | 'nav' | 'fuel' | 'tools' | 'presets' | 'sa' | 'rwr' | 'autocm';

export const COMM_CHANNELS = [
  ...Array.from({ length: 20 }, (_, i) => `Channel_${i + 1}`),
  'CUE', 'GUARD', 'MAN', 'MAR_S',
];

export const COMM_CHANNEL_LABELS: Record<string, string> = {
  CUE: 'CUE',
  GUARD: 'GUARD',
  MAN: 'MAN',
  MAR_S: 'MAR/S',
};

export function channelLabel(key: string): string {
  if (COMM_CHANNEL_LABELS[key]) return COMM_CHANNEL_LABELS[key];
  const m = key.match(/Channel_(\d+)/);
  return m ? m[1] : key;
}

export const CMDS_PROGRAMS = [
  'AUTO_1', 'AUTO_2', 'AUTO_3',
  'MAN_1', 'MAN_2', 'MAN_3', 'MAN_4', 'MAN_5', 'MAN_6',
  'BYP',
];

export function programLabel(key: string): string {
  return key.replace('_', ' ');
}

/* ------------------------------------------------------------------ */
/* Real .dtc → display-shape normalization                             */
/*                                                                      */
/* The preview endpoint returns the real file shape: CMDS nested under  */
/* ALR67.CMDS.CMDSProgramSettings, TACAN/ICLS/ACLS with                 */
/* Channel/ChannelMode/Mode/OnOff, COMM modulation as 0/1. The tab's    */
/* editors are built around a flatter display shape (top-level CMDS,    */
/* TACAN.{channel,band,mode,enabled}, modulation 'AM'/'FM'). Without    */
/* this normalize on load, CMDS + NAV showed defaults/zeros and edits   */
/* never reached the export. The backend maps the SAME display shape    */
/* back to the real file on generate, so the round-trip is closed.      */
/* ------------------------------------------------------------------ */

export function modToStr(m: unknown): string {
  if (m === 1 || m === '1') return 'FM';
  if (typeof m === 'string' && m.trim().toUpperCase() === 'FM') return 'FM';
  return 'AM';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeLoadedDtc(raw: Record<string, any>): DtcData {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: Record<string, any> = { ...raw };

  // COMM — modulation 0/1 → 'AM'/'FM', frequency → string. Special channels use
  // real keys (Channel_C/G/M/S) in the file but the table + SOP builders key them
  // CUE/GUARD/MAN/MAR_S, so rename on load (the export reconcile aliases back).
  const SPECIAL_FROM_REAL: Record<string, string> = { Channel_C: 'CUE', Channel_G: 'GUARD', Channel_M: 'MAN', Channel_S: 'MAR_S' };
  for (const radio of ['COMM1', 'COMM2'] as const) {
    const r = raw.COMM?.[radio];
    if (r && typeof r === 'object') {
      const nr: Record<string, CommChannel> = {};
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const [k, ch] of Object.entries(r as Record<string, any>)) {
        if (ch && typeof ch === 'object') {
          nr[SPECIAL_FROM_REAL[k] ?? k] = {
            frequency: ch.frequency != null ? String(ch.frequency) : '',
            modulation: modToStr(ch.modulation),
            name: ch.name ?? '',
          };
        }
      }
      data.COMM = { ...data.COMM, [radio]: nr };
    }
  }

  // CMDS — lift ALR67.CMDS.CMDSProgramSettings into the flat display map.
  const progs = raw.ALR67?.CMDS?.CMDSProgramSettings;
  if (progs && typeof progs === 'object') {
    const cmds: Record<string, CmdsProgram> = {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const [name, p] of Object.entries(progs as Record<string, any>)) {
      // CMDSProgramSettings also carries scalars (e.g. delay_between_programs) —
      // skip anything that isn't a program object.
      if (!p || typeof p !== 'object') continue;
      cmds[name] = {
        chaffQty: Number(p?.Chaff?.Quantity ?? 0),
        chaffInterval: Number(p?.Chaff?.Interval ?? 0),
        flareQty: Number(p?.Flare?.Quantity ?? 0),
        flareInterval: Number(p?.Flare?.Interval ?? 0),
      };
    }
    data.CMDS = cmds;
  }

  // NAV settings — real keys → display keys (other NAV_SETTINGS fields kept
  // by the spread so they pass through to export untouched).
  const ns = raw.WYPT?.NAV_SETTINGS;
  if (ns && typeof ns === 'object') {
    const t = ns.TACAN ?? {};
    const ic = ns.ICLS ?? {};
    const ac = ns.ACLS ?? {};
    data.WYPT = {
      ...data.WYPT,
      NAV_SETTINGS: {
        ...ns,
        TACAN: {
          channel: Number(t.Channel ?? 1),
          band: t.ChannelMode === 2 ? 'Y' : 'X',
          mode: t.Mode === 2 ? 'A-A' : 'T-R',
          enabled: !!t.OnOff,
        },
        ICLS: { channel: Number(ic.Channel ?? 1), enabled: !!ic.OnOff },
        ACLS: { frequency: ac.Frequency != null ? String(ac.Frequency) : '', enabled: !!ac.OnOff },
      },
    };
  }

  return data as unknown as DtcData;
}

/* ------------------------------------------------------------------ */
/* SOP -> DTC COMM synthesis                                            */
/*                                                                      */
/* When an SOP is active the DTC tab can auto-fill both Hornet radios   */
/* in one click. Convention used here matches how Fett's school         */
/* actually flies the F-18:                                             */
/*   COMM1 (aux):    intra-flight squadron freqs + primary tanker       */
/*   COMM2 (front):  mission services (Strike/Marshal/Tower/AWACS/JTAC) */
/* GUARD (243.000 or whatever the SOP guard entry says) is duplicated   */
/* on both radios at slot 20 + the GUARD slot.                          */
/* Channel labels truncate at 12 chars to fit the Hornet UFC.           */
/* ------------------------------------------------------------------ */

export function nameForUfc(raw: string, fallback: string): string {
  const v = (raw || fallback || '').trim().toUpperCase();
  return v.slice(0, 12);
}

/**
 * v1.19.77 — build COMM pages from the SOP's comm plan button maps.
 * When the plan carries FA-18C maps, the DTC ladder is the SAME
 * ladder the Radio tab generates — one source of truth, ending the
 * era of this file's own synthesis convention silently disagreeing
 * with the preset tables. Returns null when the plan has no Hornet
 * maps (caller falls back to buildSopComms below).
 */
export function buildCommsFromPlan(sop: SOP): {
  COMM1: CommRadio;
  COMM2: CommRadio;
  filledCh1: number;
  filledCh2: number;
} | null {
  const plan = sop.commPlan;
  if (!plan) return null;
  const netById = new Map(plan.nets.map((n) => [n.id, n]));
  const buildRadio = (radio: number): { page: CommRadio; filled: number } | null => {
    const map = plan.maps.find((m) => m.aircraft === 'FA-18C_hornet' && m.radio === radio);
    if (!map) return null;
    const page: CommRadio = {};
    let filled = 0;
    for (const [pbStr, netId] of Object.entries(map.buttons)) {
      const pb = parseInt(pbStr, 10);
      if (!Number.isInteger(pb) || pb < 1 || pb > 20) continue; // DTC carries 20 slots
      const net = netById.get(netId);
      if (!net || net.kind !== 'radio' || !net.frequency) continue;
      page[`Channel_${pb}`] = {
        frequency: net.frequency.toFixed(3),
        modulation: net.modulation ?? 'AM',
        name: nameForUfc(net.name, `CH${pb}`),
      };
      filled++;
    }
    return { page, filled };
  };
  const r1 = buildRadio(1);
  const r2 = buildRadio(2);
  if (!r1 && !r2) return null;
  // GUARD aux slot anchored from the catalog's guard net when present.
  const guardNet = plan.nets.find((n) => /guard/i.test(n.name) && n.kind === 'radio' && n.frequency);
  const guardCh: CommChannel = {
    frequency: (guardNet?.frequency ?? 243.0).toFixed(3),
    modulation: guardNet?.modulation ?? 'AM',
    name: 'GUARD',
  };
  const comm1 = r1 ? { ...r1.page, GUARD: { ...guardCh } } : {};
  const comm2 = r2 ? { ...r2.page, GUARD: { ...guardCh } } : {};
  return { COMM1: comm1, COMM2: comm2, filledCh1: r1?.filled ?? 0, filledCh2: r2?.filled ?? 0 };
}

export function buildSopComms(sop: SOP): {
  COMM1: CommRadio;
  COMM2: CommRadio;
  filledCh1: number;
  filledCh2: number;
} {
  const comm1: CommRadio = {};
  const comm2: CommRadio = {};

  // Resolve guard once — used on both radios.
  const guardEntry = sop.comms.find((c) => /guard/i.test(c.role));
  const guardCh: CommChannel = {
    frequency: (guardEntry?.frequency ?? 243.0).toFixed(3),
    modulation: guardEntry?.modulation ?? 'AM',
    name: 'GUARD',
  };

  // ---- COMM1 (intra-flight) ----
  let ch = 1;
  const flightsByPriority = [...sop.flights]
    .filter((f) => f.callsign && f.defaultFreq && f.defaultFreq > 0)
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));

  for (const f of flightsByPriority) {
    if (ch > 18) break;
    comm1[`Channel_${ch}`] = {
      frequency: (f.defaultFreq ?? 0).toFixed(3),
      modulation: f.defaultMod ?? 'AM',
      name: nameForUfc(f.callsign, `FLT${ch}`),
    };
    ch++;
  }

  // Primary tanker on the next free channel (cap at 19 so guard can sit at 20).
  const primaryTanker = sop.tankers?.find((t) => t.frequency && t.frequency > 0);
  if (primaryTanker && ch <= 19) {
    comm1[`Channel_${ch}`] = {
      frequency: (primaryTanker.frequency ?? 0).toFixed(3),
      modulation: primaryTanker.modulation ?? 'AM',
      name: nameForUfc(primaryTanker.callsign, 'TANKER'),
    };
    ch++;
  }
  const filledCh1 = ch - 1;

  // Always anchor guard at slot 20 + GUARD aux slot.
  comm1['Channel_20'] = { ...guardCh };
  comm1['GUARD'] = { ...guardCh };

  // ---- COMM2 (mission services) ----
  ch = 1;
  for (const c of sop.comms) {
    if (/guard/i.test(c.role)) continue;
    if (!c.frequency || c.frequency <= 0) continue;
    if (ch > 18) break;
    comm2[`Channel_${ch}`] = {
      frequency: c.frequency.toFixed(3),
      modulation: c.modulation ?? 'AM',
      name: nameForUfc(c.role, `COMM${ch}`),
    };
    ch++;
  }

  for (const a of sop.supportAssets ?? []) {
    if (ch > 18) break;
    if (!a.frequency || a.frequency <= 0) continue;
    comm2[`Channel_${ch}`] = {
      frequency: a.frequency.toFixed(3),
      modulation: a.modulation ?? 'AM',
      name: nameForUfc(a.role || a.callsign, `AST${ch}`),
    };
    ch++;
  }

  // Tankers beyond the primary land here so the wingman has them too.
  const extraTankers = (sop.tankers ?? []).slice(primaryTanker ? 1 : 0);
  for (const t of extraTankers) {
    if (ch > 18) break;
    if (!t.frequency || t.frequency <= 0) continue;
    comm2[`Channel_${ch}`] = {
      frequency: t.frequency.toFixed(3),
      modulation: t.modulation ?? 'AM',
      name: nameForUfc(t.callsign, 'TANKER'),
    };
    ch++;
  }
  const filledCh2 = ch - 1;

  comm2['Channel_20'] = { ...guardCh };
  comm2['GUARD'] = { ...guardCh };

  return { COMM1: comm1, COMM2: comm2, filledCh1, filledCh2 };
}

/* ------------------------------------------------------------------ */
/* COMM Frequency Presets                                               */
/* ------------------------------------------------------------------ */

export interface FreqPresetPack {
  name: string;
  description: string;
  channels: { ch: number; name: string; freq: string; mod: string }[];
}

export const FREQ_PRESET_PACKS: FreqPresetPack[] = [
  {
    name: 'Carrier Strike',
    description: 'Standard CVN strike package freqs',
    channels: [
      { ch: 1, name: 'STRIKE', freq: '270.800', mod: 'AM' },
      { ch: 2, name: 'MARSHAL', freq: '264.200', mod: 'AM' },
      { ch: 3, name: 'TOWER', freq: '305.000', mod: 'AM' },
      { ch: 4, name: 'DEPART', freq: '254.200', mod: 'AM' },
      { ch: 5, name: 'AWACS', freq: '251.000', mod: 'AM' },
      { ch: 6, name: 'TANKER', freq: '277.800', mod: 'AM' },
      { ch: 7, name: 'INTFLT', freq: '275.350', mod: 'AM' },
      { ch: 8, name: 'TACA', freq: '315.700', mod: 'AM' },
    ],
  },
  {
    name: 'Range Package',
    description: 'Air-to-ground range operations',
    channels: [
      { ch: 1, name: 'RANGE', freq: '268.000', mod: 'AM' },
      { ch: 2, name: 'JTAC', freq: '238.900', mod: 'AM' },
      { ch: 3, name: 'FAC', freq: '252.600', mod: 'AM' },
      { ch: 4, name: 'TOWER', freq: '305.000', mod: 'AM' },
      { ch: 5, name: 'AWACS', freq: '251.000', mod: 'AM' },
      { ch: 6, name: 'TANKER', freq: '277.800', mod: 'AM' },
    ],
  },
  {
    name: 'CAP Package',
    description: 'Combat Air Patrol standard freqs',
    channels: [
      { ch: 1, name: 'CAP PRI', freq: '257.000', mod: 'AM' },
      { ch: 2, name: 'CAP SEC', freq: '262.000', mod: 'AM' },
      { ch: 3, name: 'AWACS', freq: '251.000', mod: 'AM' },
      { ch: 4, name: 'TANKER', freq: '277.800', mod: 'AM' },
      { ch: 5, name: 'TOWER', freq: '305.000', mod: 'AM' },
      { ch: 6, name: 'DEPART', freq: '254.200', mod: 'AM' },
      { ch: 7, name: 'INTFLT', freq: '275.350', mod: 'AM' },
    ],
  },
  {
    name: 'CAS Package',
    description: 'Close Air Support operations',
    channels: [
      { ch: 1, name: 'CAS PRI', freq: '268.000', mod: 'AM' },
      { ch: 2, name: 'JTAC1', freq: '238.900', mod: 'AM' },
      { ch: 3, name: 'JTAC2', freq: '234.600', mod: 'AM' },
      { ch: 4, name: 'AWACS', freq: '251.000', mod: 'AM' },
      { ch: 5, name: 'TANKER', freq: '277.800', mod: 'AM' },
      { ch: 6, name: 'TOWER', freq: '305.000', mod: 'AM' },
      { ch: 7, name: 'INTFLT', freq: '275.350', mod: 'AM' },
      { ch: 8, name: 'ARTY', freq: '246.500', mod: 'AM' },
    ],
  },
  {
    name: 'SEAD Package',
    description: 'Suppression of Enemy Air Defenses',
    channels: [
      { ch: 1, name: 'SEAD PRI', freq: '265.500', mod: 'AM' },
      { ch: 2, name: 'SEAD SEC', freq: '269.000', mod: 'AM' },
      { ch: 3, name: 'AWACS', freq: '251.000', mod: 'AM' },
      { ch: 4, name: 'STRIKE', freq: '270.800', mod: 'AM' },
      { ch: 5, name: 'TANKER', freq: '277.800', mod: 'AM' },
      { ch: 6, name: 'TOWER', freq: '305.000', mod: 'AM' },
    ],
  },
];

// COMMON_FREQS preset list removed — was declared for a quick-fill UI
// that never shipped. Restore from git history if we add that feature.

/* ------------------------------------------------------------------ */
/* Fuel Planner Data                                                   */
/* ------------------------------------------------------------------ */

export const DEFAULT_FUEL_BURN = 5800; // lbs/hr cruise for F/A-18C
export const HORNET_INTERNAL_FUEL = 10860; // lbs
export const HORNET_BINGO_DEFAULT = 3000; // lbs

export const BURN_PRESETS: { label: string; rate: number }[] = [
  { label: 'Econ', rate: 3800 },
  { label: 'Cruise', rate: 5800 },
  { label: 'Low Alt', rate: 7200 },
  { label: 'Mil', rate: 9500 },
  { label: 'Combat', rate: 12000 },
];


/* ------------------------------------------------------------------ */
/* DTC Templates                                                       */
/* ------------------------------------------------------------------ */

export interface DtcTemplate {
  name: string;
  description: string;
  data: Partial<DtcData>;
}

export const DTC_TEMPLATES: DtcTemplate[] = [
  {
    name: 'Carrier Day Strike',
    description: 'Standard carrier-based day strike package — CMDS aggressive, TACAN CVN',
    data: {
      CMDS: {
        AUTO_1: { chaffQty: 2, chaffInterval: 0.5, flareQty: 2, flareInterval: 0.5 },
        AUTO_2: { chaffQty: 4, chaffInterval: 1.0, flareQty: 4, flareInterval: 1.0 },
        MAN_1: { chaffQty: 1, chaffInterval: 0.2, flareQty: 1, flareInterval: 0.2 },
        MAN_2: { chaffQty: 6, chaffInterval: 0.5, flareQty: 0, flareInterval: 0 },
        MAN_3: { chaffQty: 0, chaffInterval: 0, flareQty: 6, flareInterval: 0.5 },
      } as Record<string, CmdsProgram>,
    },
  },
  {
    name: 'SAM Suppression',
    description: 'Heavy chaff programs for SEAD/DEAD missions',
    data: {
      CMDS: {
        AUTO_1: { chaffQty: 6, chaffInterval: 0.3, flareQty: 2, flareInterval: 0.5 },
        AUTO_2: { chaffQty: 8, chaffInterval: 0.5, flareQty: 4, flareInterval: 1.0 },
        MAN_1: { chaffQty: 10, chaffInterval: 0.2, flareQty: 0, flareInterval: 0 },
        MAN_2: { chaffQty: 1, chaffInterval: 0.2, flareQty: 1, flareInterval: 0.2 },
      } as Record<string, CmdsProgram>,
    },
  },
  {
    name: 'Air-to-Air Focus',
    description: 'CAP loadout with balanced countermeasures',
    data: {
      CMDS: {
        AUTO_1: { chaffQty: 2, chaffInterval: 0.5, flareQty: 2, flareInterval: 0.5 },
        AUTO_2: { chaffQty: 1, chaffInterval: 1.0, flareQty: 1, flareInterval: 1.0 },
        MAN_1: { chaffQty: 1, chaffInterval: 0.2, flareQty: 1, flareInterval: 0.2 },
      } as Record<string, CmdsProgram>,
    },
  },
  {
    name: 'CAS Low & Slow',
    description: 'Heavy flare programs for IR threat environment',
    data: {
      CMDS: {
        AUTO_1: { chaffQty: 1, chaffInterval: 1.0, flareQty: 4, flareInterval: 0.3 },
        AUTO_2: { chaffQty: 2, chaffInterval: 0.5, flareQty: 6, flareInterval: 0.5 },
        MAN_1: { chaffQty: 0, chaffInterval: 0, flareQty: 8, flareInterval: 0.2 },
        MAN_2: { chaffQty: 1, chaffInterval: 0.2, flareQty: 1, flareInterval: 0.2 },
      } as Record<string, CmdsProgram>,
    },
  },
];
