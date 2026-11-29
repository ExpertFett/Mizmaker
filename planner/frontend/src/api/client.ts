/** API client for Flask backend */
import { withSessionToken } from './authFetch';

const BASE = '';

/**
 * Pull an { error } message out of a failed response, tolerating non-JSON
 * bodies (e.g. a Railway cold-start 502 HTML page). Without this, calling
 * res.json() on an HTML body throws a SyntaxError that masks the real
 * failure with a confusing parse error. (Pre-beta audit P2.)
 */
async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string') {
      return (data as { error: string }).error;
    }
  } catch {
    /* non-JSON body — fall through to fallback */
  }
  return fallback;
}

export async function uploadMission(file: File) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${BASE}/api/upload`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await errorMessage(res, 'Upload failed'));
  return res.json();
}

// --------------------------------------------------------------------------
// Server-authoritative waypoint editing
// --------------------------------------------------------------------------

export interface WaypointEditAction {
  groupName: string;
  action: 'move' | 'add' | 'delete' | 'reorder' | 'update' | 'loiter';
  wpIndex?: number;
  fromIndex?: number;
  toIndex?: number;
  data?: Record<string, unknown>;
}

export async function sessionEdit(sessionId: string, edit: WaypointEditAction, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${BASE}/api/sessions/${sessionId}/edit`, {
    method: 'POST',
    headers,
    body: JSON.stringify(edit),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Edit failed' }));
    throw new Error(err.error || 'Edit failed');
  }
  return res.json();
}

// --------------------------------------------------------------------------
// Unit edits — loadouts, datalink, etc. (server-authoritative)
// --------------------------------------------------------------------------

export async function sessionUnitEdit(sessionId: string, edit: Record<string, unknown>, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${BASE}/api/sessions/${sessionId}/unit-edit`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ edit }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Unit edit failed' }));
    throw new Error(err.error || 'Unit edit failed');
  }
  return res.json();
}

// --------------------------------------------------------------------------
// Download — server applies all edits from its authoritative state
// --------------------------------------------------------------------------

export async function downloadMiz(
  sessionId: string,
  unitEdits?: unknown[],
): Promise<Blob> {
  const res = await fetch(`${BASE}/api/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, unitEdits: unitEdits || [] }),
  });
  if (!res.ok) throw new Error('Download failed');
  return res.blob();
}

export async function exportJson(sessionId: string) {
  const res = await fetch(`${BASE}/api/export/json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Export failed'));
  return res.json();
}

export async function getSamRanges() {
  const res = await fetch(`${BASE}/api/sam-ranges`);
  return res.json();
}

export async function closeSession(sessionId: string) {
  await fetch(`${BASE}/api/close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
}

export async function dtcPreview(sessionId: string, groupName: string) {
  const res = await fetch(`${BASE}/api/dtc/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, groupName }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'DTC preview failed'));
  return res.json();
}

export async function dtcGenerate(sessionId: string, groupName: string, edits: unknown): Promise<Blob> {
  const res = await fetch(`${BASE}/api/dtc/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, groupName, edits }),
  });
  if (!res.ok) throw new Error('DTC generation failed');
  return res.blob();
}

/** Build a .dtc for every player flight at once, returned as one .zip.
 *  autoTacan assigns a deconflicted A/A (Y-band) TACAN per flight. */
export async function dtcBatch(sessionId: string, flights: string[], autoTacan = true): Promise<Blob> {
  const res = await fetch(`${BASE}/api/dtc/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, flights, autoTacan }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Batch DTC generation failed'));
  return res.blob();
}

// ── Triggers & Audio ──────────────────────────────────────────────────────

import type { TriggerData, AudioFile, TriggerRule, PlannerDrawing, SaveTriggersResult } from '../types/mission';

export async function getTriggers(sessionId: string): Promise<TriggerData> {
  const res = await fetch(`${BASE}/api/triggers?sessionId=${sessionId}`);
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to load triggers'));
  return res.json();
}

/** Save the FULL trigger list (order = trigger order; a rule missing from
 *  the list is deleted). Prefer `persistTriggers` (store/persistTriggers),
 *  which also syncs the trigger store with the renumbered result.
 *  `allowMassDelete` lifts the server's guard against a save that would
 *  delete most rules — only for user-driven saves of a loaded list. */
export async function saveTriggers(
  sessionId: string,
  triggers: { rules: TriggerRule[] },
  opts: { allowMassDelete?: boolean } = {},
): Promise<SaveTriggersResult> {
  const res = await fetch(`${BASE}/api/triggers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, triggers, allowMassDelete: !!opts.allowMassDelete }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to save triggers'));
  return res.json();
}

export async function listAudio(sessionId: string): Promise<AudioFile[]> {
  const res = await fetch(`${BASE}/api/audio/list?sessionId=${sessionId}`);
  if (!res.ok) throw new Error('Failed to list audio');
  const data = await res.json();
  return data.audioFiles;
}

export async function uploadAudio(sessionId: string, file: File): Promise<AudioFile> {
  const form = new FormData();
  form.append('sessionId', sessionId);
  form.append('file', file);
  const res = await fetch(`${BASE}/api/audio/upload`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await errorMessage(res, 'Audio upload failed'));
  return res.json();
}

export async function deleteAudio(sessionId: string, path: string): Promise<void> {
  const res = await fetch(`${BASE}/api/audio/${path}?sessionId=${sessionId}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Delete failed'));
}

export function audioStreamUrl(sessionId: string, path: string): string {
  return withSessionToken(`${BASE}/api/audio/stream/${path}?sessionId=${sessionId}`);
}

// ── Planner Drawings ─────────────────────────────────────────────────────

export async function getPlannerDrawings(sessionId: string): Promise<PlannerDrawing[]> {
  const res = await fetch(`${BASE}/api/sessions/${sessionId}/drawings`);
  if (!res.ok) throw new Error('Failed to load planner drawings');
  const data = await res.json();
  return data.drawings || [];
}

export async function savePlannerDrawings(sessionId: string, drawings: PlannerDrawing[]): Promise<void> {
  const res = await fetch(`${BASE}/api/sessions/${sessionId}/drawings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ drawings }),
  });
  if (!res.ok) throw new Error('Failed to save planner drawings');
}
