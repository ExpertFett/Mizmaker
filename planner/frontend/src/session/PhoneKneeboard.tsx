/**
 * Phone / tablet kneeboard — what a read-only "viewer" link (the kneeboard
 * QR code) opens.
 *
 * Shows one flight's kneeboard cards, one at a time, scaled to the screen,
 * with day/night themes and swipe between cards. The cards render live
 * from the session, so route changes made by the mission maker appear
 * without reloading (the session stream keeps the store current).
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createElement } from 'react';
import { useMissionStore } from '../store/missionStore';
import { useSessionStream } from './useSessionStream';
import { kbThemeStyle, type KneeboardTheme } from '../kneeboard/cardStyles';
import { resolveOptions } from '../kneeboard/options';
import { FlightCard } from '../kneeboard/FlightCard';
import { StationLoadoutCard } from '../kneeboard/StationLoadoutCard';
import { FuelLadderCard } from '../kneeboard/FuelLadderCard';
import { CommsCard } from '../kneeboard/CommsCard';
import { RouteDetailCard } from '../kneeboard/RouteDetailCard';
import { StripMapCard } from '../kneeboard/StripMapCard';
import { WeatherBriefCard } from '../kneeboard/WeatherBriefCard';
import { BullseyeRefCard } from '../kneeboard/BullseyeRefCard';
import { Icon } from '../ui/Icon';

const CARD_W = 600;
const CARD_H = 850;

export function PhoneKneeboard() {
  const {
    sessionId, assignedGroup, groups, clientUnits, overview, threats, airbases, drawings, filename,
  } = useMissionStore();
  useSessionStream(sessionId, true);

  const [idx, setIdx] = useState(0);
  const [theme, setTheme] = useState<KneeboardTheme>(() => {
    try { return (localStorage.getItem('dcsopt.phoneKbTheme') as KneeboardTheme) || 'night'; } catch { return 'night'; }
  });
  useEffect(() => { try { localStorage.setItem('dcsopt.phoneKbTheme', theme); } catch { /* ignore */ } }, [theme]);

  // Re-measure on rotate / resize so the card always fits the width.
  const [vw, setVw] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const scale = Math.min(1.5, (vw - 16) / CARD_W);

  // "Updated hh:mm" — bumps whenever the session pushes new route data.
  const group = groups.find((g) => g.groupName === assignedGroup) ?? null;
  const [updatedAt, setUpdatedAt] = useState(() => new Date());
  useEffect(() => useMissionStore.subscribe((s, prev) => {
    if (s.groups !== prev.groups) setUpdatedAt(new Date());
  }), []);

  const cards = useMemo<{ id: string; label: string; el: ReactElement }[]>(() => {
    if (!group) return [];
    const opts = resolveOptions();
    const out: { id: string; label: string; el: ReactElement }[] = [
      { id: 'flight', label: 'Flight', el: createElement(FlightCard, { opts, group, clientUnits, overview: overview ?? undefined }) },
      { id: 'route', label: 'Route', el: createElement(RouteDetailCard, { group, threats, overview: overview ?? undefined, drawings }) },
      { id: 'strip', label: 'Strip map', el: createElement(StripMapCard, { opts, group, overview: overview ?? undefined, threats, airbases, clientUnits }) },
      { id: 'comms', label: 'Comms', el: createElement(CommsCard, { group, allGroups: groups, overview: overview ?? undefined, airbases }) },
      { id: 'stations', label: 'Stations', el: createElement(StationLoadoutCard, { opts, group, clientUnits, overview: overview ?? undefined }) },
      { id: 'fuel', label: 'Fuel', el: createElement(FuelLadderCard, { opts, group, clientUnits, overview: overview ?? undefined }) },
    ];
    if (overview) {
      out.push({ id: 'wx', label: 'Weather', el: createElement(WeatherBriefCard, { opts, overview }) });
      out.push({
        id: 'bulls', label: 'Bullseye',
        el: createElement(BullseyeRefCard, { overview, airbases, groups, threats, coalition: group.coalition }),
      });
    }
    return out;
  }, [group, groups, clientUnits, overview, threats, airbases, drawings]);

  const cur = Math.min(idx, Math.max(0, cards.length - 1));
  const go = (d: number) => setIdx((i) => Math.max(0, Math.min(cards.length - 1, i + d)));

  // Swipe left / right between cards.
  const touchX = useRef<number | null>(null);
  const onTouchStart = (e: React.TouchEvent) => { touchX.current = e.touches[0].clientX; };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchX.current == null) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
  };

  const night = theme === 'night';
  const bg = night ? '#05090e' : '#dee2e8';
  const fg = night ? '#d3d8df' : '#191e26';
  const dim = night ? '#7d8795' : '#4a5462';

  if (!group) {
    return (
      <div style={{ minHeight: '100vh', background: bg, color: fg, padding: 24, fontFamily: 'inherit' }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>Kneeboard unavailable</h2>
        <p style={{ color: dim, fontSize: 14 }}>
          The flight this link was made for ({assignedGroup || 'unknown'}) isn&apos;t in the mission any more.
          Ask the mission maker for a new code.
        </p>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: bg, color: fg, fontFamily: 'inherit', overflowX: 'hidden' }}>
      <header style={{
        position: 'sticky', top: 0, zIndex: 2, background: bg, padding: '10px 8px 6px',
        borderBottom: `1px solid ${night ? '#202731' : '#a4adb9'}`,
      }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '0 4px' }}>
          <strong style={{ fontSize: 17 }}>{group.groupName}</strong>
          <span style={{ fontSize: 12, color: dim, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {overview?.sortie && !/^DictKey_/.test(overview.sortie) ? overview.sortie : filename}
          </span>
          <button
            onClick={() => setTheme(night ? 'day' : 'night')}
            aria-label={night ? 'Switch to day colours' : 'Switch to night colours'}
            style={{ ...chip(night), padding: '4px 10px' }}
          >
            {night ? <><Icon name="sun" /> Day</> : <><Icon name="moon" /> Night</>}
          </button>
        </div>
        <nav style={{ display: 'flex', gap: 6, overflowX: 'auto', padding: '8px 4px 2px' }} aria-label="Kneeboard cards">
          {cards.map((c, i) => (
            <button key={c.id} onClick={() => setIdx(i)}
              aria-current={i === cur ? 'page' : undefined}
              style={{
                ...chip(night), flexShrink: 0,
                borderColor: i === cur ? '#4a9eff' : night ? '#252d38' : '#959fac',
                color: i === cur ? (night ? '#ffffff' : '#000000') : fg,
                fontWeight: i === cur ? 700 : 400,
              }}>
              {c.label}
            </button>
          ))}
        </nav>
      </header>

      <main
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        style={{ padding: 8, display: 'flex', justifyContent: 'center' }}
      >
        {cards[cur] && (
          <div style={{ width: CARD_W * scale, height: CARD_H * scale, position: 'relative' }}>
            <div className="kb-surface" style={{
              width: CARD_W, height: CARD_H, transform: `scale(${scale})`, transformOrigin: 'top left',
              position: 'absolute', top: 0, left: 0, ...kbThemeStyle(theme),
            }}>
              {cards[cur].el}
            </div>
          </div>
        )}
      </main>

      <footer style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 12px 16px', color: dim, fontSize: 12 }}>
        <button onClick={() => go(-1)} disabled={cur === 0} style={{ ...chip(night), opacity: cur === 0 ? 0.4 : 1 }}>‹ Prev</button>
        <span style={{ flex: 1, textAlign: 'center' }}>
          {cur + 1} / {cards.length} · read-only · updated {updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
        <button onClick={() => go(1)} disabled={cur === cards.length - 1}
          style={{ ...chip(night), opacity: cur === cards.length - 1 ? 0.4 : 1 }}>Next ›</button>
      </footer>
    </div>
  );
}

function chip(night: boolean): React.CSSProperties {
  return {
    background: night ? '#0c0f13' : '#f5f7f8', border: `1px solid ${night ? '#252d38' : '#959fac'}`,
    color: night ? '#d3d8df' : '#191e26', borderRadius: 999, padding: '5px 12px', fontSize: 13,
    fontFamily: 'inherit', cursor: 'pointer',
  };
}
