/**
 * Checklists for the print pack, one set per airframe.
 *
 * Written once from the airframe's own manual and checked against it, never
 * made up on the fly: a checklist is the one card a pilot follows without
 * thinking. An airframe with no set here gets no checklist card.
 *
 * F/A-18C: the DCS F/A-18C Early Access Guide (cold start pp 93-98, airfield
 * taxi and takeoff pp 99-100, carrier pp 104-107, checklist page p 80) and
 * the Supercarrier manual for the departure (pp 58-60).
 */

export type ClItem =
  | { item: string; value: string }
  | { note: string }
  | { sub: string };

export interface ClBox {
  title: string;
  items: ClItem[];
  /** Number of the box's first step: steps run on across boxes. */
  start?: number;
}

export interface ClTrim {
  title: string;
  heads: string[];
  rowLabel: string;
  cells: string[];
}

export interface Checklist {
  airframe: string;
  /** What the right-hand tag says: "START TO CAT". */
  scope: string;
  left: ClBox[];
  right: ClBox[];
  /** Placed after the right column's first box. */
  trim?: ClTrim;
  source: string;
}

const HORNET_START: ClBox = {
  title: 'ENGINE START',
  items: [
    { item: 'BATTERY switch', value: 'ON' },
    { note: 'L and R GEN on. FIRE TEST A, wait, then B.' },
    { item: 'APU switch', value: 'ON, READY lt' },
    { item: 'ENG CRANK switch', value: 'R' },
    { item: 'R throttle (25% rpm)', value: 'IDLE' },
    { item: 'BLEED AIR knob (R above 60%)', value: 'NORM > NORM' },
    { item: 'Caution / warning lts', value: 'TEST' },
    { item: 'DDIs, MPCD, HUD', value: 'ON' },
    { sub: 'L DDI FCS, R DDI BIT' },
    { item: 'COMM 1 / COMM 2', value: 'SET' },
    { note: 'R engine before L crank: 63-70% rpm, TEMP 190-590, FF 420-900 PPH, NOZ 73-84%, OIL 45-110 psi.' },
    { item: 'ENG CRANK switch', value: 'L' },
    { item: 'L throttle (25% rpm)', value: 'IDLE' },
  ],
};

function hornetTaxi(deck: 'carrier' | 'field'): ClBox {
  return {
    title: 'BEFORE TAXI',
    start: 11,
    items: [
      { item: 'INS knob (L above 60%)', value: deck === 'carrier' ? 'CV' : 'GND' },
      { item: 'RADAR knob', value: 'OPR' },
      { item: 'OBOGS, FLOW', value: 'ON' },
      { item: 'FCS RESET button', value: 'PUSH' },
      { item: 'FLAP switch', value: 'AUTO' },
      { item: 'T/O TRIM button', value: 'PUSH' },
      { item: 'FCS BIT (hold Y switch + FCS OSB)', value: 'PERFORM' },
      { note: 'Cycle: probe, speedbrake, launch bar, hook, pitot heat. Flaps HALF.' },
      { item: 'Parking brake', value: 'RELEASE' },
      { item: 'BINGO (IFEI)', value: 'SET' },
      { item: 'Standby altimeter', value: 'SET' },
      { item: 'Radar altimeter', value: deck === 'carrier' ? '40 FT' : '200 FT' },
      { item: 'Standby ADI', value: 'UNCAGE' },
      { item: 'Attitude source', value: 'AUTO' },
      { sub: 'JHMCS: align now if you use it.' },
    ],
  };
}

const HORNET_CV_TAXI: ClBox = {
  title: 'CARRIER, BEFORE TAXI',
  items: [
    { item: 'Ejection seat', value: 'ARMED' },
    { item: 'NWS', value: 'ON' },
    { item: 'Warning lights', value: 'NONE' },
    { item: 'Hook', value: 'UP' },
    { item: 'Flaps', value: 'HALF' },
    { item: 'Trim', value: 'SET FOR WEIGHT' },
    { item: 'Wings', value: 'MATCH HANDLE' },
    { item: 'Oxygen', value: 'ON' },
    { item: 'Brake', value: 'OFF' },
    { item: 'Launch bar', value: 'UP' },
    { item: 'Anti-skid', value: 'OFF' },
    { item: 'Master arm', value: 'OFF' },
    { item: 'WYPT (MPCD)', value: 'CYCLE TO 1' },
    { item: 'Countermeasures', value: 'OFF' },
    { item: 'Radar altimeter', value: '40 FT' },
    { item: 'Canopy', value: 'CLOSED' },
    { item: 'Master ext light switch', value: 'AFT' },
  ],
};

const HORNET_CAT: ClBox = {
  title: 'CAT LAUNCH',
  items: [
    { item: 'Throttles MIL, controls wipeout', value: 'CHECK' },
    { item: 'Throttles', value: 'MAX AB' },
    { item: 'Hands', value: 'OFF THE STICK' },
    { item: 'Positive climb', value: 'GEAR UP, FLAPS AUTO' },
    { item: 'Clearing turn (cat 1-2 R, 3-4 L)', value: 'PARALLEL BRC' },
    { item: 'To 7 NM', value: '500 FT, 300 KT' },
    { item: 'R DDI', value: 'A/A RADAR' },
  ],
};

const HORNET_HOLD_SHORT: ClBox = {
  title: 'AIRFIELD, HOLD SHORT',
  items: [
    { item: 'L DDI / R DDI (taxi)', value: 'CHKLST / FCS' },
    { item: 'Ejection seat', value: 'ARMED' },
    { item: 'Canopy', value: 'CLOSED' },
    { item: 'L DDI', value: 'HUD' },
    { item: 'Takeoff trim (CHKLST page)', value: '12° NU' },
  ],
};

const HORNET_FIELD_TO: ClBox = {
  title: 'AIRFIELD TAKEOFF',
  items: [
    { item: 'Nosewheel', value: 'ON THE CENTERLINE' },
    { item: 'Throttles', value: 'MAX AB' },
    { item: 'Track', value: 'NWS, STRAIGHT' },
    { item: 'At rotation speed', value: '6-8° NOSE UP' },
    { item: 'Positive climb', value: 'GEAR UP, FLAPS AUTO' },
    { item: 'R DDI', value: 'A/A RADAR' },
  ],
};

const HORNET_TRIM: ClTrim = {
  title: 'CAT TRIM',
  heads: ['<44K', '45-48K', '49K+', 'FIELD'],
  rowLabel: 'STAB',
  cells: ['16°', '17°', '19° AB', '12°'],
};

/** The checklist set for an airframe, carrier or field start. */
export function checklistFor(type: string, deck: 'carrier' | 'field'): Checklist | null {
  if (/^FA-18C/i.test(type)) {
    return deck === 'carrier'
      ? {
          airframe: 'F/A-18C', scope: 'START TO CAT',
          left: [HORNET_START, hornetTaxi('carrier')],
          right: [HORNET_CV_TAXI, HORNET_CAT],
          trim: HORNET_TRIM,
          source: 'From the DCS F/A-18C Early Access Guide (cold start pp 93-98, carrier pp 104-107) and the Supercarrier manual (departure). Check in the jet before relying on it.',
        }
      : {
          airframe: 'F/A-18C', scope: 'START TO TAKEOFF',
          left: [HORNET_START, hornetTaxi('field')],
          right: [HORNET_HOLD_SHORT, HORNET_FIELD_TO],
          source: 'From the DCS F/A-18C Early Access Guide (cold start pp 93-98, airfield pp 99-100, checklist page p 80). Check in the jet before relying on it.',
        };
  }
  return null;
}
