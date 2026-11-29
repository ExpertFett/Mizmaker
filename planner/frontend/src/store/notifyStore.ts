/**
 * Session activity notifications (v1.19.74) — small toast feed for
 * "someone else changed something" events in a shared session.
 *
 * Fett's ask: "on the planner in a live session make a little
 * notification when a flight makes a change." The SSE events were
 * already arriving and being applied silently — a flight lead watching
 * the map had no idea a wingman just moved a waypoint unless they
 * happened to be staring at the exact spot.
 *
 * Deliberately dumb: an append-only ring of the last few events with
 * timestamps. The SessionToasts component handles TTL fade-out. No
 * persistence — notifications are conversational, not a log. (The AAR
 * event recorder is the audit trail; this is just awareness.)
 *
 * Also the app's replacement for window.alert(): `notifyError(text)` /
 * `notifyInfo(text)` show a non-blocking toast. Errors stay up longer,
 * wrap multi-line text, and can be clicked away.
 */

import { create } from 'zustand';

export type NotifyKind = 'info' | 'error';

export interface SessionNotification {
  id: number;
  text: string;
  kind: NotifyKind;
  /** Epoch ms when the event arrived. */
  ts: number;
  /** Lifetime in ms; the toast fades out over its last second. */
  ttl: number;
}

export const TOAST_TTL_MS = 6000;
export const ERROR_TTL_MS = 12000;
const MAX_TOASTS = 4;

interface NotifyState {
  notifications: SessionNotification[];
  push: (text: string, kind?: NotifyKind) => void;
  dismiss: (id: number) => void;
  expire: () => void;
  clear: () => void;
}

let nextId = 1;

export const useNotifyStore = create<NotifyState>((set) => ({
  notifications: [],

  push: (text, kind = 'info') =>
    set((s) => {
      const ttl = kind === 'error' ? ERROR_TTL_MS : TOAST_TTL_MS;
      const next = [...s.notifications, { id: nextId++, text, kind, ts: Date.now(), ttl }];
      // Ring buffer — oldest drops when over the cap so a burst of
      // edits can't fill the screen.
      return { notifications: next.slice(-MAX_TOASTS) };
    }),

  dismiss: (id) =>
    set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),

  /** Drop expired entries. Called on a timer by SessionToasts. */
  expire: () =>
    set((s) => {
      const now = Date.now();
      const live = s.notifications.filter((n) => now - n.ts < n.ttl);
      return live.length === s.notifications.length ? s : { notifications: live };
    }),

  clear: () => set({ notifications: [] }),
}));

/** Non-blocking replacement for window.alert() on failures. */
export function notifyError(text: string): void {
  useNotifyStore.getState().push(text, 'error');
}

/** Non-blocking replacement for window.alert() on plain information. */
export function notifyInfo(text: string): void {
  useNotifyStore.getState().push(text, 'info');
}
