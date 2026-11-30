/**
 * RosterTab — import a player roster (CSV) and assign it onto the mission's
 * player/client slots.
 *
 * Flow: upload/paste a CSV → columns auto-detected (Pilot / Callsign / Flight /
 * Seat) → roster rows auto-matched to client slots (by current callsign, then
 * sequential fill) with manual dropdown fix-ups → Apply dispatches:
 *   • voiceCallsignLabel + voiceCallsignNumber  (the spoken callsign)
 *   • unitRename                                 (the pilot/slot name)
 * Those edits flow through to the existing Comms/Flight kneeboards + briefs.
 * The bottom table is a ready-to-screenshot roster reference.
 *
 * CSV only for now (every spreadsheet exports CSV); XLSX would need openpyxl
 * on the backend — flagged as a follow-up.
 */

import { useCallback, useMemo, useState } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { useEditStore } from '../../store/editStore';
import { parseRrLink, rosterUrl, rosterToRows, isSupportedRoster } from './readyRoomImport';
import { Icon } from '../../ui/Icon';

type Row = Record<string, string>;
type ColKey = 'pilot' | 'callsign' | 'flight' | 'seat' | 'modex' | 'livery';

const COL_HINTS: Record<ColKey, string[]> = {
  pilot: ['pilot', 'name', 'player', 'aircrew', 'student'],
  callsign: ['callsign', 'call sign', 'cs', 'voice'],
  flight: ['flight', 'element', 'section', 'package'],
  seat: ['seat', 'pos', 'position', 'dash', 'number', '#'],
  modex: ['modex', 'side', 'hull', 'bort', 'tail'],
  livery: ['livery', 'skin', 'paint', 'scheme'],
};

/** Minimal CSV parser: handles quoted fields, escaped quotes, CRLF. */
function parseCsv(text: string): { headers: string[]; rows: Row[] } {
  const lines: string[][] = [];
  let field = '', row: string[] = [], inQ = false;
  const pushF = () => { row.push(field); field = ''; };
  const pushR = () => { pushF(); lines.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') pushF();
    else if (c === '\n') pushR();
    else if (c === '\r') { /* skip */ }
    else field += c;
  }
  if (field.length || row.length) pushR();
  const nonEmpty = lines.filter((l) => l.some((x) => x.trim() !== ''));
  if (nonEmpty.length === 0) return { headers: [], rows: [] };
  const headers = nonEmpty[0].map((h) => h.trim());
  const rows = nonEmpty.slice(1).map((l) => {
    const o: Row = {};
    headers.forEach((h, i) => { o[h] = (l[i] ?? '').trim(); });
    return o;
  });
  return { headers, rows };
}

function autoDetectCols(headers: string[]): Record<ColKey, string> {
  const out: Record<ColKey, string> = { pilot: '', callsign: '', flight: '', seat: '', modex: '', livery: '' };
  for (const key of Object.keys(COL_HINTS) as ColKey[]) {
    const hit = headers.find((h) => COL_HINTS[key].some((hint) => h.toLowerCase().includes(hint)));
    if (hit) out[key] = hit;
  }
  return out;
}

/** Split a roster callsign cell ("Uzi 1-1", "Uzi11", "Springfield 2") into the
 *  DCS voice-callsign label (letters) + number (digits concatenated). */
function splitCallsign(raw: string): { label: string; number: string } {
  const s = (raw || '').trim();
  if (!s) return { label: '', number: '' };
  const label = (s.match(/[A-Za-z][A-Za-z\s'-]*/)?.[0] || '').trim();
  const number = (s.match(/\d+/g) || []).join('');
  return { label, number };
}

export function RosterTab() {
  const clientUnits = useMissionStore((s) => s.clientUnits);
  const addEdit = useEditStore((s) => s.addEdit);

  const [raw, setRaw] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [cols, setCols] = useState<Record<ColKey, string>>({ pilot: '', callsign: '', flight: '', seat: '', modex: '', livery: '' });
  const [assign, setAssign] = useState<Record<number, number | null>>({}); // unitId -> row index
  const [applied, setApplied] = useState(false);
  const [parseMsg, setParseMsg] = useState('');

  // Player slots sorted by group then unitId (flight order).
  const slots = useMemo(() => {
    return [...clientUnits].sort((a, b) =>
      (a.groupName || '').localeCompare(b.groupName || '') || a.unitId - b.unitId);
  }, [clientUnits]);

  // Common post-parse: stash headers/rows, auto-detect column mapping, auto-match.
  const applyParsed = useCallback((h: string[], r: Row[], label?: string) => {
    setHeaders(h); setRows(r);
    const detected = autoDetectCols(h);
    setCols(detected);
    autoMatch(r, detected);
    setApplied(false);
    setParseMsg(r.length
      ? `Parsed ${r.length} roster row${r.length === 1 ? '' : 's'}, ${h.length} columns${label ? ` (${label})` : ''}.`
      : 'No rows found — is this a CSV/XLSX with a header line?');
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps

  const ingest = useCallback((text: string) => {
    setRaw(text);
    const { headers: h, rows: r } = parseCsv(text);
    applyParsed(h, r);
  }, [applyParsed]);

  // File upload — route XLSX through the backend (needs openpyxl) and parse
  // CSV/TSV client-side. Falls back to text() for unknown extensions.
  const handleFile = useCallback(async (f: File) => {
    const lower = (f.name || '').toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
      try {
        const fd = new FormData(); fd.append('file', f);
        const res = await fetch('/api/roster/parse', { method: 'POST', body: fd });
        if (!res.ok) {
          const err = await res.json().catch(() => ({} as { error?: string }));
          setParseMsg(err.error || `XLSX parse failed (HTTP ${res.status})`);
          return;
        }
        const d = await res.json() as { headers: string[]; rows: Row[] };
        setRaw(''); // XLSX has no plain-text representation to preview
        applyParsed(d.headers || [], d.rows || [], 'XLSX');
      } catch (e: any) {
        setParseMsg(e?.message || 'XLSX upload failed');
      }
    } else {
      ingest(await f.text());
    }
  }, [applyParsed, ingest]);

  // Auto-match: first by callsign equality, then sequential fill of remaining slots.
  const autoMatch = useCallback((r: Row[], detected: Record<ColKey, string>) => {
    const next: Record<number, number | null> = {};
    const used = new Set<number>();
    if (detected.callsign) {
      for (const slot of slots) {
        const slotCs = `${slot.voiceCallsignLabel}${slot.voiceCallsignNumber}`.toLowerCase();
        const idx = r.findIndex((row, i) => {
          if (used.has(i)) return false;
          const { label, number } = splitCallsign(row[detected.callsign]);
          return `${label}${number}`.toLowerCase().replace(/[\s'-]/g, '') === slotCs.replace(/[\s'-]/g, '') && (label || number);
        });
        if (idx >= 0) { next[slot.unitId] = idx; used.add(idx); }
      }
    }
    // Sequential fill for unmatched slots
    let cursor = 0;
    for (const slot of slots) {
      if (next[slot.unitId] != null) continue;
      while (cursor < r.length && used.has(cursor)) cursor++;
      if (cursor < r.length) { next[slot.unitId] = cursor; used.add(cursor); cursor++; }
      else next[slot.unitId] = null;
    }
    setAssign(next);
  }, [slots]);

  const rowLabel = (i: number): string => {
    const row = rows[i]; if (!row) return '—';
    const cs = cols.callsign ? row[cols.callsign] : '';
    const pilot = cols.pilot ? row[cols.pilot] : '';
    return [cs, pilot].filter(Boolean).join('  ·  ') || `Row ${i + 1}`;
  };

  const resolved = useMemo(() => slots.map((slot) => {
    const i = assign[slot.unitId];
    const row = (i != null && rows[i]) ? rows[i] : null;
    const cs = row && cols.callsign ? splitCallsign(row[cols.callsign]) : null;
    const pilot = row && cols.pilot ? row[cols.pilot] : '';
    const modex = (row && cols.modex ? row[cols.modex] : '').trim();
    const livery = (row && cols.livery ? row[cols.livery] : '').trim();
    return { slot, row, cs, pilot, modex, livery };
  }), [slots, assign, rows, cols]);

  const matchedCount = resolved.filter((x) => x.row).length;

  const apply = useCallback(() => {
    for (const { slot, cs, pilot, modex, livery } of resolved) {
      if (cs && (cs.label || cs.number)) {
        if (cs.label) addEdit({ unitId: slot.unitId, field: 'voiceCallsignLabel', value: cs.label });
        if (cs.number) addEdit({ unitId: slot.unitId, field: 'voiceCallsignNumber', value: cs.number });
      }
      if (pilot) addEdit({ unitId: slot.unitId, field: 'unitRename', value: pilot });
      // Modex → unit onboard_num (side/hull number painted on the jet).
      if (modex) addEdit({ unitId: slot.unitId, field: 'onboard_num', value: modex });
      // Livery → unit skin.
      if (livery) addEdit({ unitId: slot.unitId, field: 'livery', value: livery });
    }
    setApplied(true);
  }, [resolved, addEdit]);

  if (clientUnits.length === 0) {
    return <div style={{ color: MUTED, fontSize: 14, padding: 16 }}>No player/client slots found in this mission.</div>;
  }

  return (
    <div>
      <h2 style={{ margin: '0 0 2px', fontSize: 17, fontWeight: 600, color: '#e4e8ed' }}>Player Roster</h2>
      <p style={{ margin: '0 0 16px', fontSize: 13, color: MUTED }}>
        Upload a CSV roster and assign it to the mission's {slots.length} player slot{slots.length === 1 ? '' : 's'}.
        Sets each slot's voice callsign + pilot name; flows into Comms/Flight kneeboards & briefs.
      </p>

      {/* Generate signup sheet — produces a fillable XLSX / CSV / MD pre-
          populated from the mission's player slots. Pilots fill the Pilot
          column, the runner uploads the result back via the "Upload CSV /
          XLSX" button below. (v1.19.15) */}
      <SignupSheetRow />
      <ReadyRoomImportRow onParsed={applyParsed} />
      <AarRow />

      {/* Upload / paste */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
        <label style={btn}>
          Upload CSV / XLSX
          <input type="file" accept=".csv,.tsv,.xlsx,.xlsm,text/csv" style={{ display: 'none' }}
                 onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }} />
        </label>
        <span style={{ fontSize: 12, color: MUTED }}>or paste below ·</span>
        {parseMsg && <span style={{ fontSize: 12, color: rows.length ? '#3fb950' : '#d8a657' }}>{parseMsg}</span>}
      </div>
      <textarea
        value={raw} onChange={(e) => ingest(e.target.value)}
        placeholder={'Pilot,Callsign,Flight,Seat\nSmith,Uzi 1-1,Uzi,1\nJones,Uzi 1-2,Uzi,2'}
        style={{ width: '100%', boxSizing: 'border-box', minHeight: 80, background: '#0e1116', color: '#e4e8ed', border: `1px solid ${BORDER}`, borderRadius: 6, padding: 8, fontSize: 12, fontFamily: "'B612 Mono', monospace", marginBottom: 14 }} />

      {/* Column mapping */}
      {headers.length > 0 && (
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 16, padding: '10px 14px', background: '#14181f', border: `1px solid ${BORDER}`, borderRadius: 6 }}>
          {(Object.keys(COL_HINTS) as ColKey[]).map((key) => (
            <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <label style={lbl}>{key === 'seat' ? 'Seat/Pos' : key[0].toUpperCase() + key.slice(1)}</label>
              <select value={cols[key]} onChange={(e) => { const c = { ...cols, [key]: e.target.value }; setCols(c); autoMatch(rows, c); setApplied(false); }} style={sel}>
                <option value="">—</option>
                {headers.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}

      {/* Slot assignment table */}
      {rows.length > 0 && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 13, color: MUTED }}><strong style={{ color: '#e4e8ed' }}>{matchedCount}</strong> / {slots.length} slots matched</span>
            <button onClick={() => autoMatch(rows, cols)} style={btn}>Re-auto-match</button>
          </div>
          <div style={{ border: `1px solid ${BORDER}`, borderRadius: 6, overflow: 'hidden' }}>
            {resolved.map(({ slot, cs, pilot, modex }, idx) => (
              <div key={slot.unitId} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 12px', borderTop: idx ? `1px solid ${BORDER}` : 'none', background: idx % 2 ? '#101419' : '#14181f' }}>
                <span style={{ width: 16, color: slot.coalition === 'blue' ? '#4a9eff' : slot.coalition === 'red' ? '#d95050' : MUTED }}>●</span>
                <span style={{ width: 150, fontSize: 12, color: '#c1c8d1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${slot.groupName} · ${slot.type}`}>
                  {slot.groupName} <span style={{ color: MUTED }}>· {slot.type}</span>
                </span>
                <span style={{ width: 70, fontSize: 12, color: MUTED }}>{slot.voiceCallsignLabel}{slot.voiceCallsignNumber}</span>
                <span style={{ color: MUTED }}>←</span>
                <select value={assign[slot.unitId] ?? ''} onChange={(e) => { setAssign((p) => ({ ...p, [slot.unitId]: e.target.value === '' ? null : Number(e.target.value) })); setApplied(false); }} style={{ ...sel, flex: 1 }}>
                  <option value="">— unassigned —</option>
                  {rows.map((_, i) => <option key={i} value={i}>{rowLabel(i)}</option>)}
                </select>
                <span style={{ width: 150, fontSize: 12, fontFamily: "'B612 Mono', monospace", color: '#e4e8ed', textAlign: 'right' }}>
                  {cs && (cs.label || cs.number) ? `${cs.label} ${cs.number}` : ''}{pilot ? `  ${pilot}` : ''}{modex ? `  #${modex}` : ''}
                </span>
              </div>
            ))}
          </div>

          {/* Apply */}
          <div style={{ marginTop: 16, padding: 14, background: '#14181f', border: `1px solid ${BORDER}`, borderRadius: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: MUTED }}>
              {applied ? 'Roster applied! Download your .miz to save changes.' : `Apply will set callsigns + pilot names${cols.modex ? ' + modex' : ''}${cols.livery ? ' + livery' : ''} on ${matchedCount} slot${matchedCount === 1 ? '' : 's'}.`}
            </span>
            <button onClick={apply} disabled={applied || matchedCount === 0}
                    style={{ ...btn, background: applied ? '#12151b' : '#1a2a1a', border: `1px solid ${applied ? '#3a5a3a' : '#3fb950'}`, borderRadius: 8, color: applied ? '#3a5a3a' : '#3fb950', fontWeight: 600, padding: '8px 18px' }}>
              {applied ? '✓ Applied' : 'Apply Roster'}
            </button>
          </div>

          {/* Reference table (screenshot-ready) */}
          <div style={{ marginTop: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#e4e8ed', marginBottom: 6 }}>Roster reference</div>
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12 }}>
              <thead><tr style={{ textAlign: 'left', color: MUTED }}>
                <th style={th}>Flight</th><th style={th}>Callsign</th><th style={th}>Pilot</th><th style={th}>Modex</th><th style={th}>Livery</th><th style={th}>Aircraft</th>
              </tr></thead>
              <tbody>
                {resolved.filter((x) => x.row).map(({ slot, cs, pilot, modex, livery }) => (
                  <tr key={slot.unitId} style={{ borderTop: `1px solid ${BORDER}` }}>
                    <td style={td}>{slot.groupName}</td>
                    <td style={{ ...td, fontFamily: "'B612 Mono', monospace", color: '#e4e8ed' }}>{cs ? `${cs.label} ${cs.number}` : `${slot.voiceCallsignLabel}${slot.voiceCallsignNumber}`}</td>
                    <td style={td}>{pilot || '—'}</td>
                    <td style={{ ...td, fontFamily: "'B612 Mono', monospace", color: modex ? '#e4e8ed' : MUTED }}>{modex || '—'}</td>
                    <td style={{ ...td, color: livery ? '#c1c8d1' : MUTED }}>{livery || '—'}</td>
                    <td style={{ ...td, color: MUTED }}>{slot.type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ───── Signup sheet generator ─────────────────────────────────────────────
// Pulls the mission's player slots from the backend and serves a fillable
// XLSX / CSV / Markdown sheet. Pilots fill the Pilot column, the event
// runner uploads the result back via the file-picker above — column
// headers match what autoDetectCols expects so the round-trip works.
function SignupSheetRow() {
  const sessionId = useMissionStore((s) => s.sessionId);
  const [format, setFormat] = useState<'xlsx' | 'csv' | 'md'>('xlsx');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const download = async () => {
    if (!sessionId || busy) return;
    setBusy(true); setMsg('');
    try {
      const r = await fetch(`/api/sessions/${sessionId}/signup_sheet?format=${format}`);
      if (!r.ok) {
        const j = await r.json().catch(() => ({ error: 'failed' }));
        throw new Error(j.error || `HTTP ${r.status}`);
      }
      const blob = await r.blob();
      // Pull the filename out of Content-Disposition for the suggested name.
      const cd = r.headers.get('Content-Disposition') || '';
      const m = cd.match(/filename="?([^";]+)"?/);
      const name = m?.[1] || `signup.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setMsg(`✓ Downloaded ${name}`);
    } catch (e) {
      setMsg(`✗ ${e instanceof Error ? e.message : 'failed'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: 14, padding: '10px 14px', background: '#1b2029', border: `1px solid ${BORDER}`, borderRadius: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#e4e8ed' }}>Generate signup sheet</div>
          <div style={{ fontSize: 11, color: MUTED, marginTop: 2, lineHeight: 1.45 }}>
            Pre-populated from this mission's player slots. Post for sign-ups, then upload the filled file back above to assign pilots.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {(['xlsx', 'csv', 'md'] as const).map((f) => (
            <button key={f} onClick={() => setFormat(f)}
                    style={{ background: format === f ? '#3a5a82' : '#1c222b', border: `1px solid ${format === f ? '#4a9eff' : BORDER}`, color: format === f ? '#cfe6ff' : '#9ba5b2', cursor: 'pointer', fontSize: 12, padding: '5px 10px', borderRadius: 4, fontFamily: 'inherit', fontWeight: 600, letterSpacing: 0.5, textTransform: 'uppercase' }}>
              {f}
            </button>
          ))}
        </div>
        <button onClick={download} disabled={!sessionId || busy} style={{ ...btn, opacity: !sessionId || busy ? 0.5 : 1, cursor: !sessionId || busy ? 'not-allowed' : 'pointer' }}>
          {busy ? 'Generating…' : <><Icon name="download" /> Download</>}
        </button>
      </div>
      {msg && <div style={{ fontSize: 11, marginTop: 6, color: msg.startsWith('✓') ? '#3fb950' : '#e0554f' }}>{msg}</div>}
    </div>
  );
}

// ───── Import from Ready Room ─────────────────────────────────────────────
// Pull the sign-up roster for a mission straight from Ready Room (the squadron
// app that owns who's flying) via its tokened, CORS-enabled share link. The
// fetched roster is mapped to the same {headers, rows} shape the CSV/XLSX
// importer produces, then handed to the shared applyParsed pipeline — so it
// auto-detects columns, auto-matches callsigns/slots, and Apply writes the
// usual voiceCallsign + unitRename edits. Fully additive + client-side: no
// planner backend involvement, the link points at the external Ready Room host.
function ReadyRoomImportRow({ onParsed }: { onParsed: (h: string[], r: Record<string, string>[], label?: string) => void }) {
  const setReadyRoomLink = useMissionStore((s) => s.setReadyRoomLink);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const fetchRoster = async () => {
    if (busy) return;
    setMsg('');
    const parsed = parseRrLink(link);
    if (!parsed) {
      setMsg("✗ That doesn't look like a Ready Room sign-up link.");
      return;
    }
    if (!/^https?:\/\//i.test(parsed.base)) {
      setMsg('✗ Paste the full link including https:// — Ready Room is a separate site.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(rosterUrl(parsed), { credentials: 'omit' });
      if (!res.ok) {
        if (res.status === 401) throw new Error('Ready Room rejected the link — the wing token may have been rotated.');
        if (res.status === 404) throw new Error('Mission not found in Ready Room (wrong link, or it belongs to another wing).');
        throw new Error(`Ready Room returned HTTP ${res.status}.`);
      }
      const data = await res.json();
      if (!isSupportedRoster(data)) throw new Error('Unsupported roster format from Ready Room — update the planner.');
      const { headers, rows } = rosterToRows(data);
      const name = data.mission?.name || 'mission';
      onParsed(headers, rows, `Ready Room · ${name}`);
      // Remember the link so the AAR step can post results back to this mission.
      setReadyRoomLink({ ...parsed, missionName: name });
      setMsg(rows.length
        ? `✓ Loaded ${rows.length} sign-up${rows.length === 1 ? '' : 's'} from "${name}". Review the matches below, then Apply.`
        : `✓ "${name}" has no sign-ups yet.`);
    } catch (e) {
      // Network/CORS failures reject the fetch (no res) — distinguish from HTTP errors above.
      const m = e instanceof Error ? e.message : 'failed';
      setMsg(`✗ ${m === 'Failed to fetch' ? "Couldn't reach Ready Room — check the link and that the server is up." : m}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: 14, padding: '10px 14px', background: '#1b2029', border: `1px solid ${BORDER}`, borderRadius: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#e4e8ed' }}>Import from Ready Room</div>
          <div style={{ fontSize: 11, color: MUTED, marginTop: 2, lineHeight: 1.45 }}>
            Paste a mission's "sign-up link" from Ready Room to pull who's flying each flight, then match them to slots below.
          </div>
        </div>
        <input
          type="text" value={link} onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') fetchRoster(); }}
          placeholder="https://…/share/…/missions/…/roster"
          spellCheck={false}
          style={{ ...sel, flex: 1, minWidth: 240 }} />
        <button onClick={fetchRoster} disabled={busy || !link.trim()} style={{ ...btn, opacity: busy || !link.trim() ? 0.5 : 1, cursor: busy || !link.trim() ? 'not-allowed' : 'pointer' }}>
          {busy ? 'Fetching…' : '↧ Fetch'}
        </button>
      </div>
      {msg && <div style={{ fontSize: 11, marginTop: 6, color: msg.startsWith('✓') ? '#3fb950' : '#e0554f' }}>{msg}</div>}
    </div>
  );
}

// ───── After-Action Review download row ──────────────────────────────────
// Posts the roster's flown pilots + a debrief summary back to Ready Room
// (marks them Present on the linked event). Only renders when the roster was
// imported from a Ready Room mission. Full AAR / debrief GENERATION moved to
// its own AAR tab (v1.19.111) — this row is Ready-Room posting only now.
function AarRow() {
  const clientUnits = useMissionStore((s) => s.clientUnits);
  const edits = useEditStore((s) => s.edits);
  const readyRoomLink = useMissionStore((s) => s.readyRoomLink);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [notes, setNotes] = useState('');

  // Participants to push back to Ready Room: per assigned slot, the pilot name
  // (unitRename) + modex (onboard_num) so RR can match them to members and mark
  // attendance. Only slots we actually assigned a pilot/modex to are included.
  const participants = useMemo(() => {
    const renameByUid = new Map<string, string>();
    const modexByUid = new Map<string, string>();
    for (const ed of edits as Array<{ unitId?: string | number; field: string; value: string }>) {
      if (ed.unitId == null) continue;
      if (ed.field === 'unitRename') renameByUid.set(String(ed.unitId), String(ed.value || ''));
      if (ed.field === 'onboard_num') modexByUid.set(String(ed.unitId), String(ed.value || ''));
    }
    return clientUnits
      .map((u) => ({
        pilot: renameByUid.get(String(u.unitId)) || '',
        callsign: u.name || '',
        modex: modexByUid.get(String(u.unitId)) || '',
      }))
      .filter((p) => p.pilot || p.modex);
  }, [edits, clientUnits]);

  // Push the post-mission result back to Ready Room (hop 7 of the OPT ⇄ RR
  // loop). Uses the link remembered from the roster import; marks the pilots who
  // flew Present on the linked event + posts the debrief summary. CORS-enabled
  // /share endpoint, no credentials (the token in the URL is the authority).
  const postToReadyRoom = async () => {
    if (!readyRoomLink || busy) return;
    setBusy(true); setMsg('');
    try {
      const { base, token, missionId, missionName } = readyRoomLink;
      const summary = `${missionName || 'Mission'} flown — ${participants.length} pilot${participants.length === 1 ? '' : 's'}.${notes ? `\n${notes}` : ''}`;
      const res = await fetch(`${base}/share/${token}/missions/${missionId}/result`, {
        method: 'POST', credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary, participants }),
      });
      if (!res.ok) {
        if (res.status === 409) throw new Error('Publish this mission as an event in Ready Room first.');
        if (res.status === 401) throw new Error('Ready Room rejected the link (token rotated?).');
        if (res.status === 404) throw new Error('Mission not found in Ready Room.');
        throw new Error(`Ready Room returned HTTP ${res.status}.`);
      }
      const j = await res.json();
      setMsg(`✓ Posted to Ready Room — ${j.present} marked present${j.unmatched?.length ? `, ${j.unmatched.length} unmatched` : ''}.`);
    } catch (e) {
      const m = e instanceof Error ? e.message : 'failed';
      setMsg(`✗ ${m === 'Failed to fetch' ? "Couldn't reach Ready Room — check the link and that it's up." : m}`);
    } finally {
      setBusy(false);
    }
  };

  // Only relevant when the roster was imported from a Ready Room mission.
  if (!readyRoomLink) return null;

  return (
    <div style={{ marginBottom: 14, padding: '10px 14px', background: '#1b2029', border: `1px solid ${BORDER}`, borderRadius: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#e4e8ed' }}>Post results to Ready Room</div>
          <div style={{ fontSize: 11, color: MUTED, marginTop: 2, lineHeight: 1.45 }}>
            Marks the flown pilots ({participants.length}) Present on the linked event and posts a debrief summary. Generate the full AAR / debrief on the <b>AAR</b> tab.
          </div>
        </div>
        <button onClick={postToReadyRoom} disabled={busy} title={`Mark ${participants.length} pilot(s) present on "${readyRoomLink.missionName || 'the mission'}" in Ready Room and post the debrief.`}
                style={{ ...btn, background: '#1a2a1a', border: '1px solid #3fb950', borderRadius: 6, color: '#3fb950', opacity: busy ? 0.5 : 1, cursor: busy ? 'not-allowed' : 'pointer' }}>
          ↥ Post to Ready Room
        </button>
      </div>
      <div style={{ marginTop: 8 }}>
        <textarea
          value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional debrief summary — what went well, what to fix, lessons learned…"
          style={{ ...sel, width: '100%', boxSizing: 'border-box', minHeight: 50, fontFamily: 'inherit', resize: 'vertical' }} />
      </div>
      {msg && <div style={{ fontSize: 11, marginTop: 6, color: msg.startsWith('✓') ? '#3fb950' : '#e0554f' }}>{msg}</div>}
    </div>
  );
}

const MUTED = '#9ba5b2';
const BORDER = '#28303b';
const btn: React.CSSProperties = { background: '#28303b', border: `1px solid ${BORDER}`, borderRadius: 6, color: '#4a9eff', cursor: 'pointer', fontSize: 13, padding: '6px 12px', fontFamily: 'inherit' };
const sel: React.CSSProperties = { background: '#191e26', border: `1px solid ${BORDER}`, borderRadius: 6, color: '#e4e8ed', fontSize: 13, padding: '5px 7px', outline: 'none', fontFamily: 'inherit' };
const lbl: React.CSSProperties = { fontSize: 11, color: MUTED, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 };
const th: React.CSSProperties = { padding: '5px 8px', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 };
const td: React.CSSProperties = { padding: '5px 8px', color: '#c1c8d1' };
