/**
 * The print look: kneeboard cards that read like a squadron's paper cards.
 *
 * Off-white page, black ink, grey header rows, no colour. Black bars at the
 * top and bottom, a big title over the mission line, heavy-bordered tables
 * and numbers in a monospace face.
 *
 * The page is laid out at 600 x 850 like every other card, but the type is
 * small (about half the lean set's), so these cards are meant for the Sharp
 * page size (1200 x 1700). They keep their own colours whatever the day /
 * night theme says: the look is the paper.
 */

import type { CSSProperties } from 'react';
import { W, H } from '../cardStyles';

export const PAPER = '#f9f9f6';
export const INK = '#141414';
export const GRID = '#3a3a3a';
export const HEAD_BG = '#e1e1dc';
export const FAINT = '#8a8a86';
export const NOTE = '#555555';

/** Verdana and DejaVu Sans share their proportions; one of the two is on
 *  every Windows, Mac and Linux machine, so html2canvas never waits on a
 *  web font. */
export const SANS = "Verdana, 'DejaVu Sans', 'Bitstream Vera Sans', sans-serif";
export const MONO = "Consolas, 'DejaVu Sans Mono', Menlo, 'Courier New', monospace";

export const BAR_H = 15;
export const PAD_X = 18;
/** Page padding top and bottom: the bar plus a gap. */
export const PAD_Y = 26;

export const CLASSIFICATION = 'UNCLASSIFIED  //  SIMULATION TRAINING USE ONLY';

/* Heights the layout planner adds up (printLayout.ts). Measured on the
   rendered card; keep them in step with the styles below. */
export const HEADER_H = 58;
/** Gap under the header rule. */
export const HEADER_GAP = 2;
/** Section heading: 13 px of text and 10 px of margin. */
export const SECTION_H = 23;
/** A table's header row plus its outer borders. */
export const TH_ROW_H = 19;
export const ROW_H = 18;
export const BOX_H = 38;
/** Height between the header and the bottom bar's padding. */
export const BODY_H = H - PAD_Y * 2 - HEADER_H - HEADER_GAP;

export const printRoot: CSSProperties = {
  width: W,
  height: H,
  boxSizing: 'border-box',
  position: 'relative',
  background: PAPER,
  color: INK,
  fontFamily: SANS,
  fontSize: 9.5,
  lineHeight: 1.25,
  padding: `${PAD_Y}px ${PAD_X}px`,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
};

export const bar: CSSProperties = {
  position: 'absolute',
  left: 0,
  right: 0,
  height: BAR_H,
  background: '#151515',
  color: '#ffffff',
  fontWeight: 'bold',
  fontSize: 8.4,
  letterSpacing: 0.9,
  textAlign: 'center',
  lineHeight: `${BAR_H}px`,
  whiteSpace: 'pre',
};

export const ptable: CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  border: `1.4px solid ${INK}`,
  tableLayout: 'fixed',
};

export const pth: CSSProperties = {
  background: HEAD_BG,
  fontWeight: 'bold',
  fontSize: 8.4,
  textAlign: 'left',
  padding: '2.5px 4px',
  border: `0.7px solid ${GRID}`,
  letterSpacing: 0.2,
  lineHeight: '11px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
};

export const ptd: CSSProperties = {
  padding: '2.6px 4px',
  border: `0.7px solid ${GRID}`,
  fontSize: 9.4,
  lineHeight: '12px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

export const mono: CSSProperties = {
  fontFamily: MONO,
  fontSize: 10,
  letterSpacing: 0.1,
};
