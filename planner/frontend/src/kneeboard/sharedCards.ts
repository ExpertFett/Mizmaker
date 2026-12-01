/**
 * Mission-wide ("shared") kneeboard cards in the preview (v1.19.176).
 *
 * The preview deck holds a flight's own pages followed by the cards every
 * flight gets. Two things were missing: a way to jump straight to the
 * mission-wide ones, and any word on why a ticked card is not in the deck
 * (in the Lean set a card with nothing to show is left out, not printed
 * empty). The rules here mirror the gates in KneeboardTab's CardCarousel and
 * ExportPanel; keep them in step.
 */

/** Card-type prefix of every mission-wide card's deck key (`threatCard-0`, `recon-12`...). */
export const SHARED_CARD_TYPES: ReadonlySet<string> = new Set([
  'supportAssets', 'radioLadder', 'bullseyeRef', 'threatCard', 'weatherBrief', 'recon',
  'sopComms', 'transponder', 'dmpiCard', 'targetImagery', 'notesCard', 'weaponsRef', 'popupAttack',
]);

/** Is this deck entry a mission-wide card (as opposed to one flight's own page)? */
export function isSharedCardKey(key: string): boolean {
  return SHARED_CARD_TYPES.has(key.split('-')[0]);
}

/** The tick boxes this module reads (a subset of the store's KneeboardCards). */
export type TickedSharedCards = {
  readonly [K in 'threatCard' | 'sopComms' | 'transponder' | 'dmpiCard' | 'targetImagery'
    | 'notesCard' | 'weaponsRef' | 'popupAttack']?: boolean;
};

export interface SharedCardFacts {
  /** Lean set: empty cards are left out. Classic prints most of them empty. */
  lean: boolean;
  /** Which card types are ticked. */
  cards: TickedSharedCards;
  /** The mission has enemy air defence with a position. */
  hasEnemyThreats: boolean;
  /** An SOP is active. */
  hasSop: boolean;
  /** The active SOP has transponder assignments. */
  sopHasTransponder: boolean;
  dmpiCount: number;
  /** DMPIs with a name and a position (what Target Imagery can draw). */
  dmpiPlaced: number;
  notesFilled: boolean;
  weaponCount: number;
  popupCount: number;
}

export interface MissingCard {
  key: string;
  label: string;
  /** Why it is not in the deck, and where to fix that. */
  reason: string;
}

/** Ticked mission-wide cards that produce no page right now, each with the reason. */
export function missingSharedCards(f: SharedCardFacts): MissingCard[] {
  const out: MissingCard[] = [];
  const on = (k: keyof TickedSharedCards) => f.cards[k] === true;
  if (on('threatCard') && f.lean && !f.hasEnemyThreats) {
    out.push({ key: 'threatCard', label: 'Threats', reason: 'the mission has no enemy air defence to show' });
  }
  if (on('sopComms') && !f.hasSop) {
    out.push({ key: 'sopComms', label: 'SOP Comms', reason: 'no SOP is active (SOP tab)' });
  }
  if (on('transponder') && !f.sopHasTransponder) {
    out.push({
      key: 'transponder', label: 'Transponder / IFF',
      reason: f.hasSop ? 'the active SOP has no transponder plan' : 'no SOP is active (SOP tab)',
    });
  }
  if (on('dmpiCard') && f.lean && f.dmpiCount === 0) {
    out.push({ key: 'dmpiCard', label: 'DMPI List', reason: 'no DMPIs yet (DMPI tab)' });
  }
  if (on('targetImagery') && f.dmpiPlaced === 0) {
    out.push({
      key: 'targetImagery', label: 'Target Imagery',
      reason: f.dmpiCount === 0 ? 'no DMPIs yet (DMPI tab)' : 'no DMPI has both a name and a position',
    });
  }
  if (on('notesCard') && f.lean && !f.notesFilled) {
    out.push({ key: 'notesCard', label: 'Mission Notes', reason: 'no notes typed yet (Mission Notes, lower on this tab)' });
  }
  if (on('weaponsRef') && f.weaponCount === 0) {
    out.push({ key: 'weaponsRef', label: 'Weapon Reference', reason: 'no stores picked (Weapon Reference, lower on this tab)' });
  }
  if (on('popupAttack') && f.popupCount === 0) {
    out.push({ key: 'popupAttack', label: 'Popup Attack Profiles', reason: 'no profiles defined (Popup Attack, lower on this tab)' });
  }
  return out;
}
