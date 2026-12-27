/**
 * Threat / target card — the print pack's map page.
 *
 * A north-up paper map of the flight's route with the enemy air defence
 * that reaches it and the targets, then a table per system and a table of
 * targets. Built from the mission alone; the plan, when there is one, adds
 * which targets matter and who has them.
 */

import type { ReactElement } from 'react';
import type { ThreatRing } from '../../types/mission';
import { lookupAirDefense } from '../../data/airDefense';
import { metersToNm } from '../../utils/conversions';
import { TileMap, createProjection } from '../TileMap';
import { clusterThreatSites } from '../threatSites';
import { bullseyeOf } from '../lean/leanData';
import { distToRouteNm, printName, titleLine } from './printData';
import { distNm, relevantThreats, type LL } from './packData';
import { threatTargetModel, type ThreatTargetProps } from './packLayout';
import { boundsAround, placeLabels, scaleNm, textW, type LabelWant } from './printMap';
import { PrintPage, PrintSection, PTable, type PCol, type PRow } from './PrintParts';
import { INK, PAPER, SANS } from './printStyles';

const MAP_W = 564;

function famOf(t: ThreatRing): string {
  return lookupAirDefense(t.type)?.nato ?? t.type;
}

function ThreatMap({ p, m }: { p: ThreatTargetProps; m: ReturnType<typeof threatTargetModel> }) {
  const { group, overview } = p;
  const H = m.mapH;
  // The area: the route and the targets, with the threats next to the route.
  const near = m.threats.filter((t) => m.route.length === 0 || relevantThreats([t], group.coalition, p.pack.hidden, m.route, 0).length > 0);
  const pts: LL[] = [...m.route, ...m.marks, ...(m.route.length ? near : m.threats).slice(0, 40)];
  const b = boundsAround(pts, 0.1, 30);
  if (!b) return null;
  const proj = createProjection(b.minLat, b.maxLat, b.minLon, b.maxLon, MAP_W, H, 12, true);
  const P = (lat: number, lon: number) => proj.project(lat, lon);
  const pxPerNm = proj.metersToPixels(1852);
  const inView = (x: number, y: number, r = 0) => x + r >= 0 && x - r <= MAP_W && y + r >= 0 && y - r <= H;

  const els: ReactElement[] = [];
  const labels: LabelWant[] = [];
  const legend = new Set<string>();

  // Threat rings and sites
  const sites = clusterThreatSites(m.threats, famOf, (t) => t.range || 0, 3);
  for (const [i, s] of sites.entries()) {
    const t = s.lead;
    const [x, y] = P(t.lat!, t.lon!);
    const r = proj.metersToPixels(t.range || 0);
    if (!inView(x, y, r)) continue;
    const ad = lookupAirDefense(t.type);
    const aaa = ad?.category === 'aaa';
    if (r > 2) els.push(<circle key={`r${i}`} cx={x} cy={y} r={r} fill="none" stroke={INK} strokeWidth={0.8} strokeDasharray="4 2.5" />);
    if (!inView(x, y)) continue;
    if (aaa) {
      els.push(<path key={`s${i}`} d={`M${x},${y - 4} L${x + 4},${y} L${x},${y + 4} L${x - 4},${y} Z`} fill={INK} />);
      legend.add('aaa');
    } else {
      els.push(<path key={`s${i}`} d={`M${x},${y - 5} L${x + 4.6},${y + 3.4} L${x - 4.6},${y + 3.4} Z`} fill={INK} />);
      legend.add('sam');
    }
    // Only sites whose reach is on the route get a name; the rest are
    // symbols, so the map stays readable on a busy mission.
    if (distToRouteNm(t as LL, m.route) <= metersToNm(t.range || 0)) {
      const name = famOf(t);
      labels.push({ key: `t${i}`, x, y, text: s.count > 1 ? `${name} x${s.count}` : name, size: 7, bold: true, priority: 40 + metersToNm(t.range || 0) / 10, gap: 5 });
    }
  }
  for (const [i, t] of m.ewr.entries()) {
    const [x, y] = P(t.lat, t.lon);
    if (!inView(x, y)) continue;
    // A SAM site's own search radar sits under its triangle: leave it out.
    if (m.threats.some((th) => distNm(th as LL, t) < 0.6)) continue;
    els.push(<rect key={`e${i}`} x={x - 2.8} y={y - 2.8} width={5.6} height={5.6} fill={PAPER} stroke={INK} strokeWidth={0.9} />);
    legend.add('ew');
  }

  // The flight's route
  const rp = m.route.map((w) => P(w.lat, w.lon));
  if (rp.length > 1) {
    els.push(<path key="route" d={`M${rp.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L')}`} fill="none" stroke={INK} strokeWidth={2} strokeLinejoin="round" />);
    legend.add('route');
  }
  const wps = (group.waypoints || []).filter((w) => w.lat != null && w.lon != null);
  wps.forEach((w, i) => {
    const [x, y] = rp[i];
    if (!inView(x, y)) return;
    els.push(<circle key={`w${i}`} cx={x} cy={y} r={3.2} fill={PAPER} stroke={INK} strokeWidth={1.3} />);
    const name = (w.waypoint_name || '').trim().toUpperCase();
    labels.push({ key: `w${i}`, x, y, text: name ? `${i} ${name}` : String(i), size: 7.2, bold: true, priority: 60 - i * 0.1, gap: 4 });
  });

  // Targets
  for (const t of m.marks) {
    const [x, y] = P(t.lat, t.lon);
    if (!inView(x, y)) continue;
    if (t.nostrike) {
      els.push(<g key={`m${t.key}`}><circle cx={x} cy={y} r={4.5} fill={PAPER} stroke={INK} strokeWidth={1.3} />
        <path d={`M${x - 3},${y - 3} L${x + 3},${y + 3} M${x + 3},${y - 3} L${x - 3},${y + 3}`} stroke={INK} strokeWidth={1.3} /></g>);
      legend.add('ns');
    } else {
      els.push(<rect key={`m${t.key}`} x={x - 3.6} y={y - 3.6} width={7.2} height={7.2} fill={INK} />);
      legend.add('tgt');
    }
    labels.push({ key: `m${t.key}`, x, y, text: t.label, size: 7.6, bold: true, priority: 80, gap: 5 });
  }

  // Bullseye
  const be = bullseyeOf(overview, group.coalition);
  if (be) {
    const [x, y] = P(be.lat, be.lon);
    if (inView(x, y)) {
      els.push(<g key="be"><circle cx={x} cy={y} r={5} fill="none" stroke={INK} strokeWidth={1.2} />
        <path d={`M${x - 8},${y} H${x + 8} M${x},${y - 8} V${y + 8}`} stroke={INK} strokeWidth={1} /></g>);
      labels.push({ key: 'be', x, y, text: 'BULLSEYE', size: 7.2, bold: true, priority: 50, gap: 8 });
    }
  }

  // Legend (top left) and scale (top right) block their corners for labels.
  const LEG: [string, string][] = [
    ['tgt', 'Target'], ['ns', 'No-strike'], ['sam', 'SAM, dashed ring = reach'], ['aaa', 'AAA'],
    ['ew', 'Early warning radar'], ['route', `${printName(group.groupName)} route`],
  ];
  const legRows = LEG.filter(([k]) => legend.has(k));
  const legW = Math.max(...legRows.map(([, t]) => textW(t, 7))) + 34;
  const legH = 8 + legRows.length * 11;
  const sb = scaleNm(pxPerNm);
  const sbPx = sb * pxPerNm;
  const blocked = [
    { x0: 0, y0: 0, x1: 8 + legW + 4, y1: 8 + legH + 4 },
    { x0: MAP_W - 16 - sbPx, y0: 0, x1: MAP_W, y1: 34 },
  ];
  const placed = placeLabels(labels, MAP_W, H, blocked);

  return (
    <div style={{ position: 'relative', width: MAP_W, height: H, border: `1.4px solid ${INK}`, boxSizing: 'border-box', overflow: 'hidden', background: '#f0f0ec', flexShrink: 0, marginTop: 4 }}>
      <TileMap width={MAP_W} height={H} minLat={b.minLat} maxLat={b.maxLat} minLon={b.minLon} maxLon={b.maxLon}
        layer="light" mono hideCredit maxZoom={12} exact>
        <svg width={MAP_W} height={H} style={{ position: 'absolute', left: 0, top: 0, fontFamily: SANS }}>
          {els}
          {placed.map((l) => (
            <text key={l.key} x={l.x} y={l.y} fontSize={l.size} fontWeight={l.bold ? 'bold' : 'normal'} textAnchor={l.anchor}
              fill={INK} stroke={PAPER} strokeWidth={2.4} paintOrder="stroke" strokeLinejoin="round">{l.text}</text>
          ))}
          {legRows.length > 0 && (
            <g>
              <rect x={8} y={8} width={legW} height={legH} fill={PAPER} stroke={INK} strokeWidth={1} />
              {legRows.map(([k, t], i) => {
                const yy = 18 + i * 11;
                const sym = k === 'tgt' ? <rect x={12.4} y={yy - 3.4} width={6.8} height={6.8} fill={INK} />
                  : k === 'ns' ? <g><circle cx={16} cy={yy} r={4} fill={PAPER} stroke={INK} strokeWidth={1.1} /><path d={`M13.4,${yy - 2.6} L18.6,${yy + 2.6} M18.6,${yy - 2.6} L13.4,${yy + 2.6}`} stroke={INK} strokeWidth={1.1} /></g>
                  : k === 'sam' ? <path d={`M16,${yy - 4.4} L20,${yy + 3} L12,${yy + 3} Z`} fill={INK} />
                  : k === 'aaa' ? <path d={`M16,${yy - 4} L20,${yy} L16,${yy + 4} L12,${yy} Z`} fill={INK} />
                  : k === 'ew' ? <rect x={13.2} y={yy - 2.8} width={5.6} height={5.6} fill={PAPER} stroke={INK} strokeWidth={0.9} />
                  : <path d={`M9,${yy} H23`} stroke={INK} strokeWidth={2} />;
                return <g key={k}>{sym}<text x={28} y={yy + 2.6} fontSize={7}>{t}</text></g>;
              })}
            </g>
          )}
          <path d={`M${MAP_W - 12 - sbPx},14 H${MAP_W - 12} M${MAP_W - 12 - sbPx},10 V18 M${MAP_W - 12},10 V18`} stroke={INK} strokeWidth={1.3} />
          <text x={MAP_W - 12 - sbPx / 2} y={28} fontSize={7.4} fontWeight="bold" textAnchor="middle"
            fill={INK} stroke={PAPER} strokeWidth={2.4} paintOrder="stroke">{`${sb} NM`}</text>
        </svg>
      </TileMap>
    </div>
  );
}

export function ThreatTargetCard(p: ThreatTargetProps) {
  const { group, allGroups, airbases, overview, page = 1, pages = 1 } = p;
  const m = threatTargetModel(p);
  const threatCols: PCol[] = [
    { head: 'SYS', width: 170, bold: true },
    { head: 'NM', width: 40, mono: true, align: 'center' },
    { head: 'RWR', width: 40, mono: true, align: 'center' },
    { head: 'NOTES' },
  ];
  const threatTable: PRow[] = m.rows.map((r) => ({ key: r.key, cells: [r.sys, r.nm || '—', r.rwr, r.notes] }));
  const targetCols: PCol[] = [
    { head: 'TARGET', width: 128, bold: true },
    { head: 'WHERE', width: 210, mono: true },
    { head: 'KILL', width: 84 },
    { head: 'ASSIGNED', bold: true },
  ];
  const targetTable: PRow[] = m.targetRows.map((r) => ({
    key: r.key, highlight: r.nostrike,
    cells: [r.name, r.where, r.nostrike ? <b>NO-STRIKE</b> : r.kill, r.who],
  }));
  return (
    <PrintPage title={targetTable.length > 0 ? 'THREAT / TARGET CARD' : 'THREAT CARD'} line={titleLine(group, overview, airbases, allGroups)} page={page} pages={pages} scope="NORTH UP">
      <ThreatMap p={p} m={m} />
      {threatTable.length > 0 && (
        <>
          <PrintSection title="THREAT DATA" note="(enemy air defence that reaches the route; ranges from the mission)" />
          <PTable cols={threatCols} rows={threatTable} />
        </>
      )}
      {targetTable.length > 0 && (
        <>
          <PrintSection title="TARGETS" note={m.moreTargets > 0 ? `(${m.moreTargets} more on the target cards)` : '(points on the target cards)'} />
          <PTable cols={targetCols} rows={targetTable} />
        </>
      )}
    </PrintPage>
  );
}
