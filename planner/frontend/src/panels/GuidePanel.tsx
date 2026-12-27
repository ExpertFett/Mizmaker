/**
 * GuidePanel — comprehensive in-app walkthrough for DCS:OPT.
 *
 * Covers every major surface: the three modes (Editor / Plan / Live),
 * every editor tab, the kneeboard card catalogue, brief generation,
 * the LotATC controller scope, persistence/storage, and troubleshooting.
 *
 * Accessible from:
 *   - "?" button on the LandingPage + UploadPanel + MissionEditor header
 *   - URL param `?guide=1` (shareable link)
 *   - ESC closes
 *
 * Content is authored inline as React sections so we can use the real
 * component palette + inline brevity / tool chips that match what the user
 * actually sees. A "Download as Markdown" button generates a flat .md
 * dump for offline reference.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { VERSION } from '../version';
import { LIVE } from '../theme/colors';
import { Icon } from '../ui/Icon';
import { BriefIcon, CoalitionsIcon, DatalinkIcon, DebugIcon, DmpiIcon, DtcIcon, EditsIcon, GoalsIcon, KneeboardIcon, LiveryIcon, LoadoutIcon, MapIcon, MissionIcon, RadioIcon, RosterIcon, ScriptsIcon, SopIcon, ThreatsIcon, ToolsIcon, TriggersIcon, UploadIcon, VisibilityIcon, WeatherIcon } from '../icons/TabIcons';

const C = {
  ...LIVE,
  bg: '#0c0f13',
  bgPanel: '#11141a',
  bgHover: 'rgba(74,158,255,0.08)',
};

// ---------------------------------------------------------------------------
// Section catalogue. Each entry is { id, title, body }; body is a render
// function so we can compose inline JSX (tool chips, tables, code blocks).
// ---------------------------------------------------------------------------

interface Section {
  id: string;
  title: string;
  group: string;
  body: () => ReactNode;
}

const SECTIONS: Section[] = [
  // ───────── OVERVIEW ─────────
  { id: 'welcome', title: 'Welcome', group: 'OVERVIEW', body: () => (
    <>
      <p><b>DCS:OPT</b> (DCS Operations Planning Tool) is a web-based mission planning suite for DCS World. It surgically edits <code>.miz</code> files without destroying user formatting, generates kneeboard cards, builds PowerPoint briefs, and gives you a LotATC-style controller scope for running missions live.</p>
      <p>Three modes:</p>
      <Table headers={["Mode", "What it's for", "When to use"]} rows={[
        [<><Icon name="edit" /> Editor</>, 'Full mission editor + brief + kneeboard output', "You're authoring or fixing a .miz"],
        [<><Icon name="clipboard" /> Plan</>, 'Planning-only: kneeboards + brief, no .miz writeback', "You just want plates / a brief from a mission you didn't build"],
        [<><Icon name="radar" /> Live</>, 'Multi-tenant controller scope (DM seat): Olympus + SRS + scope tools', "You're running a mission live and need the controller's view"],
        [<><Icon name="tower" /> ATC</>, "Switch the server's AI controllers on and off, by frequency or all at once", 'A human controller is taking a position, or you want the AI quiet'],
      ]} />
      <p>Switch modes from the dropdown in the editor header. Live mode can also be reached <i>without</i> a mission loaded via <Mono>?live=1</Mono> on the URL — useful when you only want to control an existing server.</p>
      <Callout>Ecosystem: DCS:OPT pairs with <b>DCS:OPT Ops Bot</b> (Discord bot for squadron utilities) and <b>DCS:OPT Ready Room</b> (squadron / pilot identity bridge). Tile links live on the landing page.</Callout>
    </>
  ) },
  { id: 'getting-started', title: 'Getting Started', group: 'OVERVIEW', body: () => (
    <>
      <p>First-run flow:</p>
      <Steps items={[
        <><b>Land on the home page</b>. You'll see two paths: <Chip>Log in with Discord</Chip> and <Chip>Continue as guest</Chip>.</>,
        <><b>Choose login or guest.</b> Discord login is identity-only (no email, no guild check); it remembers you across visits. Guest mode works for everything except Live multi-tenant groups.</>,
        <><b>Upload Panel.</b> Drag-and-drop a <Mono>.miz</Mono> file or click to browse. The file is parsed server-side and a session is created (2 hr TTL).</>,
        <><b>Editor opens to the Map tab.</b> Sidebar on the left groups tabs into SETUP / ENTITIES / PLANNING / FLIGHTS / OUTPUT / UTIL.</>,
        <><b>When done, click <Chip>Download .miz</Chip></b> (top right). Your edits apply surgically to the original file — formatting preserved.</>,
      ]} />
      <Callout title="Privacy">
        Your <code>.miz</code> sits in server RAM for 2 hours, never on disk. AI features use your own API key (BYOK) — calls go browser→Anthropic directly; the server never sees the key.
      </Callout>
    </>
  ) },
  { id: 'three-modes', title: 'Editor / Plan / Live', group: 'OVERVIEW', body: () => (
    <>
      <p>The Mode Switcher (top-left of the editor header) lets the same uploaded mission feed three different surfaces:</p>
      <Table headers={['Surface', 'Tabs shown', 'Can edit .miz?', 'Live tactical?']} rows={[
        [<><Icon name="edit" /> Editor</>, 'All tabs', <><Icon name="check-circle" style={{ color: '#3fb950' }} /> Yes</>, '—'],
        [<><Icon name="clipboard" /> Plan</>, 'Map / SOP / Mission / Weather / Threats / Kneeboard / Brief / Edits', <><Icon name="warning" /> Plan-only (no writeback)</>, '—'],
        [<><Icon name="radar" /> Live</>, 'Multi-tenant groups + Olympus profiles + LotATC scope', '—', <><Icon name="check-circle" style={{ color: '#3fb950' }} /> Yes</>],
      ]} />
      <p><b>Editor</b> is the full workshop: callsigns, loadouts, datalinks, triggers, scripts. Best for mission designers.</p>
      <p><b>Plan</b> is curated: it strips the writeback-capable tabs, keeps the read-only planning surfaces. Best when you fly someone else's mission and want kneeboards + a brief without risk of editing the original.</p>
      <p><b>Live</b> is the DM seat: real-time unit picture from DCS via the Olympus REST API, plus the LotATC-style scope built on top (BRA / bullseye / picture-call / text comms / brevity card / 9-line). Live also runs <i>without</i> a mission loaded — pure controller seat.</p>
    </>
  ) },

  // ───────── EDITOR MODE ─────────
  { id: 'editor-overview', title: 'Editor Overview', group: 'EDITOR', body: () => (
    <>
      <p>The Editor is built around a left sidebar of tabs and a content area on the right. The sidebar groups tabs in the order you'll typically work them:</p>
      <Table headers={['Group', 'Tabs', 'Why this order']} rows={[
        ['SETUP', 'Map · SOP · SOP Check · Coalitions · Mission · Goals · Weather', 'Loading the active SOP first means everything downstream (callsigns, freqs, TACAN) starts pre-configured.'],
        ['ENTITIES', 'Carriers · Scripts · Triggers', "Carriers + Scripts auto-append trigger rules, so Triggers comes last — you're verifying, not authoring."],
        ['PLANNING', 'Threats · DMPI · Visibility · Range', 'Threats + targets drive loadouts. Doing this before FLIGHTS prevents "bring the wrong weapons."'],
        ['FLIGHTS', 'Roster · Loadout · Datalink · Radio · DTC · Livery', 'Per-flight aircraft configuration. Each tab covers one column of the .miz unit block.'],
        ['OUTPUT', 'Kneeboard · Brief · Edits', "End-of-pipeline: plates for pilots, a brief for the planning session, and an inventory of what's queued for download."],
        ['UTIL', 'Debug · Tools · Upload', 'Diagnostics + framework injectors + replacing the uploaded mission without resetting state.'],
      ]} />
      <p>Tabs persist their state across mode switches — open Loadout, change a pylon, switch to Brief, come back, your edit is still there until you Download or clear.</p>
      <Callout title="Edits queue">
        Every change you make goes into a queued <Chip>edits</Chip> list (visible in the Edits tab). Nothing touches the original Lua until you click Download. The X-Edit-Results header on the response shows what actually applied so silent edit failures can't hide.
      </Callout>
    </>
  ) },
  { id: 'editor-setup', title: 'SETUP Tabs', group: 'EDITOR', body: () => (
    <>
      <SubHead><MapIcon size={15} /> Map</SubHead>
      <p>Full-mission OpenLayers view. All groups, threat rings, airbases, waypoints, drawings, trigger zones overlaid. Filter by coalition, group type, visibility. Click any group → route + per-waypoint detail. Use the measure tool for range + bearing checks.</p>

      <SubHead><SopIcon size={15} /> SOP</SubHead>
      <p>Standing Operating Procedure library. An active SOP supplies defaults for callsigns, common frequencies (GCI / AAR / Tower / Approach / Guard), TACAN channels, ICLS, comm cards. The Active SOP propagates into Coalitions, Carriers, Loadout presets, Kneeboard cards. Build SOPs in the tab; export/import as JSON. The vision-based <i>extractor</i> can OCR a screenshot of a real SOP card and parse it into an editable form (BYOK Anthropic key required).</p>

      <SubHead><Icon name="check" /> SOP Check</SubHead>
      <p>Where does the loaded mission disagree with the Active SOP? Flags wrong freqs, missing TACAN assignments, non-SOP callsigns. <b>Radio presets</b>: every button the comm plan defines for an airframe is compared with the same button in the mission's aircraft; flights that share a wrong button make one row. <b>Forced options</b>: choose a preset as the <i>Forced options standard</i> (presets are made on Mission → Options) and each departure from it is listed, with one button to set them all. <b>Tanker speeds</b>: when the SOP carries a speed table (SOP tab → <i>Tanker speeds</i>: copy the table out of your sheet and paste it in), each tanker's speed is compared with the table at the altitude it works at, a boom tanker against the boom columns and a basket tanker against the basket columns. The speed read is the one inside the tanker's Orbit task (or Recovery Tanker task), because that is the one DCS flies: the waypoint's own speed only gets the tanker to its track. Tanker speeds are reported, not fixed: set them in the Mission Editor. <Chip>Apply SOP</Chip> stages the fixes it can; <Chip>Copy report</Chip> puts the whole report on the clipboard as text for Discord or a mission log. Use before downloading.</p>

      <SubHead><CoalitionsIcon size={15} /> Coalitions</SubHead>
      <p>Country lists per side + bullseye coordinates per coalition + briefing text (DictKey-resolved for non-English missions). Note: changing bullseye here updates the LotATC Live scope's bullseye reference too.</p>

      <SubHead><MissionIcon size={15} /> Mission</SubHead>
      <p>Cover-page data: sortie / mission name, date, start time (Zulu), description, blue/red task text, theatre. Editing here updates the brief's cover slide + the kneeboard mission-date line.</p>

      <SubHead><GoalsIcon size={15} /> Goals</SubHead>
      <p>Squadron-style objective list with point values. Used by the brief tokens (<Mono>{'{{goals.red}}'}</Mono>, <Mono>{'{{goals.blue}}'}</Mono>, <Mono>{'{{goals.list}}'}</Mono>) and surfaced on the kneeboard Goals card.</p>

      <SubHead><WeatherIcon size={15} /> Weather</SubHead>
      <p>QNH (inHg + hPa), surface temp, wind layers at surface / 2,000 m (FL066) / 8,000 m (FL263), cloud preset, visibility. Edits flow to the brief Weather slide and the kneeboard Weather card.</p>
    </>
  ) },
  { id: 'editor-entities', title: 'ENTITIES Tabs', group: 'EDITOR', body: () => (
    <>
      <SubHead><Icon name="anchor" /> Carriers</SubHead>
      <p>Carrier setup table — per-ship hull number / case recovery / TACAN / ICLS / spawn point. Selecting a carrier as a flight's launch platform auto-appends a Carrier Control trigger rule + the carrier recovery card data to that flight's kneeboards.</p>

      <SubHead><ScriptsIcon size={15} /> Scripts</SubHead>
      <p>Embed framework Lua into the mission: <b>MOOSE</b>, <b>MIST</b>, plus mission-specific helpers (Carrier Control, TIC, AEGIS IADS). Each script you tick gets injected at download. Frameworks auto-update weekly via the GitHub Action.</p>

      <SubHead><TriggersIcon size={15} /> Triggers</SubHead>
      <p>The mission's trigger list, including ones auto-added by Carriers + Scripts. Sort by phase, filter by zone, edit conditions/actions. <b>Footgun:</b> Triggers comes after Carriers + Scripts on purpose — by the time you land here, framework rules are already queued; you're verifying, not authoring.</p>
    </>
  ) },
  { id: 'editor-planning', title: 'PLANNING Tabs', group: 'EDITOR', body: () => (
    <>
      <SubHead><ThreatsIcon size={15} /> Threats</SubHead>
      <p>Surface threats (SAM / AAA) and enemy air picture, aggregated and ranked. Each threat has a tier (low/med/high), engagement / acquisition ranges in NM and km, and a bullseye reference. The brief's threat slide and the kneeboard threat card pull from here. AI-generated 2–4 sentence threat narrative available (BYOK key) — sits above the table on the brief slide.</p>

      <SubHead><DmpiIcon size={15} /> DMPI</SubHead>
      <p>Designated mean point of impact list. Name + lat/lon/elev + weapon-delivery note. Renders as a Kneeboard DMPI card; flows into brief tokens <Mono>{'{{dmpis.list}}'}</Mono> / <Mono>{'{{dmpis.coords}}'}</Mono> / <Mono>{'{{dmpis.names}}'}</Mono>.</p>

      <SubHead><VisibilityIcon size={15} /> Visibility</SubHead>
      <p>Per-group intel filter: which groups appear in each flight lead's kneeboard map. Lets you fog-of-war specific opposing intel without changing the .miz unit picture. Three fidelity settings: full / realistic (default) / off.</p>

      <SubHead><Icon name="target" /> Range</SubHead>
      <p>Training range planner: define a range + targets + DMPIs + safety zones. Useful for Hornet School / weapons school scenarios where you're flying repeated profiles against a known target array.</p>
    </>
  ) },
  { id: 'editor-flights', title: 'FLIGHTS Tabs', group: 'EDITOR', body: () => (
    <>
      <SubHead><RosterIcon size={15} /> Roster</SubHead>
      <p>Player flight roster — per-slot callsign / pilot name / aircraft type. Bulk-import from CSV or XLSX (drag-drop). Useful for squadron events where a sign-up spreadsheet needs to flow into the mission slots.</p>

      <SubHead><LoadoutIcon size={15} /> Loadout</SubHead>
      <p>Pylon table per flight. Preset menu (incl. Fett's <Chip>Double Ugly</Chip> = 2 tanks on 5+7) gives one-click common loadouts. Auto-validation against the airframe's pylon definition (no impossible combinations). Configured loadouts auto-inject matching weapon kneeboards on download.</p>

      <SubHead><DatalinkIcon size={15} /> Datalink</SubHead>
      <p>Link-16 / TNDL config per flight: STN, callsign, donor / team membership graph. Visual graph view shows who's transmitting / receiving from whom. Has a per-airframe defaults pass that fills sensible values when the .miz left them blank.</p>

      <SubHead><RadioIcon size={15} /> Radio</SubHead>
      <p>Radio preset programming: per radio (1, 2, …), per channel (1–20), MHz + AM/FM + display name. Edit + auto-fill from active SOP. Generates a Radio Ladder kneeboard card.</p>

      <SubHead><DtcIcon size={15} /> DTC</SubHead>
      <p>F-16 DTC / F/A-18 NVRAM injection — laser codes, smartbomb assignments, JDAM target points. Reads + writes the per-aircraft sub-files inside the .miz cleanly.</p>

      <SubHead><LiveryIcon size={15} /> Livery</SubHead>
      <p>Per-aircraft livery override. Pick from installed liveries; "Random" picks per flight at mission load.</p>
    </>
  ) },
  { id: 'editor-output', title: 'OUTPUT Tabs', group: 'EDITOR', body: () => (
    <>
      <SubHead><KneeboardIcon size={15} /> Kneeboard</SubHead>
      <p>The card builder. Toggle which cards generate per flight + edit each card's notes. See the <Chip>Kneeboard Cards</Chip> section below for the full card catalogue.</p>
      <p>Theme: <Chip>Night</Chip> (dark default) or <Chip>Day</Chip> (white background for daylight / printed kneeboards). Setting flows to all cards via CSS variables.</p>

      <SubHead><BriefIcon size={15} /> Brief</SubHead>
      <p>PowerPoint brief generation. Two flows:</p>
      <ul style={{ marginLeft: 18 }}>
        <li><b>Build from mission</b> — auto-builds a 10–11-slide deck using the built-in dark template. Includes cover, theatre overview, scenario, commander's intent, threats (+ optional AI narrative), force composition, comms, mission flow, timeline, notes, and a Popup Attack appendix when profiles are defined.</li>
        <li><b>Upload your own .pptx</b> — squadron template. Scans for <Mono>{'{{token.path}}'}</Mono> placeholders, auto-resolves them from the mission, lets you override per-token. ~80 known tokens including SOP, DMPI, goals, threats, weather, comms, per-flight callsigns/freqs/TACAN/aircraft.</li>
      </ul>
      <p>Outputs: <Chip>PPTX</Chip> · <Chip>PDF</Chip> · <Chip>PNG ZIP</Chip> · <Chip>JPG ZIP</Chip>. PDF + image exports require LibreOffice on the server.</p>

      <SubHead><EditsIcon size={15} /> Edits</SubHead>
      <p>Read-only inventory of every edit queued for download. Group by tab / unit. Remove an edit by its index. The summary chip in the editor header shows how many edits are queued — turns amber when ≥10.</p>
    </>
  ) },
  { id: 'editor-util', title: 'UTIL Tabs', group: 'EDITOR', body: () => (
    <>
      <SubHead><DebugIcon size={15} /> Debug</SubHead>
      <p>Parsed mission JSON viewer. Useful when an edit doesn't apply: inspect what the backend parser actually saw, compare against the .miz source.</p>

      <SubHead><ToolsIcon size={15} /> Tools</SubHead>
      <p>Misc utilities: AI Settings (BYOK API key + model picker), kneeboard preview rebuild, framework re-injection.</p>

      <SubHead><UploadIcon size={15} /> Upload</SubHead>
      <p>Swap the loaded mission without leaving the editor. Picks up edits that don't depend on the previous .miz; flags edits that target unit IDs that no longer exist.</p>
    </>
  ) },

  // ───────── PLAN MODE ─────────
  { id: 'editor-options', title: 'Forced options and presets', group: 'EDITOR', body: () => (
    <>
      <p><b>Mission maker → Mission → Options</b> lists the options the mission forces on every player, as DCS stores them. Each option is either <b>forced</b> to a value or left to the <b>player's choice</b> (then it is not written into the mission at all).</p>
      <Table headers={['Part', 'What it does']} rows={[
        ['The option list', 'Every option DCS 2.9 can force, under the names of DCS\u2019s own Mission Options panel. A changed row is marked and says what it was.'],
        ['Worth a look', 'Entries DCS would not write itself: a key DCS does not have (can be removed), or a value of the wrong kind (set it with the option\u2019s control).'],
        ['Presets', 'Save the options shown under a name. Apply sets a mission to exactly that set. Differences is the check: it lists where the mission departs from the preset.'],
        ['Import / Export', 'Presets are kept in this browser. Export writes them to a small file another mission maker can import.'],
      ]} />
      <Callout>Nothing changes until you download the mission. Only the forced-options table is rewritten, and a mission that already forces exactly that set is left byte for byte as it was. Use Compare to confirm what a download changed.</Callout>
    </>
  ) },
  { id: 'editor-compare', title: 'Compare two versions', group: 'EDITOR', body: () => (
    <>
      <p><b>Mission maker → Compare</b> shows what differs between the loaded mission and another <Mono>.miz</Mono>. Choose the other file and say whether it is the older or the newer version.</p>
      <Table headers={['Section', 'What it reports']} rows={[
        ['Mission settings', 'Map, date, start time, weather, required modules, bullseye, drawings'],
        ['Forced options', 'Options added, removed or changed, shown as DCS stores them (so 0 → false is visible)'],
        ['Groups', 'Groups added and removed; a renamed group once, with its old and new name; for a changed group, each waypoint that moved or changed altitude, speed or name, each unit that changed type, skill, livery, stores or radio presets'],
        ['Triggers and zones', 'Rules and zones added, removed, changed, moved; a renamed zone once, with both names'],
        ['Scripts and other files', 'Every file in the archive that was added, removed or changed, with lines added and removed for scripts'],
        ['Kneeboard pages', 'Pages added to or removed from the mission'],
      ]} />
      <Callout>A mission that was only re-saved (same data, different text) reports no differences. Neither file is modified. The loaded mission is compared as uploaded: edits waiting for a download are not included, so download first if you want to compare your edits.</Callout>
    </>
  ) },
  { id: 'editor-campaign', title: 'Campaign: several missions at once', group: 'EDITOR', body: () => (
    <>
      <p><b>Campaign</b> makes the same change to several missions. Open it from the start page (<i>Change several missions at once</i>, no mission needed) or from <b>Mission maker → Campaign</b>.</p>
      <Steps items={[
        <><b>Add the missions</b>: <Mono>.miz</Mono> files from your computer, or from the recent missions kept in this browser.</>,
        <><b>Choose the change</b>: forced options set to a preset, the active SOP applied (as the Apply SOP button does), find and replace in group and unit names, required modules removed. Any combination.</>,
        <><b>Run</b>. Missions are processed one at a time. Each comes back with a report of exactly what changed in it (the same report as Compare).</>,
        <><b>Download</b> each file, or all changed files as one zip.</>,
      ]} />
      <Callout>The files you add are never modified: results are new files. A changed file gets the next version in its name (<Mono>_v1.14</Mono> becomes <Mono>_v1.15</Mono>; a name without a version is kept). A mission the change does not touch is reported as such and left out of the zip.</Callout>
    </>
  ) },
  { id: 'plan-mode', title: 'Plan Mode', group: 'PLAN MODE', body: () => (
    <>
      <p>Plan mode hides the writeback tabs and keeps the read-only planning surfaces. The intent: you're flying someone else's mission and want a clean kneeboard + brief without risk of editing the original.</p>
      <p>Switch via the mode dropdown in the editor header. The same uploaded .miz feeds both modes — switching mode doesn't reload the file.</p>
      <Table headers={['Surface', 'In Plan mode?']} rows={[
        ['Map', <Icon name="check-circle" style={{ color: '#3fb950' }} />],
        ['SOP / SOP Check', <Icon name="check-circle" style={{ color: '#3fb950' }} />],
        ['Mission / Goals / Weather', <><Icon name="check-circle" style={{ color: '#3fb950' }} /> (read-only display)</>],
        ['Threats / DMPI', <Icon name="check-circle" style={{ color: '#3fb950' }} />],
        ['Coalitions / Carriers / Scripts / Triggers', <><Icon name="x-circle" style={{ color: '#d95050' }} /> (hidden)</>],
        ['Roster / Loadout / Datalink / Radio / DTC / Livery', <><Icon name="x-circle" style={{ color: '#d95050' }} /> (hidden)</>],
        ['Kneeboard / Brief', <Icon name="check-circle" style={{ color: '#3fb950' }} />],
        ['Edits', <><Icon name="x-circle" style={{ color: '#d95050' }} /> (no edits possible)</>],
        ['Download .miz', <Icon name="x-circle" style={{ color: '#d95050' }} />],
        ['Download Kneeboards / Brief', <Icon name="check-circle" style={{ color: '#3fb950' }} />],
      ]} />
      <Callout>
        Plan mode is also the right call when a tester or guest pilot wants the brief for a mission they didn't author — they get the cards + slides without permission to change the file.
      </Callout>
    </>
  ) },

  // ───────── LIVE MODE ─────────
  { id: 'live-overview', title: 'Live (DM/GCI) Overview', group: 'LIVE MODE', body: () => (
    <>
      <p>Live mode is the controller seat. It mixes <b>real-time DCS state</b> (via the Olympus REST API on the server host) with a <b>LotATC-style scope</b> we built on top: BRA math, bullseye-relative calls, picture-call panel, track history, leader-line extrapolation, GCI rings, named markers, SRS frequency directory, text comms, brevity reference, and a CAS 9-line builder.</p>
      <p>It can also run <i>without</i> a .miz uploaded — useful when you're just controlling an existing server. Append <Mono>?live=1</Mono> to the URL on the upload screen.</p>
      <p>Live is <b>multi-tenant</b>: you create a Group (you become admin / DM), invite operators by code, and the group owns Server Profiles (Olympus connection info + the optional SRS-Server URL). Up to six roles map to a capability matrix:</p>
      <Table headers={['Role', 'Can do']} rows={[
        ['admin (DM / GM)', 'manage group, spawn, command units, delete, smoke, drop markers'],
        ['commander', 'spawn, command, delete, smoke, markers'],
        ['jtac', 'effects + markers'],
        ['atc', 'effects + markers'],
        ['operator', 'observer (informational overlays only)'],
      ]} />
      <p>The Phase-1–6 controller tools (BRA, trails, labels, picture, etc.) are <b>informational</b> — every member sees them. Only the <i>unit-control</i> actions (move, attack, etc.) are gated behind the <Chip>command</Chip> capability.</p>
    </>
  ) },
  { id: 'live-setup', title: 'Live Setup', group: 'LIVE MODE', body: () => (
    <>
      <SubHead>1. Create a group</SubHead>
      <p>From the Live terminal, click <Chip>Create group</Chip>, name it (e.g. "Bengals Saturday Ops"). You become admin.</p>

      <SubHead>2. Add a server profile</SubHead>
      <p>Create a Server Profile pointing at your DCS host running Olympus:</p>
      <Table headers={['Field', 'Notes']} rows={[
        ['Olympus host', "Public IP or hostname of the DCS box."],
        ['Olympus port', "Default 4512 unless you changed Olympus' REST port."],
        ['Olympus password', "Stored encrypted server-side (Fernet). Never returned to the browser; only a 'hasPassword' flag."],
        ['LotATC URL (optional)', 'For reference / opening the LotATC stream in another tab.'],
      ]} />

      <SubHead>3. Invite operators</SubHead>
      <p>Generate an invite code for a specific role. Share the resulting <Mono>/join/...</Mono> URL — invitees skip the landing/login gate and drop straight into the group session.</p>

      <SubHead>4. (Optional) Light up the SRS poll</SubHead>
      <p>Set the <Mono>SRS_SERVER_URL</Mono> env var on the DCS:OPT server (the server's Web Stats endpoint). The SRS Directory will then show a <Chip>● N live</Chip> chip in its header + <Chip>● N on</Chip> pills next to any freq with tuned clients. Without the env var, the directory still works as a static reference.</p>
    </>
  ) },
  { id: 'live-scope-tour', title: 'Scope Tool Rail', group: 'LIVE MODE', body: () => (
    <>
      <p>The left tool rail in Live → Map is the complete controller-scope kit. From top to bottom:</p>
      <Table headers={['Icon', 'Tool', 'What it does']} rows={[
        [<span style={{ whiteSpace: 'nowrap' }}><Icon name="plus" /> <Icon name="minus" /></span>, 'Zoom in / out', 'Standard map zoom.'],
        [<Icon name="pointer" />, 'Pointer', 'Click a unit to select; shift-click to multi-select.'],
        [<Icon name="grid" />, 'Selection tool', 'Batch-select by control mode / type / coalition / search. canControl-gated.'],
        [<Icon name="ruler" />, 'Measure', 'Click to drop range/bearing points along a path.'],
        [<Icon name="x" />, 'Clear measurements', 'Wipe the measure path.'],
        [<Icon name="ruler" />, 'BRA tool', 'Click anchor → click target. Clicking a live unit captures alt + track for honest math. "FROM BE" shortcut appears when a bullseye is set.'],
        [<Icon name="x" />, 'Clear BRA', 'Reset the BRA anchor + target.'],
        [<Icon name="rings" />, 'GCI ring', 'Drop a ring with the slider radius. Persisted.'],
        [<Icon name="x" />, 'Clear GCI rings', 'Wipe all rings.'],
        [<Icon name="target" />, 'Bullseye', 'Click to (re)set the bullseye reference. Auto-seeds from mission; "M" badge = manually placed.'],
        [<Icon name="reset" />, 'Reset BE', 'Revert to the mission BE (or clear if no mission).'],
        [<Icon name="pin" />, 'Marker', 'Drop a labelled coloured pin. Label + colour set in the floating panel.'],
        [<Icon name="trash" />, 'Clear markers', 'Wipe all pins.'],
        [<Icon name="route" />, 'Trails', 'Cycle off / 30s / 60s / 120s. Drives BOTH breadcrumb tails and forward leader-lines.'],
        [<Icon name="tag" />, 'Labels', '3-state: off / basic (callsign) / rich (CALLSIGN · ALT·HDG · KT · BE bearing/range).'],
        [<Icon name="radio" />, 'SRS Directory', 'Per-flight freq table with copy buttons. Live SRS-server pill when configured.'],
        [<Icon name="chat" />, 'Comms log', 'Text broadcast + audit log. Composer hidden when you lack the command cap.'],
        [<Icon name="book" />, 'Brevity', '60 NATO/USN brevity words, searchable + collapsible.'],
        [<Icon name="clipboard" />, 'CAS 9-line', "Structured CAS check-in form. canCommand-gated; 'Send to comms' broadcasts."],
        [<Icon name="bug" />, 'Debug', 'Inspect decoded unit JSON.'],
      ]} />
      <p>Picture-call panel (<Icon name="radar" /> PICTURE) lives in the bottom-right; toggles between BRAA and BULLSEYE relative modes.</p>
    </>
  ) },
  { id: 'live-workflow-gci', title: 'Walkthrough: Run a CAP GCI', group: 'LIVE MODE', body: () => (
    <>
      <p>Concrete sequence to use the scope as a fighter controller running a CAP / GCI shift.</p>
      <Steps items={[
        <><b>Connect.</b> Live terminal → group → select your Server Profile → Map. The status pill at top shows green when telemetry is flowing.</>,
        <><b>Set / verify bullseye.</b> If you uploaded a .miz, BE auto-seeded. Otherwise click <Chip><Icon name="target" /></Chip> and drop one. Status bar shows current BE lat/lon.</>,
        <><b>Drop GCI station rings.</b> <Chip><Icon name="rings" /></Chip> with the slider at 40 NM, click your CAP point. Drop a second 60 NM ring for the threat warning circle.</>,
        <><b>Turn on track aids.</b> <Chip><Icon name="route" /></Chip> to 60s — trails AND leader-lines. <Chip><Icon name="tag" /></Chip> twice for rich labels (CALLSIGN · ALT·HDG · KT · BE).</>,
        <><b>Open the picture panel.</b> Click <Chip><Icon name="radar" /> PICTURE</Chip> at bottom-right. Pick <Chip>BULLSEYE</Chip> mode. The panel updates live as bandits move; copy-to-clipboard gives you the radio-ready call.</>,
        <><b>Run a BRA on a specific bandit.</b> <Chip><Icon name="ruler" /></Chip> → click own-ship / friendly track → click bandit. Chip shows BRA + the persistent readout in the status bar carries it. Click <Chip>FROM BE</Chip> to anchor on the bullseye for a bullseye call instead.</>,
        <><b>Broadcast vectors.</b> Open <Chip><Icon name="chat" /></Chip>. Type "UZI 1-1 vector 080, bullseye 350/40, 18K hot." Hit Send — every member's CommsLog shows it within ~1 s.</>,
        <><b>Refresh the picture between merges.</b> Cycle <Chip><Icon name="route" /></Chip> to clear trails on a quiet stretch, then back up to keep the picture clean.</>,
      ]} />
      <Callout>The status bar at the bottom always shows: cursor lat/lon · BE lat/lon · current BRA call · group role · profile name. Use it as your sanity strip.</Callout>
    </>
  ) },
  { id: 'live-workflow-cas', title: 'Walkthrough: Run CAS with 9-line', group: 'LIVE MODE', body: () => (
    <>
      <p>You're acting as JTAC / FAC(A) controller; a flight is checking in for a strike.</p>
      <Steps items={[
        <><b>Set the target reference.</b> Drop a <Icon name="pin" /> marker labelled <Mono>TGT</Mono> in the colour of choice at the target position. Drop a second marker <Mono>IP DELTA</Mono> at your chosen IP.</>,
        <><b>Open the 9-line builder.</b> <Chip><Icon name="clipboard" /></Chip> in the tool rail (canCommand-gated). The form previews the formatted call live as you type.</>,
        <><b>Fill the fields:</b> IP "IP DELTA" · Heading 080 / offset L · Distance 6.5 NM · Tgt elev 320 · Tgt desc "3× BMP-2 in revetment" · Tgt loc "38T LB 12345 67890" · Mark "Sparkle" · Friendlies "None within 1 km" · Egress "S to IP DELTA" · Restrictions "FAH 060–120".</>,
        <><b>Send to comms.</b> <Chip>SEND TO COMMS</Chip> broadcasts the formatted block to every member; receipt chip confirms.</>,
        <><b>Track the run-in.</b> Use <Chip><Icon name="ruler" /></Chip> from your marker → the running-in flight for BRA, watch the leader line on their track to predict release point.</>,
        <><b>Cleared hot.</b> Open <Chip><Icon name="chat" /></Chip> and type "ENFIELD 11, cleared hot." Quick lookup via <Chip><Icon name="book" /> BREVITY</Chip> if you forget the exact term.</>,
      ]} />
    </>
  ) },
  { id: 'live-persistence', title: 'What persists in Live mode', group: 'LIVE MODE', body: () => (
    <>
      <p>Everything important survives a page reload. State lives in the browser's localStorage (not on the server), keyed under <Mono>dcsopt.live.*</Mono>:</p>
      <Table headers={['Key', 'Persisted']} rows={[
        ['dcsopt.live.gciRings', 'GCI ring list + their radii'],
        ['dcsopt.live.gciDefaultNm', 'Last default ring radius'],
        ['dcsopt.live.bullseyeManual', 'Manually placed BE (mission BE always reasserts on .miz upload)'],
        ['dcsopt.live.markers', 'Named markers + colours'],
        ['dcsopt.live.markerLabel / markerColor', 'Last-used composer values'],
        ['dcsopt.live.trailSec', 'Trail / leader-line window (0/30/60/120)'],
        ['dcsopt.live.labelsMode', 'Labels mode (off/basic/rich)'],
        ['dcsopt.live.pictureOpen / pictureMode', 'Picture panel open + BRAA vs BE mode'],
        ['dcsopt.live.srsOpen / commsOpen / brevityOpen', 'Which side-panels are open'],
        ['dcsopt.kneeboard.popupAttacks', "Popup attack profiles (cross-mode — Editor's Kneeboard tab uses the same store)"],
      ]} />
      <p>To reset everything: open browser devtools → Application → Local Storage → clear the <Mono>dcsopt.*</Mono> keys.</p>
    </>
  ) },

  // ───────── KNEEBOARDS ─────────
  { id: 'atc-mode', title: 'ATC: AI controllers on / off', group: 'LIVE MODE', body: () => (
    <>
      <p>The <b>ATC</b> mode (next to Editor / Plan / Live / AAR, or <Mono>?atc=1</Mono> with no mission loaded) switches your server's AI controllers on and off. It needs the DCS-ATC listener running beside the DCS server.</p>
      <p><b>AI off</b> on a frequency means a human controller has it: the AI neither speaks nor answers there, and the mission stays quiet on it, until it is switched back on. Positions that share a frequency go together. ATIS keeps broadcasting. The name on the position is your Discord name.</p>
      <Table headers={['Control', 'What it does']} rows={[
        ['AI on / AI off (per frequency)', 'Hand one frequency to a human, or back to the AI.'],
        ['AI off for this airfield', 'Every frequency at one airfield.'],
        ['All AI off / All AI on', 'Every frequency on the server. All AI on also hands back positions other controllers hold; it asks first.'],
        ['On freq', 'How many SRS radios are tuned there; hover for the names.'],
        ['Log', 'The last few calls on that frequency, as the listener heard them.'],
      ]} />
      <p><b>Who can do what:</b> anyone in the group can watch. Game Master, Commander and ATC roles can switch. The Game Master pairs the listener.</p>
      <p><b>Pairing (once per server):</b> the listener connects <i>out</i> to DCS:OPT, so no port is opened on the server. In the ATC mode press <b>Make a pairing key</b>, add the two lines it shows (<Mono>opt_url</Mono>, <Mono>opt_key</Mono>) to the listener's config file, and restart the listener. The key is shown once; making a new one stops the old one at once.</p>
      <Callout>If the badge says <b>Listener offline</b>, the page shows what it last reported and the switches are disabled. A switch is never applied late: if the listener does not confirm it within a few seconds, nothing changes.</Callout>
    </>
  ) },
  { id: 'kb-overview', title: 'Kneeboard Overview', group: 'KNEEBOARDS', body: () => (
    <>
      <p>Per-flight cards rendered as PNG + injected into each player aircraft's <Mono>KNEEBOARD/&lt;aircraft&gt;/IMAGES</Mono> path on download. Cards are toggleable per mission; the active SOP feeds their defaults.</p>
      <p>Theme: <Chip>Night</Chip> (dark, default) or <Chip>Day</Chip> (white for daylight printing). The colour scheme drives every card via CSS variables.</p>
      <p><b>Page size</b> (under the inject checkbox): <Chip>Standard</Chip> exports each page at 600 × 850. <Chip>Sharp</Chip> exports the same layout at 1200 × 1700 for high-resolution and VR displays; files are about three times larger.</p>
      <p><b>Previewing:</b> the preview holds the selected flight's pages followed by the mission-wide cards (Threats, SOP Comms, Transponder, DMPI List, Mission Notes...). The <Chip>This flight</Chip> / <Chip>Mission-wide</Chip> switch above the card jumps to either part. If a ticked mission-wide card has nothing to show yet, a note under the preview says which and why.</p>
      <p><b>What each aircraft gets</b> (a card on the Kneeboard tab): DCS keeps mission kneeboards per aircraft <i>type</i>, so every Hornet pilot sees the pages of all Hornet flights plus the pages meant for everyone. The card lists, per type, the pages already in the mission and the pages this download adds, in the order DCS shows them, with the total. A long deck is easier to spot here than in the jet.</p>
      <p><b>Courses:</b> route pages print magnetic courses (MC) when the mission has a date, using the variation model DCS itself uses (IGRF-12 for the mission's month and year, evaluated at the leg). The map's measure tool shows both: <Mono>045°T 040°M</Mono>.</p>
      <p><b>Phone kneeboard</b> (the QR link): shows the Lean pages, the same ones as in the jet, with a <Chip>Classic</Chip> switch. It uses the standard options: notes and fuel figures typed on the Kneeboard tab are not sent to the phone.</p>
      <p>Two card sets, switched at the top of the Kneeboard tab. <Chip>Lean</Chip> (default) packs each flight into three or four pages and leaves out any page with nothing on it. <Chip>Classic</Chip> prints one topic per card. Pages are numbered in deck order, and DCS shows them in that order.</p>
    </>
  ) },
  { id: 'kb-cards', title: 'Card Catalogue', group: 'KNEEBOARDS', body: () => (
    <>
      <p><b>Lean set</b></p>
      <Table headers={['Page', 'What it shows', 'Replaces']} rows={[
        ['Flight + comms', 'Crew with STN and laser codes, fuel, home plate, stores, and every frequency once. Tankers carry type, altitude and speed; ones the jet cannot refuel from are dimmed.', 'Flight, Station Loadout, Comms, Radio Ladder, Support Assets'],
        ['Route', 'A map and one table: course, distance, altitude, safe altitude, time and fuel at each waypoint. Printed as a steerpoint list when the waypoints are reference points, not a route (set per flight). No page when no route is planned.', 'Route Detail, Fuel Ladder, Route Profile, Strip Map'],
        ['Diverts + weather', 'Home plate and the nearest fields, each with bearing and distance from home and a bullseye call, then the weather numbers.', 'Home Plate, Airfield Diagrams, Bullseye Reference, Weather Brief'],
        ['Threats', 'One page: the threat map and expected resistance.', 'Threat Card'],
      ]} />
      <p><b>Classic set</b>, and the cards both sets share (SOP Comms, DMPI, Notes, Weapons, Popup Attack)</p>
      <Table headers={['Card', 'What it shows', 'When useful']} rows={[
        ['Lineup', 'Mission name, date, time, flight callsigns, slot table', 'Always — first card every flight gets.'],
        ['Flight', "This flight's specific callsign / freq / TACAN / aircraft / home plate / divert.", 'Per-flight bookmark.'],
        ['Comms', 'Comm card with SOP-filled slots (GCI / AAR Boom / BTW Tower / Approach / Guard).', 'Always.'],
        ['Route Detail', 'Waypoint table — name / lat-lon / alt / speed / ETA Zulu / actions.', "Long routes — pilot's main reference."],
        ['Fuel Ladder', 'Fuel state by phase (takeoff / push / target / RTB / divert).', 'Range-limited / carrier ops.'],
        ['Home Plate', 'Field info — runway / TACAN / ICLS / ATIS / pattern alt.', 'Recovery ops.'],
        ['Support Assets', 'Tankers + AWACS + JSTARS positions / freqs / TACAN.', 'Coordinated package missions.'],
        ['Radio Ladder', 'All radio presets across all flights, deduped + SOP-sorted (facility → AWACS → JTAC → tanker → strike).', 'Multi-flight coord.'],
        ['Airbase Reference', 'Theatre airfields + ICAO + runway / freq / TACAN.', 'Diverts.'],
        ['Bullseye Reference', 'Bullseye + threat bearings/ranges from it.', 'CAP / AI.'],
        ['Threat Card', 'SAM/AAA cards in the squadron DEFEND-banner style.', 'CAP / SEAD / Strike.'],
        ['Weather Brief', 'Forecast + winds aloft + cloud preset.', 'Always.'],
        ['SOP Comms', "The active SOP's comm card pasted verbatim.", 'When your SOP has a hard-set freq plan.'],
        ['Goals', "Mission goals (objectives) with point values.", 'Comp / training missions.'],
        ['DMPI', 'Targets list with coords + weapon delivery + description.', 'CAS / Strike.'],
        ['Target Imagery', 'A satellite picture of each DMPI with the aim point marked and the mission units in frame. Tick ZOOM on a DMPI for a second, much closer card: there the units are drawn at their real size, facing the way they face in the mission, with a 120 m close-up of the aim point. The picture is the real world, so a building in it may not stand in DCS.', 'CAS / Strike.'],
        ['Notes', 'Free text the planner authored in the Kneeboard tab.', 'Anything that doesn\'t fit a slot.'],
        ['Weapons Reference', 'Per-store cards (AGM-65 / AGM-88 / GBU-12 / etc.) — auto-injected based on the flight\'s loadout.', "Newer pilots; training missions."],
        ['Popup Attack', 'One card per profile defined in the Kneeboard tab. Side profile + plan view + parameters.', 'CAS / Strike training.'],
      ]} />
      <Callout title="Auto-inject">
        With Loadout cards set to Auto, the weapons each flight is carrying drive which Weapons Reference cards inject. Carrying an AIM-9X? The 9X card lands in their kneeboard.
      </Callout>
    </>
  ) },
  { id: 'kb-popup-attack', title: 'Popup Attack Card', group: 'KNEEBOARDS', body: () => (
    <>
      <p>Defines an attack profile and renders both a side-profile + plan-view chart with the reference points (IP / AP / PDP / RP / TGT / REC) labelled, plus a parameter table.</p>
      <SubHead>Adding a profile</SubHead>
      <Steps items={[
        <>Editor → Kneeboard tab. Turn <Chip>Popup Attack</Chip> ON.</>,
        <>Click <Chip>+ Add profile</Chip>. Name it (e.g. "LGB Run").</>,
        <>Pick the attack type from the dropdown. Six types supported:</>,
      ]} />
      <Table headers={['Type', 'Description', 'Geometry']} rows={[
        ['Type 1 Popup', 'High-angle, ≥30° dive', 'Climb → apex (PDP) → dive to release'],
        ['Type 2 Popup', 'Medium-angle, ~15-30° dive', 'Same shape, shallower dive'],
        ['Type 3 Popup', 'Low-angle, ~10-15° dive', 'Same shape, very shallow dive'],
        ['Lay-Down', 'Level release with retarded weapons', 'Ingress alt → release over target'],
        ['Loft (Toss)', 'Pull-up + release climbing', 'Bomb arcs onto stand-off target'],
        ['Straight Dive', 'No popup; roll-in from cruise', 'Single dive from ingress to release'],
      ]} />
      <p>Click <Chip><Icon name="reset" /></Chip> next to the type picker to reset altitudes / angles to the type's defaults (preserves the scenario fields you've tuned).</p>
      <p>Profiles persist to localStorage (<Mono>dcsopt.kneeboard.popupAttacks</Mono>) so they survive page reloads + mission re-uploads. <Chip>Clear all</Chip> in the editor header wipes the library.</p>
      <SubHead>On the brief</SubHead>
      <p>Configured popup-attack profiles automatically add a <b>POPUP ATTACK</b> slide section to the auto-built wing brief AND to each player flight's individual brief — same row layout with the side-profile thumbnail at right.</p>
      <SubHead>Via brief tokens</SubHead>
      <p>Custom template users can reference <Mono>{'{{popup_attacks.list}}'}</Mono>, <Mono>{'{{popup_attacks.count}}'}</Mono>, or per-profile <Mono>{'{{popup_attack[0].summary}}'}</Mono> / <Mono>{'.name'}</Mono> / <Mono>{'.type'}</Mono> / <Mono>{'.tgt_elev'}</Mono> / and 11 more fields.</p>
    </>
  ) },

  // ───────── BRIEF ─────────
  { id: 'brief-overview', title: 'Brief Generator', group: 'BRIEF', body: () => (
    <>
      <p>Two flows feed one PowerPoint:</p>
      <SubHead>1. Auto wing brief</SubHead>
      <p>Editor → Brief → <Chip>Build from mission</Chip>. Backend assembles a 10–11-slide deck using the dark built-in template:</p>
      <Steps items={[
        <>Cover (mission name, theatre, date, time)</>,
        <>Theatre overview (per-theatre blurb, editable)</>,
        <>Scenario (mission description + blue/red task)</>,
        <>Commander's intent</>,
        <>Route overview map (client-rendered with all tracks + threats)</>,
        <>Threats (paginated; AI prose paragraph available with BYOK key)</>,
        <>Air threats (per-airframe class + WEZ + how to fight)</>,
        <>Force composition (player flights table)</>,
        <>Comms (key/value list — GCI / tankers / divert)</>,
        <>Mission flow (high-level launch → push → action → egress)</>,
        <>Timeline (TimelineRow table)</>,
        <>Notes (special instructions)</>,
        <>Popup Attack — auto-added when profiles are defined</>,
      ]} />

      <SubHead>2. Custom .pptx template</SubHead>
      <p>Editor → Brief → upload your squadron template. Backend scans for <Mono>{'{{token.path}}'}</Mono> placeholders. The token resolution table covers ~80 paths: mission / weather / SOP / DMPIs / goals / per-flight (callsign / aircraft / freq / TACAN / ICLS / coalition / country) / popup-attacks.</p>
      <p>The token UI shows: token name | auto-resolved value | your override | a "use auto" toggle. Untoggled rows render as the literal <Mono>{'{{token}}'}</Mono> in the output so you can spot anything that didn't fill.</p>

      <SubHead>Outputs</SubHead>
      <p>Native <Chip>PPTX</Chip>; <Chip>PDF</Chip> + per-slide <Chip>PNG ZIP</Chip> / <Chip>JPG ZIP</Chip> via the server's LibreOffice rasteriser.</p>

      <SubHead>Per-flight package</SubHead>
      <p>"Build full package" generates the wing brief + one per-flight brief per player flight (5 slides each: Cover, Flight & Comms, Weather/Fuel, Route Detail, Notes; + popup-attack appendix when profiles exist). Bundled as a single .pptx for handout-style distribution.</p>
    </>
  ) },
  { id: 'brief-ai', title: 'AI Brief Enhancements', group: 'BRIEF', body: () => (
    <>
      <p>Optional BYOK Anthropic API key (set in Tools → AI Settings) unlocks:</p>
      <Table headers={['Feature', 'What it does']} rows={[
        ["Commander's intent", "Generates full prose Purpose / Method / End State paragraphs from the scenario + threats + flights."],
        ['Threat narrative', "2–4 sentence prose paragraph above the surface-threats table."],
        ['Mission flow', "High-level launch → push → action → egress rewrite tailored to mission type."],
        ['Speaker notes', "Per-slide notes the presenter reads when running the brief."],
        ['Token auto-mapping', 'For custom templates: AI guesses which mission field maps to an unrecognised token.'],
      ]} />
      <p>Every AI feature has a graceful non-AI fallback — users without a key still get a working brief.</p>
      <Callout title="BYOK privacy">
        The key sits in your browser's localStorage only. AI calls go browser → Anthropic directly (Anthropic-Dangerous-Direct-Browser-Access header). The server never sees the key. Your bill, your usage.
      </Callout>
    </>
  ) },

  // ───────── SUITE ─────────
  { id: 'suite', title: 'DCS:OPT Suite', group: 'SUITE', body: () => (
    <>
      <p>Three sibling apps wired together:</p>
      <Table headers={['Tool', 'What it does', 'Status']} rows={[
        [<><Icon name="clipboard" /> Mizmaker (this tool)</>, 'Mission planner — editor / plan / live', 'Live'],
        [<><Icon name="bot" /> Ops Bot</>, 'Mee6-style Discord bot for squadron utilities, brief drops, mission distribution.', 'Live'],
        [<><Icon name="home" /> Ready Room</>, 'Squadron / pilot identity bridge linking Discord ↔ DCS pilot name ↔ mission slots.', 'Live'],
      ]} />
      <p>Tile links on the landing page open each tool in a new tab. They share Discord login identity when you're logged in.</p>
    </>
  ) },

  // ───────── PRIVACY ─────────
  { id: 'privacy', title: 'Storage & Privacy', group: 'PRIVACY', body: () => (
    <>
      <SubHead>Where things live</SubHead>
      <Table headers={['Data', 'Where', 'Lifetime']} rows={[
        ['Uploaded .miz', 'Server RAM only (in-memory session)', '2 hr TTL or until you upload again'],
        ['Edits queue', 'Server session', 'Same — never persists to disk'],
        ['Discord identity', "Signed cookie + Supabase 'users' table (id / username / avatar / last login)", 'Until you log out / clear cookies'],
        ['Live groups + members + profiles', 'Supabase', 'Until you delete them'],
        ['Olympus passwords', 'Supabase (encrypted Fernet)', 'Until you delete the profile'],
        ['Popup attack profiles', 'Browser localStorage', "Until you Clear or delete the key"],
        ['Kneeboard cards / brief output', 'Streamed as files; never stored', '—'],
        ['BYOK Anthropic key', 'Browser localStorage', "Until you clear it"],
        ['Scope state (rings / markers / BE / panels)', 'Browser localStorage', "Persistent across reloads"],
      ]} />
      <SubHead>What we never store</SubHead>
      <ul style={{ marginLeft: 18 }}>
        <li>Your .miz files — they live in RAM only.</li>
        <li>Your AI provider key — browser-only, calls go direct.</li>
        <li>Your email / guild membership — Discord login is identify-scope only.</li>
      </ul>
    </>
  ) },

  // ───────── TROUBLESHOOTING ─────────
  { id: 'troubleshoot', title: 'Common Issues', group: 'TROUBLESHOOTING', body: () => (
    <>
      <Table headers={['Problem', 'Likely cause', 'Fix']} rows={[
        ['"Session not found or expired"', '2 hr TTL hit, or backend restarted', 'Re-upload the .miz. Live URL keeps working.'],
        ['Live: no telemetry / not connecting', 'Olympus host unreachable from the DCS:OPT server', "Confirm the host is publicly reachable; check port; verify the password (icon turns green when set)."],
        ['Live: connected but no units moving', "Olympus is up but mission isn't running, or feed is empty", 'Start the mission in DCS. The bottom status pill turns green when units arrive.'],
        ['"command" route returns 403', "Your group role doesn't include `command` cap", 'Admin can promote via Members tab → Edit role.'],
        ['SRS Directory shows freqs but no "● N on" pills', "SRS_SERVER_URL env var not set", "Set it on the DCS:OPT server (point at SRS-Server's Web Stats page)."],
        ['Edits not applying to the .miz on download', 'Surgical search window too small for a complex mission', 'Re-upload and try again; report the mission so the search window can be widened.'],
        ['Bullseye not auto-loading', "Mission has no `coalition.blue.bullseye`", <>Drop one manually via <Icon name="target" />; it will persist.</>],
        ['Popup-attack profiles disappeared', 'Browser cleared localStorage', 'Profiles need to be re-added; no server backup.'],
        ['Custom template render: token not filling', "Token isn't in our 80-token catalogue", 'Open the Edits tab → see exactly which tokens scanned + were not resolved; override via the UI.'],
        ['Brief preview requires LibreOffice error', "LibreOffice missing on the server", 'Production has it (Dockerfile). Local dev needs LibreOffice + soffice on PATH.'],
        ['Page loads slowly after deploy', 'Browser caching old bundle', "Hard reload (Ctrl+Shift+R). The version chip in the header confirms the live version."],
      ]} />
    </>
  ) },
  { id: 'env-vars', title: 'Environment Variables', group: 'TROUBLESHOOTING', body: () => (
    <>
      <p>Set in the server's environment. Most are optional — the tool degrades gracefully when they're missing.</p>
      <Table headers={['Var', 'Purpose', 'What happens when unset']} rows={[
        ['DISCORD_CLIENT_ID / SECRET', "OAuth identify-scope login", 'Discord button bounces back to landing with an error; guest mode still works.'],
        ['DISCORD_REDIRECT_URI', 'OAuth redirect target', 'Same — Discord login fails.'],
        ['APP_SECRET_KEY', "Signed cookie for login state", 'Sessions break / no login persists.'],
        ['SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY', 'Live groups / members / profiles', 'Live mode shows "not configured"; Editor still works.'],
        ['PROFILE_ENC_KEY', "Encrypts Olympus passwords (Fernet)", 'Profile create returns 503 until set.'],
        ['SRS_SERVER_URL', 'Optional SRS-Server stats poll', "SRS Directory still works as static reference; pills hide."],
        ['DCS_UNIT_PHOTOS_BASE_URL', "Optional photos host for unit images in the Live spawn picker", "Spawn picker shows a placeholder icon."],
      ]} />
    </>
  ) },
];

// ---------------------------------------------------------------------------
// Reusable building blocks for sections.
// ---------------------------------------------------------------------------

function SubHead({ children }: { children: ReactNode }) {
  return <h3 style={{ margin: '20px 0 6px', color: C.text, fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 7 }}>{children}</h3>;
}

function Chip({ children }: { children: ReactNode }) {
  return <span style={{ display: 'inline-block', padding: '1px 6px', background: C.accentDim, border: `1px solid ${C.borderHi}`, borderRadius: 4, fontSize: 12, color: C.text, fontWeight: 600 }}>{children}</span>;
}

function Mono({ children }: { children: ReactNode }) {
  return <code style={{ background: 'rgba(255,255,255,0.05)', padding: '1px 5px', borderRadius: 3, fontSize: 12, color: C.amber, fontFamily: "'B612 Mono', monospace" }}>{children}</code>;
}

function Callout({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div style={{ margin: '12px 0', padding: '8px 12px', background: 'rgba(74,158,255,0.06)', border: `1px solid ${C.borderHi}`, borderLeftWidth: 3, borderRadius: 4 }}>
      {title && <div style={{ color: C.accent, fontWeight: 700, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 4 }}>{title}</div>}
      <div style={{ fontSize: 13, color: C.text, lineHeight: 1.55 }}>{children}</div>
    </div>
  );
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol style={{ margin: '8px 0 12px 22px', padding: 0, fontSize: 13, color: C.text, lineHeight: 1.6 }}>
      {items.map((it, i) => <li key={i} style={{ marginBottom: 6 }}>{it}</li>)}
    </ol>
  );
}

function Table({ headers, rows }: { headers: string[]; rows: (string | ReactNode)[][] }) {
  return (
    <div style={{ margin: '10px 0', border: `1px solid ${C.border}`, borderRadius: 6, overflow: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead>
          <tr style={{ background: 'rgba(74,158,255,0.10)' }}>
            {headers.map((h) => <th key={h} style={{ textAlign: 'left', padding: '5px 9px', color: C.accent, fontWeight: 700, letterSpacing: 0.5, borderBottom: `1px solid ${C.border}` }}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} style={{ borderTop: i > 0 ? `1px solid ${C.border}` : 'none' }}>
              {row.map((cell, j) => <td key={j} style={{ padding: '5px 9px', color: j === 0 ? C.text : C.textDim, verticalAlign: 'top' }}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Markdown serialiser — flat dump for offline download.
// ---------------------------------------------------------------------------

function buildMarkdown(): string {
  const lines: string[] = [];
  lines.push(`# DCS:OPT — User Guide`);
  lines.push('');
  lines.push(`*Version ${VERSION}*`);
  lines.push('');
  lines.push('---');
  lines.push('');
  // Walk every section and serialise the JSX-rendered content best-effort.
  // We can't render React→string here without a heavy lib, so this is a
  // hand-curated mirror of each section's gist — kept in sync with the
  // titles + groups so the .md acts as a navigable companion.
  let currentGroup = '';
  for (const s of SECTIONS) {
    if (s.group !== currentGroup) {
      currentGroup = s.group;
      lines.push(`## ${currentGroup}`);
      lines.push('');
    }
    lines.push(`### ${s.title}`);
    lines.push('');
    lines.push(`See the in-app guide for full content (interactive tables, tool chips, walkthroughs). Open the app with ?guide=1#${s.id} for the rendered version.`);
    lines.push('');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Main panel.
// ---------------------------------------------------------------------------

export function GuidePanel({ onClose }: { onClose: () => void }) {
  // Section selection. Default from URL hash (e.g. `#live-overview`) if it
  // matches a known id, else the welcome section.
  const initial = (() => {
    const hash = window.location.hash.replace(/^#/, '');
    return SECTIONS.find((s) => s.id === hash)?.id ?? SECTIONS[0].id;
  })();
  const [activeId, setActiveId] = useState(initial);
  const active = useMemo(() => SECTIONS.find((s) => s.id === activeId) ?? SECTIONS[0], [activeId]);

  // ESC closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Sync URL hash for shareability without polluting history.
  useEffect(() => {
    const u = new URL(window.location.href);
    u.hash = activeId;
    window.history.replaceState({}, '', u.toString());
  }, [activeId]);

  const download = () => {
    const md = buildMarkdown();
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `dcsopt-guide-${VERSION}.md`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Group sections for the sidebar.
  const groups = useMemo(() => {
    const out: { name: string; items: Section[] }[] = [];
    for (const s of SECTIONS) {
      const last = out[out.length - 1];
      if (last && last.name === s.group) last.items.push(s);
      else out.push({ name: s.group, items: [s] });
    }
    return out;
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 20000, background: C.bg, color: C.text, fontFamily: 'inherit', display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <div style={{ height: 48, padding: '0 16px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 16, background: C.bgPanel }}>
        <div style={{ fontWeight: 800, letterSpacing: 1, fontSize: 14, color: C.accent }}>DCS:OPT</div>
        <div style={{ fontSize: 11, color: C.textDim, letterSpacing: 1 }}>USER GUIDE</div>
        <div style={{ fontSize: 11, color: C.textDim, marginLeft: 'auto' }}>{VERSION}</div>
        <button onClick={download} style={btnStyle()} title="Download as Markdown">
          Download .md
        </button>
        <button onClick={() => window.print()} style={btnStyle()} title="Print or save as PDF">
          Print
        </button>
        <button onClick={onClose} style={{ ...btnStyle(), borderColor: C.red, color: C.red }}>
          Close (Esc)
        </button>
      </div>
      {/* Body — sidebar + content */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {/* Sidebar */}
        <div style={{ width: 260, background: C.bgPanel, borderRight: `1px solid ${C.border}`, overflowY: 'auto', padding: '12px 0' }}>
          {groups.map((g) => (
            <div key={g.name} style={{ marginBottom: 12 }}>
              <div style={{ padding: '4px 16px', fontSize: 10, letterSpacing: 1.5, color: C.textDim, fontWeight: 700 }}>{g.name}</div>
              {g.items.map((s) => {
                const on = s.id === activeId;
                return (
                  <div key={s.id} onClick={() => setActiveId(s.id)}
                       style={{ padding: '5px 16px', cursor: 'pointer', fontSize: 13, color: on ? C.accent : C.text, background: on ? C.bgHover : 'transparent', borderLeft: `3px solid ${on ? C.accent : 'transparent'}`, fontWeight: on ? 600 : 400 }}>
                    {s.title}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {/* Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 40px', maxWidth: 920 }}>
          <div style={{ fontSize: 10, letterSpacing: 2, color: C.textDim, marginBottom: 4 }}>{active.group}</div>
          <h2 style={{ margin: '0 0 14px', fontSize: 22, color: C.text }}>{active.title}</h2>
          <div style={{ fontSize: 13, color: C.text, lineHeight: 1.65 }}>{active.body()}</div>
          {/* Prev / Next nav */}
          <PrevNext sections={SECTIONS} activeId={activeId} onPick={setActiveId} />
        </div>
      </div>
    </div>
  );
}

function PrevNext({ sections, activeId, onPick }: { sections: Section[]; activeId: string; onPick: (id: string) => void }) {
  const idx = sections.findIndex((s) => s.id === activeId);
  const prev = idx > 0 ? sections[idx - 1] : null;
  const next = idx < sections.length - 1 ? sections[idx + 1] : null;
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 30, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
      <button onClick={() => prev && onPick(prev.id)} disabled={!prev} style={{ ...btnStyle(), opacity: prev ? 1 : 0.4, flex: 1, textAlign: 'left' }}>
        {prev ? <>← <span style={{ color: C.textDim }}>{prev.group}</span> · {prev.title}</> : 'Start of guide'}
      </button>
      <button onClick={() => next && onPick(next.id)} disabled={!next} style={{ ...btnStyle(), opacity: next ? 1 : 0.4, flex: 1, textAlign: 'right' }}>
        {next ? <><span style={{ color: C.textDim }}>{next.group}</span> · {next.title} →</> : 'End of guide'}
      </button>
    </div>
  );
}

function btnStyle(): React.CSSProperties {
  return {
    background: 'transparent', border: `1px solid ${C.border}`, color: C.text,
    padding: '5px 11px', fontSize: 11, borderRadius: 4, cursor: 'pointer',
    fontFamily: 'inherit', letterSpacing: 0.5,
  };
}
