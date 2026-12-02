import { useEffect, useState, type ReactNode } from 'react';
import { useMissionStore } from './store/missionStore';
import { useEditStore } from './store/editStore';
import { useAuthStore } from './store/authStore';
import { UploadPanel } from './panels/UploadPanel';
import { LandingPage } from './panels/LandingPage';
import { MissionEditor } from './editor/MissionEditor';
import { JoinSession } from './session/JoinSession';
import { PhoneKneeboard } from './session/PhoneKneeboard';
import { DiscordButton } from './panels/DiscordButton';
import { LiveTerminal } from './editor/live/LiveTerminal';
import { AtcView } from './editor/atc/AtcView';
import { CampaignView } from './editor/campaign/CampaignView';
import { LiveErrorBoundary } from './editor/live/LiveErrorBoundary';
import { GuidePanel } from './panels/GuidePanel';
import { HelpButton } from './panels/HelpButton';

export default function App() {
  const sessionId = useMissionStore((s) => s.sessionId);
  const role = useMissionStore((s) => s.role);
  const user = useAuthStore((s) => s.user);
  const checked = useAuthStore((s) => s.checked);
  const enteredAsGuest = useAuthStore((s) => s.enteredAsGuest);
  const checkMe = useAuthStore((s) => s.checkMe);

  // Capture the OAuth result param ONCE (before the effect cleans the URL, and
  // stable across the re-render that checkMe triggers) so the landing page can
  // reliably surface a login error.
  const [authError] = useState(() => new URLSearchParams(window.location.search).get('auth_error'));
  const [authDetail] = useState(() => new URLSearchParams(window.location.search).get('detail'));
  // Guide overlay — opens on `?guide=1` or via the floating Help button.
  const [guideOpen, setGuideOpen] = useState(() => new URLSearchParams(window.location.search).get('guide') === '1');

  useEffect(() => {
    checkMe();
    // Strip the OAuth result params so they don't linger in the URL/bookmarks.
    const u = new URL(window.location.href);
    if (u.searchParams.has('auth') || u.searchParams.has('auth_error') || u.searchParams.has('detail')) {
      u.searchParams.delete('auth');
      u.searchParams.delete('auth_error');
      u.searchParams.delete('detail');
      window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    }
  }, [checkMe]);

  // Adopt the new session into the editStore whenever sessionId changes.
  // This restores any persisted edits keyed to that session (so an
  // accidental browser refresh no longer wipes pending work) and prunes
  // stale localStorage entries for missions the user has moved on from.
  // (v1.19.21 audit fix #B)
  useEffect(() => {
    useEditStore.getState().setSessionForEdits(sessionId);
  }, [sessionId]);

  // beforeunload guard — if the user has staged edits, warn before
  // refresh / tab-close. Browsers ignore the message string in modern
  // versions but still show a generic "leave site?" dialog when
  // preventDefault() runs. (v1.19.21 audit fix #B)
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      const { edits } = useEditStore.getState();
      if (edits.length === 0) return;
      e.preventDefault();
      // Older browsers honor returnValue; modern browsers show a generic.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  // Check if this is a join URL: /join/{sessionId}?token={token}
  const path = window.location.pathname;
  const joinMatch = path.match(/^\/join\/([a-f0-9-]+)/);
  const joinToken = new URLSearchParams(window.location.search).get('token');
  // ?live=1 → go straight to LiveTerminal without a .miz (Olympus groups don't
  // need a mission). Honoured only when there's no editor session active.
  const liveStandalone = new URLSearchParams(window.location.search).get('live') === '1';
  // ?atc=1 → the ATC tab without a .miz: a controller only needs the server.
  const atcStandalone = new URLSearchParams(window.location.search).get('atc') === '1';
  // ?campaign=1 → the Campaign workspace without a .miz: it brings its own missions.
  const campaignStandalone = new URLSearchParams(window.location.search).get('campaign') === '1';

  // Pick the active view. The Discord button is rendered alongside ALL views
  // (below) so it's visible everywhere in the program.
  let view: ReactNode;
  // Help + Discord float bottom-right on pages that have no bar of their own.
  let floatingButtons = !sessionId;
  if (joinMatch && joinToken && !sessionId) {
    // Invite links bypass the landing/login gate — straight into the session.
    view = <JoinSession sessionId={joinMatch[1]} token={joinToken} />;
  } else if (!checked && !enteredAsGuest) {
    // Wait for the auth probe (avoids a landing-page flash for logged-in users
    // on refresh). Returning guests skip the wait.
    view = <div style={{ height: '100vh', background: '#0b0e12' }} />;
  } else if (!user && !enteredAsGuest) {
    // Gate: landing/login page until the user logs in or chooses guest.
    view = <LandingPage authError={authError} authDetail={authDetail} />;
  } else if (!sessionId && liveStandalone) {
    view = <LiveStandalone />;
  } else if (!sessionId && atcStandalone) {
    view = <AtcStandalone />;
  } else if (!sessionId && campaignStandalone) {
    view = <CampaignStandalone />;
  } else if (!sessionId) {
    view = <UploadPanel onOpenGuide={() => setGuideOpen(true)} />;
    floatingButtons = false;
  } else if (role === 'viewer') {
    // Kneeboard QR link — read-only phone view of one flight's cards.
    view = <PhoneKneeboard />;
  } else {
    view = <MissionEditor />;
  }

  // Strip `?guide=1` from the URL once we've consumed it so it doesn't keep
  // reopening on every refresh.
  useEffect(() => {
    if (guideOpen) {
      const u = new URL(window.location.href);
      if (u.searchParams.has('guide')) {
        u.searchParams.delete('guide');
        window.history.replaceState({}, '', u.toString());
      }
    }
  }, [guideOpen]);

  return (
    <>
      {view}
      {/* v1.19.74 PREVIEW — DiscordButton + HelpButton hidden in the
          editor view. MissionDataStrip renders them as text links in
          the top bar instead. They still surface here so the LANDING
          page (no editor strip) keeps them. */}
      {floatingButtons && <DiscordButton />}
      {floatingButtons && <HelpButton onClick={() => setGuideOpen(true)} />}
      {guideOpen && <GuidePanel onClose={() => setGuideOpen(false)} />}
    </>
  );
}

/** The Campaign workspace with no mission loaded (?campaign=1). */
function CampaignStandalone() {
  const back = () => {
    const u = new URL(window.location.href);
    u.searchParams.delete('campaign');
    window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    window.location.reload();
  };
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: '#0b0e12' }}>
      <div style={{ padding: '10px 16px', borderBottom: '1px solid #1c222b', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
        <button onClick={back} style={{ background: 'transparent', border: '1px solid #37414f', color: '#c1c8d1', padding: '6px 14px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, borderRadius: 6 }}>← Back to Upload</button>
        <span style={{ fontSize: 13, color: '#7d8795' }}>Campaign · no mission loaded</span>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <CampaignView />
      </div>
    </div>
  );
}

/** The ATC tab with no mission loaded (?atc=1): same header as LiveStandalone. */
function AtcStandalone() {
  const go = (to: 'upload' | 'live') => {
    const u = new URL(window.location.href);
    u.searchParams.delete('atc');
    if (to === 'live') u.searchParams.set('live', '1');
    window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    window.location.reload();
  };
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: '#0b0e12' }}>
      <div style={{ padding: '10px 16px', borderBottom: '1px solid #1c222b', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
        <button onClick={() => go('upload')} style={{ background: 'transparent', border: '1px solid #37414f', color: '#c1c8d1', padding: '6px 14px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, borderRadius: 6 }}>← Back to Upload</button>
        <span style={{ fontSize: 13, color: '#7d8795' }}>ATC · no mission loaded</span>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        <AtcView onOpenLive={() => go('live')} />
      </div>
    </div>
  );
}

/** Wrapper around LiveTerminal for the no-mission entry path (?live=1): adds a
 *  small "Back to Upload" header so the user can return to the file picker
 *  without manually editing the URL. */
function LiveStandalone() {
  const back = () => {
    const u = new URL(window.location.href);
    u.searchParams.delete('live');
    window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    window.location.reload();
  };
  return (
    <div style={{ minHeight: '100vh', background: '#0b0e12' }}>
      <div style={{ padding: '10px 16px', borderBottom: '1px solid #1c222b', display: 'flex', alignItems: 'center', gap: 12 }}>
        <button onClick={back} style={{ background: 'transparent', border: '1px solid #37414f', color: '#c1c8d1', padding: '6px 14px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, borderRadius: 6 }}>← Back to Upload</button>
        <span style={{ fontSize: 13, color: '#7d8795' }}>Live mode · no mission loaded</span>
      </div>
      <LiveErrorBoundary>
        <LiveTerminal />
      </LiveErrorBoundary>
    </div>
  );
}
