/**
 * Invite management panel — mission maker generates invite links for flight leads.
 * Shows in the sidebar on the Map tab.
 */

import { useState, useCallback } from 'react';
import { useMissionStore } from '../store/missionStore';
import { isPlayerGroup } from '../utils/groups';
import { KneeboardQrButton } from './KneeboardQr';

// v1.19.63 — special select value used to flag "Co-Editor (no flight)"
// instead of a real groupName. Distinct sentinel string so it can never
// collide with a user-named group.
const CO_EDITOR_OPTION = '__co_editor__';

export function InviteManager() {
  const { sessionId, hostToken, groups } = useMissionStore();
  const [invites, setInvites] = useState<{ groupName: string; name: string; url: string; copied: boolean }[]>([]);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [participantName, setParticipantName] = useState('');

  const playerGroups = groups.filter((g) => isPlayerGroup(g));

  const handleCreateInvite = useCallback(async () => {
    if (!sessionId || !hostToken || !selectedGroup) return;

    const isCoEditor = selectedGroup === CO_EDITOR_OPTION;
    try {
      const res = await fetch(`/api/sessions/${sessionId}/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${hostToken}`,
        },
        body: JSON.stringify({
          // Co-editor invites omit groupName and signal the role
          // explicitly. Flight invites send the groupName as before.
          ...(isCoEditor
            ? { role: 'co_editor', participantName: participantName || 'Co-Editor' }
            : { groupName: selectedGroup, participantName: participantName || selectedGroup }
          ),
        }),
      });
      const data = await res.json();
      if (data.joinUrl) {
        const fullUrl = `${window.location.origin}${data.joinUrl}`;
        setInvites((prev) => [...prev, {
          groupName: isCoEditor ? '🛠 Co-Editor' : selectedGroup,
          name: participantName || (isCoEditor ? 'Co-Editor' : selectedGroup),
          url: fullUrl,
          copied: false,
        }]);
        setSelectedGroup('');
        setParticipantName('');
      }
    } catch (e) {
      console.error('Failed to create invite:', e);
    }
  }, [sessionId, hostToken, selectedGroup, participantName]);

  const copyUrl = (index: number) => {
    navigator.clipboard.writeText(invites[index].url);
    setInvites((prev) => prev.map((inv, i) => i === index ? { ...inv, copied: true } : inv));
    setTimeout(() => {
      setInvites((prev) => prev.map((inv, i) => i === index ? { ...inv, copied: false } : inv));
    }, 2000);
  };

  if (!hostToken) return null; // Only show for mission maker

  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, letterSpacing: '0.04em', marginBottom: 6 }}>
        Share session
      </div>

      {/* Create invite */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
        <select
          value={selectedGroup}
          onChange={(e) => setSelectedGroup(e.target.value)}
          style={selectStyle}
        >
          <option value="">Select flight or role…</option>
          {/* v1.19.63 — Co-Editor option for a second mission maker
              who needs to co-edit the .miz but isn't taking a flight.
              Pinned at the top of the list so it's easy to find. */}
          <option value={CO_EDITOR_OPTION}>🛠 Co-Editor (no flight)</option>
          {playerGroups.length > 0 && (
            <option disabled>──── FLIGHTS ────</option>
          )}
          {playerGroups.map((g) => (
            <option key={g.groupId} value={g.groupName}>{g.groupName}</option>
          ))}
        </select>
        <input
          placeholder={selectedGroup === CO_EDITOR_OPTION
            ? 'Co-editor name (optional)'
            : 'Flight lead name (optional)'}
          value={participantName}
          onChange={(e) => setParticipantName(e.target.value)}
          style={inputStyle}
        />
        <button
          onClick={handleCreateInvite}
          disabled={!selectedGroup}
          className="btn btn-block"
        >
          Generate invite link
        </button>
        {selectedGroup && selectedGroup !== CO_EDITOR_OPTION && (
          <KneeboardQrButton groupName={selectedGroup} />
        )}
      </div>

      {/* Active invites */}
      {invites.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {invites.map((inv, i) => (
            <div key={i} style={{
              background: '#191e26', border: '1px solid #28303b', borderRadius: 6,
              padding: '6px 8px', fontSize: 12,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: '#e4e8ed', fontWeight: 500 }}>{inv.groupName}</span>
                <span style={{ color: '#9ba5b2' }}>{inv.name}</span>
              </div>
              <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                <input
                  readOnly
                  value={inv.url}
                  style={{ ...inputStyle, flex: 1, fontSize: 11, color: '#9ba5b2' }}
                  onClick={(e) => (e.target as HTMLInputElement).select()}
                />
                <button
                  onClick={() => copyUrl(i)}
                  style={{
                    background: inv.copied ? '#1a4a2a' : '#28303b',
                    border: 'none', borderRadius: 4,
                    color: inv.copied ? '#3fb950' : '#c1c8d1',
                    cursor: 'pointer', fontSize: 11, padding: '3px 8px',
                  }}
                >
                  {inv.copied ? '✓' : 'Copy'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const selectStyle: React.CSSProperties = {
  background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 6,
  color: 'var(--text)', fontSize: 13, padding: '6px 8px',
};
const inputStyle: React.CSSProperties = {
  background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 6,
  color: 'var(--text)', fontSize: 13, padding: '6px 8px',
};
