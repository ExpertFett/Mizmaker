/**
 * SessionToasts (v1.19.74) — bottom-left activity feed for shared
 * sessions. Renders the notifyStore ring as small fade-out chips:
 *
 *   ▎Squadron B updated their route
 *   ▎Squadron C highlighted the map
 *
 * Styling matches the mission-data strip (mono, muted, square) so it
 * reads as cockpit chrome, not a SaaS toast. Also shows error toasts in
 * place of window.alert (see notifyStore). Bottom-LEFT specifically:
 * the right side is owned by the weather/layers panels, the top by the
 * data strip, and bottom-right by the OL attribution.
 *
 * Mounted once in MissionEditor's root so it overlays every mode
 * (Editor / Plan / Live).
 */

import { useEffect, useState } from 'react';
import { useNotifyStore } from '../store/notifyStore';

const MONO = "'B612 Mono', 'Consolas', monospace";

export function SessionToasts() {
  const notifications = useNotifyStore((s) => s.notifications);
  const expire = useNotifyStore((s) => s.expire);
  const dismiss = useNotifyStore((s) => s.dismiss);
  // Ticking clock so chips re-render while they age; without it the
  // fade below never plays (expire() only changes state on removal).
  const [now, setNow] = useState(() => Date.now());

  // TTL sweep — half-second cadence is plenty for a 6s TTL and the
  // interval only runs while at least one toast is alive.
  useEffect(() => {
    if (notifications.length === 0) return;
    const t = window.setInterval(() => { expire(); setNow(Date.now()); }, 100);
    return () => window.clearInterval(t);
  }, [notifications.length, expire]);

  if (notifications.length === 0) return null;

  return (
    <div style={{
      position: 'fixed',
      // Just right of the 240px editor sidebar so toasts never cover the
      // Download / New buttons in its footer.
      left: 252,
      bottom: 40,
      zIndex: 300,
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      pointerEvents: 'none',
    }}>
      {notifications.map((n) => {
        // Fade the last second of life so chips dissolve instead of
        // popping out.
        const age = now - n.ts;
        const remaining = n.ttl - age;
        const opacity = remaining < 1000 ? Math.max(0, remaining / 1000) : 1;
        const isError = n.kind === 'error';
        return (
          <div
            key={n.id}
            role={isError ? 'alert' : 'status'}
            onClick={isError ? () => dismiss(n.id) : undefined}
            title={isError ? 'Click to dismiss' : undefined}
            style={{
              background: isError ? 'rgba(40, 14, 14, 0.95)' : 'rgba(11, 14, 18, 0.92)',
              border: `1px solid ${isError ? '#5c2626' : '#202731'}`, borderRadius: 6,
              borderLeft: `3px solid ${isError ? '#f85149' : '#4a9eff'}`,
              color: isError ? '#ffd7d5' : '#d3d8df',
              fontFamily: MONO,
              fontSize: 12,
              padding: '6px 12px',
              maxWidth: isError ? 460 : 360,
              // Errors can carry multi-line detail (dropped edit list), so
              // they wrap; activity chips stay single-line.
              whiteSpace: isError ? 'pre-wrap' : 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              opacity,
              transition: 'opacity 0.4s linear',
              pointerEvents: isError ? 'auto' : 'none',
              cursor: isError ? 'pointer' : 'default',
            }}
          >
            {n.text}
          </div>
        );
      })}
    </div>
  );
}
