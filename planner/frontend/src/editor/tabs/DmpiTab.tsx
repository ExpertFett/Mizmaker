/**
 * DMPI Tab — Designated Mean Points of Impact.
 *
 * Target designation points with coordinates, elevation, description,
 * and weapon delivery method. Session-only (not written to .miz).
 *
 * Coordinates can be entered manually OR picked on the map: hit the
 * 📍 button per row, the editor switches to the map tab and arms
 * pick-mode, you click anywhere → coords land in the row + the map
 * returns you here automatically.
 */

import { forward as toMGRS } from 'mgrs';
import { useDmpiStore, type Dmpi } from '../../store/dmpiStore';
import { metersToFeet, feetToMeters } from '../../utils/conversions';
import { TextInput } from '../../components/TextInput';
import { Select } from '../../components/Select';
import { DmpiMapPanel } from './DmpiMapPanel';
import { Icon } from '../../ui/Icon';

interface Props {
  /** Map-tab navigator. Set when the user starts picking on map so we
   *  can flip the editor to the map tab automatically. */
  onPickOnMap?: () => void;
}

function fmtMgrs(lat: number, lon: number): string {
  try {
    return toMGRS([lon, lat], 4);
  } catch {
    return '—';
  }
}

export function DmpiTab({ onPickOnMap }: Props = {}) {
  const dmpis = useDmpiStore((s) => s.dmpis);
  const pickingForId = useDmpiStore((s) => s.pickingForId);
  const add = useDmpiStore((s) => s.add);
  const update = useDmpiStore((s) => s.update);
  const remove = useDmpiStore((s) => s.remove);
  const autofillElevation = useDmpiStore((s) => s.autofillElevation);
  const startPicking = useDmpiStore((s) => s.startPicking);
  const cancelPicking = useDmpiStore((s) => s.cancelPicking);

  const handlePickOnMap = (id: string) => {
    startPicking(id);
    // We don't auto-switch to the main Map tab anymore — the embedded
    // DmpiMapPanel above accepts the pick click directly. The
    // onPickOnMap callback stays as an escape hatch for callers who
    // still want the old behavior (e.g. main-Map context menus that
    // hand off to DMPI), but the in-tab flow stays on this tab.
    // (v1.19.23)
    void onPickOnMap; // unused now, kept for prop-shape stability
  };

  return (
    <div style={{ maxWidth: 1200 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: '#e4e8ed' }}>
            DMPI — Designated Mean Points of Impact
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#9ba5b2' }}>
            Define target designation points for strike missions. Pick
            coordinates by clicking the map below — armed when you hit the
            <Icon name="pin" /> button on a row. Threats + airbases + bullseye are shown for
            reference.
          </p>
        </div>
        <button onClick={add} style={addBtn}>+ Add DMPI</button>
      </div>

      {/* Inline map (v1.19.23) — pick coords without leaving the tab. */}
      <DmpiMapPanel />

      {/* Picking-mode banner — only shows when a row is armed for map pick.
          Lets the user cancel from the DMPI tab too in case they want to
          back out without going to the map. */}
      {pickingForId && (
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 12,
            padding: '8px 12px', marginBottom: 12,
            background: '#0b0e12',
            border: '1px solid #2a5a8a',
            borderLeft: '3px solid #4a9eff',
            borderRadius: 6,
          }}
        >
          <span style={{ color: '#4a9eff', fontSize: 12, fontWeight: 700, letterSpacing: 0.5 }}>
            PICKING ON MAP
          </span>
          <span style={{ color: '#c1c8d1', fontSize: 13, flex: 1 }}>
            Click anywhere on the map to set coordinates for{' '}
            <strong style={{ color: '#e4e8ed' }}>
              {dmpis.find((d) => d.id === pickingForId)?.name ?? '—'}
            </strong>.
          </span>
          <button
            onClick={cancelPicking}
            style={{
              background: '#191e26', border: '1px solid #28303b', borderRadius: 4,
              color: '#9ba5b2', cursor: 'pointer', fontSize: 12, padding: '4px 10px',
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {dmpis.length === 0 ? (
        <div style={{
          padding: '40px 20px', textAlign: 'center',
          background: 'rgba(74, 158, 255, 0.04)',
          border: '1px solid #37414f', borderRadius: 8,
          color: '#9ba5b2', fontSize: 13,
        }}>
          No DMPIs defined. Click "+ Add DMPI" to create target designation points for your kneeboard.
        </div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '2px solid #28303b' }}>
              <th style={thStyle}>#</th>
              <th style={thStyle}>NAME</th>
              <th style={{ ...thStyle, width: 100 }}>LAT</th>
              <th style={{ ...thStyle, width: 100 }}>LON</th>
              <th style={{ ...thStyle, width: 70 }}>ELEV (ft)</th>
              <th style={{ ...thStyle, width: 130 }}>MGRS</th>
              <th style={thStyle}>DESCRIPTION</th>
              <th style={{ ...thStyle, width: 110 }}>WPN DELIVERY</th>
              <th style={{ ...thStyle, width: 55 }} title="Also render a second, much closer imagery card (~300 m frame at max zoom) so building-level detail is visible">ZOOM</th>
              <th style={{ ...thStyle, width: 40 }}></th>
              <th style={{ ...thStyle, width: 30 }}></th>
            </tr>
          </thead>
          <tbody>
            {dmpis.map((d: Dmpi, i: number) => (
              <tr key={d.id} style={{
                borderBottom: '1px solid #191e26',
                background: pickingForId === d.id ? 'rgba(74, 158, 255, 0.08)' : 'transparent',
              }}>
                <td style={{ ...tdStyle, textAlign: 'center', color: '#d29922', fontWeight: 700 }}>
                  {i + 1}
                </td>
                <td style={tdStyle}>
                  <TextInput size="sm" value={d.name}
                    onChange={(e) => update(d.id, { name: e.target.value })}
                    style={{ width: '95%', fontWeight: 600, color: '#e4e8ed' }} />
                </td>
                <td style={tdStyle}>
                  <TextInput size="sm" type="number" step="0.0001" value={d.lat || ''}
                    onChange={(e) => update(d.id, { lat: parseFloat(e.target.value) || 0 })}
                    onBlur={() => autofillElevation(d.id)}
                    style={{ width: '95%', fontFamily: "'B612 Mono', monospace" }} placeholder="N 00.0000" />
                </td>
                <td style={tdStyle}>
                  <TextInput size="sm" type="number" step="0.0001" value={d.lon || ''}
                    onChange={(e) => update(d.id, { lon: parseFloat(e.target.value) || 0 })}
                    onBlur={() => autofillElevation(d.id)}
                    style={{ width: '95%', fontFamily: "'B612 Mono', monospace" }} placeholder="E 00.0000" />
                </td>
                <td style={tdStyle}>
                  {/* Store keeps metres (what the cards convert from); this
                      column edits in FEET as labelled. Empty = auto-filled
                      with ground level once the point is placed. */}
                  <TextInput size="sm" type="number"
                    value={d.elevation ? Math.round(metersToFeet(d.elevation)) : ''}
                    onChange={(e) => update(d.id, { elevation: feetToMeters(parseInt(e.target.value, 10) || 0) })}
                    style={{ width: '95%', fontFamily: "'B612 Mono', monospace" }} />
                </td>
                <td style={{ ...tdStyle, fontFamily: "'B612 Mono', monospace", fontSize: 11, color: '#c1c8d1' }}>
                  {d.lat && d.lon ? fmtMgrs(d.lat, d.lon) : '—'}
                </td>
                <td style={tdStyle}>
                  <TextInput size="sm" value={d.description}
                    onChange={(e) => update(d.id, { description: e.target.value })}
                    style={{ width: '95%' }} placeholder="Target description" />
                </td>
                <td style={tdStyle}>
                  <Select size="sm" value={d.weaponDelivery}
                    onChange={(e) => update(d.id, { weaponDelivery: e.target.value })}
                    style={{ width: '95%' }}>
                    <option value="">—</option>
                    <option value="CCRP">CCRP</option>
                    <option value="CCIP">CCIP</option>
                    <option value="Dive Toss">Dive Toss</option>
                    <option value="Loft">Loft</option>
                    <option value="Level">Level</option>
                    <option value="LGB/Laser">LGB/Laser</option>
                    <option value="GPS/JDAM">GPS/JDAM</option>
                    <option value="Maverick">Maverick</option>
                    <option value="Strafe">Strafe</option>
                    <option value="Rockets">Rockets</option>
                  </Select>
                </td>
                <td style={{ ...tdStyle, textAlign: 'center' }}>
                  <input type="checkbox" checked={!!d.detailZoom}
                    onChange={(e) => update(d.id, { detailZoom: e.target.checked })}
                    title="Add a second, much closer target print (detail zoom card), with the mission's units drawn at their real size"
                    style={{ accentColor: '#d29922', cursor: 'pointer' }} />
                </td>
                <td style={tdStyle}>
                  <button
                    onClick={() => handlePickOnMap(d.id)}
                    title="Pick coordinates on the map"
                    style={{
                      ...pickBtn,
                      ...(pickingForId === d.id
                        ? { background: '#1a3050', borderColor: '#4a9eff', color: '#4a9eff' }
                        : {}),
                    }}
                  >
                    <Icon name="pin" />
                  </button>
                </td>
                <td style={tdStyle}>
                  <button onClick={() => remove(d.id)} style={xBtn}><Icon name="x" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const thStyle: React.CSSProperties = {
  textAlign: 'left', padding: '6px 8px',
  color: '#9ba5b2', fontSize: 11, fontWeight: 600,
  textTransform: 'uppercase', letterSpacing: 0.5,
};
const tdStyle: React.CSSProperties = {
  padding: '4px 6px', verticalAlign: 'top',
};
const addBtn: React.CSSProperties = {
  background: 'rgba(74, 158, 255, 0.12)', border: '1px solid rgba(74, 158, 255, 0.3)', borderRadius: 6,
  color: '#7cb8ff', cursor: 'pointer', fontSize: 13, fontWeight: 600,
  padding: '6px 14px', fontFamily: 'inherit', whiteSpace: 'nowrap', flexShrink: 0, marginLeft: 16,
};
const xBtn: React.CSSProperties = {
  background: 'transparent', border: 'none', color: '#9ba5b2',
  cursor: 'pointer', fontSize: 16, padding: '0 4px',
};
const pickBtn: React.CSSProperties = {
  background: '#191e26', border: '1px solid #28303b', borderRadius: 4,
  color: '#9ba5b2', cursor: 'pointer', fontSize: 14, padding: '2px 6px',
  fontFamily: 'inherit',
};
