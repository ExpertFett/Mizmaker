import { describe, expect, it } from 'vitest';
import { isSharedCardKey, missingSharedCards, type SharedCardFacts } from './sharedCards';

const ALL_ON = {
  threatCard: true, sopComms: true, transponder: true, dmpiCard: true, targetImagery: true,
  notesCard: true, weaponsRef: true, popupAttack: true,
};
const full: SharedCardFacts = {
  lean: true, cards: ALL_ON, hasEnemyThreats: true, hasSop: true, sopHasTransponder: true,
  dmpiCount: 2, dmpiPlaced: 2, notesFilled: true, weaponCount: 1, popupCount: 1,
};
const keys = (f: SharedCardFacts) => missingSharedCards(f).map((m) => m.key);

describe('isSharedCardKey', () => {
  it('tells mission-wide deck entries from a flight\'s own pages', () => {
    for (const k of ['threatCard-0', 'sopComms-1', 'transponder', 'dmpiCard', 'targetImagery-7-detail', 'notesCard',
      'weaponsRef-0', 'popupAttack-2', 'recon-14', 'supportAssets-0', 'radioLadder', 'bullseyeRef', 'weatherBrief']) {
      expect(isSharedCardKey(k), k).toBe(true);
    }
    for (const k of ['leanFlight', 'leanFlight-comms', 'leanRoute-0', 'leanDiverts', 'flight', 'camelot', 'stripMap-0',
      'radioPresets', 'weaponsAuto-GBU12', 'fuelLadder']) {
      expect(isSharedCardKey(k), k).toBe(false);
    }
  });
});

describe('missingSharedCards', () => {
  it('reports nothing when every ticked card has something to show', () => {
    expect(missingSharedCards(full)).toEqual([]);
  });

  it('reports nothing for cards that are not ticked', () => {
    expect(missingSharedCards({ ...full, cards: {}, hasEnemyThreats: false, hasSop: false, sopHasTransponder: false,
      dmpiCount: 0, dmpiPlaced: 0, notesFilled: false, weaponCount: 0, popupCount: 0 })).toEqual([]);
  });

  it('names every ticked card with nothing to show, in the Lean set', () => {
    const empty: SharedCardFacts = { ...full, hasEnemyThreats: false, hasSop: false, sopHasTransponder: false,
      dmpiCount: 0, dmpiPlaced: 0, notesFilled: false, weaponCount: 0, popupCount: 0 };
    expect(keys(empty)).toEqual(['threatCard', 'sopComms', 'transponder', 'dmpiCard', 'targetImagery', 'notesCard',
      'weaponsRef', 'popupAttack']);
    for (const m of missingSharedCards(empty)) expect(m.reason.length).toBeGreaterThan(8);
  });

  it('Classic prints Threats, DMPI List and Mission Notes even when empty, so they are not missing', () => {
    const empty: SharedCardFacts = { ...full, lean: false, hasEnemyThreats: false, dmpiCount: 0, dmpiPlaced: 0, notesFilled: false };
    expect(keys(empty)).toEqual(['targetImagery']);
  });

  it('says which thing is missing for the SOP-driven cards', () => {
    const noSop = missingSharedCards({ ...full, hasSop: false, sopHasTransponder: false });
    expect(noSop.find((m) => m.key === 'sopComms')?.reason).toContain('no SOP is active');
    expect(noSop.find((m) => m.key === 'transponder')?.reason).toContain('no SOP is active');
    const noPlan = missingSharedCards({ ...full, sopHasTransponder: false });
    expect(noPlan.map((m) => m.key)).toEqual(['transponder']);
    expect(noPlan[0].reason).toContain('no transponder plan');
  });

  it('Target Imagery needs a DMPI with a name and a position', () => {
    expect(missingSharedCards({ ...full, dmpiPlaced: 0 }).find((m) => m.key === 'targetImagery')?.reason)
      .toContain('name and a position');
    expect(missingSharedCards({ ...full, dmpiCount: 0, dmpiPlaced: 0 }).find((m) => m.key === 'targetImagery')?.reason)
      .toContain('no DMPIs yet');
  });
});
