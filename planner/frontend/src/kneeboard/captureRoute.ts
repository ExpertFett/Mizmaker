/**
 * Off-screen OpenLayers map renderer for kneeboard route snapshots.
 *
 * Creates a temporary map, draws the route with waypoint markers and labels,
 * renders to canvas, and returns a data URL. Cleans up after itself.
 */

import Map from 'ol/Map';
import View from 'ol/View';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import XYZ from 'ol/source/XYZ';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import LineString from 'ol/geom/LineString';
import { fromLonLat } from 'ol/proj';
import { boundingExtent } from 'ol/extent';
import { Style, Fill, Stroke, Circle as CircleStyle, Text } from 'ol/style';
import type { Airbase, MissionGroup, ThreatRing } from '../types/mission';
import { buildOverview, placeLabels, unionOutline, type Overview, type OverviewNode } from './overviewMap';

const ROUTE_COLOR = '#4a8fd4';
const WP_COLOR = '#ffa500';
const LABEL_COLOR = '#fff';

interface CaptureOptions {
  width?: number;
  height?: number;
  padding?: number;
}

export async function captureRouteImage(
  group: MissionGroup,
  options: CaptureOptions = {},
): Promise<string> {
  const { width = 560, height = 400, padding = 40 } = options;

  const wps = group.waypoints.filter((w) => w.lat != null && w.lon != null);
  if (wps.length === 0) throw new Error('No waypoints with coordinates');

  // Create container
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-9999px';
  container.style.top = '0';
  container.style.width = `${width}px`;
  container.style.height = `${height}px`;
  document.body.appendChild(container);

  // Route line
  const routeCoords = wps.map((w) => fromLonLat([w.lon!, w.lat!]));
  const routeFeature = new Feature(new LineString(routeCoords));
  routeFeature.setStyle(new Style({
    stroke: new Stroke({ color: ROUTE_COLOR, width: 3 }),
  }));

  // Waypoint dots + labels
  const wpFeatures = wps.map((w) => {
    const f = new Feature(new Point(fromLonLat([w.lon!, w.lat!])));
    f.setStyle(new Style({
      image: new CircleStyle({
        radius: 6,
        fill: new Fill({ color: w.waypoint_number === 0 ? '#3fb950' : WP_COLOR }),
        stroke: new Stroke({ color: '#000', width: 1 }),
      }),
      text: new Text({
        text: `${w.waypoint_number}${w.waypoint_name ? ' ' + w.waypoint_name : ''}`,
        font: 'bold 13px Arial',
        fill: new Fill({ color: LABEL_COLOR }),
        stroke: new Stroke({ color: '#000', width: 3 }),
        offsetY: -16,
        textAlign: 'center',
      }),
    }));
    return f;
  });

  // Leg distance labels on route midpoints
  const legLabels: Feature[] = [];
  for (let i = 1; i < wps.length; i++) {
    const prev = wps[i - 1];
    const curr = wps[i];
    if (!prev.lat || !prev.lon || !curr.lat || !curr.lon) continue;
    const midLat = (prev.lat + curr.lat) / 2;
    const midLon = (prev.lon + curr.lon) / 2;
    const dist = curr.leg_distance_nm;
    const brg = curr.leg_bearing_deg;
    if (dist == null) continue;

    const label = new Feature(new Point(fromLonLat([midLon, midLat])));
    label.setStyle(new Style({
      text: new Text({
        text: `${dist.toFixed(1)}nm ${brg != null ? Math.round(brg) + '°' : ''}`,
        font: '11px Arial',
        fill: new Fill({ color: '#ccc' }),
        stroke: new Stroke({ color: '#000', width: 2 }),
        offsetY: 12,
      }),
    }));
    legLabels.push(label);
  }

  const vectorSource = new VectorSource({
    features: [routeFeature, ...wpFeatures, ...legLabels],
  });

  const vectorLayer = new VectorLayer({ source: vectorSource });

  // Dark base tile layer
  const baseLayer = new TileLayer({
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      attributions: '',
      crossOrigin: 'anonymous',
    }),
  });

  // Compute extent
  const lonLats = wps.map((w) => fromLonLat([w.lon!, w.lat!]));
  const extent = boundingExtent(lonLats);

  const map = new Map({
    target: container,
    layers: [baseLayer, vectorLayer],
    view: new View({ maxZoom: 14, minZoom: 3 }),
    controls: [],
    interactions: [],
  });

  map.getView().fit(extent, { padding: [padding, padding, padding, padding], maxZoom: 12 });

  // Wait for tiles to load via rendercomplete event
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => resolve(), 5000); // max 5s
    map.once('rendercomplete', () => {
      clearTimeout(timeout);
      resolve();
    });
    map.renderSync();
  });

  // Capture canvas
  const mapCanvas = container.querySelector('canvas');
  if (!mapCanvas) {
    map.dispose();
    document.body.removeChild(container);
    throw new Error('No canvas found');
  }

  const dataUrl = mapCanvas.toDataURL('image/png');

  // Cleanup
  map.dispose();
  document.body.removeChild(container);

  return dataUrl;
}

/** Size the Route Overview is drawn at, in CSS pixels: the shape of the space
 *  the slide has for it (12.1 x 5.7 in), so it fills the slide. */
const OVERVIEW_W = 1210;
const OVERVIEW_H = 570;
const OVERVIEW_RATIO = 2;

interface OverviewOptions {
  airbases?: Airbase[];
  bullseye?: { lat?: number; lon?: number } | null;
  /** Tankers the AAR plan uses: the only ones worth marking. */
  tankers?: string[];
}

/**
 * Route Overview picture for the wing brief: the lanes the player flights
 * use, who goes where, and the SAMs that reach them. What to draw is decided
 * in overviewMap.ts. Returns a PNG data URL.
 */
export async function captureOverviewImage(
  groups: MissionGroup[],
  threats: ThreatRing[],
  { airbases = [], bullseye = null, tankers = [] }: OverviewOptions = {},
): Promise<string> {
  const ov = buildOverview(groups, threats, airbases);
  if (ov.nodes.length === 0) throw new Error('No player flights to map');

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-9999px';
  container.style.top = '0';
  container.style.width = `${OVERVIEW_W}px`;
  container.style.height = `${OVERVIEW_H}px`;
  document.body.appendChild(container);

  const map = new Map({
    target: container,
    pixelRatio: OVERVIEW_RATIO,
    layers: [new TileLayer({
      source: new XYZ({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        attributions: '', crossOrigin: 'anonymous',
      }),
    })],
    view: new View({ maxZoom: 14, minZoom: 3 }),
    controls: [], interactions: [],
  });
  try {
    map.getView().fit(boundingExtent(ov.nodes.map((n) => fromLonLat([n.lon, n.lat]))), {
      size: [OVERVIEW_W, OVERVIEW_H], padding: [56, 130, 96, 130], maxZoom: 9,
    });
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => resolve(), 5000);
      map.once('rendercomplete', () => { clearTimeout(timeout); resolve(); });
      map.renderSync();
    });

    const out = document.createElement('canvas');
    out.width = OVERVIEW_W * OVERVIEW_RATIO;
    out.height = OVERVIEW_H * OVERVIEW_RATIO;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('No canvas');
    ctx.fillStyle = '#1b1e23';
    ctx.fillRect(0, 0, out.width, out.height);
    const tiles = container.querySelector('canvas');
    if (tiles) { ctx.globalAlpha = 0.75; ctx.drawImage(tiles, 0, 0, out.width, out.height); ctx.globalAlpha = 1; }
    ctx.scale(OVERVIEW_RATIO, OVERVIEW_RATIO);

    const px = (p: { lat: number; lon: number }) => {
      const [x, y] = map.getPixelFromCoordinate(fromLonLat([p.lon, p.lat])) ?? [-999, -999];
      return { x, y };
    };
    const marks = groups.filter((g) => tankers.includes(g.groupName)).flatMap((g) => {
      const w = g.waypoints.find((q) => q.lat != null && q.lon != null);
      return w ? [{ name: g.groupName, ...px({ lat: w.lat!, lon: w.lon! }) }] : [];
    });
    const be = bullseye?.lat != null && bullseye.lon != null ? px({ lat: bullseye.lat, lon: bullseye.lon }) : null;
    paintOverview(ctx, ov, px, be, marks);
    return out.toDataURL('image/png');
  } finally {
    map.dispose();
    document.body.removeChild(container);
  }
}

const SHARED_LANE = '#eef2f7';
const SAM_RED = '#ff5a52';

function paintOverview(
  ctx: CanvasRenderingContext2D,
  ov: Overview,
  px: (p: { lat: number; lon: number }) => { x: number; y: number },
  bullseye: { x: number; y: number } | null,
  tankers: { name: string; x: number; y: number }[],
) {
  const colorOf = Object.fromEntries(ov.families.map((f) => [f.name, f.color]));
  const at = ov.nodes.map(px);
  const inside = (p: { x: number; y: number }) => p.x > 8 && p.y > 8 && p.x < OVERVIEW_W - 8 && p.y < OVERVIEW_H - 8;

  // SAM reach: one fill for all of them, so overlaps do not stack up, and one
  // outline. A long-range site covers the whole map: a dashed edge, no fill.
  const circles = (strategic: boolean) => ov.rings.filter((r) => r.strategic === strategic).map((r) => {
    const c = px(r);
    // The radius on this map at this latitude: a point due east of the site.
    const e = px({ lat: r.lat, lon: r.lon + r.rangeM / (111320 * Math.cos((r.lat * Math.PI) / 180)) });
    return { ...c, r: Math.abs(e.x - c.x), label: r.label };
  });
  const near = circles(false);
  const far = circles(true);
  if (near.length) {
    ctx.beginPath();
    for (const c of near) { ctx.moveTo(c.x + c.r, c.y); ctx.arc(c.x, c.y, c.r, 0, 2 * Math.PI); }
    ctx.fillStyle = 'rgba(255, 70, 60, 0.13)';
    ctx.fill();
  }
  const outline = (cs: typeof near, dash: number[], width: number) => {
    ctx.setLineDash(dash);
    ctx.lineWidth = width;
    ctx.strokeStyle = SAM_RED;
    ctx.globalAlpha = 0.75;
    for (const run of unionOutline(cs)) {
      ctx.beginPath();
      run.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  };
  outline(near, [], 1.3);
  outline(far, [9, 7], 1.3);

  // Lanes. A dark edge under each keeps it readable over a ring.
  const lines = ov.legs.map((l): [number, number, number, number] => [at[l.a].x, at[l.a].y, at[l.b].x, at[l.b].y]);
  ctx.lineCap = 'round';
  for (const pass of ['edge', 'line'] as const) {
    ov.legs.forEach((l, i) => {
      const [x0, y0, x1, y1] = lines[i];
      const shared = l.families.length > 1;
      ctx.strokeStyle = pass === 'edge' ? 'rgba(0,0,0,0.65)' : shared ? SHARED_LANE : colorOf[l.families[0]];
      ctx.lineWidth = (shared ? 3.4 : 2.6) + (pass === 'edge' ? 2.6 : 0);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    });
  }
  ov.legs.forEach((l, i) => {
    const [x0, y0, x1, y1] = lines[i];
    if (!l.oneWay || Math.hypot(x1 - x0, y1 - y0) < 70) return;
    ctx.save();
    ctx.translate((x0 + x1) / 2, (y0 + y1) / 2);
    ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
    ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-6, -6.5); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6.5); ctx.closePath();
    ctx.fillStyle = l.families.length > 1 ? SHARED_LANE : colorOf[l.families[0]];
    ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineWidth = 1.4;
    ctx.stroke(); ctx.fill();
    ctx.restore();
  });

  // Points.
  ov.nodes.forEach((n, i) => {
    const { x, y } = at[i];
    ctx.lineWidth = 1.6; ctx.strokeStyle = '#0b0d10';
    ctx.beginPath();
    if (n.kind === 'base') { ctx.rect(x - 6, y - 6, 12, 12); ctx.fillStyle = '#ffffff'; }
    else if (n.kind === 'station') { ctx.moveTo(x, y - 9); ctx.lineTo(x + 8, y + 6); ctx.lineTo(x - 8, y + 6); ctx.closePath(); ctx.fillStyle = '#ffa033'; }
    else { ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fillStyle = SHARED_LANE; }
    ctx.fill(); ctx.stroke();
  });
  if (bullseye && inside(bullseye)) {
    ctx.strokeStyle = '#9fd0ff'; ctx.lineWidth = 1.6;
    for (const r of [3, 8]) { ctx.beginPath(); ctx.arc(bullseye.x, bullseye.y, r, 0, 2 * Math.PI); ctx.stroke(); }
  }
  ctx.lineWidth = 1.8; ctx.strokeStyle = '#d7dde6';
  for (const t of tankers) {
    if (!inside(t)) continue;
    ctx.beginPath(); ctx.ellipse(t.x, t.y, 13, 5.5, 0, 0, 2 * Math.PI); ctx.stroke();
  }

  // Names, most important first: who goes where, the bases, then the gates,
  // then what is only nice to know.
  const FONT = "'Barlow', 'Segoe UI', Arial, sans-serif";
  interface Line { text: string; color: string; font: string; h: number }
  const block = (x: number, y: number, ls: Line[], must: boolean, centred = false) => {
    const w = Math.max(...ls.map((l) => { ctx.font = l.font; return ctx.measureText(l.text).width; }));
    return { x, y, w: w + 10, h: ls.reduce((a, l) => a + l.h, 0) + 6, must, centred, ls };
  };
  const line = (text: string, color: string, size: number, weight = 600): Line =>
    ({ text, color, font: `${weight} ${size}px ${FONT}`, h: size * 1.22 });
  const order = (kind: OverviewNode['kind']) => ov.nodes.flatMap((n, i) => (n.kind === kind ? [{ n, ...at[i] }] : []));
  const labels = [
    ...order('station').map(({ n, x, y }) => block(x, y, [
      ...(n.name ? [line(n.name, '#ffc27a', 17, 700)] : []),
      ...n.flights.map((f) => line(f.text, colorOf[f.family], 15.5)),
    ], true)),
    ...order('base').map(({ n, x, y }) => block(x, y, [
      line(n.name || 'Start', '#ffffff', 16, 700),
      ...n.flights.map((f) => line(f.text, colorOf[f.family], 15.5)),
      ...(n.noRoute ? [line(`${n.noRoute} flight${n.noRoute === 1 ? '' : 's'}, no route`, '#b9c2ce', 13.5, 500)] : []),
    ], true)),
    ...order('gate').filter(({ n }) => n.name).map(({ n, x, y }) => block(x, y, [line(n.name, '#d7dde6', 13.5)], false)),
    ...(bullseye && inside(bullseye) ? [block(bullseye.x, bullseye.y, [line('BULLSEYE', '#9fd0ff', 12.5)], false)] : []),
    ...tankers.filter(inside).map((t) => block(t.x, t.y, [line(t.name, '#d7dde6', 13, 500)], false)),
    ...near.filter(inside).sort((a, b) => b.r - a.r).map((c) => block(c.x, c.y, [line(c.label, SAM_RED, 12.5)], false, true)),
  ].filter((b) => b.ls.length > 0 && b.w > 10);

  const key = [
    ...(ov.legs.some((l) => l.families.length > 1) ? [['lane', 'Lane used by more than one squadron']] : []),
    ...(near.length ? [['sam', 'SAM reach']] : []),
    ...(far.length ? [['far', `${[...new Set(far.map((c) => c.label))].filter(Boolean).join(', ') || 'Long-range SAM'} reach`]] : []),
  ];
  ctx.font = `500 13px ${FONT}`;
  const keyW = key.map(([, t]) => ctx.measureText(t).width + 58);
  const keyBox = { x: 10, y: OVERVIEW_H - 32, w: keyW.reduce((a, b) => a + b, 0) + 4, h: 24 };

  const dots = [...at, ...tankers, ...(bullseye ? [bullseye] : [])];
  const spots = placeLabels(labels, lines, dots, OVERVIEW_W, OVERVIEW_H, key.length ? [keyBox] : []);
  ctx.textBaseline = 'middle';
  spots.forEach((b, i) => {
    if (!b) return;
    const l = labels[i];
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const near0 = { x: Math.min(b.x + b.w, Math.max(b.x, l.x)), y: Math.min(b.y + b.h, Math.max(b.y, l.y)) };
    if (!l.centred && Math.hypot(near0.x - l.x, near0.y - l.y) > 16) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(near0.x, near0.y); ctx.stroke();
    }
    if (l.must) {
      ctx.fillStyle = 'rgba(12,14,18,0.72)';
      ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 4); ctx.fill();
    }
    const side = Math.abs(l.x - cx) < 4 ? 'center' : l.x > cx ? 'right' : 'left';
    ctx.textAlign = side;
    const tx = side === 'center' ? cx : side === 'right' ? b.x + b.w - 5 : b.x + 5;
    let y = cy - l.ls.reduce((a, q) => a + q.h, 0) / 2;
    for (const q of l.ls) {
      ctx.font = q.font;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineJoin = 'round';
      ctx.strokeText(q.text, tx, y + q.h / 2);
      ctx.fillStyle = q.color; ctx.fillText(q.text, tx, y + q.h / 2);
      y += q.h;
    }
  });

  // Key.
  if (!key.length) return;
  ctx.fillStyle = 'rgba(12,14,18,0.78)';
  ctx.beginPath(); ctx.roundRect(keyBox.x, keyBox.y, keyBox.w, keyBox.h, 4); ctx.fill();
  ctx.font = `500 13px ${FONT}`; ctx.textAlign = 'left';
  let kx = keyBox.x + 10;
  key.forEach(([k, text], i) => {
    const y = keyBox.y + keyBox.h / 2;
    ctx.strokeStyle = k === 'lane' ? SHARED_LANE : SAM_RED;
    ctx.lineWidth = k === 'lane' ? 3.4 : 1.6;
    ctx.setLineDash(k === 'far' ? [6, 5] : []);
    ctx.beginPath(); ctx.moveTo(kx, y); ctx.lineTo(kx + 26, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#d7dde6'; ctx.fillText(text, kx + 33, y + 0.5);
    kx += keyW[i];
  });
}
