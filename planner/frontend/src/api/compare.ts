/**
 * Mission compare (backend services/mission_compare.py, POST /api/compare):
 * what differs between two versions of a mission. Read-only on both files.
 */

export type CompareKind = 'added' | 'removed' | 'renamed' | 'changed';

export interface CompareItem {
  kind: CompareKind;
  /** For a renamed item: the new name. */
  label: string;
  /** For a renamed item: the old name. */
  before?: string;
  /** For a renamed item: the new name. */
  after?: string;
  /** One line per change, for a changed group or file. For a renamed item:
   *  whatever else changed, if anything. */
  detail?: string[];
}

export interface CompareSection {
  /** settings | options | groups | triggers | files | kneeboards */
  id: string;
  title: string;
  items: CompareItem[];
}

export interface CompareFile { name: string; bytes: number; entries: number }

export interface CompareReport {
  before: CompareFile;
  after: CompareFile;
  /** The two archives are the same bytes. */
  identical: boolean;
  /** Nothing in the report: at most a re-save with different text. */
  sameContent: boolean;
  summary: { label: string; count: number }[];
  sections: CompareSection[];
}

/**
 * Compare the loaded mission (as uploaded: edits waiting for a download are
 * not part of it) with another .miz. `otherIs` says which of the two is the
 * older file, so "added" and "removed" read the right way round.
 */
export async function compareWithSession(
  sessionId: string, other: File, otherIs: 'before' | 'after',
): Promise<CompareReport> {
  const form = new FormData();
  form.append('sessionId', sessionId);
  form.append('otherIs', otherIs);
  form.append('file', other);
  const res = await fetch('/api/compare', { method: 'POST', body: form });
  if (!res.ok) {
    let msg = `Compare failed (${res.status})`;
    try { const d = await res.json(); if (d && typeof d.error === 'string') msg = d.error; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return res.json() as Promise<CompareReport>;
}
