/**
 * Landing / intro page — the public face of DCS:OPT.
 *
 * Sells the tool, then gates entry: "Log in with Discord" (identity only) or
 * "Continue as guest". Shown by App until the user logs in or chooses guest.
 * Invite (/join/...) links bypass this entirely.
 */

import { useEffect, useState } from 'react';
import { useAuthStore } from '../store/authStore';
import { VERSION } from '../version';
import { Icon, type IconName } from '../ui/Icon';

interface LandingPageProps {
  /** ?auth_error value from the OAuth redirect, if any. */
  authError?: string | null;
  /** ?detail value (e.g. Discord's own error code) for a precise message. */
  authDetail?: string | null;
}

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  { icon: 'edit', title: 'Surgical .miz editing', body: 'Edits your mission in place — your formatting, triggers, and scripting stay intact.' },
  { icon: 'map', title: 'Interactive map & routing', body: 'Drag waypoints, plan legs, get per-leg fuel, ETE, and wind-corrected timing.' },
  { icon: 'clipboard', title: 'Kneeboard cards', body: 'Auto-built route, threat, comms, fuel, bullseye & DMPI cards — exported as cockpit PNGs.' },
  { icon: 'file', title: 'Brief generator', body: 'Wing + per-flight briefings to PowerPoint / PDF — built on your own squadron template.' },
  { icon: 'save', title: 'F/A-18C DTC', body: 'Generate Data Cartridge files: waypoints, comms presets, and more, one click.' },
  { icon: 'rings', title: 'Threats, datalink & loadouts', body: 'SAM/AAA threat rings, Link-16 STN, laser codes, pylon loadouts, liveries, weather, ATIS.' },
  { icon: 'sparkles', title: 'Optional AI (your key)', body: 'Bring your own Gemini/Anthropic key to extract SOPs from images and draft the brief.' },
  { icon: 'lock', title: 'Private by design', body: 'Runs in your browser. Missions are processed in-session — nothing is stored on our servers.' },
];

const STEPS: { n: string; title: string; body: string }[] = [
  { n: '1', title: 'Upload', body: 'Drop in your .miz file.' },
  { n: '2', title: 'Plan', body: 'Map, loadouts, weather, threats, comms, DTC.' },
  { n: '3', title: 'Export', body: 'Modified .miz, kneeboards, brief, and DTC.' },
];

const PAGE_BG = '#0b0e12';
const CARD_BG = '#12161c';
const BORDER = '#232a35';
const TEXT = '#e9ecf0';
const MUTED = '#8f99a6';
const ACCENT = '#f08a3c';        // DCS:OPT orange
const DISCORD = '#5865F2';

export function LandingPage({ authError, authDetail }: LandingPageProps) {
  const enterGuest = useAuthStore((s) => s.enterGuest);

  // Homepage "missions edited" counter — cumulative, all-time. Best-effort:
  // stays hidden until the backend returns a positive count (so it never shows
  // an empty "0" or a broken state if the stats endpoint is unavailable).
  // v1.19.74 — also reads the live-usage fields (connected_clients /
  // active_sessions) so the homepage can show "N planning right now".
  const [missionsEdited, setMissionsEdited] = useState<number | null>(null);
  const [liveNow, setLiveNow] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/stats')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return;
        if (typeof d.missions_edited === 'number') setMissionsEdited(d.missions_edited);
        if (typeof d.connected_clients === 'number') setLiveNow(d.connected_clients);
      })
      .catch(() => { /* counter is non-essential; ignore */ });
    return () => { cancelled = true; };
  }, []);

  let errMsg =
    authError === 'unconfigured' ? 'Discord login isn’t set up yet — continue as guest for now.'
    : authError === 'nocode' ? 'Discord login was cancelled or returned no code. Try again.'
    : authError === 'state' ? 'Login security check failed (state cookie missing/expired). Make sure cookies aren’t blocked, then try again.'
    : authError === 'token' ? 'Discord rejected the login (token exchange) — usually a bad Client Secret or a redirect URI that doesn’t match the Discord app.'
    : authError === 'user' ? 'Couldn’t fetch your Discord profile after login. Try again.'
    : authError === 'failed' ? 'Discord login failed or was cancelled. Try again, or continue as guest.'
    : null;
  if (errMsg && authDetail) {
    errMsg += `  (Discord said: ${authDetail})`;
  }

  return (
    <div style={{
      // body has overflow:hidden globally (editor views use absolute layouts),
      // so the landing page must be its own scroll container — fixed height +
      // overflowY:auto. -webkit-overflow-scrolling smooths iOS touch scrolling.
      height: '100vh', width: '100%', overflowY: 'auto',
      WebkitOverflowScrolling: 'touch',
      background: PAGE_BG, color: TEXT,
      fontFamily: 'inherit',
    }}>
      {/* Hero */}
      <div style={{
        maxWidth: 920, margin: '0 auto', padding: '64px 24px 40px',
        textAlign: 'center',
      }}>
        {/* Logo with a soft orange brand halo behind it */}
        <div style={{ position: 'relative', width: 460, maxWidth: '90%', margin: '0 auto 14px' }}>
          <div aria-hidden style={{
            position: 'absolute', left: '50%', top: '46%', transform: 'translate(-50%, -50%)',
            width: '95%', height: '180%', zIndex: 0, pointerEvents: 'none',
            background: 'radial-gradient(ellipse at center, rgba(232,131,58,0.58) 0%, rgba(232,131,58,0.22) 40%, rgba(232,131,58,0) 75%)',
            filter: 'blur(26px)',
          }} />
          <img src="/logo.png" alt="DCS:OPT"
               style={{ position: 'relative', zIndex: 1, width: '100%', height: 'auto', display: 'block' }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
          <span style={{
            fontSize: 11, fontWeight: 700, letterSpacing: '0.14em', color: ACCENT,
            background: 'rgba(240, 138, 60, 0.12)', border: '1px solid rgba(240, 138, 60, 0.45)',
            padding: '3px 12px', borderRadius: 999,
          }}>BETA</span>
        </div>
        <p style={{ fontSize: 22, color: TEXT, margin: '0 0 8px', fontWeight: 600, letterSpacing: '-0.01em' }}>
          Operational planning for DCS World, built by aircrew.
        </p>
        <p style={{ fontSize: 16, color: MUTED, margin: '0 auto 28px', maxWidth: 620, lineHeight: 1.55 }}>
          Upload your <code style={{ color: ACCENT }}>.miz</code>, plan the whole mission, and export
          everything your flight needs — modified mission, kneeboards, briefings, and DTC.
        </p>

        {/* CTAs */}
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <a href="/api/auth/discord/login" style={{
            display: 'inline-flex', alignItems: 'center', gap: 10,
            background: DISCORD, color: '#fff', textDecoration: 'none',
            fontSize: 15, fontWeight: 600, padding: '12px 24px',
            border: `1px solid ${DISCORD}`, borderRadius: 10,
          }}>
            <DiscordMark /> Log in with Discord
          </a>
          <button onClick={enterGuest} style={{
            background: CARD_BG, color: TEXT,
            fontSize: 15, fontWeight: 600, padding: '12px 24px',
            border: '1px solid #37414f', borderRadius: 10, cursor: 'pointer',
            fontFamily: 'inherit',
          }}>
            Continue as guest
          </button>
        </div>
        {errMsg && (
          <p style={{ marginTop: 16, fontSize: 14, color: '#d9a24a' }}>{errMsg}</p>
        )}
        <p style={{ marginTop: 14, fontSize: 13, color: MUTED }}>
          Login is optional — it’s identity only (no email, nothing posted). Guests get the full tool.
        </p>
      </div>

      {/* Feature grid */}
      <div style={{ maxWidth: 1120, margin: '0 auto', padding: '8px 24px 8px' }}>
        <div style={{
          display: 'grid', gap: 14,
          gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
        }}>
          {FEATURES.map((f) => (
            <div key={f.title} style={{
              background: CARD_BG, border: `1px solid ${BORDER}`,
              borderRadius: 12, padding: '16px 18px',
            }}>
              <span aria-hidden style={{
                width: 34, height: 34, borderRadius: 9, display: 'grid', placeItems: 'center', marginBottom: 12,
                background: 'rgba(240, 138, 60, 0.12)', color: ACCENT,
              }}>
                <Icon name={f.icon} size={17} />
              </span>
              <div style={{ fontSize: 15, fontWeight: 600, color: TEXT, marginBottom: 6 }}>
                {f.title}
              </div>
              <div style={{ fontSize: 13.5, color: MUTED, lineHeight: 1.55 }}>{f.body}</div>
            </div>
          ))}
        </div>
      </div>

      {/* How it works */}
      <div style={{ maxWidth: 1040, margin: '0 auto', padding: '36px 24px 8px' }}>
        <h2 style={{ fontSize: 20, fontWeight: 600, color: TEXT, textAlign: 'center', margin: '0 0 20px', letterSpacing: '-0.01em' }}>
          How it works
        </h2>
        <div style={{ display: 'flex', gap: 16, justifyContent: 'center', flexWrap: 'wrap' }}>
          {STEPS.map((s) => (
            <div key={s.n} style={{
              flex: '1 1 240px', maxWidth: 300, background: CARD_BG,
              border: `1px solid ${BORDER}`, borderRadius: 12, padding: '20px 20px', textAlign: 'center',
            }}>
              <div style={{
                width: 34, height: 34, lineHeight: '34px', margin: '0 auto 12px',
                borderRadius: '50%', background: 'rgba(240, 138, 60, 0.14)', color: ACCENT,
                border: '1px solid rgba(240, 138, 60, 0.5)',
                fontWeight: 700, fontSize: 15,
              }}>{s.n}</div>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>{s.title}</div>
              <div style={{ fontSize: 13.5, color: MUTED, lineHeight: 1.5 }}>{s.body}</div>
            </div>
          ))}
        </div>
      </div>

      {/* DCS:OPT Suite — sibling products */}
      <div style={{ maxWidth: 1040, margin: '24px auto 0', padding: '20px 24px 4px' }}>
        <div style={{
          fontSize: 13, fontWeight: 500, color: MUTED, textAlign: 'center',
          marginBottom: 14,
        }}>
          Part of the DCS:OPT suite
        </div>
        <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
          {[
            { name: 'Ops Bot',    desc: 'Discord moderation, scheduling, social alerts, server stats.',  href: 'https://dcsoptbot-production-0c4b.up.railway.app' },
            { name: 'Ready Room', desc: 'Squadron roster, qualifications, mission ops, attendance.',     href: 'https://dcsoptreadyroom.up.railway.app' },
          ].map((p) => (
            <a key={p.name} href={p.href} target="_blank" rel="noreferrer"
               style={{
                 flex: '1 1 280px', maxWidth: 360, background: CARD_BG,
                 border: `1px solid ${BORDER}`, borderRadius: 12, padding: '14px 18px', textDecoration: 'none',
                 display: 'block', color: TEXT, transition: 'border-color 0.15s',
               }}
               onMouseEnter={(e) => (e.currentTarget.style.borderColor = ACCENT)}
               onMouseLeave={(e) => (e.currentTarget.style.borderColor = BORDER)}
            >
              <div style={{ fontSize: 14, fontWeight: 600, color: ACCENT, marginBottom: 4 }}>
                DCS:OPT {p.name} <span style={{ color: MUTED, fontSize: 11, fontWeight: 400 }}>↗</span>
              </div>
              <div style={{ fontSize: 13, color: MUTED, lineHeight: 1.5 }}>{p.desc}</div>
            </a>
          ))}
        </div>
      </div>

      {/* Footer */}
      <div style={{
        maxWidth: 1040, margin: '40px auto 0', padding: '20px 24px 40px',
        borderTop: `1px solid ${BORDER}`, textAlign: 'center',
        color: MUTED, fontSize: 13,
      }}>
        DCS:OPT — VMFA-224(AW) Skunkworks
        <span style={{
          marginLeft: 10, padding: '2px 7px', border: `1px solid ${BORDER}`, borderRadius: 6,
          fontFamily: "'B612 Mono', monospace", fontSize: 11, letterSpacing: 0.5,
        }}>{VERSION}</span>
        {missionsEdited != null && missionsEdited > 0 && (
          <span style={{
            marginLeft: 10, padding: '2px 8px', border: `1px solid ${BORDER}`,
            borderRadius: 4, fontSize: 11.5, color: ACCENT, letterSpacing: 0.3,
          }}>{missionsEdited.toLocaleString()} missions edited</span>
        )}
        {/* v1.19.74 — live "planning right now" chip. Hidden at zero
            (an empty room doesn't need announcing). Green pulse dot =
            connected browser tabs, the truthiest live-usage signal. */}
        {liveNow != null && liveNow > 0 && (
          <span style={{
            marginLeft: 10, padding: '2px 8px', border: '1px solid #2a5a3a',
            borderRadius: 4, fontSize: 11.5, color: '#3fb950', letterSpacing: 0.3,
            display: 'inline-flex', alignItems: 'center', gap: 6,
          }}>
            <span style={{
              width: 7, height: 7, borderRadius: '50%',
              background: '#3fb950', boxShadow: '0 0 5px #3fb950',
            }} />
            {liveNow} planning now
          </span>
        )}
      </div>
    </div>
  );
}

/** Inline Discord glyph so we don't pull in an icon dependency. */
function DiscordMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
      <path d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.211.375-.444.864-.608 1.249a18.27 18.27 0 0 0-5.487 0 12.6 12.6 0 0 0-.617-1.25.077.077 0 0 0-.079-.036A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.029ZM8.02 15.331c-1.182 0-2.157-1.085-2.157-2.419 0-1.333.956-2.418 2.157-2.418 1.21 0 2.176 1.095 2.157 2.418 0 1.334-.956 2.419-2.157 2.419Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.418 2.157-2.418 1.21 0 2.176 1.095 2.157 2.418 0 1.334-.946 2.419-2.157 2.419Z"/>
    </svg>
  );
}
