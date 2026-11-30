/**
 * Route rehearsal playback (map tab).
 *
 * A time scrubber that flies every visible flight along its route at its
 * planned times: who is where at TOT, who reaches the tanker together, and
 * when a route crosses an enemy SAM ring (the marker turns red, and every
 * ring entry is listed so you can jump straight to it).
 *
 * Owns its own OpenLayers layer, added while playback is open. Static unit
 * markers are dimmed meanwhile so the moving ones read clearly.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type OlMap from 'ol/Map';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import { fromLonLat } from 'ol/proj';
import { Style, Fill, Stroke, RegularShape, Circle as CircleStyle, Text } from 'ol/style';
import type { MissionGroup, ThreatRing } from '../../types/mission';
import { useMapStore } from '../../store/mapStore';
import { usePlaybackStore, PLAYBACK_RATES } from '../../store/playbackStore';
import { filterGroups } from '../layers/routeLayer';
import { getFlightColor, isPlayerGroup } from '../../utils/groups';
import {
  buildTrack, positionAt, threatEntries, threatsCovering, timeRange, zulu,
  type Track, type ThreatEntry,
} from '../../utils/routePlayback';
import { LIVE } from '../../theme/colors';
import { Icon } from '../../ui/Icon';

const SIDE_COLOR: Record<string, string> = { blue: '#4a9eff', red: '#e0554f' };
const AIR = new Set(['plane', 'helicopter']);

interface Props {
  getMap: () => OlMap | null;
  /** Groups the map is already showing (role / visibility filtered). */
  groups: MissionGroup[];
  threats: ThreatRing[];
  /** Mission start, seconds since midnight (overview.start_time). */
  missionStart: number;
}

interface PlayTrack extends Track {
  color: string;
  player: boolean;
  air: boolean;
}

function fmtDur(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m}m${String(r).padStart(2, '0')}s` : `${r}s`;
}

export function RoutePlayback({ getMap, groups, threats, missionStart }: Props) {
  const { viewMode, hiddenGroupIds, unitCategoryFilter } = useMapStore();
  const { open, playing, t, rate, openAt, close, setT, setPlaying, setRate } = usePlaybackStore();
  const [showEntries, setShowEntries] = useState(false);

  // Same group filter as the route layer, so playback shows exactly the
  // routes on screen.
  const tracks = useMemo<PlayTrack[]>(() => {
    const filtered = filterGroups(groups, viewMode)
      .filter((g) => !hiddenGroupIds.has(g.groupId))
      .filter((g) => unitCategoryFilter[g.category as keyof typeof unitCategoryFilter] !== false);
    let playerIdx = 0;
    const out: PlayTrack[] = [];
    for (const g of filtered) {
      const player = isPlayerGroup(g);
      const color = player ? getFlightColor(g, playerIdx) : (SIDE_COLOR[g.coalition] ?? '#aeb6c2');
      if (player) playerIdx++;
      const tr = buildTrack(g);
      if (tr) out.push({ ...tr, color, player, air: AIR.has(g.category) });
    }
    return out;
  }, [groups, viewMode, hiddenGroupIds, unitCategoryFilter]);

  const [tMin, tMax] = useMemo(() => timeRange(tracks), [tracks]);

  // Ring entries are only computed once playback is open (sampling every
  // track against every ring isn't free on a big mission).
  const entries = useMemo<ThreatEntry[]>(
    () => (open ? tracks.filter((tr) => tr.air).flatMap((tr) => threatEntries(tr, threats, 10))
      .sort((a, b) => a.enter - b.enter) : []),
    [open, tracks, threats],
  );

  // ── animation clock ──────────────────────────────────────────────────
  useEffect(() => {
    if (!open || !playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const { t: cur, rate: r } = usePlaybackStore.getState();
      const next = cur + dt * r;
      if (next >= tMax) {
        setT(tMax);
        setPlaying(false);
        return;
      }
      setT(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, playing, tMax, setT, setPlaying]);

  // ── map layer ────────────────────────────────────────────────────────
  const layerRef = useRef<VectorLayer | null>(null);
  useEffect(() => {
    const map = getMap();
    if (!open || !map) return;
    const layer = new VectorLayer({
      source: new VectorSource(),
      properties: { name: 'playback' },
      zIndex: 40,
      declutter: true,
    });
    map.addLayer(layer);
    layerRef.current = layer;
    const units = map.getLayers().getArray().find((l) => l.get('name') === 'units');
    units?.setOpacity(0.3);
    return () => {
      map.removeLayer(layer);
      units?.setOpacity(1);
      layerRef.current = null;
    };
  }, [open, getMap]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!open || !layer) return;
    const source = layer.getSource()!;
    source.clear();
    for (const tr of tracks) {
      const pos = positionAt(tr, t);
      if (pos.state !== 'active') continue;
      const hot = tr.air && threatsCovering(pos.lat, pos.lon, tr.coalition, threats).length > 0;
      const ft = Math.round(pos.altM * 3.28084 / 100) * 100;
      const label = tr.player || tr.air
        ? `${hot ? '⚠ ' : ''}${tr.groupName}${tr.air ? ` ${ft >= 18000 ? `FL${Math.round(ft / 100)}` : `${ft}ft`}` : ''}`
        : '';
      const f = new Feature({ geometry: new Point(fromLonLat([pos.lon, pos.lat])) });
      f.setStyle([
        ...(hot ? [new Style({
          image: new CircleStyle({
            radius: 15, stroke: new Stroke({ color: '#ff3b30', width: 2.5 }),
            fill: new Fill({ color: 'rgba(255,59,48,0.18)' }),
            declutterMode: 'none',
          }),
        })] : []),
        new Style({
          image: tr.air
            ? new RegularShape({
              points: 3, radius: tr.player ? 10 : 7,
              rotation: (pos.heading * Math.PI) / 180,
              fill: new Fill({ color: tr.color }),
              stroke: new Stroke({ color: '#000', width: 1.5 }),
              declutterMode: 'obstacle',
            })
            : new RegularShape({
              points: 4, radius: 6, angle: Math.PI / 4,
              fill: new Fill({ color: tr.color }),
              stroke: new Stroke({ color: '#000', width: 1 }),
              declutterMode: 'obstacle',
            }),
          text: label ? new Text({
            text: label, offsetY: -18, font: `${tr.player ? 'bold ' : ''}12px sans-serif`,
            fill: new Fill({ color: hot ? '#ff8a80' : '#ffffff' }),
            stroke: new Stroke({ color: '#000', width: 3 }),
          }) : undefined,
        }),
      ]);
      source.addFeature(f);
    }
  }, [open, t, tracks, threats]);

  // ── UI ───────────────────────────────────────────────────────────────
  if (tracks.length === 0) return null;

  if (!open) {
    return (
      <button
        onClick={() => openAt(tMin)}
        title="Fly every route on a timeline: positions at any time, and when flights cross enemy SAM rings"
        style={{ ...pill, position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 120 }}
      >
        ▶ Rehearse routes
      </button>
    );
  }

  const active = tracks.filter((tr) => positionAt(tr, t).state === 'active').length;
  const hotNow = entries.filter((e) => e.enter <= t && t < e.exit);

  return (
    <div style={{
      position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)',
      width: 'min(760px, calc(100% - 140px))', zIndex: 120,
      background: LIVE.bg, border: `1px solid ${LIVE.border}`, borderRadius: 8,
      color: LIVE.text, fontSize: 12, boxShadow: '0 6px 20px rgba(0,0,0,0.5)',
    }}>
      {showEntries && (
        <div style={{
          maxHeight: 180, overflowY: 'auto', borderBottom: `1px solid ${LIVE.border}`, padding: '4px 0',
        }}>
          {entries.length === 0 && (
            <div style={{ padding: '6px 12px', color: LIVE.textDim }}>
              No route enters an enemy SAM ring.
            </div>
          )}
          {entries.map((e, i) => (
            <button
              key={i}
              onClick={() => { setPlaying(false); setT(Math.max(tMin, e.enter - 5)); }}
              style={{
                display: 'flex', gap: 10, width: '100%', textAlign: 'left', padding: '4px 12px',
                background: e.enter <= t && t < e.exit ? 'rgba(255,59,48,0.12)' : 'transparent',
                border: 'none', color: LIVE.text, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
              }}
            >
              <span style={{ fontFamily: "'B612 Mono', monospace", color: LIVE.textDim, width: 76 }}>
                {zulu(missionStart, e.enter).slice(0, 4)}Z
              </span>
              <span style={{ flex: 1 }}>
                <strong>{e.groupName}</strong> enters <span style={{ color: '#ff8a80' }}>{e.threat}</span>
              </span>
              <span style={{ color: LIVE.textDim }}>{fmtDur(e.exit - e.enter)} inside</span>
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px' }}>
        <button
          onClick={() => {
            if (!playing && t >= tMax) setT(tMin);
            setPlaying(!playing);
          }}
          title={playing ? 'Pause' : 'Play'}
          style={{ ...iconBtn, width: 32, color: LIVE.accent }}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <span style={{ fontFamily: "'B612 Mono', monospace", fontSize: 14, minWidth: 82 }}>
          {zulu(missionStart, t)}
        </span>
        <input
          type="range"
          min={tMin}
          max={tMax}
          step={1}
          value={Math.min(Math.max(t, tMin), tMax)}
          onChange={(e) => setT(Number(e.target.value))}
          aria-label="Mission time"
          style={{ flex: 1, accentColor: LIVE.accent, minWidth: 80 }}
        />
        <select
          value={rate}
          onChange={(e) => setRate(Number(e.target.value))}
          title="Playback speed"
          style={{ ...iconBtn, padding: '3px 4px' }}
        >
          {PLAYBACK_RATES.map((r) => <option key={r} value={r}>×{r}</option>)}
        </select>
        <button
          onClick={() => setShowEntries((v) => !v)}
          title="Every time a route enters an enemy SAM ring"
          style={{
            ...iconBtn, padding: '3px 8px',
            color: hotNow.length ? '#ff8a80' : entries.length ? '#ffb24a' : LIVE.textDim,
          }}
        >
          <Icon name="warning" /> {entries.length} ring {entries.length === 1 ? 'entry' : 'entries'}
        </button>
        <span style={{ color: LIVE.textDim, whiteSpace: 'nowrap' }}>{active} airborne</span>
        <button onClick={close} title="Close rehearsal" style={{ ...iconBtn, width: 28 }}><Icon name="x" /></button>
      </div>
    </div>
  );
}

const pill: React.CSSProperties = {
  background: LIVE.bg, border: `1px solid ${LIVE.borderHi}`, borderRadius: 999,
  color: LIVE.text, padding: '6px 16px', fontSize: 13, cursor: 'pointer',
  fontFamily: 'inherit', boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
};

const iconBtn: React.CSSProperties = {
  background: 'transparent', border: `1px solid ${LIVE.border}`, borderRadius: 6,
  color: LIVE.text, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
  height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
};
