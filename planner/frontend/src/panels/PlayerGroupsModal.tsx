import { useState } from 'react';
import { useMissionStore } from '../store/missionStore';
import { useMapStore } from '../store/mapStore';
import { metersToFeet, msToKnots } from '../utils/conversions';
import { getAircraftType, getFlightColor } from '../utils/groups';
import type { MissionGroup, Waypoint } from '../types/mission';

export function PlayerGroupsButton() {
  const [open, setOpen] = useState(false);
  const groups = useMissionStore((s) => s.groups);
  const playerGroups = groups.filter((g) =>
    g.units.some((u) => u.skill === 'Client' || u.skill === 'Player'),
  );

  if (playerGroups.length === 0) return null;

  return (
    <>
      <button
        className="btn btn-block"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{
          justifyContent: 'space-between', padding: '8px 12px', fontSize: 13,
          background: 'var(--accent-soft)', borderColor: 'rgba(74, 158, 255, 0.35)',
        }}
      >
        <span>
          <span aria-hidden="true" style={{ display: 'inline-block', width: 14, fontSize: 10, color: 'var(--accent)' }}>
            {open ? '\u25BE' : '\u25B8'}
          </span>
          Flights
        </span>
        <span style={{
          fontSize: 11, fontWeight: 600, color: 'var(--accent)',
          background: 'rgba(74, 158, 255, 0.16)', borderRadius: 999, padding: '1px 8px',
        }}>
          {playerGroups.length}
        </span>
      </button>
      {open && <PlayerFlightCards groups={playerGroups} />}
    </>
  );
}

function PlayerFlightCards({ groups }: { groups: MissionGroup[] }) {
  const selectGroup = useMissionStore((s) => s.selectGroup);
  const selectedGroupId = useMissionStore((s) => s.selectedGroupId);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
      {groups.map((g, i) => (
        <FlightCard
          key={g.groupId}
          group={g}
          color={getFlightColor(g, i)}
          isSelected={g.groupId === selectedGroupId}
          onSelect={() => selectGroup(g.groupId === selectedGroupId ? null : g.groupId)}
        />
      ))}
    </div>
  );
}

function FlightCard({ group, color, isSelected, onSelect }: {
  group: MissionGroup; color: string; isSelected: boolean; onSelect: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { hiddenGroupIds, toggleGroupVisibility } = useMapStore();
  const hidden = hiddenGroupIds.has(group.groupId);
  const airframe = getAircraftType(group);
  const clientCount = group.units.filter((u) => u.skill === 'Client' || u.skill === 'Player').length;
  const totalDist = group.waypoints.reduce((s, w) => s + (w.leg_distance_nm || 0), 0);

  const handleEye = (e: React.MouseEvent) => {
    e.stopPropagation();
    toggleGroupVisibility(group.groupId);
  };

  return (
    <div
      style={{
        background: isSelected ? 'rgba(255,255,255,0.05)' : '#14181f',
        border: `1px solid ${isSelected ? color : '#28303b'}`,
        borderRadius: 6,
        overflow: 'hidden',
        opacity: hidden ? 0.4 : 1,
      }}
    >
      {/* Header — click to select on map */}
      <div
        onClick={onSelect}
        style={{
          padding: '8px 10px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          cursor: 'pointer',
          borderLeft: `3px solid ${color}`,
        }}
      >
        <div>
          <span style={{ fontWeight: 600, color: '#e4e8ed', fontSize: 14 }}>{group.groupName}</span>
          <span style={{ color: '#9ba5b2', fontSize: 12, marginLeft: 8 }}>{airframe}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: '#9ba5b2', fontSize: 12 }}>{clientCount} slots</span>
          <button
            onClick={handleEye}
            title={hidden ? 'Show route' : 'Hide route'}
            style={{
              background: 'transparent', border: 'none', cursor: 'pointer',
              fontSize: 15, color: hidden ? '#37414f' : '#9ba5b2', padding: '0 2px', lineHeight: 1,
            }}
          >
            {hidden ? '\u25CB' : '\u25C9'}
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}
            style={{
              background: 'transparent', border: 'none', color: '#9ba5b2',
              cursor: 'pointer', fontSize: 12, padding: '2px 4px',
            }}
          >
            {expanded ? '\u25B2' : '\u25BC'}
          </button>
        </div>
      </div>

      {/* Compact route summary — always visible */}
      <div style={{ padding: '0 10px 6px 13px', fontSize: 12, color: '#9ba5b2', display: 'flex', gap: 8 }}>
        <span>{group.task}</span>
        <span>{group.waypoints.length} WPs</span>
        <span>{totalDist.toFixed(0)} nm</span>
        {group.frequency ? <span>{group.frequency.toFixed(1)} MHz</span> : null}
      </div>

      {/* Expanded waypoint list */}
      {expanded && (
        <div style={{ borderTop: '1px solid #28303b', maxHeight: 200, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, color: '#e4e8ed' }}>
            <tbody>
              {group.waypoints.map((wp) => (
                <CompactWpRow key={wp.waypoint_number} wp={wp} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CompactWpRow({ wp }: { wp: Waypoint }) {
  const altFt = Math.round(metersToFeet(wp.altitude_m));
  const spdKts = Math.round(msToKnots(wp.speed_ms));
  const distNm = wp.leg_distance_nm?.toFixed(1) || '-';
  const brg = wp.leg_bearing_deg ? `${Math.round(wp.leg_bearing_deg)}\u00B0` : '-';
  const isWp0 = wp.waypoint_number === 0;

  return (
    <tr style={{ borderBottom: '1px solid #14181f', opacity: isWp0 ? 0.4 : 1 }}>
      <td style={{ padding: '3px 6px', fontFamily: "'B612 Mono', monospace", color: '#9ba5b2', width: 24 }}>{wp.waypoint_number}</td>
      <td style={{ padding: '3px 6px' }}>{wp.waypoint_name}</td>
      <td style={{ padding: '3px 6px', textAlign: 'right', fontFamily: "'B612 Mono', monospace" }}>{altFt}</td>
      <td style={{ padding: '3px 6px', textAlign: 'right', fontFamily: "'B612 Mono', monospace", color: '#9ba5b2' }}>{spdKts || '-'}</td>
      <td style={{ padding: '3px 6px', textAlign: 'right', fontFamily: "'B612 Mono', monospace", color: '#9ba5b2' }}>{distNm}</td>
      <td style={{ padding: '3px 6px', textAlign: 'right', fontFamily: "'B612 Mono', monospace", color: '#9ba5b2' }}>{brg}</td>
    </tr>
  );
}
