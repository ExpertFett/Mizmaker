/**
 * Real sizes of DCS units, for the to-scale target print.
 *
 * The detail target card draws the mission's units onto the satellite picture
 * at their true size, so a tank is a tank-sized shape beside a real building.
 * That needs each unit's footprint in metres. Sizes are the published ones
 * for the real vehicle, aircraft or ship, rounded; they place a shape a few
 * pixels long, so a few percent either way does not show.
 *
 * A unit this table cannot size returns null and keeps its plain mark: a
 * shape drawn "to scale" at a guessed size would be a false statement. Ground
 * vehicles are the exception. Their sizes sit close together, so an unknown
 * one takes the usual size for its kind (tank, truck and so on).
 */

import { groundKind, type GlyphKind } from './unitKinds';

/** Which top-down outline to draw. */
export type PhotoShape =
  | 'tank' | 'ifv' | 'truck' | 'spg' | 'mlrs' | 'tel' | 'rail' | 'radar' | 'aaa'
  | 'jet' | 'heavy' | 'prop' | 'helo' | 'tandem' | 'ship' | 'carrier' | 'sub';

export interface Footprint {
  shape: PhotoShape;
  /** Front to back, metres. For a helicopter: the fuselage, rotor not counted. */
  lengthM: number;
  /** Side to side, metres: hull width, wingspan, rotor diameter or beam. */
  widthM: number;
  /** The height that throws the shadow, metres. */
  heightM: number;
  /** Missiles on a rail launcher, or canisters on a box launcher. */
  count?: number;
}

type Row = [RegExp, number, number, number?];

/* ---- Aircraft: length x wingspan ---- */

const JETS: Row[] = [
  [/^F-14/i, 19.1, 19.5], [/^F-15/i, 19.4, 13.1], [/^F-16/i, 15.0, 10.0],
  [/^F-?A-18|hornet/i, 17.1, 12.3], [/^A-10/i, 16.3, 17.5], [/^AV-?8B/i, 14.1, 9.2],
  [/^F-4E/i, 19.2, 11.7], [/^F-5E/i, 14.4, 8.1], [/^F-86/i, 11.4, 11.3],
  [/^F-117/i, 20.1, 13.2], [/^A-4E/i, 12.2, 8.4],
  [/^MiG-15/i, 10.1, 10.1], [/^MiG-19/i, 12.5, 9.0], [/^MiG-21/i, 14.7, 7.2],
  [/^MiG-23/i, 16.7, 14.0], [/^MiG-25/i, 23.8, 14.0], [/^MiG-27/i, 17.1, 13.9],
  [/^MiG-29/i, 17.3, 11.4], [/^MiG-31/i, 22.7, 13.5],
  [/^Su-17/i, 19.0, 13.7], [/^Su-24/i, 22.5, 17.6], [/^Su-25/i, 15.5, 14.4],
  [/^Su-27|^Su-30|^J-11/i, 21.9, 14.7], [/^Su-33/i, 21.2, 14.7], [/^Su-34/i, 23.3, 14.7],
  [/^M-2000|^Mirage 2000/i, 14.4, 9.1], [/^Mirage-F1/i, 15.3, 8.4],
  [/^JF-17/i, 14.9, 9.5], [/^AJS37/i, 16.4, 10.6], [/^Tornado/i, 16.7, 13.9],
  [/^L-39/i, 12.1, 9.5], [/^C-101/i, 12.5, 10.6], [/^MB-339/i, 11.0, 10.9],
];

/** Swept-wing bombers, tankers and transports. */
const HEAVIES: Row[] = [
  [/^B-52/i, 48.5, 56.4], [/^B-1B/i, 44.5, 41.8], [/^Tu-22M/i, 42.5, 34.3],
  [/^Tu-95/i, 49.1, 50.0], [/^Tu-142/i, 53.1, 50.0], [/^Tu-160/i, 54.1, 55.7],
  [/^H-6/i, 34.8, 33.0], [/^IL-7[68]|^A-50|^KJ-2000/i, 46.6, 50.5],
  [/^C-17/i, 53.0, 51.8], [/^KC-?135/i, 41.5, 39.9], [/^E-3/i, 46.6, 44.4],
  [/^S-3B/i, 16.3, 20.9], [/^Yak-40/i, 20.4, 25.0],
];

/** Straight-wing aircraft: prop transports, warbirds, drones. */
const PROPS: Row[] = [
  [/^C-130|^KC-?130|^Hercules/i, 29.8, 40.4], [/^An-26/i, 23.8, 29.2], [/^An-30/i, 24.3, 29.2],
  [/^E-2/i, 17.6, 24.6], [/^C-47/i, 19.4, 29.0], [/^B-17/i, 22.7, 31.6],
  [/^A-20/i, 14.6, 18.7], [/^Ju-88/i, 14.4, 20.0], [/^Mosquito/i, 12.5, 16.5],
  [/^T?F-51|^P-51/i, 9.8, 11.3], [/^P-47/i, 11.0, 12.4], [/^Spitfire/i, 9.5, 11.2],
  [/^Bf-109/i, 9.0, 9.9], [/^FW-190/i, 9.0, 10.5], [/^I-16/i, 6.1, 9.0],
  [/^Yak-52/i, 7.7, 9.3], [/^MQ-9/i, 11.0, 20.1], [/^RQ-1|^MQ-1/i, 8.2, 14.8],
  [/^WingLoong/i, 9.1, 14.0],
];

/* ---- Helicopters: fuselage length x rotor diameter ---- */

const HELOS: Row[] = [
  [/^Mi-8|^Mi-17/i, 18.4, 21.3], [/^Mi-24/i, 17.5, 17.3], [/^Mi-26/i, 33.7, 32.0],
  [/^Mi-28/i, 17.0, 17.2], [/^Ka-5[02]/i, 14.0, 14.5], [/^Ka-27/i, 11.3, 15.9],
  [/^UH-1/i, 12.8, 14.6], [/^[USM]H-60/i, 15.3, 16.4], [/^AH-64/i, 14.7, 14.6],
  [/^AH-1/i, 13.6, 14.6], [/^CH-53/i, 22.3, 24.1], [/^OH-?58/i, 10.4, 10.7],
  [/^SA342/i, 9.5, 10.5], [/^SH-3/i, 16.7, 18.9],
];
const TANDEMS: Row[] = [[/^CH-47/i, 15.5, 18.3]];

/* ---- Ships: length x beam (flight deck width for a carrier) ---- */

const CARRIERS: Row[] = [
  [/^CVN_7\d|^Stennis/i, 333, 77], [/^Forrestal/i, 325, 76],
  [/^KUZNECOW|^CV_1143_5/i, 305, 72], [/^LHA_Tarawa/i, 250, 36],
  [/^hms_invincible/i, 209, 36], [/^ara_vdm/i, 212, 37],
];
const SUBS: Row[] = [
  [/KILO/i, 74, 10], [/^SOM$/i, 91, 9], [/^Type_093/i, 107, 11],
  [/^santafe/i, 95, 8.3], [/^Uboat_VIIC/i, 67, 6.2],
];
const SHIPS: Row[] = [
  [/^TICONDEROG/i, 173, 17], [/Arleigh_Burke/i, 155, 20], [/^PERRY/i, 138, 14],
  [/^MOSCOW/i, 186, 21], [/^PIOTR/i, 252, 28.5], [/^NEUSTRASH/i, 130, 15.6],
  [/^REZKY/i, 123, 14], [/^ALBATROS/i, 71, 10], [/^MOLNIYA/i, 56, 10.5],
  [/^Type_052[BC]/i, 154, 17], [/^Type_054A/i, 134, 16], [/^Type_071/i, 210, 28],
  [/^ELNYA/i, 106, 15.4], [/^Seawise_Giant/i, 458, 69], [/^La_Combattante/i, 47, 7.1],
  [/^CastleClass/i, 81, 11.5], [/^BDK-775/i, 112.5, 15], [/^leander/i, 113, 12.5],
  [/^USS_Samuel_Chase/i, 149, 21], [/^LST_Mk2/i, 100, 15.2], [/^Higgins_boat/i, 11, 3.3],
  [/^Schnellboot/i, 35, 5.1],
];

/* ---- Ground vehicles ---- */

interface Ground { shape: PhotoShape; l: number; w: number; h: number; count?: number }

/** The usual size for each kind, when the type is not one of the named ones. */
const GROUND_DEFAULT: Partial<Record<GlyphKind, Ground>> = {
  tank: { shape: 'tank', l: 7.0, w: 3.6, h: 2.3 },
  ifv: { shape: 'ifv', l: 6.7, w: 2.9, h: 2.3 },
  artillery: { shape: 'spg', l: 7.3, w: 3.1, h: 2.8 },
  sam: { shape: 'rail', l: 7.0, w: 3.0, h: 3.0, count: 3 },
  radar: { shape: 'radar', l: 8.0, w: 2.6, h: 3.8 },
  aaa: { shape: 'aaa', l: 6.5, w: 3.0, h: 2.6 },
  truck: { shape: 'truck', l: 7.4, w: 2.5, h: 2.9 },
};

/** Named vehicles whose size or outline differs from the usual one for their
 *  kind. First match wins, so the narrower pattern goes first. */
const GROUND_NAMED: [RegExp, Ground][] = [
  // Box launchers on a heavy truck
  [/s-300.*\bln\b|5p85/i, { shape: 'tel', l: 13.1, w: 3.1, h: 3.8, count: 4 }],
  [/54k6/i, { shape: 'truck', l: 11.5, w: 3.0, h: 3.5 }],                  // command post
  [/s-300|40b6|64h6|5h63|30h6/i, { shape: 'radar', l: 13.0, w: 3.1, h: 4.5 }],
  [/patriot.*\bln\b/i, { shape: 'tel', l: 10.4, w: 2.9, h: 3.5, count: 4 }],
  [/patriot str/i, { shape: 'radar', l: 10.0, w: 2.9, h: 3.6 }],
  [/patriot|hawk pcp|nasams_command/i, { shape: 'truck', l: 9.0, w: 2.5, h: 3.2 }],
  [/\bosa\b|sa-8/i, { shape: 'tel', l: 9.1, w: 2.8, h: 4.2, count: 2 }],
  [/\btor\b|sa-15/i, { shape: 'tel', l: 7.5, w: 3.3, h: 5.1, count: 2 }],
  [/nasams.*ln/i, { shape: 'tel', l: 4.5, w: 2.5, h: 2.5, count: 2 }],
  [/roland/i, { shape: 'tel', l: 6.9, w: 3.2, h: 2.9, count: 2 }],
  [/rapier.*launcher/i, { shape: 'rail', l: 4.1, w: 1.8, h: 2.0, count: 4 }],
  [/rapier/i, { shape: 'radar', l: 3.0, w: 1.8, h: 2.5 }],
  [/buk cc|9s470/i, { shape: 'ifv', l: 9.3, w: 3.25, h: 3.0 }],            // command vehicle
  [/avenger/i, { shape: 'tel', l: 5.0, w: 2.2, h: 2.6, count: 2 }],
  [/hq-7.*ln/i, { shape: 'tel', l: 6.5, w: 2.5, h: 3.2, count: 2 }],
  // Missiles on an open launcher
  [/s_75m|s-75|sa-2.*ln/i, { shape: 'rail', l: 11.0, w: 3.0, h: 3.0, count: 1 }],
  [/s-200.*launcher|s-200.*ln/i, { shape: 'rail', l: 11.0, w: 3.5, h: 3.5, count: 1 }],
  [/5p73|s-125.*ln/i, { shape: 'rail', l: 6.5, w: 3.0, h: 2.8, count: 4 }],
  [/kub 2p25|sa-6.*ln/i, { shape: 'rail', l: 6.8, w: 3.1, h: 3.2, count: 3 }],
  [/buk.*\bln\b|9a310/i, { shape: 'rail', l: 9.3, w: 3.25, h: 3.8, count: 4 }],
  [/hawk ln/i, { shape: 'rail', l: 5.0, w: 2.5, h: 2.2, count: 3 }],
  [/chaparral/i, { shape: 'rail', l: 6.1, w: 2.7, h: 2.7, count: 4 }],
  [/strela-10|sa-13/i, { shape: 'ifv', l: 6.6, w: 2.85, h: 2.3 }],
  [/strela-1|sa-9/i, { shape: 'ifv', l: 5.8, w: 2.4, h: 2.3 }],
  [/linebacker/i, { shape: 'ifv', l: 6.55, w: 3.6, h: 3.0 }],
  // Radars
  [/kub 1s91|buk sr|9s18/i, { shape: 'radar', l: 7.5, w: 3.2, h: 4.5 }],
  [/snr_75|snr s-125|p-19|dog ear|hawk (sr|tr|cwar)/i, { shape: 'radar', l: 6.5, w: 2.8, h: 4.0 }],
  [/rpc_5n62/i, { shape: 'radar', l: 8.0, w: 3.5, h: 5.0 }],
  // Rocket artillery on a truck
  [/smerch/i, { shape: 'mlrs', l: 12.1, w: 3.05, h: 3.2 }],
  [/uragan/i, { shape: 'mlrs', l: 9.6, w: 2.8, h: 3.2 }],
  [/grad|mlrs|m270/i, { shape: 'mlrs', l: 7.3, w: 2.6, h: 3.0 }],
  // Anti-aircraft guns
  [/gepard/i, { shape: 'aaa', l: 7.7, w: 3.3, h: 3.3 }],
  [/vulcan/i, { shape: 'aaa', l: 4.9, w: 2.7, h: 2.7 }],
  [/zu-23.*(ural|gaz)|ural.*zu-23/i, { shape: 'truck', l: 7.4, w: 2.5, h: 2.9 }],
  [/zu-23/i, { shape: 'aaa', l: 4.6, w: 1.9, h: 1.6 }],
  // Tanks and armour
  [/m-?1a|abrams/i, { shape: 'tank', l: 7.9, w: 3.7, h: 2.4 }],
  [/leopard-?2|leo.?2/i, { shape: 'tank', l: 7.7, w: 3.7, h: 2.5 }],
  [/challenger/i, { shape: 'tank', l: 8.3, w: 3.5, h: 2.5 }],
  [/t-?55/i, { shape: 'tank', l: 6.2, w: 3.3, h: 2.3 }],
  [/btr/i, { shape: 'ifv', l: 7.6, w: 2.9, h: 2.4 }],
  [/brdm/i, { shape: 'ifv', l: 5.75, w: 2.35, h: 2.3 }],
  [/m-?113/i, { shape: 'ifv', l: 4.9, w: 2.7, h: 2.2 }],
  [/aav/i, { shape: 'ifv', l: 7.9, w: 3.3, h: 3.3 }],
  // Light and heavy soft-skins
  [/uaz|land_?rover|vaz/i, { shape: 'truck', l: 4.2, w: 1.8, h: 2.0 }],
  [/hummer|hmmwv|m1043|m1045|tigr/i, { shape: 'truck', l: 4.8, w: 2.2, h: 1.9 }],
  [/gaz-66/i, { shape: 'truck', l: 5.7, w: 2.3, h: 2.5 }],
  [/hemtt|maz-/i, { shape: 'truck', l: 10.5, w: 2.6, h: 3.0 }],
];

const find = (rows: Row[], type: string) => rows.find(([re]) => re.test(type));

const fromRow = (shape: PhotoShape, row: Row, height: number): Footprint =>
  ({ shape, lengthM: row[1], widthM: row[2], heightM: row[3] ?? height });

function aircraft(type: string): Footprint | null {
  let r = find(JETS, type);
  if (r) return fromRow('jet', r, 2.2);
  r = find(HEAVIES, type);
  if (r) return fromRow('heavy', r, 4.5);
  r = find(PROPS, type);
  if (r) return fromRow('prop', r, r[1] > 18 ? 4.0 : 2.0);
  return null;
}

function helicopter(type: string): Footprint | null {
  let r = find(HELOS, type);
  if (r) return fromRow('helo', r, 3.0);
  r = find(TANDEMS, type);
  if (r) return fromRow('tandem', r, 3.5);
  return null;
}

function ship(type: string): Footprint | null {
  let r = find(CARRIERS, type);
  if (r) return fromRow('carrier', r, 20);
  r = find(SUBS, type);
  if (r) return fromRow('sub', r, 3);
  r = find(SHIPS, type);
  if (r) return fromRow('ship', r, 10);
  return null;
}

/** Soft-skin vehicles a mission maker parks as static objects. */
const STATIC_TRUCK = /ural|kamaz|kraz|zil-|gaz-|atz-|atmz|truck/i;

/**
 * A ground vehicle's footprint.
 *
 * `asStatic`: the type belongs to a static object, which is as likely a
 * building as a vehicle. The loose keywords that sort vehicles into kinds
 * ("str" for a tracking radar also sits in "Subsidiary structure") would
 * draw a truck where a shed stands, so a static is sized only from a named
 * vehicle, an armour or gun model number, or a plain truck name.
 */
function ground(type: string, asStatic: boolean): Footprint | null {
  const named = GROUND_NAMED.find(([re]) => re.test(type))?.[1];
  const kind = groundKind(type);
  if (kind === 'infantry') return null;            // a person is under a pixel
  let g: Ground | undefined = named;
  if (!g && asStatic) {
    if (kind === 'tank' || kind === 'ifv' || kind === 'aaa') g = GROUND_DEFAULT[kind];
    else if (STATIC_TRUCK.test(type)) g = GROUND_DEFAULT.truck;
  } else if (!g) {
    g = GROUND_DEFAULT[kind ?? 'truck'];
  }
  return g ? { shape: g.shape, lengthM: g.l, widthM: g.w, heightM: g.h, count: g.count } : null;
}

/**
 * The real footprint of a unit, or null when its size is not known.
 *
 * `category` is the mission group's: plane, helicopter, ship, vehicle or
 * static. A static object can be any of those (a parked Su-27, a moored
 * frigate) or a building, so its type is tried against every table and a
 * type nothing recognises stays unsized.
 */
export function unitFootprint(type: string, category: string): Footprint | null {
  const t = type || '';
  if (category === 'plane') return aircraft(t);
  if (category === 'helicopter') return helicopter(t);
  if (category === 'ship') return ship(t);
  if (category === 'static') return aircraft(t) ?? helicopter(t) ?? ship(t) ?? ground(t, true);
  return ground(t, false);
}
