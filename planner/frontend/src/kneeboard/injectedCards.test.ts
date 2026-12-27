/** Target Imagery pages reach the .miz, not just the preview and the zip (v1.19.186). */

import { describe, it, expect } from 'vitest';
import type { ReactElement } from 'react';
import { forEachInjectedCard, SHARED_FOLDER, type InjectedCardsEnv } from './injectedCards';
import type { Dmpi } from '../store/dmpiStore';

const dmpi = (name: string, over: Partial<Dmpi> = {}): Dmpi => ({
  id: name || 'blank', name, lat: 35, lon: 36.4, elevation: 0, description: '',
  weaponDelivery: '', notes: '', ...over,
});

async function pages(dmpis: Dmpi[], targetImagery = true) {
  const env = {
    groups: [], clientUnits: [], airbases: [], overview: null, threats: [], drawings: [],
    magModel: null, activeSop: null, dmpis,
    kneeboardSettings: { cards: { targetImagery }, coordFormat: 'mgrs' },
  } as unknown as InjectedCardsEnv;
  const out: { folder: string; name: string; props: { index: number; total: number; detail?: boolean } }[] = [];
  await forEachInjectedCard(env, (folder, name, el: ReactElement) => {
    out.push({ folder, name, props: el.props as { index: number; total: number; detail?: boolean } });
  }, true);
  return out;
}

describe('forEachInjectedCard: target imagery', () => {
  it('adds a page per placed DMPI to the folder every aircraft gets, and the detail page when asked', async () => {
    const out = await pages([dmpi('SA-6 site', { detailZoom: true }), dmpi('Bridge')]);
    expect(out.map((p) => [p.folder, p.name])).toEqual([
      [SHARED_FOLDER, 'Target_1_SA-6_site.png'],
      [SHARED_FOLDER, 'Target_1_SA-6_site_Detail.png'],
      [SHARED_FOLDER, 'Target_2_Bridge.png'],
    ]);
    expect(out.map((p) => !!p.props.detail)).toEqual([false, true, false]);
    expect(out[2].props).toMatchObject({ index: 2, total: 2 });
  });

  it('skips a DMPI with no name or no position, and does nothing when the card is off', async () => {
    expect(await pages([dmpi(''), dmpi('Nowhere', { lat: 0, lon: 0 })])).toEqual([]);
    expect(await pages([dmpi('Bridge')], false)).toEqual([]);
  });

  it('never lets a name make a folder, and keeps ten targets in order', async () => {
    const out = await pages([dmpi('Ammo / fuel dump'), ...Array.from({ length: 9 }, (_, i) => dmpi(`T${i}`))]);
    expect(out[0].name).toBe('Target_01_Ammo_fuel_dump.png');
    expect(out.map((p) => p.name)).toEqual([...out.map((p) => p.name)].sort());
  });
});
