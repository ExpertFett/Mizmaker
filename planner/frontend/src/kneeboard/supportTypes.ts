/**
 * Short names for support airframes, and who can refuel from whom.
 *
 * DCS type ids are long enough to overflow a table column ("KC135MPRS"), so
 * the cards print what a briefer says instead.
 */

// "KC-135M" keeps the MPRS distinction — the M is the drogue variant, which
// is the half a Hornet driver actually needs.
const TYPE_SHORT: [RegExp, string][] = [
  [/^KC[-_]?135.*MPRS/i, 'KC-135M'],
  [/^KC[-_]?135/i, 'KC-135'],
  [/^KC[-_]?130/i, 'KC-130'],
  [/^KC[-_]?10/i, 'KC-10'],
  [/^S[-_]?3B?/i, 'S-3B'],
  [/^E[-_]?2/i, 'E-2C'],
  [/^E[-_]?3/i, 'E-3A'],
  [/^A[-_]?50/i, 'A-50'],
  [/^IL[-_]?78/i, 'IL-78'],
  [/^C[-_]?130/i, 'C-130'],
];

export function shortTypeOf(acType: string): string {
  for (const [re, label] of TYPE_SHORT) if (re.test(acType)) return label;
  return acType.replace(/[_-]/g, ' ').split(' ').slice(0, 2).join(' ');
}

export type TankerKind = 'boom' | 'drogue' | 'both';
export type ReceiverKind = 'boom' | 'probe';

/** How a tanker passes fuel. Unknown types return null. */
export function tankerKind(acType: string): TankerKind | null {
  if (/^KC[-_]?135.*MPRS/i.test(acType)) return 'drogue';
  if (/^KC[-_]?135/i.test(acType)) return 'boom';
  if (/^KC[-_]?10/i.test(acType)) return 'both';
  if (/^KC[-_]?130|^S[-_]?3B|^IL[-_]?78|^A6E|^KA[-_]?6/i.test(acType)) return 'drogue';
  return null;
}

/** How a receiver takes fuel. Unknown types (and anything that cannot
 *  refuel in the air) return null. */
export function receiverKind(acType: string): ReceiverKind | null {
  if (/^(A-10|F-16|F-15|F-4E|B-1|B-52|F-22)/i.test(acType)) return 'boom';
  if (/^(FA-18|F\/A-18|F-14|AV8B|AV-8B|M-2000|Mirage|JF-17|Su-33|Tornado|A-4E|EA-6|S-3B)/i.test(acType)) return 'probe';
  return null;
}

/**
 * Airframes that cannot take fuel in the air at all: every helicopter, the
 * transports, the trainers and warbirds, and the jets that have no probe or
 * receptacle in DCS. For these a tanker's frequency is not information.
 *
 * Deliberately a list of what is known. A type that is on neither this list
 * nor receiverKind's is "don't know", and keeps its tanker rows.
 */
const NO_AAR = /^(UH-1|UH-60|Mi-8|Mi-24|Ka-50|AH-64|OH-?58|CH-47|SA342|C-130|Yak-52|TF-51|P-51|P-47|Spitfire|Bf-109|FW-190|I-16|Mosquito|Christen|F-86|F-5E|MiG-15|MiG-19|MiG-21|MiG-29|Su-25|Su-27|J-11|L-39|C-101|MB-339|AJS37)/i;

export function cannotRefuel(acType: string, category?: string): boolean {
  return category === 'helicopter' || NO_AAR.test(acType);
}

/**
 * Airframes with no use for a laser code: they can neither designate nor
 * drop anything that follows a spot. The crew table leaves the LASER column
 * off for these instead of briefing a code to a Huey. Anything not listed
 * keeps its code, since a clean jet may still be asked to buddy-lase.
 */
const NO_LASER = /^(UH-1|UH-60|Mi-8|Mi-24|CH-47|C-130|Yak-52|TF-51|P-51|P-47|Spitfire|Bf-109|FW-190|I-16|Mosquito|Christen|F-86|F-15C|MiG-15|MiG-19|MiG-21|MiG-29|Su-27|Su-33|J-11|L-39|C-101|MB-339|AJS37)/i;

export function usesLaserCode(acType: string): boolean {
  return !NO_LASER.test(acType);
}

/**
 * Can this receiver take fuel from this tanker?
 *
 * Returns null when either type is unknown — the caller should treat that as
 * "don't know" and leave the tanker undimmed, not as "no".
 */
export function tankerUsable(receiverType: string, tankerType: string): boolean | null {
  const rx = receiverKind(receiverType);
  const tk = tankerKind(tankerType);
  if (!rx || !tk) return null;
  if (tk === 'both') return true;
  return rx === 'boom' ? tk === 'boom' : tk === 'drogue';
}
