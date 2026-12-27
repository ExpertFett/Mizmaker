/**
 * Page furniture for the print-look cards: the bars, the header block, a
 * section heading and a table.
 */

import type { CSSProperties, ReactNode } from 'react';
import {
  printRoot, bar, ptable, pth, ptd, mono, INK, FAINT, NOTE, PAPER, CLASSIFICATION, HEADER_H, HEADER_GAP,
} from './printStyles';

export function PrintPage({ title, line, page, pages, scope, children }: {
  title: string;
  /** Mission | flight | airframe | launch, printed with bars between. */
  line: string[];
  page: number;
  pages: number;
  /** Right-hand tag under the card number: "VICTORY 1-1 TO 1-4". */
  scope?: string;
  children: ReactNode;
}) {
  return (
    <div style={printRoot}>
      <div style={{ ...bar, top: 0 }}>{CLASSIFICATION}</div>
      <div style={{
        height: HEADER_H, boxSizing: 'border-box', flexShrink: 0,
        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end',
        borderBottom: `2.6px solid ${INK}`, paddingBottom: 5, marginBottom: HEADER_GAP,
      }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 25, fontWeight: 'bold', letterSpacing: 0.4, lineHeight: 1, whiteSpace: 'nowrap' }}>{title}</div>
          <div style={{ fontSize: 9.6, marginTop: 7, whiteSpace: 'pre', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {line.join('  |  ')}
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 'bold', letterSpacing: 0.3 }}>{`CARD ${page} OF ${pages}`}</div>
          {scope && <div style={{ fontSize: 9.6, marginTop: 15, whiteSpace: 'nowrap' }}>{scope}</div>}
        </div>
      </div>
      {children}
      <div style={{ ...bar, bottom: 0 }}>{CLASSIFICATION}</div>
    </div>
  );
}

export function PrintSection({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <div style={{
      fontSize: 10.4, fontWeight: 'bold', letterSpacing: 0.3, lineHeight: '13px',
      margin: '7px 0 3px', whiteSpace: 'nowrap', overflow: 'hidden', flexShrink: 0,
    }}>
      {title}
      {note && <span style={{ fontWeight: 'normal' }}>&nbsp;&nbsp;{note}</span>}
    </div>
  );
}

export interface PCol {
  head: string;
  width?: number;
  align?: 'left' | 'center' | 'right';
  mono?: boolean;
  bold?: boolean;
  /** Let the text wrap onto more lines instead of cutting it off. */
  wrap?: boolean;
}

export interface PRow {
  key: string;
  cells: ReactNode[];
  dim?: boolean;
  highlight?: boolean;
}

export function PTable({ cols, rows, style, rowH, hideHead }: {
  cols: PCol[];
  rows: PRow[];
  style?: CSSProperties;
  /** Minimum row height: taller rows leave room to write in. */
  rowH?: number;
  hideHead?: boolean;
}) {
  return (
    <table style={{ ...ptable, ...style }}>
      {hideHead ? (
        <colgroup>{cols.map((c, i) => <col key={i} style={{ width: c.width }} />)}</colgroup>
      ) : (
        <thead>
          <tr>
            {cols.map((c, i) => (
              <th key={i} style={{ ...pth, width: c.width, textAlign: c.align ?? 'left' }}>{c.head}</th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} style={r.highlight ? { background: '#e9e9e4' } : undefined}>
            {r.cells.map((v, i) => {
              const c = cols[i];
              return (
                <td key={i} style={{
                  ...ptd,
                  ...(c.mono ? mono : null),
                  ...(c.wrap ? { whiteSpace: 'normal', textOverflow: 'clip', lineHeight: '11.5px' } : null),
                  ...(rowH ? { height: rowH - 6.6 } : null),
                  textAlign: c.align ?? 'left',
                  fontWeight: c.bold ? 'bold' : undefined,
                  color: r.dim ? FAINT : INK,
                }}>{v}</td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A small labelled box: "JOKER / 5,670 / LB". */
export function PrintBox({ label, value, unit, small }: { label: string; value: ReactNode; unit?: string; small?: boolean }) {
  return (
    <div style={{
      flex: 1, minWidth: 0, border: `1.4px solid ${INK}`, padding: '3px 5px 2px', height: 38,
      boxSizing: 'border-box', position: 'relative', overflow: 'hidden', background: PAPER,
    }}>
      <div style={{ fontSize: 7.8, fontWeight: 'bold', letterSpacing: 0.3, whiteSpace: 'nowrap' }}>{label}</div>
      <div style={{
        ...mono, fontSize: small ? 11 : 19, fontWeight: 'bold', lineHeight: small ? '13px' : '22px',
        marginTop: small ? 1 : 0, whiteSpace: 'nowrap', overflow: 'hidden',
      }}>{value}</div>
      {unit && (small ? (
        <div style={{ fontSize: 7.2, color: NOTE, whiteSpace: 'nowrap', overflow: 'hidden', lineHeight: '9px' }}>{unit}</div>
      ) : (
        <div style={{ position: 'absolute', right: 5, bottom: 3, fontSize: 7.2, color: NOTE, whiteSpace: 'nowrap' }}>{unit}</div>
      ))}
    </div>
  );
}

export function PrintNote({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 8.2, color: NOTE, marginTop: 3, lineHeight: '11px', flexShrink: 0 }}>{children}</div>;
}

/** A bold sentence that leads a card: what the flight has to do. */
export function PrintLead({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 10, fontWeight: 'bold', lineHeight: '12.5px', marginTop: 6, flexShrink: 0 }}>{children}</div>;
}

/** A dash list, as the cards print rules and procedures. */
export function PrintBullets({ items }: { items: ReactNode[] }) {
  return (
    <div style={{ flexShrink: 0 }}>
      {items.map((t, i) => (
        <div key={i} style={{ display: 'flex', fontSize: 9.2, lineHeight: '12px', marginTop: i === 0 ? 0 : 1.5 }}>
          <span style={{ width: 13, flexShrink: 0, paddingLeft: 3 }}>-</span>
          <span style={{ minWidth: 0 }}>{t}</span>
        </div>
      ))}
    </div>
  );
}
