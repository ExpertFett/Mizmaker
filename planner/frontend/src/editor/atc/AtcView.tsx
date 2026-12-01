/**
 * ATC mode: switch the AI controllers on and off.
 *
 * The group's ATC listener (the DCS-ATC project, running beside the DCS
 * server) dials out to DCS:OPT with a pairing key, so nothing has to be
 * opened on the server. This view shows what it reports (airfields,
 * frequencies, who is tuned, the radio log) and sends switches back:
 * "AI off" on a frequency means a human controller has it, and the AI neither
 * speaks nor answers there until it is switched back on.
 *
 * Login → group → server, the same ones the Live terminal uses. Anyone in
 * the group can watch; Game Master, Commander and ATC roles can switch; the
 * Game Master pairs the listener. Backend: services/atc_link.py.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '../../store/authStore';
import {
  ApiError, ROLE_LABEL, can, createProfile, listGroups, listProfiles,
  type GroupSummary, type ServerProfile,
} from '../../api/groups';
import {
  atcHold, atcNewKey, atcUnpair, getAtc,
  type AtcField, type AtcRow, type AtcState, type AtcView as AtcViewData,
} from '../../api/atc';
import { notifyError, notifyInfo } from '../../store/notifyStore';
import { Icon } from '../../ui/Icon';
import { TabHelp } from '../components/TabHelp';
import {
  agoLabel, atisLine, configSnippet, countAtc, fmtMhz, heldFor, heldRows, linkStatus, visibleFields,
} from './atcModel';

const SEL_KEY = 'dcsopt.atc.selection.v1';
const POLL_MS = 2500;
const POLL_HIDDEN_MS = 10000;
const ALL = '*';

function readSelection(): { gid?: string; pid?: string } {
  try { return JSON.parse(localStorage.getItem(SEL_KEY) || '{}') || {}; } catch { return {}; }
}
function saveSelection(gid: string | null, pid: string | null): void {
  try { localStorage.setItem(SEL_KEY, JSON.stringify({ gid, pid })); } catch { /* private window */ }
}
function errText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export function AtcView({ onOpenLive }: { onOpenLive?: () => void }) {
  const user = useAuthStore((s) => s.user);
  const checked = useAuthStore((s) => s.checked);
  const checkMe = useAuthStore((s) => s.checkMe);
  useEffect(() => { if (!checked) checkMe(); }, [checked, checkMe]);

  if (!checked) return <Centered><span style={dim}>Loading…</span></Centered>;
  if (!user) {
    return (
      <Centered>
        <div className="card" style={{ maxWidth: 440, padding: '22px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: 30, marginBottom: 8, color: 'var(--accent)' }}><Icon name="tower" size={30} /></div>
          <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>ATC</h2>
          <p style={{ ...dim, lineHeight: 1.6, margin: '0 0 18px', fontSize: 13.5 }}>
            Switch your server's AI controllers on and off, by frequency or all at once.
            Log in with Discord to reach your group and its servers.
          </p>
          <a href="/api/auth/discord/login" className="btn btn-primary" style={{ textDecoration: 'none', display: 'inline-block' }}>
            Log in with Discord
          </a>
        </div>
      </Centered>
    );
  }
  return <Servers onOpenLive={onOpenLive} />;
}

// ---------------------------------------------------------------------------
// Group + server pickers
// ---------------------------------------------------------------------------
type Loaded =
  | { kind: 'loading' }
  | { kind: 'unconfigured' }
  | { kind: 'error'; msg: string }
  | { kind: 'ready'; groups: GroupSummary[] };

function Servers({ onOpenLive }: { onOpenLive?: () => void }) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [gid, setGid] = useState<string | null>(null);
  const [pid, setPid] = useState<string | null>(null);
  // Kept WITH the group it was loaded for, and only used while that is still
  // the selected group, so a slow answer never lists another group's servers.
  const [profilesFor, setProfilesFor] = useState<{ gid: string; list: ServerProfile[] } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    listGroups().then(({ groups }) => {
      if (!live) return;
      const want = readSelection().gid;
      setLoaded({ kind: 'ready', groups });
      setGid(groups.find((g) => g.id === want)?.id ?? groups[0]?.id ?? null);
    }).catch((e) => {
      if (!live) return;
      setLoaded(e instanceof ApiError && e.status === 503
        ? { kind: 'unconfigured' }
        : { kind: 'error', msg: errText(e, 'Failed to load your groups') });
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!gid) return;
    let live = true;
    listProfiles(gid).then(({ profiles }) => {
      if (!live) return;
      const want = readSelection().pid;
      setProfilesFor({ gid, list: profiles });
      setPid((cur) => profiles.find((p) => p.id === cur)?.id ?? profiles.find((p) => p.id === want)?.id ?? profiles[0]?.id ?? null);
    }).catch((e) => { if (live) notifyError(errText(e, 'Failed to load the servers')); });
    return () => { live = false; };
  }, [gid, reload]);

  useEffect(() => { if (gid) saveSelection(gid, pid); }, [gid, pid]);

  if (loaded.kind === 'loading') return <Centered><span style={dim}>Loading your groups…</span></Centered>;
  if (loaded.kind === 'unconfigured') {
    return (
      <Centered>
        <div className="card" style={{ maxWidth: 440, padding: '18px 20px', textAlign: 'center' }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 17 }}>ATC is not available here</h2>
          <p style={{ ...dim, lineHeight: 1.6, margin: 0, fontSize: 13.5 }}>
            This DCS:OPT server has no group storage set up, so there is nowhere to pair an ATC listener.
            Planning and editing work as normal.
          </p>
        </div>
      </Centered>
    );
  }
  if (loaded.kind === 'error') {
    return <Centered><div className="card" style={{ maxWidth: 440, padding: '14px 16px', borderColor: 'var(--danger)', color: '#f08a84' }}>{loaded.msg}</div></Centered>;
  }

  const groups = loaded.groups;
  const group = groups.find((g) => g.id === gid) ?? null;
  const profiles = profilesFor && profilesFor.gid === gid ? profilesFor.list : null;
  const profile = profiles?.find((p) => p.id === pid) ?? null;

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', color: 'var(--text)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 18px', borderBottom: '1px solid var(--border)', flexShrink: 0, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: '#9cd0ff', letterSpacing: 0.5 }}>ATC</span>
        {groups.length > 0 && (
          <select aria-label="Group" value={gid ?? ''} onChange={(e) => { setGid(e.target.value); setPid(null); }} style={{ ...field, minWidth: 180 }}>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({ROLE_LABEL[g.role] || g.role})</option>)}
          </select>
        )}
        {profiles && profiles.length > 0 && (
          <select aria-label="Server" value={pid ?? ''} onChange={(e) => setPid(e.target.value)} style={{ ...field, minWidth: 160 }}>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>

      <div style={{ flex: 1, overflow: 'auto', padding: '16px 18px 28px' }}>
        <div style={{ maxWidth: 1040, margin: '0 auto' }}>
          <TabHelp tabKey="atc">
            Switch your server's <b>AI controllers</b> on and off. <b>AI off</b> on a frequency means a human controller has it:
            the AI neither speaks nor answers there, and the mission stays quiet on it, until it is switched back on.
            ATIS keeps broadcasting. The ATC listener on the server connects out to DCS:OPT, so there is no port to open;
            a Game Master pairs it once with a key.
          </TabHelp>

          {groups.length === 0 && (
            <div className="card" style={{ padding: '18px 20px' }}>
              <b>You are not in a group yet.</b>
              <p style={{ ...dim, margin: '6px 0 12px', fontSize: 13.5, lineHeight: 1.6 }}>
                ATC uses the same groups and servers as the Live terminal. Create a group, or join one with an invite code, there.
              </p>
              {onOpenLive && <button className="btn btn-primary" onClick={onOpenLive}>Open Live</button>}
            </div>
          )}

          {group && profiles === null && <p style={dim}>Loading servers…</p>}

          {group && profiles && profiles.length === 0 && (
            <NoServer group={group} onAdded={() => setReload((n) => n + 1)} />
          )}

          {group && profile && <Board key={profile.id} group={group} profile={profile} />}
        </div>
      </div>
    </div>
  );
}

function NoServer({ group, onAdded }: { group: GroupSummary; onAdded: () => void }) {
  const [name, setName] = useState('Main Server');
  const [busy, setBusy] = useState(false);
  if (!can(group.role, 'manage')) {
    return (
      <div className="card" style={{ padding: '18px 20px' }}>
        <b>{group.name} has no server yet.</b>
        <p style={{ ...dim, margin: '6px 0 0', fontSize: 13.5 }}>Ask your Game Master to add one and pair its ATC listener.</p>
      </div>
    );
  }
  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try { await createProfile(group.id, { name: name.trim() }); onAdded(); }
    catch (e) { notifyError(errText(e, 'Could not add the server')); }
    finally { setBusy(false); }
  };
  return (
    <div className="card" style={{ padding: '18px 20px' }}>
      <b>Add a server for {group.name}</b>
      <p style={{ ...dim, margin: '6px 0 12px', fontSize: 13.5, lineHeight: 1.6 }}>
        A name is enough for ATC. The Live terminal can add its connection details to the same server later.
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input aria-label="Server name" value={name} onChange={(e) => setName(e.target.value)} style={{ ...field, minWidth: 220 }} />
        <button className="btn btn-primary" onClick={add} disabled={busy || !name.trim()}>Add server</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The board for one server
// ---------------------------------------------------------------------------
interface Snapshot { view: AtcViewData; state: AtcState | null; at: number }

function Board({ group, profile }: { group: GroupSummary; profile: ServerProfile }) {
  const gid = group.id;
  const pid = profile.id;
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [showQuiet, setShowQuiet] = useState(false);
  const rev = useRef('');

  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const tick = async () => {
      let failed = false;
      try {
        const v = await getAtc(gid, pid, rev.current);
        if (!live) return;
        rev.current = v.rev || '';
        setSnap((cur) => ({ view: v, state: v.unchanged && cur ? cur.state : (v.state ?? null), at: Date.now() }));
        setError('');
      } catch (e) {
        if (!live) return;
        setError(errText(e, 'Could not reach DCS:OPT'));
        failed = true;
      }
      // Slow down while the tab is in the background, and after a failure
      // (a login that ran out, the site restarting) so it is not hammered.
      if (live) timer = window.setTimeout(tick, failed || document.hidden ? POLL_HIDDEN_MS : POLL_MS);
    };
    void tick();
    return () => { live = false; if (timer) window.clearTimeout(timer); };
  }, [gid, pid, nonce]);

  const refresh = () => setNonce((n) => n + 1);

  const send = async (keys: string[] | typeof ALL, on: boolean) => {
    const ids = keys === ALL ? [ALL] : keys;
    setBusy((cur) => new Set([...cur, ...ids]));
    try {
      const r = await atcHold(gid, pid, keys === ALL ? { all: true, on } : { rows: keys, on });
      if (r.pending) notifyInfo('Sent to the listener. Waiting for it to confirm.');
    } catch (e) {
      notifyError(errText(e, 'The switch did not go through'));
    } finally {
      setBusy((cur) => { const next = new Set(cur); ids.forEach((k) => next.delete(k)); return next; });
      refresh();
    }
  };

  const view = snap?.view ?? null;
  const state = snap?.state ?? null;
  const status = linkStatus(view);
  const counts = useMemo(() => countAtc(state), [state]);
  const held = useMemo(() => heldRows(state), [state]);
  const fields = useMemo(() => visibleFields(state, query, showQuiet), [state, query, showQuiet]);
  const nowS = (snap?.at ?? 0) / 1000;
  const canSwitch = !!view?.canSwitch && status === 'online';
  const me = view?.me ?? '';

  const allOff = () => {
    if (window.confirm(`Turn the AI off on all ${counts.rows} frequencies?\n\nEvery position will show as held by ${me} until it is switched back on. ATIS keeps broadcasting.`)) {
      void send(ALL, true);
    }
  };
  const allOn = () => {
    const others = [...new Set(held.filter((h) => h.row.who !== me).map((h) => h.row.who))];
    const extra = others.length ? `\n\nThis also hands back positions held by ${others.join(', ')}.` : '';
    if (window.confirm(`Turn the AI back on everywhere (${counts.off} ${counts.off === 1 ? 'frequency' : 'frequencies'})?${extra}`)) {
      void send(ALL, false);
    }
  };

  if (!snap && !error) return <p style={dim}>Loading…</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Link status + the master switch */}
      <div className="card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <StatusBadge status={status} lastSeenS={view?.lastSeenS ?? null} />
        {state && counts.rows > 0 && (
          <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
            AI on <b style={{ color: 'var(--text)' }}>{counts.rows - counts.off}</b> · off <b style={{ color: counts.off ? '#e3b341' : 'var(--text)' }}>{counts.off}</b> of {counts.rows} frequencies
          </span>
        )}
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {view && !view.canSwitch && <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Your role can watch, not switch</span>}
          <button className="btn" onClick={allOn} disabled={!canSwitch || counts.off === 0 || busy.has(ALL)}
                  title="Hand every position back to the AI">All AI on</button>
          <button className="btn btn-danger" onClick={allOff} disabled={!canSwitch || counts.rows === 0 || counts.off === counts.rows || busy.has(ALL)}
                  title="Silence the AI on every frequency (ATIS keeps broadcasting)">All AI off</button>
        </span>
      </div>

      {error && <div className="card" style={{ padding: '10px 14px', borderColor: 'var(--danger)', color: '#f08a84', fontSize: 13 }}>{error}</div>}

      {view && (status === 'unpaired' || status === 'waiting' || view.canPair) && (
        <Pairing key={pid} gid={gid} pid={pid} status={status} canPair={view.canPair} onChanged={refresh} />
      )}

      {status === 'offline' && state && (
        <p style={{ ...dim, margin: 0, fontSize: 13 }}>
          Showing what the listener last reported. Switches are off until it reconnects.
        </p>
      )}

      {status === 'online' && state && counts.rows === 0 && (
        <div className="card" style={{ padding: '14px 16px', fontSize: 13.5 }}>
          The listener is connected but reports no positions. Check that a mission with the ATC script is running on the server.
        </div>
      )}

      {held.length > 0 && (
        <div className="card">
          <div className="card-head"><span className="card-title">AI off</span><span className="card-meta">{held.length} held by a controller</span></div>
          {held.map((h) => (
            <RowLine key={h.row.key} field={h.field} row={h.row} nowS={nowS} busy={busy.has(h.row.key) || busy.has(ALL)}
                     canSwitch={canSwitch} onSwitch={(on) => void send([h.row.key], on)} />
          ))}
        </div>
      )}

      {state && counts.rows > 0 && (
        <>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="search" aria-label="Find an airfield or frequency" placeholder="Find an airfield or frequency"
                   value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...field, minWidth: 260 }} />
            <label style={{ fontSize: 13, color: 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={showQuiet} onChange={(e) => setShowQuiet(e.target.checked)} />
              Show quiet airfields ({counts.fields - counts.liveFields})
            </label>
          </div>

          {fields.length === 0 && (
            <p style={dim}>{query.trim() ? 'Nothing matches that search.' : 'No airfield has anybody near it right now. Tick "Show quiet airfields" to see them all.'}</p>
          )}

          {fields.map((f) => (
            <FieldCard key={f.field} f={f} nowS={nowS} busy={busy} canSwitch={canSwitch}
                       onSwitch={(keys, on) => void send(keys, on)} />
          ))}
        </>
      )}
    </div>
  );
}

function StatusBadge({ status, lastSeenS }: { status: ReturnType<typeof linkStatus>; lastSeenS: number | null }) {
  if (status === 'online') return <span className="badge badge-ok">● Listener connected</span>;
  if (status === 'offline') return <span className="badge badge-warn">○ Listener offline · last seen {agoLabel(lastSeenS)}</span>;
  if (status === 'waiting') return <span className="badge badge-warn">○ Paired · the listener has not connected yet</span>;
  return <span className="badge">○ Not paired</span>;
}

// ---------------------------------------------------------------------------
function FieldCard({ f, nowS, busy, canSwitch, onSwitch }: {
  f: AtcField; nowS: number; busy: ReadonlySet<string>; canSwitch: boolean;
  onSwitch: (keys: string[], on: boolean) => void;
}) {
  const allOff = f.rows.length > 0 && f.rows.every((r) => r.held);
  const keys = f.rows.map((r) => r.key);
  const wx = atisLine(f.atis);
  return (
    <div className="card" style={{ opacity: f.live ? 1 : 0.86 }}>
      <div className="card-head" style={{ flexWrap: 'wrap', rowGap: 4 }}>
        <span className="card-title">
          <Icon name="tower" size={15} /> {f.field}
          {f.live ? <span className="badge badge-ok">in use</span> : <span className="badge">quiet</span>}
        </span>
        {wx && <span style={{ fontSize: 12, color: 'var(--text-3)' }} title={f.atis?.text || undefined}>{wx}</span>}
        {f.rows.length > 1 && (
          <button className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '3px 10px', fontSize: 12 }}
                  disabled={!canSwitch || keys.some((k) => busy.has(k)) || busy.has(ALL)}
                  onClick={() => onSwitch(keys, !allOff)}>
            {allOff ? 'AI on for this airfield' : 'AI off for this airfield'}
          </button>
        )}
      </div>
      {f.rows.map((r) => (
        <RowLine key={r.key} row={r} nowS={nowS} busy={busy.has(r.key) || busy.has(ALL)} canSwitch={canSwitch}
                 onSwitch={(on) => onSwitch([r.key], on)} />
      ))}
    </div>
  );
}

function RowLine({ field: fieldName, row, nowS, busy, canSwitch, onSwitch }: {
  field?: string; row: AtcRow; nowS: number; busy: boolean; canSwitch: boolean; onSwitch: (takeFromAi: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const tuned = row.tuned ?? [];
  const log = row.log ?? [];
  return (
    <div className="list-row" style={{ display: 'block', padding: '8px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ ...num, fontSize: 14, fontWeight: 600, minWidth: 68, color: 'var(--text)' }}>{fmtMhz(row.mhz)}</span>
        <span style={{ fontSize: 13.5, minWidth: 150, flex: '1 1 150px' }}>
          {fieldName && <span style={{ color: 'var(--text-2)' }}>{fieldName} · </span>}{row.titles}
        </span>
        <span style={{ fontSize: 12, color: 'var(--text-3)', minWidth: 74 }} title={tuned.length ? tuned.join(', ') : 'Nobody is tuned to this frequency in SRS'}>
          {tuned.length} on freq
        </span>
        <span style={{ fontSize: 12.5, color: row.held ? '#e3b341' : 'var(--text-3)', minWidth: 150, flex: '1 1 150px' }}>
          {row.held ? `${row.who} · ${heldFor(row.since, nowS)}` : 'AI controller'}
        </span>
        {log.length > 0 && (
          <button className="btn btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => setOpen((o) => !o)}
                  aria-expanded={open}>Log ({log.length})</button>
        )}
        <div className="seg" role="group" aria-label={`AI on ${fmtMhz(row.mhz)}`} style={{ opacity: busy ? 0.6 : 1 }}>
          <button aria-pressed={!row.held} disabled={!canSwitch || busy || !row.held} onClick={() => onSwitch(false)}
                  title="Hand this frequency back to the AI" style={{ minWidth: 58 }}>AI on</button>
          <button aria-pressed={row.held} disabled={!canSwitch || busy || row.held} onClick={() => onSwitch(true)}
                  title="Silence the AI here: a human controller has this frequency" style={{ minWidth: 58 }}>AI off</button>
        </div>
      </div>
      {open && log.length > 0 && (
        <div style={{ marginTop: 6, paddingLeft: 80, fontSize: 12.5, color: 'var(--text-2)', display: 'grid', gap: 2 }}>
          {log.map((e, i) => (
            <div key={i}>
              <span style={{ ...num, color: 'var(--text-3)' }}>{new Date(e.t * 1000).toLocaleTimeString()}</span>{' '}
              <b style={{ color: e.kind === 'atc' ? '#7cb8ff' : 'var(--text)' }}>{e.kind === 'atc' ? 'AI' : e.who}</b>{' '}
              {e.kind === 'key' ? `keyed up for ${e.secs} s (not listened to: a human has this frequency)` : e.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function Pairing({ gid, pid, status, canPair, onChanged }: {
  gid: string; pid: string; status: ReturnType<typeof linkStatus>; canPair: boolean; onChanged: () => void;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const paired = status !== 'unpaired';

  if (!canPair) {
    return (
      <div className="card" style={{ padding: '14px 16px', fontSize: 13.5 }}>
        {paired
          ? 'This server is paired, but its ATC listener has not connected yet. It may not be running.'
          : 'This server has no ATC listener paired yet. Ask your Game Master to pair it.'}
      </div>
    );
  }

  const generate = async () => {
    if (paired && !window.confirm('Make a new pairing key?\n\nThe current key stops working at once, and the listener stays disconnected until the new key is in its config.')) return;
    setBusy(true);
    try { setKey((await atcNewKey(gid, pid)).key); onChanged(); }
    catch (e) { notifyError(errText(e, 'Could not make a pairing key')); }
    finally { setBusy(false); }
  };
  const unpair = async () => {
    if (!window.confirm('Unpair the ATC listener?\n\nIts key stops working at once. Positions already held stay as they are on the server.')) return;
    setBusy(true);
    try { await atcUnpair(gid, pid); setKey(''); onChanged(); }
    catch (e) { notifyError(errText(e, 'Could not unpair')); }
    finally { setBusy(false); }
  };
  const snippet = key ? configSnippet(window.location.origin, key) : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(snippet); notifyInfo('Copied.'); }
    catch { notifyError('Could not copy. Select the text and copy it by hand.'); }
  };

  const expanded = open || !!key || status === 'unpaired' || status === 'waiting';
  return (
    <div className="card" style={{ padding: '12px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="key" size={15} /> Listener pairing</b>
        {!expanded && (
          <button className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '3px 10px', fontSize: 12 }} onClick={() => setOpen(true)}>Manage</button>
        )}
      </div>
      {expanded && (
        <div style={{ marginTop: 8, fontSize: 13.5, lineHeight: 1.6 }}>
          {!key && status === 'unpaired' && (
            <p style={{ ...dim, margin: '0 0 10px' }}>
              The ATC listener on your server connects out to DCS:OPT, so nothing is opened on the server.
              Make a key here, put it in the listener's config, and restart the listener.
            </p>
          )}
          {!key && status === 'waiting' && (
            <p style={{ ...dim, margin: '0 0 10px' }}>
              A key exists, but the listener has not connected with it yet. Check that the key is in its config and that the listener was restarted.
              The key is shown only once: if it was lost, make a new one.
            </p>
          )}
          {key && (
            <>
              <p style={{ margin: '0 0 6px' }}>
                Add these two lines to the listener's config file (the JSON it is started with), then restart the listener.
                <b> The key is shown only this once.</b>
              </p>
              <textarea readOnly value={snippet} rows={2} onFocus={(e) => e.currentTarget.select()} aria-label="Listener config lines"
                        style={{ ...field, width: '100%', fontFamily: 'var(--font-mono)', fontSize: 12, resize: 'none', boxSizing: 'border-box' }} />
            </>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            {key && <button className="btn btn-primary" onClick={() => void copy()}><Icon name="copy" size={14} /> Copy</button>}
            <button className={key ? 'btn' : 'btn btn-primary'} onClick={() => void generate()} disabled={busy}>
              {paired ? 'Make a new key' : 'Make a pairing key'}
            </button>
            {paired && <button className="btn btn-danger" onClick={() => void unpair()} disabled={busy}>Unpair</button>}
            {open && !key && status === 'online' && <button className="btn btn-ghost" onClick={() => setOpen(false)}>Close</button>}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, color: 'var(--text)' }}>
      {children}
    </div>
  );
}

const dim: React.CSSProperties = { color: 'var(--text-2)' };
// Figures that line up in a column without the wide full stop of the mono face.
const num: React.CSSProperties = { fontVariantNumeric: 'tabular-nums' };
const field: React.CSSProperties = {
  background: 'var(--bg)', border: '1px solid var(--border-strong)', color: 'var(--text)',
  padding: '7px 10px', fontSize: 13.5, fontFamily: 'inherit', borderRadius: 6,
};
