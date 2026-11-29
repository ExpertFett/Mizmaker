import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import JSZip from 'jszip';
import type { MissionGroup, Waypoint } from '../types/mission';
import { parseAcmi, parseAcmiFile, type AcmiTrack } from './acmi';
import { compareFlight, comparePlan } from './planVsActual';

// ── ACMI parsing ───────────────────────────────────────────────────────

const ACMI = [
  '\uFEFFFileType=text/acmi/tacview',
  'FileVersion=2.2',
  '0,ReferenceTime=2006-05-10T03:00:00Z',
  '0,ReferenceLongitude=43',
  '0,ReferenceLatitude=33',
  '0,Comments=Line one\\',
  'Second line\\, with a comma',
  '#0',
  'a01,T=0|0|3000|||90,Type=Air+FixedWing,Name=F-16C_50,Pilot=Viper 1-1,Group=Viper 1,Coalition=Enemies',
  'a02,T=0.01|0|3000,Type=Air+FixedWing,Name=F-16C_50,Pilot=Viper 1-2,Group=Viper 1,Coalition=Enemies',
  'b01,T=1|1|0,Type=Ground+SAM,Name=Kub,Group=SA-6,Coalition=Allies',
  '#5',
  'a01,T=0.05||',
  '#10',
  'a01,T=0.1|0.01|3100',
  '#20',
  'a01,T=0.2|',
  '0,Event=Destroyed|a02|b01',
  '#30',
  '-a01',
].join('\r\n');

describe('acmi', () => {
  it('reads tracks with reference offsets, partial updates and hex ids', () => {
    const r = parseAcmi(ACMI);
    expect(r.referenceTime).toBe('2006-05-10T03:00:00Z');
    const lead = r.tracks.find((t) => t.id === 'a01')!;
    expect(lead.group).toBe('Viper 1');
    // #0 kept, #5 skipped (< 10 s), #10 and #20 kept, removal at #30 kept.
    expect(lead.points.map((p) => p.t)).toEqual([0, 10, 20, 30]);
    expect(lead.points[0]).toEqual({ t: 0, lon: 43, lat: 33, altM: 3000 });
    expect(lead.points[2].lon).toBeCloseTo(43.2);
    expect(lead.points[2].lat).toBeCloseTo(33.01);   // lat kept from #10
    expect(lead.points[2].altM).toBe(3100);           // alt kept from #10
    expect(r.tracks.find((t) => t.id === 'a02')!.destroyed).toBe(true);
    expect(r.tracks.some((t) => t.id === 'b01')).toBe(false);   // not an aircraft
  });

  it('joins continued comment lines instead of creating junk objects', () => {
    const r = parseAcmi(ACMI);
    expect(r.summary.aircraft).toBe(2);
    expect(r.summary.participants.map((p) => p.pilot)).toEqual(['Viper 1-1', 'Viper 1-2']);
  });

  it('streams text and zip files to the same result', async () => {
    const plain = parseAcmi(ACMI);
    const txt = await parseAcmiFile(new File([ACMI], 'x.txt.acmi'));
    expect(txt.tracks).toEqual(plain.tracks);
    const zip = new JSZip();
    zip.file('x.txt.acmi', ACMI);
    const zipped = await parseAcmiFile(new File([await zip.generateAsync({ type: 'arraybuffer' })], 'x.zip.acmi'));
    expect(zipped.tracks).toEqual(plain.tracks);
    expect(zipped.summary).toEqual(plain.summary);
    expect(zipped.truncated).toBeUndefined();
  });

  it('recovers an unfinalised zip (no central directory) up to the cut', async () => {
    // A long recording so the deflate stream spans many blocks.
    const lines = ['FileType=text/acmi/tacview', '0,ReferenceLongitude=43', '0,ReferenceLatitude=33'];
    for (let t = 0; t <= 3000; t += 1) {
      lines.push(`#${t}`, `a01,T=${(t / 3000).toFixed(5)}|0|3000,Type=Air+FixedWing,Group=Viper 1,Pilot=p${t % 97}`);
    }
    const zip = new JSZip();
    zip.file('x.txt.acmi', lines.join(String.fromCharCode(10)), { compression: 'DEFLATE' });
    const full = new Uint8Array(await zip.generateAsync({ type: 'arraybuffer' }));
    const cut = full.slice(0, Math.floor(full.length * 0.6));    // drops the end + directory
    await expect(JSZip.loadAsync(cut)).rejects.toThrow();
    const r = await parseAcmiFile(new File([cut], 'cut.zip.acmi'));
    expect(r.truncated).toBe(true);
    const pts = r.tracks[0].points;
    expect(pts.length).toBeGreaterThan(20);
    expect(pts[pts.length - 1].t).toBeLessThan(3000);
  });
});

// ── plan vs actual ─────────────────────────────────────────────────────

function wp(n: number, lat: number, lon: number, eta: number): Waypoint {
  return {
    waypoint_number: n, waypoint_name: `WP${n}`, waypoint_type: 'Turning Point', waypoint_action: '',
    x: 0, y: 0, lat, lon, altitude_m: 6000, altitude_type: 'BARO', speed_ms: 200,
    eta_seconds: eta, eta_locked: false, speed_locked: false, cumulative_eta: eta,
  };
}

const plan: MissionGroup = {
  groupId: 1, groupName: 'Viper 1', coalition: 'blue', country: 'USA', category: 'plane',
  task: 'CAS', frequency: 0, modulation: 0, units: [],
  waypoints: [wp(0, 33, 43, 0), wp(1, 33, 44, 600), wp(2, 34, 44, 1200)],
};

/** A recorded flight along the plan, `lateS` behind, sampled every 10 s. */
function flown(lateS: number, skipLast = false, group = 'Viper 1'): AcmiTrack {
  const points = [];
  for (let t = 0; t <= 1500; t += 10) {
    const m = t - lateS;
    let lat: number, lon: number;
    if (m <= 0) { lat = 33; lon = 43; }
    else if (m <= 600) { lat = 33; lon = 43 + m / 600; }
    else if (m <= 1200) { lat = skipLast ? 33 : 33 + (m - 600) / 600; lon = 44 + (skipLast ? (m - 600) / 600 : 0); }
    else { lat = skipLast ? 33 : 34; lon = skipLast ? 45 : 44; }
    points.push({ t, lat, lon, altM: 6000 });
  }
  return { id: 'a', group, pilot: `${group}-1`, destroyed: false, points };
}

describe('plan vs actual', () => {
  it('reports timing per waypoint', () => {
    const r = compareFlight(plan, [flown(120)])!;
    expect(r.aircraft).toBe(1);
    expect(r.hit).toBe(3);
    expect(Math.round(r.waypoints[1].deltaS!)).toBe(120);
    expect(Math.round(r.waypoints[2].deltaS!)).toBe(120);
    expect(r.waypoints[1].missNm).toBeLessThan(0.1);
    expect(Math.round(r.worstDeltaS!)).toBe(120);
  });

  it('applies the recording offset', () => {
    const r = compareFlight(plan, [flown(120)], { offsetS: -120 })!;
    expect(Math.abs(r.waypoints[1].deltaS!)).toBeLessThan(1);
  });

  it('reports a missed waypoint with how close the flight came', () => {
    const r = compareFlight(plan, [flown(0, true)])!;
    expect(r.hit).toBe(2);
    const last = r.waypoints[2];
    expect(last.actualT).toBeNull();
    expect(last.missNm).toBeGreaterThan(40);
  });

  it('lists planned flights missing from the recording last', () => {
    const other = { ...plan, groupId: 2, groupName: 'Hawg 1' };
    const rs = comparePlan([other, plan], [flown(0)]);
    expect(rs.map((r) => [r.groupName, r.aircraft])).toEqual([['Viper 1', 1], ['Hawg 1', 0]]);
  });
});

// ── real recording (local only) ────────────────────────────────────────

const REAL = 'C:/Users/Fett/Documents/Tacview/Tacview-20261115-181230-DCS-Host-SandCastle_M2_Ensnarement_v1.5_AISIM.txt.acmi';

const REAL_ZIP = REAL.replace('.txt.acmi', '.zip.acmi');

describe.skipIf(!existsSync(REAL_ZIP))('real unfinalised zip', () => {
  it('reads the same aircraft as the text recording', async () => {
    const z = await parseAcmiFile(new File([readFileSync(REAL_ZIP)], 'real.zip.acmi'));
    expect(z.tracks.length).toBeGreaterThan(5);
    if (existsSync(REAL)) {
      const t = await parseAcmiFile(new File([readFileSync(REAL)], 'real.txt.acmi'));
      const ids = (r: typeof t) => new Set(r.tracks.map((x) => x.id));
      // The zip may stop a little earlier than the text copy, never later.
      for (const id of ids(z)) expect(ids(t).has(id)).toBe(true);
      expect(z.summary.durationMin).toBeLessThanOrEqual(t.summary.durationMin + 0.01);
    }
  }, 60000);
});

describe.skipIf(!existsSync(REAL))('real recording', () => {
  it('parses a 6 MB DCS recording into aircraft tracks', async () => {
    const r = await parseAcmiFile(new File([readFileSync(REAL)], 'real.txt.acmi'));
    expect(r.tracks.length).toBeGreaterThan(5);
    const withGroup = r.tracks.filter((t) => t.group);
    expect(withGroup.length).toBe(r.tracks.length);
    for (const t of r.tracks) {
      for (const p of t.points) {
        expect(p.lat).toBeGreaterThan(28);   // Syria map incl. Sinai: ~29..38 N, 30..43 E
        expect(p.lat).toBeLessThan(40);
        expect(p.lon).toBeGreaterThan(28);
        expect(p.lon).toBeLessThan(46);
      }
    }
  }, 60000);
});
