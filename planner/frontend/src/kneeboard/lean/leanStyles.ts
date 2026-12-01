/**
 * Shared look for the lean kneeboard set.
 *
 * The lean cards keep the classic palette and font (so the day / night /
 * custom themes apply unchanged) but tighten the page furniture: a one-line
 * header instead of three centred lines, small section labels, and a footer
 * that carries a page number instead of a credit line.
 */

import type { CSSProperties } from 'react';
import {
  W, H, BG, FONT, TEXT, TEXT_BRIGHT, TEXT_MUTED, DIM, BORDER, BORDER_MED, TH_BG,
} from '../cardStyles';

export const SURFACE = 'var(--kb-surface, #222)';
/** Bingo / below-bingo red. Reads on both the night and day backgrounds. */
export const DANGER = '#e5605a';
export const OK = '#56d364';

export const PAD_X = 14;
/** Usable width inside the card padding. */
export const INNER_W = W - PAD_X * 2;
/** Height left for content between the header and the footer. */
export const BODY_H = H - 12 - 8 - 52 - 26;

export const leanRoot: CSSProperties = {
  width: W,
  height: H,
  backgroundColor: BG,
  fontFamily: FONT,
  color: TEXT,
  padding: `12px ${PAD_X}px 8px`,
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  lineHeight: 1.2,
};

export const ltable: CSSProperties = { width: '100%', borderCollapse: 'collapse' };

export const lth: CSSProperties = {
  backgroundColor: TH_BG,
  color: TEXT_MUTED,
  padding: '3px 5px',
  border: `1px solid ${BORDER_MED}`,
  fontSize: 13,
  fontWeight: 'bold',
  textAlign: 'center',
  letterSpacing: 0.5,
  lineHeight: '16px',
  whiteSpace: 'nowrap',
};

/** 18px is the cockpit-legibility floor the classic cards settled on. */
export const ltd: CSSProperties = {
  padding: '3px 6px',
  border: `1px solid ${BORDER}`,
  color: TEXT,
  fontSize: 18,
  lineHeight: '20px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
};

export const tile: CSSProperties = {
  border: `1px solid ${BORDER_MED}`,
  background: SURFACE,
  padding: '5px 8px',
  minWidth: 0,
  boxSizing: 'border-box',
  overflow: 'hidden',
};

export const tileLabel: CSSProperties = {
  fontSize: 12, color: DIM, letterSpacing: 0.8, fontWeight: 'bold', whiteSpace: 'nowrap',
};

export const tileValue: CSSProperties = {
  fontSize: 22, fontWeight: 'bold', color: TEXT_BRIGHT, lineHeight: '28px', whiteSpace: 'nowrap',
};

export const tileSub: CSSProperties = { fontSize: 12, color: DIM, whiteSpace: 'nowrap' };
