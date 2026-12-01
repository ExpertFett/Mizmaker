/**
 * Page furniture shared by every lean card: header, section label, key/value
 * strip, notes box and footer.
 */

import type { CSSProperties, ReactNode } from 'react';
import {
  ACCENT, BORDER, BORDER_LIGHT, DIM, TEXT, TEXT_BRIGHT, TEXT_MUTED, notesBox,
} from '../cardStyles';
import { ltable, lth, ltd } from './leanStyles';

export function LeanHeader({ title, kind, line1, line2 }: {
  title: string;
  /** Small accent tag after the title — what kind of page this is. */
  kind?: string;
  line1?: ReactNode;
  line2?: ReactNode;
}) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10,
      borderBottom: `2px solid ${BORDER_LIGHT}`, paddingBottom: 6, marginBottom: 4,
      height: 46, boxSizing: 'border-box', flexShrink: 0,
    }}>
      <div style={{
        fontSize: 27, fontWeight: 'bold', color: TEXT_BRIGHT, letterSpacing: 1, lineHeight: 1,
        whiteSpace: 'nowrap', overflow: 'hidden', minWidth: 0,
      }}>
        {title}
        {kind && (
          <span style={{ fontSize: 15, color: ACCENT, letterSpacing: 1.5, marginLeft: 10 }}>{kind}</span>
        )}
      </div>
      <div style={{ textAlign: 'right', fontSize: 14, color: TEXT_MUTED, lineHeight: 1.3, whiteSpace: 'nowrap', flexShrink: 0 }}>
        {line1}
        {line2 != null && <><br />{line2}</>}
      </div>
    </div>
  );
}

export function LeanSection({ title, note, value, style }: {
  title: string;
  /** Small dim remark at the right edge. */
  note?: ReactNode;
  /** A full-size value on the same line, for one-line sections. */
  value?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10,
      fontSize: 15, fontWeight: 'bold', color: ACCENT, letterSpacing: 1.2,
      margin: '9px 0 3px', flexShrink: 0, whiteSpace: 'nowrap', ...style,
    }}>
      <span>{title}</span>
      {value != null && (
        <span style={{ color: TEXT, fontWeight: 'normal', fontSize: 18, letterSpacing: 0, overflow: 'hidden' }}>{value}</span>
      )}
      {note != null && (
        <span style={{ color: DIM, fontWeight: 'normal', fontSize: 13, letterSpacing: 0 }}>{note}</span>
      )}
    </div>
  );
}

/** A one-row table: labels across the top, values under them. */
export function LeanStrip({ pairs }: { pairs: [string, ReactNode][] }) {
  return (
    <table style={ltable}>
      <thead>
        <tr>{pairs.map(([k]) => <th key={k} style={lth}>{k}</th>)}</tr>
      </thead>
      <tbody>
        <tr>{pairs.map(([k, v]) => <td key={k} style={{ ...ltd, textAlign: 'center' }}>{v}</td>)}</tr>
      </tbody>
    </table>
  );
}

/** Planner notes. Renders nothing when there are none — no empty box. */
export function LeanNotes({ text }: { text?: string }) {
  if (!text || !text.trim()) return null;
  return (
    <>
      <LeanSection title="NOTES" />
      <div style={{ ...notesBox, flex: '0 1 auto' }}>
        <div style={{ fontSize: 17, color: TEXT, whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.35 }}>
          {text.trim()}
        </div>
      </div>
    </>
  );
}

export function LeanFooter({ left, right }: { left?: string; right: string }) {
  return (
    <div style={{
      marginTop: 'auto', borderTop: `1px solid ${BORDER}`, paddingTop: 4,
      fontSize: 12, color: DIM, display: 'flex', justifyContent: 'space-between', flexShrink: 0,
    }}>
      <span>{left ?? 'DCS:OPT · VMFA-224(AW)'}</span>
      <span>{right}</span>
    </div>
  );
}
