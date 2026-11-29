/**
 * Push the mission maker's Visibility-tab hide list to the server, which
 * filters what flight leads receive. Debounced; skips no-op writes (e.g.
 * the seed from loadMission) and does nothing for flight leads.
 */
import { useMissionStore } from '../store/missionStore';
import { useVisibilityStore } from '../store/visibilityStore';

let lastSent = '';
let timer: ReturnType<typeof setTimeout> | null = null;
let installed = false;

function keyOf(ids: Set<number>): string {
  return [...ids].sort((a, b) => a - b).join(',');
}

export function installVisibilitySync(): void {
  if (installed) return;
  installed = true;

  // A newly loaded session starts from whatever loadMission seeded.
  useMissionStore.subscribe((s, prev) => {
    if (s.sessionId !== prev.sessionId) {
      lastSent = keyOf(useVisibilityStore.getState().hiddenForParticipants);
    }
  });

  useVisibilityStore.subscribe((s) => {
    const { sessionId, role } = useMissionStore.getState();
    if (!sessionId || role === 'flight_lead') return;
    const key = keyOf(s.hiddenForParticipants);
    if (key === lastSent) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      lastSent = key;
      fetch(`/api/sessions/${sessionId}/visibility`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hiddenGroupIds: [...s.hiddenForParticipants] }),
      }).catch(() => { lastSent = ''; });
    }, 400);
  });
}
