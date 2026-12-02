/**
 * Threats page: what the realistic ("positions withheld") map draws.
 *
 * The geometry is tested in threatZones.test.ts. These check that the card
 * hands it the right things: the player's bullseye, the variation model, and
 * that the fidelities which show systems are left as they were.
 */

import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThreatCard } from './ThreatCard';
import type { MissionOverviewData, ThreatRing } from '../types/mission';
import type { MagModel } from '../utils/magvar';

/** The dipole terms of IGRF for 2015: enough of a field to have a variation. */
const DIPOLE: MagModel = { year: 2015, nmax: 1, g: [-29442, -1501], h: [0, 4797] };

const sam = (name: string, type: string, lat: number, lon: number, range: number): ThreatRing =>
  ({ name, type, x: 0, y: 0, lat, lon, range, coalition: 'red' });

const THREATS: ThreatRing[] = [
  sam('SA-5', 'S-200_Launcher', 33.54, 36.69, 232000),
  sam('SA-2 north', 'SNR_75V', 35.12, 36.27, 44400),
  sam('SA-2 south', 'SNR_75V', 32.64, 36.18, 44400),
];

const overview = (bullseye?: MissionOverviewData['bullseye']): MissionOverviewData => ({
  theater: 'Syria', sortie: '', date: '2006-05-10', start_time: 21600,
  description: '', descriptionBlueTask: '', descriptionRedTask: '',
  bullseye,
} as MissionOverviewData);

const BE = { blue: { x: 0, y: 0, lat: 35, lon: 36.4 }, red: { x: 0, y: 0, lat: 20, lon: 60 } };

const render = (props: Partial<Parameters<typeof ThreatCard>[0]> = {}) => renderToString(
  <ThreatCard threats={THREATS} playerCoalition="blue" fidelity="realistic" lean
    overview={overview(BE)} {...props} />);

describe('ThreatCard, realistic fidelity', () => {
  it('draws a bullseye grid from the player coalition bullseye', () => {
    const html = render();
    expect(html).toContain('Bullseye grid');
    expect(html).toMatch(/rings <!-- -->\d+<!-- --> NM/);
    // Bearing labels round the edge.
    expect(html).toContain('>090</text>');
    expect(html).toContain('>270</text>');
  });

  it('says the grid is true when it has no variation model', () => {
    const html = render();
    expect(html).toMatch(/bearings(?:<!-- -->|\s)*true</);
    expect(html).not.toContain('magnetic');
  });

  it('says the grid is magnetic, and by how much, when it has one', () => {
    const html = render({ magModel: DIPOLE });
    expect(html).toMatch(/magnetic \(var \d+\.\d°[EW]\)/);
  });

  it('draws a scale bar and no grid when the mission has no bullseye', () => {
    const html = render({ overview: overview(undefined) });
    expect(html).not.toContain('Bullseye grid');
    expect(html).toMatch(/>\d+<!-- --> NM<\/text>/);
  });

  it('draws no grid from a bullseye that is nowhere near the zones', () => {
    // The red bullseye in BE is thousands of miles off; play red against blue SAMs.
    const blueSams = THREATS.map((t) => ({ ...t, coalition: 'blue' }));
    const html = render({ threats: blueSams, playerCoalition: 'red' });
    expect(html).not.toContain('Bullseye grid');
  });

  it('names no system and prints no position', () => {
    const html = render({ magModel: DIPOLE });
    expect(html).not.toContain('SA-5');
    expect(html).not.toContain('SA-2');
    expect(html).not.toContain('THREAT INVENTORY');
    expect(html).toContain('EXPECTED RESISTANCE');
  });

  it('draws one tinted area and one outline per class', () => {
    const html = render();
    // Strategic and medium are present: two masks, two masked outlines.
    expect(html.match(/<mask /g)).toHaveLength(2);
    expect(html.match(/mask="url\(#/g)).toHaveLength(2);
  });

  it('draws no map when the map is switched off', () => {
    const html = render({ mapVisible: false });
    expect(html).not.toContain('Bullseye grid');
    expect(html).not.toContain('<mask ');
    expect(html).toContain('EXPECTED RESISTANCE');
  });

  it('draws the same map in the classic set', () => {
    const html = render({ lean: false });
    expect(html).toContain('Bullseye grid');
    expect(html).toContain('THREAT CARD');
  });
});

describe('ThreatCard, full and operational fidelity', () => {
  it('still draws rings and the inventory, with no bullseye grid', () => {
    for (const fidelity of ['full', 'operational'] as const) {
      const html = render({ fidelity, magModel: DIPOLE });
      expect(html).toContain('THREAT INVENTORY');
      expect(html).toContain('stroke-dasharray="4 2"');
      expect(html).not.toContain('Bullseye grid');
      expect(html).not.toContain('<mask ');
    }
  });

  it('full fidelity still names the systems', () => {
    expect(render({ fidelity: 'full' })).toContain('SA-5');
  });
});
