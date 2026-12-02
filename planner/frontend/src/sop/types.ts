/**
 * Squadron SOP (Standard Operating Procedures) data model.
 *
 * An SOP captures a squadron's preferred callsigns, frequencies, TACAN
 * channels, and laser code schemes. When an SOP is active, the planner's
 * auto-assign buttons (callsigns, comms deconflict, TACAN, laser codes)
 * pull their defaults from the SOP instead of generic DCS/856 defaults.
 */

export type Modulation = 'AM' | 'FM';
export type TacanBand = 'X' | 'Y';

/** A flight callsign the squadron prefers to use (e.g. "Bengal", "Uzi"). */
export interface SopFlightCallsign {
  /** Display name (e.g. "Bengal"). Matched against DCS's callsign enum. */
  callsign: string;
  /** Optional — lower value = higher priority. */
  priority?: number;
  /** Optional default radio freq for this flight (MHz). */
  defaultFreq?: number;
  /** Optional default modulation. Defaults to AM. */
  defaultMod?: Modulation;
}

/** A tanker entry — callsign + TACAN + freq. */
export interface SopTanker {
  callsign: string;
  frequency?: number;
  modulation?: Modulation;
  tacanChannel?: number;
  tacanBand?: TacanBand;
  tacanCallsign?: string;
  notes?: string;
}

/* ──────────────────────────────────────────────────────────────────────
 * Tanker speed table (v1.19.177).  A group's sheet of "the speed to give
 * a tanker at each altitude": one column per kind of customer (the
 * vCSG-3 sheet has Fast Boom, Basket and Slow Boom), one row per altitude.
 * Speeds are knots as the Mission Editor shows them. A column may be
 * sparse (a few altitudes only). SOP Check holds the mission's tankers to
 * it: see sop/tankerSpeeds.ts.
 * ────────────────────────────────────────────────────────────────────── */
export type TankerSpeedMethod = 'boom' | 'basket';

export interface SopTankerSpeedColumn {
  id: string;
  /** As on the sheet: "Fast Boom", "Basket". */
  name: string;
  /** Which tankers the column is for. A boom tanker is held to the boom
   *  columns (any one of them), a basket tanker to the basket columns. */
  method: TankerSpeedMethod;
  /** Knots by altitude in feet. */
  speeds: Record<number, number>;
}

export interface SopTankerSpeeds {
  columns: SopTankerSpeedColumn[];
  /** DCS tanker types the table is not for (e.g. "KC130", which cannot
   *  reach the jet-tanker speeds up high). */
  exemptTypes?: string[];
}

/** An AWACS/JTAC/other support asset. */
export interface SopSupportAsset {
  callsign: string;
  role?: string;        // "AWACS", "JTAC", "Commander"
  frequency?: number;
  modulation?: Modulation;
  tacanChannel?: number;
  tacanBand?: TacanBand;
  notes?: string;
}

/** A named comm frequency: ATC, Strike Primary, Mission Common, etc. */
export interface SopCommEntry {
  role: string;         // "Strike Primary", "CAP", "Departure", ...
  frequency: number;    // MHz
  modulation?: Modulation;
  notes?: string;
}

/** A named TACAN channel outside tankers/AWACS (home plate, STPT, etc.). */
export interface SopTacanEntry {
  role: string;         // "Home Plate", "Ship", ...
  channel: number;
  band: TacanBand;
  callsign?: string;
  notes?: string;
}

/* ──────────────────────────────────────────────────────────────────────
 * Transponder / IFF (v1.19.82) — reference only.
 *
 * DCS does NOT store per-unit transponder codes in the .miz (not parsed,
 * not writable — pilots set Mode 1/2/3 in-cockpit), so this can't be an
 * "enforcement" model like the comm plan or laser codes. It's exactly
 * what a squadron Transponder SOP card is in real life: a per-flight
 * squawk plan the pilot dials in. We carry it on the SOP and render a
 * kneeboard reference card from it.
 *
 * Modes: Mode 1 = 2-octal mission code; Mode 2 = 4-octal (often per-tail)
 * unit code; Mode 3/A = 4-octal ATC squawk. Stored as strings so leading
 * zeros and octal digits survive verbatim from the card.
 * ────────────────────────────────────────────────────────────────────── */
export interface SopTransponderAssignment {
  /** Flight callsign this row applies to, e.g. "Bengal" (or "ALL"). */
  flight: string;
  mode1?: string;       // 2-octal mission code, e.g. "51"
  mode2?: string;       // 4-octal unit code, e.g. "5100"
  mode3?: string;       // 4-octal squawk, e.g. "4301"
  notes?: string;
}

export interface SopTransponder {
  /** Mission-wide Mode 1 when the SOP sets one uniformly. */
  mode1?: string;
  /** Whether Mode 4 (crypto) is expected on — display only. */
  mode4?: boolean;
  /** Per-flight squawk assignments. */
  assignments: SopTransponderAssignment[];
  notes?: string;
}

/* ──────────────────────────────────────────────────────────────────────
 * Comm Plan (v1.19.77) — the wing's radio architecture, modelled from
 * real squadron radio-preset kneeboards (VF-103 Tomcat + VMFA-224
 * Hornet cards, 2026-06-10).
 *
 * Two layers:
 *   1. NET CATALOG — wing-wide named nets. "Texaco 1 = 332.100 AM" is
 *      true in every cockpit. AI-variant services (e.g. "AI Tower CVN"
 *      at +.050 from the human "Tower CVN") are separate first-class
 *      nets, because DCS AI ATC and human SRS controllers must not
 *      share a freq. MIDS voice nets carry a channel instead of a
 *      frequency (Hornet intra-flight rides MIDS A/B, not a radio).
 *   2. BUTTON MAPS — per airframe × per radio: preset button → net.
 *      Buttons 1-10 are typically the wing-standard core; tails flex
 *      per airframe. Counts vary (Tomcat Rear carries 24, Front 20)
 *      and placement is band-driven — a 142 MHz JTAC net can only sit
 *      on a radio that tunes VHF.
 * ────────────────────────────────────────────────────────────────────── */

export type CommNetKind = 'radio' | 'midsA' | 'midsB';

export interface CommNet {
  /** Stable id — button maps reference nets by id so a freq change
   *  propagates everywhere without rewriting maps. */
  id: string;
  /** Short display name, exactly as it appears on the kneeboard card
   *  ("Texaco 1", "AI Tower CVN", "Marshal CVN", "Vic Common"). */
  name: string;
  kind: CommNetKind;
  /** MHz — radio nets only. */
  frequency?: number;
  modulation?: Modulation;
  /** MIDS voice channel (1-126) — midsA/midsB nets only. */
  midsChannel?: number;
  notes?: string;
}

export interface RadioButtonMap {
  /** DCS aircraft type this map belongs to (e.g. "FA-18C_hornet",
   *  "F-14B"). One SOP can carry maps for several airframes. */
  aircraft: string;
  /** 1-based radio index matching the .miz Radio[n] table. */
  radio: number;
  /** Display label for the radio ("Radio 1", "Rear", "COMM 2").
   *  Cosmetic — the kneeboard card prints it as the column header. */
  radioLabel?: string;
  /** Preset button number → net id. Sparse: missing buttons are
   *  simply unprogrammed. */
  buttons: Record<number, string>;
}

export interface CommPlan {
  nets: CommNet[];
  maps: RadioButtonMap[];
}

export function makeEmptyCommPlan(): CommPlan {
  return { nets: [], maps: [] };
}

export interface SOP {
  /** Internal uuid. */
  id: string;
  /** Display name, e.g. "VMFA-224(AW) Bengals SOP". */
  name: string;
  /** Squadron / org designator. */
  squadron?: string;
  /** Free-form notes. */
  notes?: string;
  /** Unix ms when last saved. */
  updatedAt: number;

  /** Preferred flight callsigns in priority order. */
  flights: SopFlightCallsign[];

  tankers?: SopTanker[];
  /** Speed to give a tanker at each altitude. Optional. */
  tankerSpeeds?: SopTankerSpeeds;
  supportAssets?: SopSupportAsset[];

  /** Named comm frequencies (used as deconflict pool base).
   *  NOTE (v1.19.77): superseded by `commPlan` for squadrons that
   *  define one — kept for backward compatibility with existing SOPs
   *  and as the lightweight option for groups without a full plan. */
  comms: SopCommEntry[];

  /** Wing comm plan: net catalog + per-airframe/per-radio preset
   *  button maps. Optional — older SOPs won't have it. When present
   *  AND the SOP is active, preset ladders, DTC COMM pages, and the
   *  radio kneeboard card all derive from this. */
  commPlan?: CommPlan;

  /** Named TACAN entries. */
  tacans: SopTacanEntry[];

  /** Starting laser code for auto-assign (e.g. 1611). */
  laserCodeBase?: number;

  /** Transponder / IFF squawk plan (reference only — DCS doesn't store
   *  per-unit codes in the .miz). Renders a kneeboard card. */
  transponder?: SopTransponder;

  /** Optional raw image / file attachment (base64) — for reference only.
   *  Deprecated: prefer `attachments` for multiple items. */
  attachment?: SopAttachment;

  /** Multiple attachments — e.g. the kneeboard PNGs extracted from an OZP.
   *  Each may be tagged by airframe (`aircraft`) or category so the UI can
   *  group them. Leave `aircraft` blank for SOP-wide references. */
  attachments?: SopAttachment[];
}

export interface SopAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
  /** Aircraft folder this came from (e.g. "FA-18C_hornet"). Empty = SOP-wide. */
  aircraft?: string;
  /** Short human category (e.g. "Common Comms", "Tanker SOP"). */
  category?: string;
}

export function makeEmptySop(name = 'New SOP'): SOP {
  return {
    id: makeId(),
    name,
    updatedAt: Date.now(),
    flights: [],
    comms: [],
    tacans: [],
  };
}

export function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return (crypto as Crypto & { randomUUID: () => string }).randomUUID();
  }
  return `sop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
