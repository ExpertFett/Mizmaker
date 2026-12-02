/**
 * The compare report as drawn (v1.19.178): a renamed group is one row with
 * its old and new name, and is counted as renamed, not as added + removed.
 */

import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { CompareReportView } from './CompareTab';
import type { CompareReport } from '../../api/compare';

function report(items: CompareReport['sections'][number]['items']): CompareReport {
  return {
    before: { name: 'M2_v1.21.miz', bytes: 4_000_000, entries: 30 },
    after: { name: 'M2_v1.22.miz', bytes: 4_100_000, entries: 30 },
    identical: false,
    sameContent: false,
    summary: [{ label: 'Groups renamed', count: 1 }],
    sections: [{ id: 'groups', title: 'Groups', items }],
  };
}

/** The page's words, tags and React's text markers taken out. */
function text(html: string): string {
  return html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    .replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
}

describe('CompareReportView', () => {
  it('draws a renamed group once, old name then new name', () => {
    const out = text(renderToString(
      <CompareReportView report={report([
        { kind: 'renamed', label: 'Texaco', before: 'Tanker', after: 'Texaco', detail: ['Unit renamed: Tanker-1 -> Texaco-1'] },
      ])} />,
    ));
    expect(out).toContain('Tanker → Texaco · renamed');
    expect(out).toContain('Unit renamed: Tanker-1 -> Texaco-1');
    expect(out).toContain('Groups renamed: 1');
    expect(out).toContain('1 renamed');
    // the new name is not printed a second time as a separate value
    expect(out.match(/Texaco/g)?.length).toBe(2);
  });

  it('keeps added, removed and changed rows as they were', () => {
    const out = text(renderToString(
      <CompareReportView report={report([
        { kind: 'added', label: 'Dodge', after: 'blue aircraft, 2 x F-16C_50' },
        { kind: 'removed', label: 'Bengal', before: 'blue aircraft, FA-18C_hornet' },
        { kind: 'changed', label: 'Hawg', detail: ['WP1: moved 2.0 nm'] },
      ])} />,
    ));
    expect(out).toContain('1 added · 1 removed · 1 changed');
    expect(out).toContain('Dodge');
    expect(out).toContain('blue aircraft, 2 x F-16C_50');
    expect(out).toContain('WP1: moved 2.0 nm');
    expect(out).not.toContain('· renamed');
  });
});
