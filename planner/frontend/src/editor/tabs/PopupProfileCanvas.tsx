/**
 * Drag-to-build side profile for a popup attack.
 *
 * The numeric editor beside this can already set every parameter, but nobody
 * plans an attack by typing an apex altitude — you draw the profile and read
 * the numbers off it. This renders the computed geometry as a side view and
 * puts handles on the points a planner actually reasons about, writing the
 * drag back into the same PopupAttackInput the form edits. Both views stay
 * live against one source of truth.
 *
 * What each handle means:
 *   IP / AP vertical   → ingress altitude (both sit on the run-in)
 *   PDP     vertical   → apex altitude
 *           horizontal → climb angle (back-solved from the AP→apex leg)
 *   RP      vertical   → release altitude
 *           horizontal → dive angle (back-solved from the apex→release leg)
 *   TGT     horizontal → run-in distance from the action point to the target
 *
 * Each handle is constrained to the axis its point can actually move along.
 * IP and AP are pinned horizontally by the chart, so letting them take a
 * horizontal drag meant the value changed while the dot sat still — which
 * reads as a handle that does not work.
 *
 * Angles are back-solved rather than dragged directly because the leg on
 * screen IS the angle — moving the release point further out and expecting
 * the dive angle to stay put would make the drawing lie about the geometry.
 *
 * Findings from popupValidation are drawn on the profile, so an unflyable
 * pull-out shows up as a red handle where it happens rather than as a line
 * of text somewhere else.
 */

import { useRef, useState, useCallback, useEffect } from 'react';
import {
  computePopupAttack, type PopupAttackInput, type AttackPoint,
} from '../../utils/popupAttack';
import {
  validatePopupAttack, DEFAULT_POPUP_LIMITS,
  type PopupFinding, type PopupLimits,
} from '../../utils/popupValidation';
import { Icon } from '../../ui/Icon';

const FT_PER_NM = 6076.115;

const W = 620;
const H = 260;
const PAD = { left: 52, right: 16, top: 14, bottom: 30 };

/** Handles the planner can grab, keyed by the profile point they sit on. */
type HandleId = 'IP' | 'AP' | 'PDP' | 'RP' | 'TGT';

/**
 * Which way each handle can actually move.
 *
 * The chart pins IP at 0 NM and AP at a fixed run-in offset, so those two
 * cannot follow a horizontal drag no matter what the drag sets — pulling them
 * sideways changed a number while the dot stayed put, which reads as a broken
 * handle. Constrain each to the axis its point can genuinely move along, and
 * let the cursor say so.
 */
const AXIS: Record<HandleId, 'x' | 'y' | 'xy'> = {
  IP: 'y',     // ingress altitude; the marker is a fixed run-in reference
  AP: 'y',     // shares the ingress altitude, pinned in range
  PDP: 'xy',   // apex altitude + climb angle
  RP: 'xy',    // release altitude + dive angle
  TGT: 'x',    // run-in distance — the target is what moves, not the AP
};

const CURSOR: Record<'x' | 'y' | 'xy', string> = {
  x: 'ew-resize', y: 'ns-resize', xy: 'move',
};

interface Props {
  profile: PopupAttackInput;
  onPatch: (patch: Partial<PopupAttackInput>) => void;
  /** Squadron protocol limits. The card documents itself as a check your SOP
   *  overrides; this is what makes that true. */
  limits?: PopupLimits;
}

/** Degrees of a leg rising `vertFt` over `horizNm`, clamped to something a
 *  jet could fly so a drag past the target cannot produce a 0° or 90° leg. */
function legAngleDeg(vertFt: number, horizNm: number, min: number, max: number): number {
  const horizFt = Math.max(1, horizNm) * FT_PER_NM;
  const deg = (Math.atan2(Math.max(0, vertFt), horizFt) * 180) / Math.PI;
  return Math.min(max, Math.max(min, Math.round(deg)));
}

export function PopupProfileCanvas({ profile, onPatch, limits = DEFAULT_POPUP_LIMITS }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<HandleId | null>(null);

  const computed = computePopupAttack(profile);
  const findings = validatePopupAttack(profile, limits);
  const pts = computed.points;

  // --- scales ----------------------------------------------------------
  const maxDist = Math.max(1, ...pts.map((p) => p.distanceNm));
  const maxAlt = Math.max(profile.popupAltitudeFtMsl, ...pts.map((p) => p.altitudeFtMsl)) * 1.12;
  const minAlt = Math.min(profile.targetElevationFt, ...pts.map((p) => p.altitudeFtMsl));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const xOf = (nm: number) => PAD.left + (nm / maxDist) * plotW;
  const yOf = (ft: number) => PAD.top + plotH - ((ft - minAlt) / Math.max(1, maxAlt - minAlt)) * plotH;
  const nmOf = (x: number) => ((x - PAD.left) / plotW) * maxDist;
  const ftOf = (y: number) => minAlt + ((PAD.top + plotH - y) / plotH) * Math.max(1, maxAlt - minAlt);

  const at = (label: string): AttackPoint | undefined => pts.find((p) => p.label === label);

  // --- drag ------------------------------------------------------------
  const applyDrag = useCallback((id: HandleId, nm: number, ft: number) => {
    const tElev = profile.targetElevationFt;
    const ap = pts.find((p) => p.label === 'AP');
    const pdp = pts.find((p) => p.label === 'PDP');

    switch (id) {
      case 'IP':
        // Vertical only — the IP marker is a fixed 5 NM of run-in for context.
        onPatch({ ingressAltitudeFtAgl: Math.max(0, Math.round((ft - tElev) / 50) * 50) });
        break;

      case 'AP':
        // AP sits at the ingress altitude, so vertically it is the same
        // control as IP. Horizontal is handled by TGT, which is the point
        // that actually moves when the run-in distance changes.
        onPatch({ ingressAltitudeFtAgl: Math.max(0, Math.round((ft - tElev) / 50) * 50) });
        break;

      case 'TGT': {
        // Distance from the action point out to the target.
        const ap2 = pts.find((p) => p.label === 'AP');
        const fromAp = nm - (ap2?.distanceNm ?? 0);
        onPatch({ vipDistanceNm: Math.max(0.5, Math.round(fromAp * 2) / 2) });
        break;
      }

      case 'PDP': {
        // Apex altitude, and the climb angle implied by where it now sits
        // relative to the action point.
        const apexMsl = Math.max(tElev + profile.ingressAltitudeFtAgl + 100,
                                 Math.round(ft / 100) * 100);
        const patch: Partial<PopupAttackInput> = { popupAltitudeFtMsl: apexMsl };
        if (ap) {
          patch.popupAngleDeg = legAngleDeg(
            apexMsl - ap.altitudeFtMsl, nm - ap.distanceNm, 5, 60);
        }
        onPatch(patch);
        break;
      }

      case 'RP': {
        // Release altitude, and the dive angle implied by the leg down from
        // the apex.
        const relAgl = Math.max(0, Math.round((ft - tElev) / 100) * 100);
        const patch: Partial<PopupAttackInput> = { releaseAltitudeFtAgl: relAgl };
        if (pdp) {
          patch.diveAngleDeg = legAngleDeg(
            pdp.altitudeFtMsl - (tElev + relAgl), nm - pdp.distanceNm, 5, 75);
        }
        onPatch(patch);
        break;
      }
    }
  }, [profile, pts, onPatch]);

  const moveFrom = useCallback((clientX: number, clientY: number) => {
    if (!dragging || !svgRef.current) return;
    const r = svgRef.current.getBoundingClientRect();
    // The SVG scales to its container, so client px must be mapped back
    // through the viewBox before they mean anything in chart units.
    const x = ((clientX - r.left) / r.width) * W;
    const y = ((clientY - r.top) / r.height) * H;
    const p = pts.find((q) => q.label === dragging);
    const axis = AXIS[dragging];
    // Feed the point's own value back on the axis it cannot move along, so a
    // slightly-off drag never nudges the other parameter.
    applyDrag(
      dragging,
      axis === 'y' ? (p?.distanceNm ?? nmOf(x)) : nmOf(x),
      axis === 'x' ? (p?.altitudeFtMsl ?? ftOf(y)) : ftOf(y),
    );
  }, [dragging, pts, applyDrag, nmOf, ftOf]);

  // Track on the window while dragging: releasing or sliding outside the
  // chart used to strand the drag, because the handlers lived on the SVG.
  useEffect(() => {
    if (!dragging) return;
    const move = (e: MouseEvent) => { e.preventDefault(); moveFrom(e.clientX, e.clientY); };
    const up = () => setDragging(null);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [dragging, moveFrom]);

  // --- findings, by the handle they belong to ---------------------------
  const fieldToHandle: Partial<Record<PopupFinding['field'], HandleId>> = {
    ingressAltitudeFtAgl: 'IP',
    vipDistanceNm: 'AP',
    popupAltitudeFtMsl: 'PDP',
    popupAngleDeg: 'PDP',
    releaseAltitudeFtAgl: 'RP',
    diveAngleDeg: 'RP',
  };
  const handleLevel = (id: HandleId): 'error' | 'caution' | null => {
    const mine = findings.filter((f) => fieldToHandle[f.field] === id);
    if (mine.some((f) => f.level === 'error')) return 'error';
    return mine.length ? 'caution' : null;
  };
  const HANDLE_COLOR = { error: '#e06666', caution: '#e0b566' } as const;

  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.distanceNm)},${yOf(p.altitudeFtMsl)}`).join(' ');
  const groundY = yOf(profile.targetElevationFt);

  const handles: HandleId[] = profile.attackType === 'type1'
    || profile.attackType === 'type2' || profile.attackType === 'type3'
    ? ['IP', 'AP', 'PDP', 'RP', 'TGT']
    : ['IP', 'AP', 'RP', 'TGT'];

  return (
    <div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        style={{
          width: '100%', background: '#0b0e12', border: '1px solid #232a35',
          borderRadius: 6, cursor: dragging ? 'grabbing' : 'default',
          touchAction: 'none', userSelect: 'none',
        }}
      >
        {/* altitude gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const ft = minAlt + f * (maxAlt - minAlt);
          return (
            <g key={f}>
              <line x1={PAD.left} x2={W - PAD.right} y1={yOf(ft)} y2={yOf(ft)}
                    stroke="#1c222b" strokeWidth={1} />
              <text x={PAD.left - 6} y={yOf(ft) + 4} fill="#6a7482" fontSize={10} textAnchor="end">
                {Math.round(ft / 100) * 100 >= 1000
                  ? `${(Math.round(ft / 100) / 10).toFixed(1)}k`
                  : Math.round(ft / 100) * 100}
              </text>
            </g>
          );
        })}

        {/* ground */}
        <line x1={PAD.left} x2={W - PAD.right} y1={groundY} y2={groundY}
              stroke="#5a4a3a" strokeWidth={2} />

        {/* the profile itself */}
        <path d={path} fill="none" stroke="#7aa7ff" strokeWidth={2} />

        {/* distance axis */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text key={f} x={xOf(f * maxDist)} y={H - 10} fill="#6a7482" fontSize={10} textAnchor="middle">
            {(f * maxDist).toFixed(1)}
          </text>
        ))}
        <text x={PAD.left} y={H - 10} fill="#434e5c" fontSize={9} textAnchor="start" />

        {/* fixed markers the planner does not drag */}
        {['REC'].map((label) => {
          const p = at(label);
          if (!p) return null;
          return (
            <g key={label}>
              <circle cx={xOf(p.distanceNm)} cy={yOf(p.altitudeFtMsl)} r={3} fill="#7d8795" />
              <text x={xOf(p.distanceNm)} y={yOf(p.altitudeFtMsl) - 8}
                    fill="#7d8795" fontSize={10} textAnchor="middle">{label}</text>
            </g>
          );
        })}

        {/* draggable handles */}
        {handles.map((id) => {
          const p = at(id);
          if (!p) return null;
          const level = handleLevel(id);
          const color = level ? HANDLE_COLOR[level] : '#7aa7ff';
          return (
            <g key={id}
               onMouseDown={(e) => { e.preventDefault(); setDragging(id); }}
               style={{ cursor: CURSOR[AXIS[id]] }}>
              {/* Generous invisible target — a 5px dot is hard to grab. */}
              <circle cx={xOf(p.distanceNm)} cy={yOf(p.altitudeFtMsl)} r={14} fill="transparent" />
              <circle cx={xOf(p.distanceNm)} cy={yOf(p.altitudeFtMsl)} r={6}
                      fill={dragging === id ? color : '#0b0e12'}
                      stroke={color} strokeWidth={2} />
              {/* Axis hint: a short bar through the handle showing which way
                  it moves. Without it, a handle that only takes vertical drag
                  looks identical to one that takes both. */}
              {AXIS[id] === 'y' && (
                <line x1={xOf(p.distanceNm)} y1={yOf(p.altitudeFtMsl) - 10}
                      x2={xOf(p.distanceNm)} y2={yOf(p.altitudeFtMsl) + 10}
                      stroke={color} strokeWidth={1} opacity={0.5} />
              )}
              {AXIS[id] === 'x' && (
                <line x1={xOf(p.distanceNm) - 10} y1={yOf(p.altitudeFtMsl)}
                      x2={xOf(p.distanceNm) + 10} y2={yOf(p.altitudeFtMsl)}
                      stroke={color} strokeWidth={1} opacity={0.5} />
              )}
              <text x={xOf(p.distanceNm)} y={yOf(p.altitudeFtMsl) - 12}
                    fill={color} fontSize={11} fontWeight={600} textAnchor="middle">{id}</text>
            </g>
          );
        })}
      </svg>

      <div style={{ display: 'flex', justifyContent: 'space-between',
                    fontSize: 10, color: '#6a7482', padding: '3px 2px 0' }}>
        <span>Drag IP / AP / PDP / RP / TGT. Bars show which way a handle moves.</span>
        <span>
          {Math.round(profile.popupAngleDeg)}° climb · {Math.round(profile.diveAngleDeg)}° dive
        </span>
      </div>

      <PopupFindingsList findings={findings} />
    </div>
  );
}

/** Findings under the chart. Errors first — a profile that cannot be flown
 *  matters more than one that is merely unusual. */
export function PopupFindingsList({ findings }: { findings: PopupFinding[] }) {
  if (findings.length === 0) {
    return (
      <div style={{ fontSize: 11, color: '#7fd97f', padding: '6px 2px 0' }}>
        ✔ Within protocol — geometry closes, pull-out clears, angles in bracket.
      </div>
    );
  }
  const ordered = [...findings].sort(
    (a, b) => Number(b.level === 'error') - Number(a.level === 'error'));
  return (
    <div style={{ padding: '6px 0 0', display: 'flex', flexDirection: 'column', gap: 3 }}>
      {ordered.map((f, i) => (
        <div key={i} style={{
          fontSize: 11, lineHeight: 1.35,
          color: f.level === 'error' ? '#e06666' : '#e0b566',
          display: 'flex', gap: 6,
        }}>
          <span style={{ fontWeight: 700, flexShrink: 0 }}>
            <Icon name={f.level === 'error' ? 'x-circle' : 'warning'} />
          </span>
          <span>{f.message}</span>
        </div>
      ))}
    </div>
  );
}
