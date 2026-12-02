/**
 * Campaign workspace calls (v1.19.177). Each mission is opened as a short
 * session of its own, built, and closed again, so a run of ten missions
 * never holds more than one of the server's session slots. The token goes on
 * every call explicitly: these sessions are not the one loaded in the editor,
 * whose token the fetch wrapper would otherwise add.
 */

import type { UnitEdit, UploadResponse } from '../types/mission';
import type { CompareReport } from './compare';

async function failure(res: Response, fallback: string): Promise<Error> {
  try {
    const d = await res.json();
    if (d && typeof d.error === 'string') return new Error(d.error);
  } catch { /* not JSON (a proxy error page) */ }
  return new Error(`${fallback} (${res.status})`);
}

export type OpenedMission = UploadResponse & { hostToken: string };

export async function openMission(file: Blob, name: string): Promise<OpenedMission> {
  const form = new FormData();
  form.append('file', file, name);
  const res = await fetch('/api/upload', { method: 'POST', body: form });
  if (!res.ok) throw await failure(res, 'Could not read the mission');
  return res.json() as Promise<OpenedMission>;
}

export async function buildMission(m: OpenedMission, unitEdits: UnitEdit[]): Promise<Blob> {
  const res = await fetch('/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${m.hostToken}` },
    body: JSON.stringify({ sessionId: m.sessionId, unitEdits, kneeboards: [] }),
  });
  if (!res.ok) throw await failure(res, 'Could not build the mission');
  return res.blob();
}

/** Give the server's session slot back. Never throws: the session expires by itself anyway. */
export async function closeMission(m: OpenedMission): Promise<void> {
  try {
    await fetch('/api/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${m.hostToken}` },
      body: JSON.stringify({ sessionId: m.sessionId }),
    });
  } catch { /* ignore */ }
}

export async function compareFiles(before: Blob, beforeName: string, after: Blob, afterName: string): Promise<CompareReport> {
  const form = new FormData();
  form.append('before', before, beforeName);
  form.append('after', after, afterName);
  const res = await fetch('/api/compare', { method: 'POST', body: form });
  if (!res.ok) throw await failure(res, 'Could not compare the result');
  return res.json() as Promise<CompareReport>;
}
