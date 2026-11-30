import { useState, useRef, useCallback, useReducer, useEffect } from 'react';
import { useMissionStore } from '../store/missionStore';
import { useMapStore } from '../store/mapStore';
import { useEditStore } from '../store/editStore';
import { metersToFeet, feetToMeters, msToKnots, knotsToMs, formatLatLon } from '../utils/conversions';
import { convertSpeed, computeEte, speedRefToGs, type SpeedMode } from '../utils/atmosphere';
import { sessionEdit, sessionUnitEdit } from '../api/client';
import { getAircraftType, isPlayerGroup } from '../utils/groups';
import { LauncherSettingsPanel } from '../editor/components/LauncherSettings';
import { registerPanel, unregisterPanel, snapToSiblings } from '../map/controls/panelRegistry';
import type { Waypoint, MissionWeather, PylonInfo } from '../types/mission';


/* ------------------------------------------------------------------ */
/* 4-char waypoint abbreviation generator                              */
/* ------------------------------------------------------------------ */

function abbreviate(name: string): string {
  if (!name || !name.trim()) return '';
  const clean = name.trim().toUpperCase();
  if (clean.length <= 4) return clean;
  const words = clean.split(/[\s\-_/]+/).filter(Boolean);
  if (words.length >= 2) {
    const initials = words.map((w) => w[0]).join('').slice(0, 4);
    if (initials.length >= 2) return initials.padEnd(4, words[words.length - 1].slice(1, 1 + (4 - initials.length))).slice(0, 4);
  }
  const vowels = /[AEIOU]/g;
  const consonants = clean.replace(vowels, '');
  if (consonants.length >= 4) return consonants.slice(0, 4);
  return clean.slice(0, 4);
}


/* ------------------------------------------------------------------ */
/* Persistent notes store (client-side, keyed by groupId + wpIndex)    */
/* ------------------------------------------------------------------ */

const wpNotesMap: Record<string, string> = {};
function getWpNote(groupId: number, wpIndex: number): string {
  return wpNotesMap[`${groupId}-${wpIndex}`] ?? '';
}
function setWpNote(groupId: number, wpIndex: number, note: string) {
  wpNotesMap[`${groupId}-${wpIndex}`] = note;
}


export function FloatingFlightPanel() {
  const { groups, selectedGroupId, selectGroup } = useMissionStore();
  const { floatingPanelPos, setFloatingPanelPos, floatingPanelSize, setFloatingPanelSize, adminMode, setAddWaypointMode, addWaypointMode, selectedWpIndex, setSelectedWpIndex } = useMapStore();
  const overview = useMissionStore((s) => s.overview);
  const wx = overview?.weather;

  const group = groups.find((g) => g.groupId === selectedGroupId);
  const dragState = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeState = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null);
  const minimized = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0);
  const [panelTab, setPanelTab] = useState<'route' | 'datalink' | 'loadout'>('route');

  // Register with shared panel registry for cross-panel snapping
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    registerPanel('floatingFlightPanel', el);
    return () => unregisterPanel('floatingFlightPanel');
  }, []);

  // All hooks MUST be above this early return
  const assignedGroup = useMissionStore((s) => s.assignedGroup);
  const groupId = group?.groupId ?? 0;
  const wpLen = group?.waypoints.length ?? 0;
  const player = group ? isPlayerGroup(group) : false;
  const isOwnGroup = !assignedGroup || (group && group.groupName === assignedGroup);
  const locked = (adminMode && !player) || !isOwnGroup;

  // Helper: update group waypoints from server response
  const _updateFromServer = useCallback((groupName: string, waypoints: any[]) => {
    const { groups, setGroups } = useMissionStore.getState();
    setGroups(groups.map((g) => g.groupName === groupName ? { ...g, waypoints } : g));
  }, []);

  // Server-authoritative edit handlers
  const handlePropChange = useCallback(async (wpIndex: number, field: string, value: string | number | boolean) => {
    if (locked) return;
    const { groups, sessionId: sid, sessionToken } = useMissionStore.getState();
    const g = groups.find((gr) => gr.groupId === groupId);
    if (!g || !sid) return;

    // Optimistic local update
    const updatedGroups = groups.map((gr) => {
      if (gr.groupId !== groupId) return gr;
      return { ...gr, waypoints: gr.waypoints.map((wp) => {
        if (wp.waypoint_number !== wpIndex) return wp;
        const updated = { ...wp };
        if (field === 'name') updated.waypoint_name = value as string;
        else if (field === 'alt') updated.altitude_m = value as number;
        else if (field === 'speed') updated.speed_ms = value as number;
        else if (field === 'speed_ref') updated.speed_ref = value as any;
        else if (field === 'speed_input') updated.speed_input = value as number;
        else if (field === 'alt_type') updated.altitude_type = value as 'BARO' | 'RADIO';
        return updated;
      })};
    });
    useMissionStore.getState().setGroups(updatedGroups);

    try {
      const result = await sessionEdit(sid, {
        groupName: g.groupName, action: 'update', wpIndex,
        data: { field, value },
      }, sessionToken || undefined);
      if (result.ok) _updateFromServer(result.groupName, result.waypoints);
    } catch (e) { console.error('Edit failed:', e); }
  }, [groupId, locked, _updateFromServer]);

  // CAP / loiter: add or remove an Orbit task on a waypoint (server injects the
  // task; it serializes into the .miz on download).
  const handleLoiter = useCallback(async (
    wpIndex: number,
    params: { enabled: boolean; pattern?: string; durationMin?: number; altitudeM?: number; speedMs?: number },
  ) => {
    if (locked) return;
    const { groups, sessionId: sid, sessionToken } = useMissionStore.getState();
    const g = groups.find((gr) => gr.groupId === groupId);
    if (!g || !sid) return;
    try {
      const result = await sessionEdit(sid, {
        groupName: g.groupName, action: 'loiter', wpIndex, data: params,
      }, sessionToken || undefined);
      if (result.ok) _updateFromServer(result.groupName, result.waypoints);
    } catch (e) { console.error('Loiter failed:', e); }
  }, [groupId, locked, _updateFromServer]);

  const handleDelete = useCallback(async (wpIndex: number) => {
    if (locked || wpLen <= 1 || wpIndex === 0) return;
    const { groups, sessionId: sid, sessionToken } = useMissionStore.getState();
    const g = groups.find((gr) => gr.groupId === groupId);
    if (!g || !sid) return;

    // Optimistic local update
    const updatedGroups = groups.map((gr) => {
      if (gr.groupId !== groupId) return gr;
      const newWps = gr.waypoints.filter((wp) => wp.waypoint_number !== wpIndex);
      for (let i = 0; i < newWps.length; i++) newWps[i] = { ...newWps[i], waypoint_number: i };
      return { ...gr, waypoints: newWps };
    });
    useMissionStore.getState().setGroups(updatedGroups);

    try {
      const result = await sessionEdit(sid, {
        groupName: g.groupName, action: 'delete', wpIndex,
      }, sessionToken || undefined);
      if (result.ok) _updateFromServer(result.groupName, result.waypoints);
    } catch (e) { console.error('Delete failed:', e); }
  }, [groupId, wpLen, locked, _updateFromServer]);

  const handleReorder = useCallback(async (wpIndex: number, direction: 'up' | 'down') => {
    if (!groupId) return;
    const { groups, sessionId: sid, sessionToken } = useMissionStore.getState();
    const g = groups.find((gr) => gr.groupId === groupId);
    if (!g || !sid) return;

    const wps = [...g.waypoints];
    const fromIdx = wps.findIndex((w) => w.waypoint_number === wpIndex);
    const toIdx = direction === 'up' ? fromIdx - 1 : fromIdx + 1;
    if (fromIdx <= 0 || toIdx <= 0 || toIdx >= wps.length) return;

    // Optimistic local swap
    [wps[fromIdx], wps[toIdx]] = [wps[toIdx], wps[fromIdx]];
    for (let i = 0; i < wps.length; i++) wps[i] = { ...wps[i], waypoint_number: i };
    useMissionStore.getState().setGroups(
      groups.map((gr) => gr.groupId === groupId ? { ...gr, waypoints: wps } : gr),
    );

    try {
      const result = await sessionEdit(sid, {
        groupName: g.groupName, action: 'reorder', fromIndex: fromIdx, toIndex: toIdx,
      }, sessionToken || undefined);
      if (result.ok) _updateFromServer(result.groupName, result.waypoints);
    } catch (e) { console.error('Reorder failed:', e); }
  }, [groupId, _updateFromServer]);

  if (!group) return null;

  const airframe = getAircraftType(group);
  const pos = floatingPanelPos.x < -0.5
    ? { x: Math.max(50, (window.innerWidth - 740) / 2), y: Math.max(30, (window.innerHeight - 600) / 2) }
    : floatingPanelPos;

  const onDragStart = (e: React.PointerEvent) => {
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const parentRect = el.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    dragState.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left - parentRect.left,
      origY: rect.top - parentRect.top,
    };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onDragMove = (e: React.PointerEvent) => {
    if (!dragState.current || !panelRef.current) return;
    // Move DOM element directly — no React re-render during drag
    const newX = dragState.current.origX + (e.clientX - dragState.current.startX);
    const newY = dragState.current.origY + (e.clientY - dragState.current.startY);
    panelRef.current.style.left = `${newX}px`;
    panelRef.current.style.top = `${newY}px`;
  };
  const onDragEnd = () => {
    if (!dragState.current) return;
    dragState.current = null;
    // Read final position from DOM
    const el = panelRef.current;
    if (!el) return;
    const parent = el.offsetParent;
    const parentRect = parent?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const rect = el.getBoundingClientRect();
    const pw = parentRect.width;
    const ph = parentRect.height;
    const ew = rect.width;
    const eh = rect.height;
    let x = rect.left - parentRect.left;
    let y = rect.top - parentRect.top;

    // Snap to sibling panels first
    const sibSnap = snapToSiblings('floatingFlightPanel', rect, parentRect as DOMRect, 40);
    if (sibSnap.x !== null) x = sibSnap.x;
    if (sibSnap.y !== null) y = sibSnap.y;

    // Snap to screen edges (only on axes not already snapped to a sibling)
    if (sibSnap.x === null) {
      if (x <= 40) x = 0;
      else if (x + ew >= pw - 40) x = pw - ew;
    }
    if (sibSnap.y === null) {
      if (y <= 40) y = 0;
      else if (y + eh >= ph - 40) y = ph - eh;
    }
    // Clamp to stay on screen
    x = Math.max(0, Math.min(x, pw - ew));
    y = Math.max(0, Math.min(y, ph - eh));
    // Apply snap to DOM immediately so there's no flicker
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    setFloatingPanelPos({ x, y });
  };

  // Resizable panel. Default 720 wide / content-height; once the user drags the
  // corner we store an explicit width+height so wide content (loadout / datalink
  // tables, the waypoint detail editor) isn't clipped on the right.
  const DEFAULT_W = 720, MIN_W = 420, MIN_H = 260;
  const panelW = floatingPanelSize.w > 0 ? floatingPanelSize.w : DEFAULT_W;
  const panelH = floatingPanelSize.h > 0 ? floatingPanelSize.h : undefined;

  const onResizeStart = (e: React.PointerEvent) => {
    e.stopPropagation();
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    resizeState.current = { startX: e.clientX, startY: e.clientY, origW: rect.width, origH: rect.height };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onResizeMove = (e: React.PointerEvent) => {
    if (!resizeState.current || !panelRef.current) return;
    const el = panelRef.current;
    let w = Math.max(MIN_W, resizeState.current.origW + (e.clientX - resizeState.current.startX));
    let h = Math.max(MIN_H, resizeState.current.origH + (e.clientY - resizeState.current.startY));
    // Don't let the panel grow past its container's right/bottom edge (which
    // would re-introduce the clipping this is meant to fix).
    const parent = el.offsetParent as HTMLElement | null;
    const pr = parent?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (pr) {
      w = Math.min(w, pr.width - (r.left - pr.left) - 4);
      h = Math.min(h, pr.height - (r.top - pr.top) - 4);
    }
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.maxHeight = 'none';  // an explicit size overrides the 88vh cap
  };
  const onResizeEnd = (e: React.PointerEvent) => {
    if (!resizeState.current || !panelRef.current) return;
    resizeState.current = null;
    const rect = panelRef.current.getBoundingClientRect();
    setFloatingPanelSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
    try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  return (
    <div
      ref={panelRef}
      style={{
        position: 'absolute',
        left: pos.x,
        top: pos.y,
        width: panelW,
        height: panelH,
        minWidth: MIN_W,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: panelH ? 'none' : '88vh',
        background: 'rgba(20, 24, 31, 0.97)',
        border: '1px solid #37414f',
        borderRadius: 10,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        zIndex: 300,
        boxShadow: '0 6px 32px rgba(0,0,0,0.6)',
        fontSize: 14,
      }}
    >
      {/* Title bar — drag handle */}
      <div
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        style={{
          padding: '12px 18px',
          background: '#0e1116',
          borderBottom: '1px solid #28303b',
          cursor: 'grab',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          userSelect: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {locked && !isOwnGroup && <span style={{ color: '#9ba5b2', fontSize: 11 }} title="View only — not your assigned flight">VIEW</span>}
          {locked && isOwnGroup && <span style={{ color: '#d29922', fontSize: 14 }} title="Admin locked">&#128274;</span>}
          <span style={{ fontWeight: 600, color: isOwnGroup ? '#e4e8ed' : '#9ba5b2', fontSize: 16 }}>{group.groupName}</span>
          <span style={{ color: '#9ba5b2', fontSize: 13 }}>{airframe}</span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            onClick={() => { minimized.current = !minimized.current; forceUpdate(); }}
            style={titleBtnStyle}
            title={minimized.current ? 'Expand' : 'Minimize'}
          >
            {minimized.current ? '\u25B2' : '\u25BC'}
          </button>
          <button onClick={() => { setSelectedWpIndex(null); selectGroup(null); }} style={titleBtnStyle} title="Close">X</button>
        </div>
      </div>

      {/* Body */}
      {!minimized.current && (
        <>
          {/* Group info */}
          <div style={{ padding: '10px 18px', borderBottom: '1px solid #28303b', fontSize: 13, color: '#9ba5b2' }}>
            {group.task} &middot; {group.frequency ? `${group.frequency.toFixed(1)} MHz` : 'No freq'}
            &middot; {group.coalition} &middot; {group.units.length} units
            {player && <span style={{ color: '#3fb950', marginLeft: 8, fontWeight: 600 }}>FLYABLE</span>}
          </div>

          {/* Tab bar */}
          <div style={{ display: 'flex', borderBottom: '1px solid #28303b', background: '#14181f' }}>
            {(['route', 'datalink', 'loadout'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setPanelTab(tab)}
                style={{
                  flex: 1, padding: '10px 0', fontSize: 13, fontWeight: panelTab === tab ? 600 : 400,
                  background: 'transparent', border: 'none', cursor: 'pointer',
                  color: panelTab === tab ? '#e4e8ed' : '#9ba5b2',
                  borderBottom: panelTab === tab ? '2px solid #4a9eff' : '2px solid transparent',
                }}
              >
                {tab === 'route' ? 'Route' : tab === 'datalink' ? 'Datalink' : 'Loadout'}
              </button>
            ))}
          </div>

          {/* Tab content */}
          <div style={{ flex: 1, overflow: 'auto' }}>

          {panelTab === 'datalink' && (
            <FlightDatalinkContent groupName={group.groupName} locked={locked} />
          )}

          {panelTab === 'loadout' && (
            <FlightLoadoutContent groupName={group.groupName} locked={locked} />
          )}

          {panelTab === 'route' && (
          <div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, color: '#e4e8ed' }}>
              <thead>
                <tr style={{ color: '#aeb6c2', borderBottom: '1px solid #28303b', background: '#0e1116', position: 'sticky', top: 0 }}>
                  {!locked && <th style={{ ...thStyle, width: 36 }}></th>}
                  <th style={thStyle}>WP</th>
                  <th style={thStyle}>Name</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Alt (ft)</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Speed</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Dist</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Brg</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>ETE</th>
                  {!locked && <th style={{ ...thStyle, width: 36, textAlign: 'center', color: '#56616f', fontSize: 10, fontWeight: 600, letterSpacing: 1 }}>DEL</th>}
                </tr>
              </thead>
              <tbody>
                {group.waypoints.map((wp, idx) => (
                  <WpRow
                    key={`${wp.waypoint_number}-${wp.waypoint_name}-${wp.x}-${wp.y}`}
                    wp={wp}
                    prevWp={idx > 0 ? group.waypoints[idx - 1] : undefined}
                    locked={locked || wp.waypoint_number === 0}
                    canDelete={!locked && group.waypoints.length > 1 && wp.waypoint_number !== 0}
                    canMoveUp={!locked && wp.waypoint_number > 1}
                    canMoveDown={!locked && wp.waypoint_number > 0 && idx < group.waypoints.length - 1}
                    showControls={!locked}
                    weather={wx}
                    selected={selectedWpIndex === wp.waypoint_number}
                    onSelect={() => setSelectedWpIndex(selectedWpIndex === wp.waypoint_number ? null : wp.waypoint_number)}
                    onPropChange={handlePropChange}
                    onDelete={handleDelete}
                    onReorder={handleReorder}
                  />
                ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: '1px solid #28303b', color: '#9ba5b2' }}>
                  <td colSpan={locked ? 4 : 5} style={{ padding: '8px 14px', fontSize: 13, fontWeight: 600 }}>Total</td>
                  <td style={{ padding: '8px 14px', textAlign: 'right', fontFamily: "'B612 Mono', monospace", fontSize: 13 }}>
                    {group.waypoints.reduce((s, w) => s + (w.leg_distance_nm || 0), 0).toFixed(1)} nm
                  </td>
                  <td></td>
                  <td style={{ padding: '8px 14px', textAlign: 'right', fontFamily: "'B612 Mono', monospace", fontSize: 13, color: '#9ba5b2' }}>
                    {(() => {
                      const totalEte = group.waypoints.reduce((s, w) => s + ((w.leg_distance_nm || 0) * 1852 / (w.speed_ms || 1)), 0);
                      return formatEte(totalEte);
                    })()}
                  </td>
                  {!locked && <td></td>}
                </tr>
              </tfoot>
            </table>

            {/* Waypoint detail panel */}
            {selectedWpIndex != null && (
              <WaypointDetail
                groupId={group.groupId}
                groupName={group.groupName}
                waypoints={group.waypoints}
                wpIndex={selectedWpIndex}
                locked={locked}
                onNavigate={(idx) => setSelectedWpIndex(idx)}
                onClose={() => setSelectedWpIndex(null)}
                onPropChange={handlePropChange}
                onLoiter={handleLoiter}
              />
            )}
          </div>
          )}
          </div>

          {/* Footer */}
          {!locked && (
            <div style={{ padding: '10px 18px', borderTop: '1px solid #28303b', display: 'flex', gap: 10 }}>
              <button
                onClick={() => setAddWaypointMode(!addWaypointMode)}
                style={{
                  flex: 1, padding: '9px 14px', fontSize: 13, fontWeight: 500,
                  background: addWaypointMode ? '#1a4a2a' : '#232a35',
                  border: `1px solid ${addWaypointMode ? '#3fb950' : '#37414f'}`,
                  borderRadius: 6,
                  color: addWaypointMode ? '#3fb950' : '#e4e8ed',
                  cursor: 'pointer',
                }}
              >
                {addWaypointMode ? 'Click map to place...' : '+ Add Waypoint'}
              </button>
              <span style={{ color: '#9ba5b2', fontSize: 12, alignSelf: 'center' }}>
                or right-click map
              </span>
            </div>
          )}
        </>
      )}

      {/* Resize handle — bottom-right corner. Drag to widen/heighten so wide
          loadout / datalink content isn't clipped. Size persists per session. */}
      {!minimized.current && (
        <div
          onPointerDown={onResizeStart}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeEnd}
          title="Drag to resize"
          style={{
            position: 'absolute', right: 2, bottom: 2, width: 16, height: 16,
            cursor: 'nwse-resize', zIndex: 310, touchAction: 'none',
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" style={{ display: 'block' }}>
            <path d="M15 6 L6 15 M15 11 L11 15" stroke="#6a7583" strokeWidth="1.5" fill="none" />
          </svg>
        </div>
      )}
    </div>
  );
}

function WpRow({ wp, prevWp, locked, canDelete, canMoveUp, canMoveDown, showControls, weather, selected, onSelect, onPropChange, onDelete, onReorder }: {
  wp: Waypoint; prevWp?: Waypoint; locked: boolean; canDelete: boolean;
  canMoveUp?: boolean; canMoveDown?: boolean; showControls: boolean;
  weather?: MissionWeather; selected?: boolean;
  onSelect?: () => void;
  onPropChange: (i: number, f: string, v: string | number | boolean) => void;
  onDelete: (i: number) => void;
  onReorder: (i: number, dir: 'up' | 'down') => void;
}) {
  const altFt = Math.round(metersToFeet(wp.altitude_m));
  const distNm = wp.leg_distance_nm?.toFixed(1) || '-';
  const brg = wp.leg_bearing_deg ? `${Math.round(wp.leg_bearing_deg)}\u00B0` : '-';

  const heading = wp.leg_bearing_deg || 0;

  // ETE for this leg — use the PREVIOUS waypoint's speed (you fly the leg at departure speed)
  const legDist = (wp.leg_distance_nm || 0) * 1852;
  const legSpeed = prevWp ? prevWp.speed_ms : wp.speed_ms;
  const ete = legSpeed > 0 ? computeEte(legDist, legSpeed) : 0;
  const eteStr = ete > 0 ? formatEte(ete) : '-';

  const isWp0 = wp.waypoint_number === 0;

  const inputStyle: React.CSSProperties = {
    background: 'transparent', border: 'none', color: '#e4e8ed',
    fontSize: 14, fontFamily: "'B612 Mono', monospace", padding: '2px 0',
  };

  const arrowBtn: React.CSSProperties = {
    background: 'transparent', border: 'none', color: '#9ba5b2',
    cursor: 'pointer', fontSize: 12, padding: '1px 2px', lineHeight: 1,
  };

  return (
    <tr
      onClick={onSelect}
      style={{
        borderBottom: '1px solid #191e26',
        opacity: isWp0 ? 0.45 : 1,
        background: selected ? 'rgba(74, 158, 255, 0.12)' : 'transparent',
        borderLeft: selected ? '2px solid #4a9eff' : '2px solid transparent',
        cursor: 'pointer',
      }}
    >
      {showControls && (
        <td style={{ ...tdStyle, padding: '2px 4px', width: 32 }}>
          {!isWp0 && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0 }}>
              {canMoveUp && (
                <button onClick={() => onReorder(wp.waypoint_number, 'up')} style={arrowBtn} title="Move up">{'\u25B2'}</button>
              )}
              {canMoveDown && (
                <button onClick={() => onReorder(wp.waypoint_number, 'down')} style={arrowBtn} title="Move down">{'\u25BC'}</button>
              )}
            </div>
          )}
        </td>
      )}
      <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", color: '#9ba5b2', fontSize: 13 }}>{wp.waypoint_number}</td>
      <td style={tdStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {locked ? (
            <span style={{ color: '#c1c8d1', fontSize: 14 }}>{wp.waypoint_name}</span>
          ) : (
            <input defaultValue={wp.waypoint_name} onBlur={(e) => onPropChange(wp.waypoint_number, 'name', e.target.value)}
              style={{ ...inputStyle, width: 100, color: '#e4e8ed' }} />
          )}
          {abbreviate(wp.waypoint_name) && (
            <span style={{
              fontSize: 10, fontWeight: 700, fontFamily: "'B612 Mono', monospace",
              color: '#d29922', background: '#d2992215',
              padding: '1px 4px', borderRadius: 4,
              border: '1px solid #d2992230',
              letterSpacing: 1, whiteSpace: 'nowrap',
            }}>
              {abbreviate(wp.waypoint_name)}
            </span>
          )}
        </div>
      </td>
      <td style={{ ...tdStyle, textAlign: 'right' }}>
        {locked ? (
          <span style={{ fontFamily: "'B612 Mono', monospace", color: '#c1c8d1', fontSize: 14 }}>{altFt}</span>
        ) : (
          <input type="number" defaultValue={altFt}
            onBlur={(e) => onPropChange(wp.waypoint_number, 'alt', feetToMeters(parseFloat(e.target.value)))}
            style={{ ...inputStyle, width: 65, textAlign: 'right' }} />
        )}
        {locked ? (
          <span style={{ fontSize: 11, color: '#9ba5b2', marginLeft: 3 }}>
            {wp.altitude_type === 'RADIO' ? 'AGL' : ''}
          </span>
        ) : (
          <button
            onClick={() => onPropChange(wp.waypoint_number, 'alt_type', wp.altitude_type === 'BARO' ? 'RADIO' : 'BARO')}
            title={wp.altitude_type === 'BARO' ? 'MSL — click for AGL' : 'AGL — click for MSL'}
            style={{
              background: 'transparent', border: 'none', cursor: 'pointer',
              fontSize: 10, color: wp.altitude_type === 'RADIO' ? '#d29922' : '#9ba5b2',
              marginLeft: 2, padding: '1px 3px', fontWeight: 600,
            }}
          >
            {wp.altitude_type === 'RADIO' ? 'AGL' : 'MSL'}
          </button>
        )}
      </td>
      <td style={{ ...tdStyle, textAlign: 'right', fontFamily: "'B612 Mono', monospace", lineHeight: 1.4 }}>
        {isWp0 ? (
          <span style={{ color: '#9ba5b2' }}>-</span>
        ) : locked ? (
          <SpeedBlock gs_ms={wp.speed_ms} alt_m={wp.altitude_m} heading={heading} weather={weather} />
        ) : (
          <SpeedEditor wp={wp} heading={heading} weather={weather} onPropChange={onPropChange} />
        )}
      </td>
      <td style={{ ...tdStyle, textAlign: 'right', fontFamily: "'B612 Mono', monospace", color: '#9ba5b2', fontSize: 13 }}>{distNm}</td>
      <td style={{ ...tdStyle, textAlign: 'right', fontFamily: "'B612 Mono', monospace", color: '#9ba5b2', fontSize: 13 }}>{brg}</td>
      <td style={{ ...tdStyle, textAlign: 'right', fontFamily: "'B612 Mono', monospace", color: '#9ba5b2', fontSize: 13 }}>{eteStr}</td>
      {showControls && (
        <td style={{ ...tdStyle, textAlign: 'center', padding: '2px 4px' }}>
          {canDelete && (
            // v1.19.65 — was a bare gray "X" that read as neutral and
            // got lost in the row. Now a tinted-red trash icon with a
            // visible border, so the "this deletes the waypoint"
            // affordance is obvious without hovering. Hover bumps to
            // solid red. Tester feedback: "make it more intuitive".
            <button onClick={(e) => { e.stopPropagation(); onDelete(wp.waypoint_number); }}
              title="Delete this waypoint" aria-label="Delete waypoint"
              style={{
                background: 'rgba(217, 80, 80, 0.08)',
                border: '1px solid rgba(217, 80, 80, 0.45)',
                color: '#d95050', cursor: 'pointer',
                fontSize: 13, lineHeight: 1, padding: '3px 7px', borderRadius: 6,
                fontWeight: 600,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(217, 80, 80, 0.22)';
                e.currentTarget.style.borderColor = '#d95050';
                e.currentTarget.style.color = '#ffffff';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'rgba(217, 80, 80, 0.08)';
                e.currentTarget.style.borderColor = 'rgba(217, 80, 80, 0.45)';
                e.currentTarget.style.color = '#d95050';
              }}>
              🗑
            </button>
          )}
        </td>
      )}
    </tr>
  );
}

const thStyle: React.CSSProperties = { padding: '8px 12px', textAlign: 'left', fontWeight: 600, fontSize: 13 };
const tdStyle: React.CSSProperties = { padding: '8px 12px' };
const titleBtnStyle: React.CSSProperties = {
  background: 'transparent', border: '1px solid #28303b', borderRadius: 6,
  color: '#9ba5b2', cursor: 'pointer', fontSize: 13, padding: '4px 10px',
};

function SpeedEditor({ wp, heading, weather, onPropChange }: {
  wp: Waypoint; heading: number; weather?: MissionWeather;
  onPropChange: (i: number, f: string, v: string | number | boolean) => void;
}) {
  const ref = wp.speed_ref || 'gs';
  const currentDisplay = weather && wp.speed_ms > 0
    ? convertSpeed(wp.speed_ms, wp.altitude_m, heading, weather, ref)
    : (ref === 'mach' ? 0 : Math.round(msToKnots(wp.speed_ms)));

  const defaultVal = ref === 'mach' ? currentDisplay.toFixed(2) : Math.round(currentDisplay).toString();

  const handleRefChange = (newRef: string) => {
    // Switching reference — recalculate the display value from current GS
    onPropChange(wp.waypoint_number, 'speed_ref', newRef);
    if (weather) {
      const newDisplay = convertSpeed(wp.speed_ms, wp.altitude_m, heading, weather, newRef as SpeedMode);
      onPropChange(wp.waypoint_number, 'speed_input', newDisplay);
    }
  };

  const handleValueChange = (val: string) => {
    const num = parseFloat(val);
    if (isNaN(num) || !weather) return;
    // Convert entered value in chosen reference to DCS ground speed
    const gs_ms = speedRefToGs(num, ref as SpeedMode, wp.altitude_m, heading, weather);
    onPropChange(wp.waypoint_number, 'speed', gs_ms);
    onPropChange(wp.waypoint_number, 'speed_input', num);
  };

  const selectStyle: React.CSSProperties = {
    background: '#191e26', border: '1px solid #28303b', color: '#4a9eff',
    fontSize: 12, borderRadius: 4, padding: '3px 5px', cursor: 'pointer',
  };
  const inputStyle: React.CSSProperties = {
    background: 'transparent', border: 'none', color: '#e4e8ed',
    fontSize: 14, fontFamily: "'B612 Mono', monospace", padding: '2px 0', width: 56, textAlign: 'right' as const,
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
        <input
          type={ref === 'mach' ? 'text' : 'number'}
          defaultValue={defaultVal}
          onBlur={(e) => handleValueChange(e.target.value)}
          style={inputStyle}
        />
        <select value={ref} onChange={(e) => handleRefChange(e.target.value)} style={selectStyle}>
          <option value="gs">GS</option>
          <option value="cas">CAS</option>
          <option value="tas">TAS</option>
          <option value="mach">M</option>
        </select>
      </div>
      <SpeedBlock gs_ms={wp.speed_ms} alt_m={wp.altitude_m} heading={heading} weather={weather} excludeRef={ref} />
    </div>
  );
}

function SpeedBlock({ gs_ms, alt_m, heading, weather, excludeRef }: {
  gs_ms: number; alt_m: number; heading: number; weather?: MissionWeather; excludeRef?: string;
}) {
  if (!weather || gs_ms <= 0) return null;

  const items: { label: string; value: string; ref: string }[] = [];
  if (excludeRef !== 'gs') items.push({ label: 'GS', value: Math.round(convertSpeed(gs_ms, alt_m, heading, weather, 'gs')).toString(), ref: 'gs' });
  if (excludeRef !== 'cas') items.push({ label: 'CAS', value: Math.round(convertSpeed(gs_ms, alt_m, heading, weather, 'cas')).toString(), ref: 'cas' });
  if (excludeRef !== 'tas') items.push({ label: 'TAS', value: Math.round(convertSpeed(gs_ms, alt_m, heading, weather, 'tas')).toString(), ref: 'tas' });
  if (excludeRef !== 'mach') items.push({ label: 'M', value: convertSpeed(gs_ms, alt_m, heading, weather, 'mach').toFixed(2), ref: 'mach' });

  return (
    <div style={{ display: 'flex', gap: 8, fontSize: 12, color: '#9ba5b2' }}>
      {items.map((it) => (
        <span key={it.ref} style={{ fontFamily: "'B612 Mono', monospace" }}>
          {it.value}<span style={{ fontSize: 10, color: '#434e5c', marginLeft: 1 }}>{it.label}</span>
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Inline Datalink + Loadout panels for the flight                    */
/* ------------------------------------------------------------------ */

function FlightDatalinkContent({ groupName, locked }: { groupName: string; locked: boolean }) {
  const clientUnits = useMissionStore((s) => s.clientUnits);
  const addEdit = useEditStore((s) => s.addEdit);
  const units = clientUnits.filter((u) => u.groupName === groupName);
  const [resetKey, setResetKey] = useState(0);

  if (units.length === 0) return <div style={{ padding: 12, color: '#9ba5b2', fontSize: 12 }}>No client units in this group</div>;

  // Derive a default STN L16 from voice callsign number (e.g. "11" → "00011")
  const defaultStn = (u: typeof units[0]) => {
    if (u.stnL16) return u.stnL16;
    const num = u.voiceCallsignNumber ?? '';
    if (!num) return '';
    return num.padStart(5, '0');
  };

  const handleAutoAssign = () => {
    // Use lead unit's callsign label, or derive from group name
    const lead = units[0];
    const csLabel = lead.voiceCallsignLabel || groupName.slice(0, 3).toUpperCase();

    // Flight number: use lead's first digit if available, otherwise "1"
    const leadNum = lead.voiceCallsignNumber || '';
    const flightDigit = leadNum.length >= 2 ? leadNum.slice(0, -1) : '1';

    // Lead STN base: parse existing or default to flight digit
    const leadStn = lead.stnL16 || '';
    let stnBase = parseInt(leadStn, 10);
    if (isNaN(stnBase)) stnBase = parseInt(flightDigit + '1', 10);
    const stnLen = Math.max((leadStn || '').length, 5);

    for (let i = 0; i < units.length; i++) {
      const memberNum = i + 1;
      const csNumber = flightDigit + String(memberNum);
      const stn = String(stnBase + i).padStart(stnLen, '0');

      handleChange(units[i].unitId, 'voiceCallsignLabel', csLabel);
      handleChange(units[i].unitId, 'voiceCallsignNumber', csNumber);
      handleChange(units[i].unitId, 'stnL16', stn);
    }
    setResetKey((k) => k + 1);
  };

  const handleChange = (unitId: number, field: 'voiceCallsignLabel' | 'voiceCallsignNumber' | 'stnL16', value: string) => {
    addEdit({ unitId, field, value });
    // Server-side edit carries the extra groupName so it can route the
    // change to peer sessions. addEdit's UnitEdit shape doesn't carry
    // groupName — keep the dispatches separate so each side gets the
    // type it actually needs (v1.19.71 — UnitEdit literal-union sweep).
    const { sessionId: sid, sessionToken } = useMissionStore.getState();
    if (sid) sessionUnitEdit(sid, { unitId, field, groupName, value }, sessionToken || undefined).catch(() => {});

    const { clientUnits: all } = useMissionStore.getState();
    const updated = all.map((u) => {
      if (u.unitId !== unitId) return u;
      const copy = { ...u };
      if (field === 'voiceCallsignLabel') copy.voiceCallsignLabel = value;
      else if (field === 'voiceCallsignNumber') copy.voiceCallsignNumber = value;
      else if (field === 'stnL16') copy.stnL16 = value;
      return copy;
    });
    useMissionStore.getState().setClientUnits(updated);
  };

  const inputSt: React.CSSProperties = {
    background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
    color: '#e4e8ed', fontSize: 14, fontFamily: "'B612 Mono', monospace", padding: '6px 8px', width: '100%',
    textAlign: 'center',
  };

  return (
    <div style={{ padding: 12 }}>
      {!locked && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
          <button
            onClick={handleAutoAssign}
            style={{
              background: '#37414f', border: '1px solid #2a5a8a', borderRadius: 6,
              color: '#6ab4f0', padding: '4px 12px', fontSize: 12, cursor: 'pointer',
              fontWeight: 500,
            }}
          >Auto Assign</button>
        </div>
      )}
      <table key={resetKey} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, color: '#e4e8ed' }}>
        <thead>
          <tr style={{ color: '#aeb6c2', borderBottom: '1px solid #28303b' }}>
            <th style={{ ...thStyle, textAlign: 'left' }}>Unit</th>
            <th style={{ ...thStyle, width: 90 }}>Callsign</th>
            <th style={{ ...thStyle, width: 60 }}>#</th>
            <th style={{ ...thStyle, width: 100 }}>STN L16</th>
          </tr>
        </thead>
        <tbody>
          {units.map((u) => (
            <tr key={u.unitId} style={{ borderBottom: '1px solid #191e26' }}>
              <td style={tdStyle}>
                <div style={{ fontSize: 14, color: '#c1c8d1', fontWeight: 500 }}>{u.name}</div>
                <div style={{ fontSize: 11, color: '#9ba5b2' }}>{u.type}</div>
              </td>
              <td style={tdStyle}>
                {locked ? <span style={{ fontFamily: "'B612 Mono', monospace", fontSize: 14 }}>{u.voiceCallsignLabel}</span> : (
                  <input defaultValue={u.voiceCallsignLabel} maxLength={3}
                    onBlur={(e) => handleChange(u.unitId, 'voiceCallsignLabel', e.target.value)}
                    style={inputSt} />
                )}
              </td>
              <td style={tdStyle}>
                {locked ? <span style={{ fontFamily: "'B612 Mono', monospace", fontSize: 14 }}>{u.voiceCallsignNumber}</span> : (
                  <input defaultValue={u.voiceCallsignNumber} maxLength={3}
                    onBlur={(e) => handleChange(u.unitId, 'voiceCallsignNumber', e.target.value)}
                    style={inputSt} />
                )}
              </td>
              <td style={tdStyle}>
                {locked ? <span style={{ fontFamily: "'B612 Mono', monospace", fontSize: 14, color: '#d29922' }}>{u.stnL16 || defaultStn(u)}</span> : (
                  <input defaultValue={defaultStn(u)} maxLength={5}
                    onBlur={(e) => handleChange(u.unitId, 'stnL16', e.target.value)}
                    style={{ ...inputSt, color: '#d29922' }} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FlightLoadoutContent({ groupName, locked }: { groupName: string; locked: boolean }) {
  const clientUnits = useMissionStore((s) => s.clientUnits);
  const pylonOptions = useMissionStore((s) => s.pylonOptions);
  const addEdit = useEditStore((s) => s.addEdit);
  const units = clientUnits.filter((u) => u.groupName === groupName);
  const [expandedPylon, setExpandedPylon] = useState<string | null>(null);
  const [pylonSettings, setPylonSettings] = useState<Record<string, Record<string, any>>>({});

  if (units.length === 0) return <div style={{ padding: 12, color: '#9ba5b2', fontSize: 12 }}>No client units in this group</div>;

  const handlePylonChange = (unitId: number, pylonNum: number, clsid: string) => {
    const unit = units.find((u) => u.unitId === unitId);
    if (!unit) return;
    const opts = pylonOptions[unit.type]?.[String(pylonNum)] as PylonInfo[] | undefined;
    const selected = opts?.find((o) => o.clsid === clsid);
    if (!selected && clsid !== '') return;

    addEdit({ unitId, field: 'pylonChange', value: { pylon: pylonNum, clsid, settings: {} } });

    const { clientUnits: all } = useMissionStore.getState();
    const updated = all.map((u) => {
      if (u.unitId !== unitId) return u;
      const existingPylon = u.pylons.find((p) => p.number === pylonNum);
      let newPylons: PylonInfo[];
      if (existingPylon) {
        newPylons = u.pylons.map((p) => {
          if (p.number !== pylonNum) return p;
          if (!selected) return { ...p, clsid: '', name: '<Empty>', shortName: '<Empty>', category: '' };
          return { ...p, clsid: selected.clsid, name: selected.name, shortName: selected.shortName, category: selected.category };
        });
      } else if (selected) {
        newPylons = [
          ...u.pylons,
          { number: pylonNum, clsid: selected.clsid, name: selected.name, shortName: selected.shortName, category: selected.category },
        ].sort((a, b) => a.number - b.number);
      } else {
        newPylons = u.pylons;
      }
      return { ...u, pylons: newPylons };
    });
    useMissionStore.getState().setClientUnits(updated);
    if (clsid) setExpandedPylon(`${unitId}-${pylonNum}`);
  };

  const handleSettings = (unitId: number, pylonNum: number, settings: Record<string, any>) => {
    const key = `${unitId}-${pylonNum}`;
    setPylonSettings((prev) => ({ ...prev, [key]: settings }));
    const pylon = units.find((u) => u.unitId === unitId)?.pylons.find((p) => p.number === pylonNum);
    if (pylon) {
      const value = { pylon: pylonNum, clsid: pylon.clsid, settings };
      addEdit({ unitId, field: 'pylonChange', value });
      const { sessionId: sid, sessionToken } = useMissionStore.getState();
      if (sid) sessionUnitEdit(sid, { unitId, field: 'pylonChange', groupName, value }, sessionToken || undefined).catch(() => {});
    }
  };

  const selSt: React.CSSProperties = {
    background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
    color: '#e4e8ed', fontSize: 13, padding: '5px 8px', flex: 1,
  };

  return (
    <div style={{ padding: 12 }}>
      {units.map((unit) => {
        const typeOpts = pylonOptions[unit.type] as Record<string, PylonInfo[]> | undefined;
        return (
          <div key={unit.unitId} style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#c1c8d1', marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{unit.name}</span>
              <span style={{ fontSize: 11, color: '#9ba5b2', fontFamily: "'B612 Mono', monospace" }}>
                Fuel:{Math.round(unit.fuel)}lbs FL:{unit.flare} CH:{unit.chaff}
              </span>
            </div>
            {(() => {
              const allStations = typeOpts ? Object.keys(typeOpts).map(Number).sort((a, b) => a - b) : unit.pylons.map((p) => p.number);
              const pylonMap = new Map(unit.pylons.map((p) => [p.number, p]));
              return allStations.map((stationNum) => {
                const pylon = pylonMap.get(stationNum) || { number: stationNum, clsid: '', name: '<Empty>', shortName: '<Empty>', category: '' };
                const opts = typeOpts?.[String(stationNum)] as PylonInfo[] | undefined;
                const byCategory = new Map<string, PylonInfo[]>();
                if (opts) for (const o of opts) {
                  const arr = byCategory.get(o.category || 'Other') || [];
                  arr.push(o); byCategory.set(o.category || 'Other', arr);
                }
                const key = `${unit.unitId}-${stationNum}`;
                const isExp = expandedPylon === key;

                return (
                  <div key={stationNum} style={{ marginBottom: 3 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ color: '#9ba5b2', fontSize: 12, fontFamily: "'B612 Mono', monospace", minWidth: 32 }}>S{stationNum}</span>
                      {locked ? (
                        <span style={{ fontSize: 13, color: '#c1c8d1' }}>{pylon.shortName}</span>
                      ) : (
                        <select value={pylon.clsid} onChange={(e) => handlePylonChange(unit.unitId, stationNum, e.target.value)} style={selSt}>
                          <option value="">&lt;Empty&gt;</option>
                          {Array.from(byCategory.entries()).map(([cat, items]) => (
                            <optgroup key={cat} label={cat}>
                              {items.map((o) => <option key={o.clsid} value={o.clsid}>{o.shortName}</option>)}
                            </optgroup>
                          ))}
                        </select>
                      )}
                      {pylon.clsid && !locked && (
                        <button onClick={() => setExpandedPylon(isExp ? null : key)}
                          style={{ background: 'transparent', border: 'none', color: isExp ? '#4a9eff' : '#37414f', cursor: 'pointer', fontSize: 10 }}>
                          {isExp ? '\u25B2' : '\u2699'}
                        </button>
                      )}
                    </div>
                    {isExp && pylon.clsid && (
                      <div style={{ marginLeft: 34 }}>
                        <LauncherSettingsPanel
                          clsid={pylon.clsid}
                          currentSettings={pylonSettings[key] || {}}
                          onChange={(s) => handleSettings(unit.unitId, stationNum, s)}
                        />
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Loiter / CAP-hold control — adds an Orbit task to a waypoint         */
/* ------------------------------------------------------------------ */

/** Read the current Orbit task off a waypoint's server-side `task` dict. */
function readOrbit(wp: Waypoint): { enabled: boolean; pattern: string; durationMin: number } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tasks = (wp as any)?.task?.params?.tasks;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let orbit: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (Array.isArray(tasks)) orbit = tasks.find((t: any) => t?.id === 'Orbit');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  else if (tasks && typeof tasks === 'object') orbit = Object.values(tasks).find((t: any) => t?.id === 'Orbit');
  if (!orbit) return { enabled: false, pattern: 'Race-Track', durationMin: 0 };
  const dur = orbit.stopCondition?.duration ?? 0;
  return { enabled: true, pattern: orbit.params?.pattern || 'Race-Track', durationMin: Math.round((dur || 0) / 60) };
}

function LoiterControl({ wp, wpIndex, locked, onLoiter }: {
  wp: Waypoint;
  wpIndex: number;
  locked: boolean;
  onLoiter: (i: number, p: { enabled: boolean; pattern?: string; durationMin?: number }) => void;
}) {
  const cur = readOrbit(wp);
  const [enabled, setEnabled] = useState(cur.enabled);
  const [pattern, setPattern] = useState(cur.pattern);
  const [durMin, setDurMin] = useState(cur.durationMin ? String(cur.durationMin) : '');
  useEffect(() => {
    const c = readOrbit(wp);
    setEnabled(c.enabled);
    setPattern(c.pattern);
    setDurMin(c.durationMin ? String(c.durationMin) : '');
  }, [wp]);

  const push = (en: boolean, pat: string, dm: string) =>
    onLoiter(wpIndex, { enabled: en, pattern: pat, durationMin: parseFloat(dm) || 0 });

  const lblStyle: React.CSSProperties = { display: 'block', color: '#434e5c', fontSize: 10, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.5 };
  const inStyle: React.CSSProperties = {
    background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
    color: '#e4e8ed', padding: '5px 6px', fontSize: 12, width: '100%',
    fontFamily: "'B612 Mono', monospace", boxSizing: 'border-box',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 6, borderTop: '1px solid #191e26' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#c1c8d1', cursor: locked ? 'default' : 'pointer' }}>
        <input type="checkbox" checked={enabled} disabled={locked}
          onChange={(e) => { setEnabled(e.target.checked); push(e.target.checked, pattern, durMin); }} />
        Loiter / orbit (CAP hold)
      </label>
      {enabled && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', paddingLeft: 22 }}>
          <label style={{ flex: 1 }}>
            <span style={lblStyle}>Pattern</span>
            <select value={pattern} disabled={locked}
              onChange={(e) => { setPattern(e.target.value); push(true, e.target.value, durMin); }}
              style={{ ...inStyle, padding: '4px 4px' }}>
              <option value="Race-Track">Race-Track</option>
              <option value="Circle">Circle</option>
            </select>
          </label>
          <label style={{ flex: 1 }}>
            <span style={lblStyle}>Loiter (min · 0=indef)</span>
            <input type="number" min={0} value={durMin} disabled={locked}
              onChange={(e) => setDurMin(e.target.value)}
              onBlur={() => push(true, pattern, durMin)}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              style={inStyle} />
          </label>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Waypoint detail panel — shown below route table when a WP selected  */
/* ------------------------------------------------------------------ */

function WaypointDetail({
  groupId,
  groupName: _groupName,
  waypoints,
  wpIndex,
  locked,
  onNavigate,
  onClose,
  onPropChange,
  onLoiter,
}: {
  groupId: number;
  groupName: string;
  waypoints: Waypoint[];
  wpIndex: number;
  locked: boolean;
  onNavigate: (idx: number) => void;
  onClose: () => void;
  onPropChange: (i: number, f: string, v: string | number | boolean) => void;
  onLoiter: (i: number, p: { enabled: boolean; pattern?: string; durationMin?: number }) => void;
}) {
  const wp = waypoints.find((w) => w.waypoint_number === wpIndex);
  const [note, setNoteState] = useState(() => getWpNote(groupId, wpIndex));

  // Sync notes when navigating
  useEffect(() => {
    setNoteState(getWpNote(groupId, wpIndex));
  }, [groupId, wpIndex]);

  const handleNoteChange = useCallback((val: string) => {
    setNoteState(val);
    setWpNote(groupId, wpIndex, val);
  }, [groupId, wpIndex]);

  // Keyboard nav
  const wpNumbers = waypoints
    .map((w) => w.waypoint_number)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const currentIdx = wpNumbers.indexOf(wpIndex);
  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx < wpNumbers.length - 1;

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft' && hasPrev) onNavigate(wpNumbers[currentIdx - 1]);
      if (e.key === 'ArrowRight' && hasNext) onNavigate(wpNumbers[currentIdx + 1]);
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onNavigate, hasPrev, hasNext, wpNumbers, currentIdx]);

  if (!wp) return null;

  const altFt = Math.round(metersToFeet(wp.altitude_m));
  const spdKts = Math.round(msToKnots(wp.speed_ms));
  const pos = wp.lat && wp.lon ? formatLatLon(wp.lat, wp.lon) : '';
  const legNm = wp.leg_distance_nm ? wp.leg_distance_nm.toFixed(1) : null;
  const legBrg = wp.leg_bearing_deg ? Math.round(wp.leg_bearing_deg) : null;
  const abbr = abbreviate(wp.waypoint_name);

  // Cumulative distance
  let cumulativeNm = 0;
  for (let i = 0; i <= currentIdx; i++) {
    const w = waypoints.find((ww) => ww.waypoint_number === wpNumbers[i]);
    if (w?.leg_distance_nm) cumulativeNm += w.leg_distance_nm;
  }

  const etaMin = wp.eta_seconds ? Math.round(wp.eta_seconds / 60) : null;

  const detailInputStyle: React.CSSProperties = {
    background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
    color: '#e4e8ed', fontSize: 13, padding: '5px 8px', width: '100%',
    fontFamily: "'B612 Mono', monospace", boxSizing: 'border-box' as const,
  };

  const detailLabel: React.CSSProperties = {
    display: 'block', color: '#434e5c', fontSize: 10, marginBottom: 3,
    fontWeight: 600, letterSpacing: 0.5, textTransform: 'uppercase' as const,
  };

  return (
    <div style={{
      borderTop: '1px solid #37414f',
      background: 'rgba(20, 24, 31, 0.6)',
    }}>
      {/* Nav header */}
      <div style={{
        display: 'flex', alignItems: 'center', padding: '8px 14px',
        borderBottom: '1px solid #28303b',
      }}>
        <button
          onClick={() => hasPrev && onNavigate(wpNumbers[currentIdx - 1])}
          disabled={!hasPrev}
          style={{
            background: 'none', border: '1px solid #28303b', borderRadius: 6,
            color: hasPrev ? '#4a9eff' : '#28303b',
            cursor: hasPrev ? 'pointer' : 'default',
            fontSize: 14, padding: '2px 8px', lineHeight: 1,
          }}
          title="Previous waypoint (←)"
        >◀</button>

        <div style={{ flex: 1, textAlign: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: '#e4e8ed' }}>
              WP{wpIndex}
            </span>
            {wp.waypoint_name && (
              <span style={{ color: '#9ba5b2', fontSize: 12 }}>
                {wp.waypoint_name}
              </span>
            )}
            {abbr && (
              <span style={{
                fontSize: 10, fontWeight: 700, fontFamily: "'B612 Mono', monospace",
                color: '#d29922', background: '#d2992215',
                padding: '1px 5px', borderRadius: 4,
                border: '1px solid #d2992230',
                letterSpacing: 1,
              }} title="4-char abbreviation">
                {abbr}
              </span>
            )}
          </div>
          <div style={{ fontSize: 10, color: '#434e5c', marginTop: 1 }}>
            {currentIdx + 1} of {wpNumbers.length}
          </div>
        </div>

        <button
          onClick={() => hasNext && onNavigate(wpNumbers[currentIdx + 1])}
          disabled={!hasNext}
          style={{
            background: 'none', border: '1px solid #28303b', borderRadius: 6,
            color: hasNext ? '#4a9eff' : '#28303b',
            cursor: hasNext ? 'pointer' : 'default',
            fontSize: 14, padding: '2px 8px', lineHeight: 1,
          }}
          title="Next waypoint (→)"
        >▶</button>

        <button
          onClick={onClose}
          style={{
            background: 'none', border: 'none', color: '#9ba5b2',
            cursor: 'pointer', fontSize: 13, marginLeft: 8, padding: '2px 4px',
          }}
          title="Close detail"
        >✕</button>
      </div>

      {/* Info strip */}
      <div style={{
        display: 'flex', gap: 0, borderBottom: '1px solid #28303b',
        background: 'rgba(20, 24, 31, 0.5)',
      }}>
        <DetailInfoCell label="ALT" value={`${altFt.toLocaleString()} ft`} sub={wp.altitude_type === 'BARO' ? 'MSL' : 'AGL'} />
        <DetailInfoCell label="SPD" value={`${spdKts} kts`} sub="GS" border />
        {legNm && <DetailInfoCell label="LEG" value={`${legNm} nm`} sub={legBrg !== null ? `${String(legBrg).padStart(3, '0')}°` : ''} border />}
        {cumulativeNm > 0 && <DetailInfoCell label="TOTAL" value={`${cumulativeNm.toFixed(1)} nm`} sub="" border />}
        {etaMin !== null && <DetailInfoCell label="ETA" value={`${etaMin} min`} sub="" border />}
      </div>

      {/* Coordinates */}
      {pos && (
        <div style={{
          padding: '4px 14px', borderBottom: '1px solid #28303b',
          fontFamily: "'B612 Mono', monospace", fontSize: 11, color: '#9ba5b2',
          background: 'rgba(20, 24, 31, 0.3)',
        }}>
          {pos}
        </div>
      )}

      {/* Edit fields */}
      <div style={{ padding: '8px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <label style={{ flex: 1 }}>
            <span style={detailLabel}>Name</span>
            <input
              key={`detail-name-${groupId}-${wpIndex}`}
              defaultValue={wp.waypoint_name}
              onBlur={(e) => onPropChange(wpIndex, 'name', e.target.value)}
              style={detailInputStyle}
              disabled={locked}
              placeholder="e.g. Target Alpha"
            />
          </label>
          <div style={{ width: 52, textAlign: 'center', paddingBottom: 1 }}>
            <span style={detailLabel}>ABBR</span>
            <div style={{
              background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
              padding: '5px 4px', fontSize: 13, fontFamily: "'B612 Mono', monospace",
              color: abbr ? '#d29922' : '#28303b', fontWeight: 700,
              letterSpacing: 1, textAlign: 'center',
            }}>
              {abbr || '----'}
            </div>
          </div>
          <label style={{ width: 70 }}>
            <span style={detailLabel}>Alt Type</span>
            <select
              key={`detail-alttype-${groupId}-${wpIndex}`}
              defaultValue={wp.altitude_type}
              onChange={(e) => onPropChange(wpIndex, 'alt_type', e.target.value)}
              style={{ ...detailInputStyle, padding: '4px 4px' }}
              disabled={locked}
            >
              <option value="BARO">MSL</option>
              <option value="RADIO">AGL</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <label style={{ flex: 1 }}>
            <span style={detailLabel}>Altitude (ft)</span>
            <input
              key={`detail-alt-${groupId}-${wpIndex}`}
              type="number"
              defaultValue={altFt}
              onBlur={(e) => onPropChange(wpIndex, 'alt', feetToMeters(parseFloat(e.target.value)))}
              style={detailInputStyle}
              disabled={locked}
            />
          </label>
          <label style={{ flex: 1 }}>
            <span style={detailLabel}>Speed (kts)</span>
            <input
              key={`detail-spd-${groupId}-${wpIndex}`}
              type="number"
              defaultValue={spdKts}
              onBlur={(e) => {
                const val = parseFloat(e.target.value);
                if (!isNaN(val)) onPropChange(wpIndex, 'speed', knotsToMs(val));
              }}
              style={detailInputStyle}
              disabled={locked}
            />
          </label>
        </div>

        {/* CAP / loiter — adds (or removes) an Orbit task on this waypoint */}
        {wp && <LoiterControl key={`loiter-${groupId}-${wpIndex}`} wp={wp} wpIndex={wpIndex} locked={locked} onLoiter={onLoiter} />}

        {locked && (
          <div style={{ fontSize: 10, color: '#56616f', textAlign: 'center', fontStyle: 'italic' }}>
            Read-only
          </div>
        )}
      </div>

      {/* Notes */}
      <div style={{ padding: '6px 14px 10px', borderTop: '1px solid #28303b' }}>
        <label>
          <span style={detailLabel}>Notes</span>
          <textarea
            value={note}
            onChange={(e) => handleNoteChange(e.target.value)}
            placeholder="IP, fence in, push point, threats nearby..."
            rows={2}
            style={{
              ...detailInputStyle,
              fontFamily: 'inherit',
              fontSize: 12,
              resize: 'vertical',
              minHeight: 32,
              lineHeight: 1.4,
            }}
          />
        </label>
      </div>
    </div>
  );
}

function DetailInfoCell({ label, value, sub, border }: { label: string; value: string; sub?: string; border?: boolean }) {
  return (
    <div style={{
      flex: 1, padding: '6px 8px', textAlign: 'center',
      borderLeft: border ? '1px solid #28303b' : 'none',
    }}>
      <div style={{ fontSize: 9, color: '#434e5c', fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase' as const }}>
        {label}
      </div>
      <div style={{ fontSize: 13, fontWeight: 600, color: '#e4e8ed', fontFamily: "'B612 Mono', monospace" }}>
        {value}
      </div>
      {sub && (
        <div style={{ fontSize: 9, color: '#9ba5b2' }}>{sub}</div>
      )}
    </div>
  );
}


function formatEte(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m < 60) return `${m}:${s.toString().padStart(2, '0')}`;
  const h = Math.floor(m / 60);
  return `${h}:${(m % 60).toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}
