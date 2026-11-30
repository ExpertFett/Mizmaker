/**
 * Join page — flight leads land here from an invite link.
 * URL: /join/{sessionId}?token={inviteToken}
 */

import { useState, useEffect } from 'react';
import { useMissionStore } from '../store/missionStore';
import { useAuthStore } from '../store/authStore';
import { setActiveTheater } from '../projection/dcsProjection';

export function JoinSession({ sessionId, token }: { sessionId: string; token: string }) {
  const loadMission = useMissionStore((s) => s.loadMission);
  const enterGuest = useAuthStore((s) => s.enterGuest);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Invite links bypass the landing/login gate per design. Without
    // this, the join fetch races against App.tsx's render: once
    // sessionId is set, the joinMatch branch falls through and the
    // `!user && !enteredAsGuest` check sends a fresh-tab visitor back
    // to LandingPage instead of into the MissionEditor. Mark the
    // session as guest entry immediately so the next render lands
    // in the editor. (v1.19.20 — audit fix #1)
    enterGuest();
    async function join() {
      try {
        const res = await fetch(`/api/sessions/${sessionId}/join?token=${token}`);
        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.error || 'Failed to join session');
        }
        const data = await res.json();
        setActiveTheater(data.theater);
        loadMission(data);
      } catch (e: any) {
        setError(e.message || 'Failed to join');
      } finally {
        setLoading(false);
      }
    }
    join();
  }, [sessionId, token, loadMission, enterGuest]);

  if (loading) {
    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <h2 style={{ color: '#4a9eff', margin: '0 0 12px' }}>Joining Session...</h2>
          <p style={{ color: '#9ba5b2', fontSize: 14 }}>Loading mission data</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <h2 style={{ color: '#d95050', margin: '0 0 12px' }}>Failed to Join</h2>
          <p style={{ color: '#c1c8d1', fontSize: 14 }}>{error}</p>
          <p style={{ color: '#9ba5b2', fontSize: 13, marginTop: 12 }}>
            The session may have expired or the invite link is invalid.
          </p>
        </div>
      </div>
    );
  }

  return null; // loadMission will trigger App to show MissionEditor
}

const containerStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  height: '100vh', background: '#0e1116', fontFamily: 'inherit',
};

const cardStyle: React.CSSProperties = {
  background: '#14181f', border: '1px solid #37414f', borderRadius: 10,
  padding: '30px 40px', textAlign: 'center', maxWidth: 400,
};
