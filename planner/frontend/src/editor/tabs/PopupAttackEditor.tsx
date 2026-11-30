/**
 * Profile editor for the Popup Attack kneeboard card.
 *
 * Mounted in the Kneeboard tab when cards.popupAttack is enabled. Lets the
 * planner define one or more attack profiles (Type 1 popup / lay-down), each
 * with target / popup / dive / release / ingress parameters. Renders as a
 * compact grid of inputs per profile + add/remove controls. The math lives
 * in utils/popupAttack.ts; the rendered card is kneeboard/PopupAttackCard.tsx.
 */

import { PopupProfileCanvas } from './PopupProfileCanvas';
import { computePopupAttack, defaultPopupAttack, ATTACK_TYPE_LABEL, ATTACK_TYPE_DESC, type PopupAttackInput, type AttackType } from '../../utils/popupAttack';
import { AIRCRAFT_PRESET_LABEL, AIRCRAFT_NOTES, applyAircraftPreset, type AircraftPreset } from '../../utils/popupAttackPresets';
import type { PopupLimits } from '../../utils/popupValidation';
import { Icon } from '../../ui/Icon';

interface Props {
  profiles: PopupAttackInput[];
  onChange: (next: PopupAttackInput[]) => void;
  /** Squadron popup limits, from the flight lead controls. */
  limits?: PopupLimits;
}

export function PopupAttackEditor({ profiles, onChange, limits }: Props) {
  const update = (i: number, patch: Partial<PopupAttackInput>) =>
    onChange(profiles.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));
  const remove = (i: number) => onChange(profiles.filter((_, idx) => idx !== i));
  const add = () => onChange([
    ...profiles,
    defaultPopupAttack(`Attack ${profiles.length + 1}`),
  ]);

  return (
    <div style={{ margin: '10px 0', padding: '10px 14px', background: '#14181f', border: '1px solid #28303b', borderRadius: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: '#e4e8ed' }}>
          Popup Attack Profiles
          <span style={{ color: '#7d8795', fontWeight: 400, marginLeft: 6 }}>— {profiles.length} defined (one card each)</span>
        </span>
        <button onClick={add} style={btn}>+ Add profile</button>
        {profiles.length > 0 && (
          <button
            onClick={() => { if (window.confirm(`Clear all ${profiles.length} popup attack profile(s)?`)) onChange([]); }}
            title="Clear every profile (also clears the localStorage backup)"
            style={{ ...btn, borderColor: '#5a3a3a', color: '#d95050' }}>
            Clear all
          </button>
        )}
      </div>
      <div style={{ fontSize: 10, color: '#56616f', marginBottom: 8, fontStyle: 'italic' }}>
        Profiles persist across page reloads + mission re-uploads (stored in your browser only).
      </div>
      {profiles.length === 0 && (
        <div style={{ fontSize: 11, color: '#d29922' }}>Add at least one profile, or the card produces nothing.</div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {profiles.map((p, i) => (
          <ProfileRow key={i} idx={i} profile={p} limits={limits} onPatch={(patch) => update(i, patch)} onRemove={() => remove(i)} />
        ))}
      </div>
    </div>
  );
}

function ProfileRow({ idx, profile, onPatch, onRemove, limits }: { idx: number; profile: PopupAttackInput; onPatch: (patch: Partial<PopupAttackInput>) => void; onRemove: () => void; limits?: PopupLimits }) {
  // Compute a quick TTT/totals readout so the planner sees the math reacting
  // as they edit the params — without having to flip to the preview.
  const prof = computePopupAttack(profile);
  return (
    <div style={{ border: '1px solid #28303b', borderRadius: 6, padding: 8, background: '#101419' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
        <span style={{ color: '#e8833a', fontSize: 11, fontWeight: 700 }}>#{idx + 1}</span>
        <input
          value={profile.name || ''} placeholder={`Attack ${idx + 1}`}
          onChange={(e) => onPatch({ name: e.target.value })}
          style={{ ...inp, width: 160, fontWeight: 600 }} />
        <select value={profile.attackType} onChange={(e) => onPatch({ attackType: e.target.value as AttackType })}
                style={{ ...inp, width: 140 }}>
          {(Object.keys(ATTACK_TYPE_LABEL) as AttackType[]).map((k) => (
            <option key={k} value={k}>{ATTACK_TYPE_LABEL[k]}</option>
          ))}
        </select>
        <select
          value={profile.aircraft || ''}
          onChange={(e) => onPatch({ aircraft: e.target.value || undefined })}
          title="Airframe preset — sets ingress/apex/release per NATOPS bracket"
          style={{ ...inp, width: 170 }}>
          <option value="">— Generic NATO —</option>
          {(Object.keys(AIRCRAFT_PRESET_LABEL) as AircraftPreset[]).map((k) => (
            <option key={k} value={k}>{AIRCRAFT_PRESET_LABEL[k]}</option>
          ))}
        </select>
        <button
          onClick={() => {
            // "Load airframe defaults" — bake the per-aircraft preset into the
            // editable fields so the planner sees the numbers update. Falls
            // back to the generic per-type baseline when no aircraft chosen.
            const seed = defaultPopupAttack(profile.name || `Attack ${idx + 1}`, profile.attackType, profile.aircraft);
            const d = applyAircraftPreset(seed, profile.aircraft as AircraftPreset | undefined);
            // Preserve the few "scenario" fields the planner has likely tuned
            // to the target (elev, run-in distance, offset) — only blow away
            // the geometry / speeds the airframe controls.
            onPatch({
              popupAltitudeFtMsl: d.popupAltitudeFtMsl,
              popupAngleDeg: d.popupAngleDeg,
              diveAngleDeg: d.diveAngleDeg,
              releaseAltitudeFtAgl: d.releaseAltitudeFtAgl,
              releaseSpeedKts: d.releaseSpeedKts,
              ingressAltitudeFtAgl: d.ingressAltitudeFtAgl,
              ingressSpeedKts: d.ingressSpeedKts,
              recoveryAltitudeFtAgl: d.recoveryAltitudeFtAgl,
              vipDistanceNm: d.vipDistanceNm,
            });
          }}
          title={profile.aircraft
            ? `Reset altitudes/angles/speeds to ${AIRCRAFT_PRESET_LABEL[profile.aircraft as AircraftPreset] || profile.aircraft} ${ATTACK_TYPE_LABEL[profile.attackType]} defaults`
            : `Reset altitudes/angles to generic defaults for ${ATTACK_TYPE_LABEL[profile.attackType]}`}
          style={{ ...btn, padding: '4px 7px', fontSize: 11 }}><Icon name="reset" /></button>
        <span style={{ flex: 1, fontSize: 11, color: '#7d8795', textAlign: 'right', minWidth: 200 }}>
          TTT ~{Math.round(prof.totals.timeToTargetSec)}s · popup {prof.totals.popupDistanceNm.toFixed(1)} NM · dive {prof.totals.diveDistanceNm.toFixed(1)} NM
        </span>
        <button onClick={onRemove} style={btnDel} title="Remove profile"><Icon name="x" /></button>
      </div>
      <div style={{ fontSize: 10, color: '#7d8795', marginBottom: 6, paddingLeft: 2 }}>{ATTACK_TYPE_DESC[profile.attackType]}</div>
      {profile.aircraft && AIRCRAFT_NOTES[profile.aircraft as AircraftPreset] && (
        <div style={{ fontSize: 10, color: '#7ab87a', marginBottom: 6, paddingLeft: 2, fontStyle: 'italic' }}>
          <Icon name="plane" /> {AIRCRAFT_PRESET_LABEL[profile.aircraft as AircraftPreset]}: {AIRCRAFT_NOTES[profile.aircraft as AircraftPreset]}
        </div>
      )}
      {/* Draw the profile, don't just type it. Handles write back into the
          same input the fields below edit, and the protocol checks render on
          the chart where they happen. */}
      <PopupProfileCanvas profile={profile} onPatch={onPatch} limits={limits} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, marginTop: 8 }}>
        <Field label="TGT elev (ft MSL)" v={profile.targetElevationFt} onChange={(n) => onPatch({ targetElevationFt: n })} />
        <Field label="VIP dist (NM)" v={profile.vipDistanceNm} onChange={(n) => onPatch({ vipDistanceNm: n })} step={0.5} />
        <Field label="Popup alt (ft MSL)" v={profile.popupAltitudeFtMsl} onChange={(n) => onPatch({ popupAltitudeFtMsl: n })} />
        <Field label="Popup ° " v={profile.popupAngleDeg} onChange={(n) => onPatch({ popupAngleDeg: n })} />
        <Field label="Offset °" v={profile.angleOffsetDeg} onChange={(n) => onPatch({ angleOffsetDeg: n })} />
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 10, color: '#7d8795', textTransform: 'uppercase', letterSpacing: 0.4 }}>Run-in</span>
          <div style={{ display: 'flex', border: '1px solid #28303b', borderRadius: 6, overflow: 'hidden', height: 27 }}
               title="Which side of the target axis the run-in is flown. Left = offset left, pull down turning right onto target (and vice-versa).">
            {(['left', 'right'] as const).map((s) => {
              const active = (profile.runInSide ?? 'left') === s;
              return (
                <button key={s} type="button" onClick={() => onPatch({ runInSide: s })}
                        style={{ flex: 1, background: active ? '#2a68b8' : '#0e1116', color: active ? '#fff' : '#7d8795',
                                 border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, fontFamily: 'inherit' }}>
                  {s === 'left' ? 'L' : 'R'}
                </button>
              );
            })}
          </div>
        </label>
        <Field label="Dive °" v={profile.diveAngleDeg} onChange={(n) => onPatch({ diveAngleDeg: n })} />
        <Field label="Release alt (ft AGL)" v={profile.releaseAltitudeFtAgl} onChange={(n) => onPatch({ releaseAltitudeFtAgl: n })} />
        <Field label="Release kt" v={profile.releaseSpeedKts} onChange={(n) => onPatch({ releaseSpeedKts: n })} />
        <Field label="Ingress alt (ft AGL)" v={profile.ingressAltitudeFtAgl} onChange={(n) => onPatch({ ingressAltitudeFtAgl: n })} />
        <Field label="Ingress kt" v={profile.ingressSpeedKts} onChange={(n) => onPatch({ ingressSpeedKts: n })} />
      </div>
    </div>
  );
}

function Field({ label, v, onChange, step = 1 }: { label: string; v: number; onChange: (n: number) => void; step?: number }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ fontSize: 10, color: '#7d8795', textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</span>
      <input type="number" value={v} step={step}
             onChange={(e) => onChange(Number(e.target.value))}
             style={inp} />
    </label>
  );
}

const inp: React.CSSProperties = {
  background: '#0e1116', border: '1px solid #28303b', borderRadius: 6,
  color: '#e4e8ed', fontSize: 12, padding: '5px 7px', fontFamily: 'inherit', outline: 'none',
};
const btn: React.CSSProperties = {
  background: '#1f2630', border: '1px solid #37414f', color: '#e4e8ed',
  padding: '4px 10px', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11,
};
const btnDel: React.CSSProperties = {
  background: 'transparent', border: '1px solid rgba(217, 80, 80, 0.32)', color: '#f08a84',
  width: 24, height: 22, borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, lineHeight: 1,
};
