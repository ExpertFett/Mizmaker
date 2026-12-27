/**
 * Real unit sizes for the to-scale target print (v1.19.186).
 *
 * The rule that matters: a unit is sized only when its size is known. A
 * guessed size drawn "to scale" would be a false statement on the card.
 */

import { describe, it, expect } from 'vitest';
import { unitFootprint } from './unitFootprints';

describe('unitFootprint', () => {
  it('sizes named vehicles from their real dimensions', () => {
    expect(unitFootprint('S-300PS 5P85C ln', 'vehicle')).toMatchObject({ shape: 'tel', lengthM: 13.1, count: 4 });
    expect(unitFootprint('S-300PS 40B6M tr', 'vehicle')).toMatchObject({ shape: 'radar', lengthM: 13 });
    expect(unitFootprint('Kub 2P25 ln', 'vehicle')).toMatchObject({ shape: 'rail', count: 3 });
    expect(unitFootprint('S_75M_Volhov', 'vehicle')).toMatchObject({ shape: 'rail', lengthM: 11, count: 1 });
    expect(unitFootprint('M-1 Abrams', 'vehicle')).toMatchObject({ shape: 'tank', lengthM: 7.9 });
    expect(unitFootprint('UAZ-469', 'vehicle')).toMatchObject({ shape: 'truck', lengthM: 4.2 });
  });

  it('gives an unnamed vehicle the usual size for its kind', () => {
    expect(unitFootprint('T-72B', 'vehicle')).toMatchObject({ shape: 'tank', lengthM: 7, widthM: 3.6 });
    expect(unitFootprint('BMP-2', 'vehicle')).toMatchObject({ shape: 'ifv' });
    expect(unitFootprint('ZSU-23-4 Shilka', 'vehicle')).toMatchObject({ shape: 'aaa' });
    expect(unitFootprint('Some new lorry', 'vehicle')).toMatchObject({ shape: 'truck', lengthM: 7.4 });
  });

  it('does not size a soldier: a person is under a pixel', () => {
    expect(unitFootprint('Infantry AK', 'vehicle')).toBeNull();
    expect(unitFootprint('Soldier M4', 'vehicle')).toBeNull();
  });

  it('sizes aircraft by length and wingspan, and picks the outline family', () => {
    expect(unitFootprint('FA-18C_hornet', 'plane')).toMatchObject({ shape: 'jet', lengthM: 17.1, widthM: 12.3 });
    expect(unitFootprint('F-14B', 'plane')).toMatchObject({ shape: 'jet', widthM: 19.5 });
    expect(unitFootprint('IL-76MD', 'plane')).toMatchObject({ shape: 'heavy', widthM: 50.5 });
    expect(unitFootprint('C-130', 'plane')).toMatchObject({ shape: 'prop', widthM: 40.4 });
    expect(unitFootprint('Mi-8MT', 'helicopter')).toMatchObject({ shape: 'helo', widthM: 21.3 });
    expect(unitFootprint('CH-47D', 'helicopter')).toMatchObject({ shape: 'tandem' });
  });

  it('sizes ships, carriers and submarines', () => {
    expect(unitFootprint('CVN_71', 'ship')).toMatchObject({ shape: 'carrier', lengthM: 333 });
    expect(unitFootprint('Stennis', 'ship')).toMatchObject({ shape: 'carrier', lengthM: 333 });
    expect(unitFootprint('PERRY', 'ship')).toMatchObject({ shape: 'ship', lengthM: 138 });
    expect(unitFootprint('IMPROVED_KILO', 'ship')).toMatchObject({ shape: 'sub' });
  });

  it('leaves an aircraft or ship it does not know unsized', () => {
    expect(unitFootprint('Some_Future_Jet', 'plane')).toBeNull();
    expect(unitFootprint('speedboat', 'ship')).toBeNull();
    expect(unitFootprint('Mystery copter', 'helicopter')).toBeNull();
  });

  describe('static objects', () => {
    it('sizes a parked aircraft, a moored ship and a parked vehicle', () => {
      expect(unitFootprint('Su-27', 'static')).toMatchObject({ shape: 'jet', lengthM: 21.9 });
      expect(unitFootprint('Mi-24V', 'static')).toMatchObject({ shape: 'helo' });
      expect(unitFootprint('REZKY', 'static')).toMatchObject({ shape: 'ship' });
      expect(unitFootprint('T-55', 'static')).toMatchObject({ shape: 'tank', lengthM: 6.2 });
      expect(unitFootprint('Ural-375', 'static')).toMatchObject({ shape: 'truck' });
    });

    it('never turns a building into a vehicle', () => {
      // "Subsidiary structure" holds " str", the keyword for a tracking radar.
      for (const type of ['Subsidiary structure 1', '.Command Center', 'Hangar A', 'Tank 2',
                          'Oil derrick', 'FARP', 'Container_20ft', 'Comms tower M', 'Shelter']) {
        expect(unitFootprint(type, 'static'), type).toBeNull();
      }
    });
  });
});
