/**
 * "What each aircraft gets" — the kneeboard pages a pilot will find in the
 * downloaded mission, per aircraft type (v1.19.177).
 *
 * The list comes from the same builder the download uses
 * (kneeboard/injectedCards.ts), plus the pages already in the uploaded .miz,
 * so it shows the final deck before anything is rendered. See
 * kneeboard/pilotPages.ts for why the count is per aircraft type.
 */

import { useEffect, useMemo, useState } from 'react';
import { useMissionStore } from '../../store/missionStore';
import { useEditStore } from '../../store/editStore';
import { useSopStore } from '../../sop/sopStore';
import { useDmpiStore } from '../../store/dmpiStore';
import { isPlayerGroup } from '../../utils/groups';
import { forEachInjectedCard } from '../../kneeboard/injectedCards';
import {
  pagesPerFlight, pilotPages, unusedTypeFolders, type AircraftPages, type PilotPage, type PlannedPage,
} from '../../kneeboard/pilotPages';
import { EDITOR } from '../../theme/colors';

const SOURCE: Record<PilotPage['source'], { text: string; cls: string }> = {
  mission: { text: 'in the mission', cls: 'badge' },
  added: { text: 'added on download', cls: 'badge badge-ok' },
  replaced: { text: 'replaces the mission’s page', cls: 'badge badge-warn' },
};

export function PilotPagesPanel() {
  const groups = useMissionStore((s) => s.groups);
  const clientUnits = useMissionStore((s) => s.clientUnits);
  const airbases = useMissionStore((s) => s.airbases);
  const overview = useMissionStore((s) => s.overview);
  const threats = useMissionStore((s) => s.threats);
  const drawings = useMissionStore((s) => s.drawings);
  const existing = useMissionStore((s) => s.kneeboardPages);
  const kneeboardSettings = useEditStore((s) => s.kneeboardSettings);
  const inject = useEditStore((s) => s.injectKneeboards);
  const sops = useSopStore((s) => s.sops);
  const activeSopId = useSopStore((s) => s.activeId);
  const activeSop = useMemo(() => (activeSopId ? sops.find((s) => s.id === activeSopId) ?? null : null), [activeSopId, sops]);
  const dmpis = useDmpiStore((s) => s.dmpis);

  const [open, setOpen] = useState(false);
  const [openType, setOpenType] = useState<string | null>(null);
  const [planned, setPlanned] = useState<PlannedPage[] | null>(null);

  // The list is only worked out while the panel is open: it walks every
  // flight's deck, which is cheap (nothing is drawn) but not free.
  useEffect(() => {
    if (!open) return;
    let live = true;
    const run = async () => {
      const list: PlannedPage[] = [];
      if (inject) {
        try {
          await forEachInjectedCard(
            { groups, clientUnits, airbases, overview, threats, drawings, magModel: useMissionStore.getState().magModel, kneeboardSettings, activeSop, dmpis },
            (folder, filename) => { list.push({ folder, filename }); },
            true,
          );
        } catch (e) {
          console.error('Kneeboard page list failed:', e);
        }
      }
      if (live) setPlanned(list);
    };
    void run();
    return () => { live = false; };
  }, [open, inject, groups, clientUnits, airbases, overview, threats, drawings, kneeboardSettings, activeSop, dmpis]);

  const flights = useMemo(
    () => groups.filter(isPlayerGroup).map((g) => ({ name: g.groupName, type: g.units[0]?.type || 'unknown' })),
    [groups],
  );
  const decks = useMemo(() => (planned ? pilotPages(existing, planned, flights) : []), [existing, planned, flights]);
  const unused = useMemo(() => unusedTypeFolders(existing, flights), [existing, flights]);

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <span className="card-title">What each aircraft gets</span>
        <button className="btn" style={{ marginLeft: 'auto' }} aria-expanded={open} onClick={() => setOpen(!open)}
                title="The kneeboard pages a pilot finds in the downloaded mission, per aircraft type">
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <div style={{ padding: '10px 16px', color: EDITOR.text }}>
          <p style={{ margin: '0 0 10px', fontSize: 12.5, color: EDITOR.textDim, maxWidth: 820 }}>
            DCS keeps mission kneeboards per aircraft <b>type</b>, not per flight: every pilot of a type sees the pages of
            <b> all</b> flights of that type, plus the pages meant for everyone. Within a folder DCS shows pages in file-name
            order. On top of these come DCS's own pages (map, airfield charts) and whatever the pilot keeps in
            Saved Games\Kneeboard.
          </p>

          {existing === null && (
            <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#e3b341' }}>
              This session was opened before this list existed, so the pages already in the mission are not known.
              Upload the mission again to see them. The pages the download adds are shown.
            </p>
          )}
          {!inject && (
            <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#e3b341' }}>
              "Inject selected cards into .miz on download" is off: the download adds no pages, so only the mission's own are listed.
            </p>
          )}
          {planned === null && <p style={{ fontSize: 13, color: EDITOR.textDim }}>Working it out…</p>}
          {planned !== null && decks.length === 0 && (
            <p style={{ fontSize: 13, color: EDITOR.textDim }}>No client aircraft in this mission.</p>
          )}

          {decks.map((d) => (
            <Deck key={d.type} deck={d} open={openType === d.type} onToggle={() => setOpenType(openType === d.type ? null : d.type)} />
          ))}

          {unused.length > 0 && (
            <p style={{ margin: '10px 0 0', fontSize: 12.5, color: EDITOR.textDim }}>
              The mission also carries pages for aircraft no client flies here: {unused.map((u) => `${u.type} (${u.pages})`).join(', ')}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Deck({ deck, open, onToggle }: { deck: AircraftPages; open: boolean; onToggle: () => void }) {
  const perFlight = pagesPerFlight(deck.own);
  return (
    <div style={{ borderTop: `1px solid ${EDITOR.border}`, padding: '8px 0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13.5, fontWeight: 600 }}>{deck.type}</span>
        <span style={{ fontSize: 12.5, color: EDITOR.textDim }}>
          {deck.flights.length} flight{deck.flights.length === 1 ? '' : 's'}
        </span>
        <span className={deck.total > 40 ? 'badge badge-warn' : 'badge'}>{deck.total} pages</span>
        <span style={{ fontSize: 12.5, color: EDITOR.textDim }}>
          {deck.own.length} for this type + {deck.shared.length} for everyone
          {deck.added > 0 ? ` · ${deck.added} added by this download` : ''}
        </span>
        <button className="btn" style={{ marginLeft: 'auto' }} aria-expanded={open} onClick={onToggle}>
          {open ? 'Hide pages' : 'List pages'}
        </button>
      </div>
      {perFlight.length > 1 && (
        <div style={{ marginTop: 4, fontSize: 12, color: EDITOR.textMuted }}>
          Every {deck.type} pilot gets all of: {perFlight.map((f) => `${f.flight} (${f.pages})`).join(', ')}
        </div>
      )}
      {open && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14, marginTop: 8 }}>
          <PageList title={`Only ${deck.type}`} pages={deck.own} />
          <PageList title="Every aircraft" pages={deck.shared} />
        </div>
      )}
    </div>
  );
}

function PageList({ title, pages }: { title: string; pages: PilotPage[] }) {
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 600, color: EDITOR.textSoft, marginBottom: 4 }}>{title} ({pages.length})</div>
      {pages.length === 0 && <div style={{ fontSize: 12.5, color: EDITOR.textMuted }}>None.</div>}
      <ol style={{ margin: 0, paddingLeft: 26, fontSize: 12.5, maxHeight: 320, overflow: 'auto' }}>
        {pages.map((p) => (
          <li key={p.name} style={{ padding: '1px 0' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, wordBreak: 'break-all' }}>{p.name}</span>{' '}
            {p.source !== 'mission' && <span className={SOURCE[p.source].cls} style={{ fontSize: 10.5 }}>{SOURCE[p.source].text}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
