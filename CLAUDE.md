# mizresearch — Claude instructions

Read this first when starting a session on this repo. It captures
project-specific conventions, known footguns, and standing working
agreements with the user (Fett, callsign VMFA-224(AW)).

## About the project

**What**: a DCS World mission planning webapp that surgically edits `.miz`
files without destroying user formatting. Flask backend, React/Vite
frontend.

**Live URL**: none — DCS:OPT is LOCAL ONLY (Fett, 2026-12-27: "we will only
work with it locally"). Fett took the Railway services down on 2026-12-26
(DCS:OPT at `dcsopt.up.railway.app`, plus the Ops Bot and Ready Room sites),
and `railway.toml` was removed. Nothing deploys from `main` any more: run and
check the app locally (Flask on 5001, Vite on 5173). The old Railway hosts
answer 404 "Application not found"; do not probe them.
Do NOT use `planner.v224.org` — that domain is intentionally frozen on
an old (pre-brief-generator) build for a separate person's use; it does
not track this repo and will not update. (Confirmed 2026-05-21.)

**Scale**: ~31k LOC frontend, ~8k LOC backend, ~2k LOC kneeboard cards.
One-dev (Fett + Claude) codebase.

**Architecture**: `planner/backend/` (Flask + Python) and
`planner/frontend/` (Vite + React 19 + TS strict). Sessions are
in-memory on the backend (2hr TTL, 20 max). Mission edits are
regex-based surgical text replacements on the original Lua.

**Repository + branches** (changed 2026-05-26; no live site since 2026-12-26):
- Single remote: `origin` → `https://github.com/ExpertFett/Mizmaker.git`
- **`main` = release branch.** Railway deployed from it until 2026-12-26;
  nothing deploys from it now. It still marks what was released, so only
  move it on Fett's word.
- **`dev` = integration/work branch.** Day-to-day commits land here. `dev`
  does NOT deploy anywhere (no staging service), so verify locally:
  `tsc -b` + `vite build`, Vite HMR, pytest.
- **Releasing is DELIBERATE.** Only when Fett says "ship it" / "deploy"
  / "go live" / "push to prod": fast-forward `main` to `dev` and push `main`.
  Tell him it no longer puts anything live.
- Other long-lived branches (`olympus`, `planner-mode`, `supabase-sessions`,
  `live-terminal`) are historical/parked — leave them alone unless asked.
- The old `personal` (ExpertFett/mizmaker856) and `origin`
  (vmfa224-skunkworks/mizresearch) remotes were retired on 2026-04-25 to
  consolidate the scattered branch state. The squadron handoff happens
  later by Fett pushing this repo's history to the squadron repo himself
  — don't add that remote back unless he asks.

**Push rule** (changed 2026-05-26 — was "always main"):
- "commit it" / "push it" / "save it" → commit to **`dev`**, push `origin/dev`.
  This does NOT deploy to prod.
- "ship it" / "deploy" / "go live" / "promote" / "push to prod" → fast-forward
  **`main`** to `dev` and push `origin/main` (no deploy since 2026-12-26).
- Never push to other branches/remotes unless Fett names one.

**Version bumping**: `planner/frontend/src/version.ts` exports a `VERSION`
string displayed on the upload page header. **Bump the patch number on
every commit that ships user-visible changes** — Fett uses this to know
which build is live without hitting GitHub. The file has the convention
documented; current version semantics are loose ("v0.4.x" for the brief-
generator era, etc.). Don't bump for trivial doc-only or comment-only
commits.

## Working agreements (standing orders)

### Default behaviors
- **Fix bugs by default.** If a test run or inspection reveals a bug,
  fix it immediately without asking permission. Don't mark `xfail` and
  move on — that was a one-time expedient, not the rule.
- **Don't run tests before asking.** Fett will tell you when to test.
  HMR + pytest are fine without asking.
- **Commit and push only when explicitly asked.** Uncommitted work
  is expected; don't surprise-commit.
- **When in doubt about scope, ask with `AskUserQuestion`.** Don't
  assume. Fett has strong opinions about what to build next.

### Tone
- Short, direct. No meeting-minutes recaps, no "let me know!".
- Use tables for comparisons, bullets for lists, prose for explanation.
- Call out real risks bluntly. No boosterism; no "you've done great!".
- Emoji for status markers (✅ ⚠️ 🎯 🛫) — used sparingly, never as filler.

### Plan mode
- Use `EnterPlanMode` for architecture-level work or anything the user
  calls "step back" / "assess" / "refactor".
- Don't re-read the plan file after writing it; the user sees it when
  you call `ExitPlanMode`.

### Testing discipline
- Backend tests in `planner/backend/tests/`. Run with:
  `cd planner/backend && python -m pytest tests/ -v`
- Fixtures tracked in git at `tests/fixtures/*.miz` (override .gitignore).
- Every new edit type should get a round-trip test in `test_edit_roundtrip.py`.
- **A test that catches a real bug is a success, not a failure.** Leave
  it passing; fix the underlying bug.

## Known footguns (already stepped on — don't repeat)

### Backend
1. **Silent edit failures**: `apply_unit_edits` used to swallow exceptions.
   Fixed — it now returns `(text, results[])` and the download endpoint
   surfaces results via the `X-Edit-Results` response header. Any new
   edit must go through this path so failures are visible.
2. **±N-char search windows**: every surgical edit in `services/unit_editor.py`
   relies on finding an anchor (e.g. `["unitId"] = N`) then regexing
   within ±2000-5000 chars. This breaks on complex missions (big
   datalink / 100-pylon loadouts / CSG-3 mod). Use brace-matched
   `_find_unit_block_bounds` when you can. Document the window size
   in a comment when you can't.
3. **Scoped searches for coalition/option/difficulty**: fields like
   `["red"]`, `["blue"]`, `["country"]` appear in multiple sections
   (trigrules, groundControl.roles, coalition). Always scope searches
   to the enclosing block. See `_find_coalition_block_bounds` for the
   pattern.
4. **Two-file edits**: some DCS settings live in two places. Both must
   be updated:
   - **Briefing** text → `l10n/DEFAULT/dictionary` (DictKey references
     in `mission` point here). Use `apply_briefing_edits_to_dictionary`.
   - **Forced options** → `options/difficulty`. Use
     `apply_forced_options_to_options_file` (type-aware — won't
     overwrite string enum with int).
5. **slpp parser is a module-level singleton** with mutable state.
   Always instantiate a fresh `SLPP()` per parse. See
   `services/miz_parser.py::parse_mission_text`.
6. **Thread safety**: Flask dev server is threaded. `sessions` dict
   has a `_lock` but per-session mutations don't. Don't add concurrent
   writers without locks.
7. **Unicode on Windows**: always pass `encoding='utf-8'` to `open()`.
   Windows default is cp1252 and the mission Lua has non-cp1252 chars.
   Wrap diagnostic logging in try/except so a log-write failure can't
   kill a real edit.
8. **Triggers live in two tables** (v1.19.163). `trigrules` is what the
   ME shows; `trig` (conditions/actions/func/funcStartup/flag, keyed by
   rule position) is what DCS actually RUNS. `services/trigger_rules.py`
   owns both: `read_rules` marks a rule editable only when our compiler
   reproduces DCS's own compiled `trig` byte-for-byte; `save_rules` takes
   the FULL list (missing = deleted), reuses unchanged rules verbatim and
   renumbers. Never write trigrules without trig. The parser
   (parse_mission_text) only half-decodes strings — use `_unesc` on
   values before comparing or re-encoding them. Frontend saves go
   through `store/persistTriggers.ts` (follows the returned `idMap`).

### Frontend
1. **`useMemo` is not `useEffect`**. Don't call `setState` inside a
   `useMemo` — it runs during render and will break HMR / cause
   cross-mount state leaks. (We hit this in CoalitionsTab.)
2. **Direct `useMissionStore.setState({...})` from tabs**: was 20+
   places, eradicated in production by v0.8.15 — zero hits today
   (verified by Fable audit 2026-06-09). DO NOT reintroduce. Use a
   named store action instead; if you genuinely can't, write the
   action onto the store and call THAT. Bypasses action boundaries
   and re-opens the door to the audit-trail / undo gap that motivated
   the cleanup.
3. **Tabs unmount on switch** unless you use the `visitedTabs` pattern
   in `MissionEditor.tsx`. All new tabs must be registered there with
   `display: none` toggling, not conditional render.
4. **Portal dropdowns for menus inside `overflow: hidden` cards**:
   LoadoutTab uses `createPortal` for the preset menu. Reuse that
   pattern — don't try to escape with z-index alone.
5. **`Set`/`Map` in `useState`**: every update must create a new
   instance (`new Set(prev).add(x)`) or React won't detect the change.
6. **MissionDateLine** lives in `kneeboard/cardStyles.ts`. New cards
   should use it for consistency.
7. **Look and feel (v1.19.168 "Modern ops console")**: tokens, hover /
   focus states and shared classes (`.btn`, `.seg`, `.subtabs`,
   `.nav-item`) live in `theme/global.css`; TS mirrors in
   `theme/colors.ts`. Use them instead of new hex literals. Blue is the
   interactive accent; amber means warning only. Kneeboard cards are a
   separate surface: mount them inside `className="kb-surface"` and keep
   app styling out of `src/kneeboard/`. `scripts/restyle_sweep.py` is a
   record, NOT idempotent — never re-run it. Details:
   `planner/frontend/src/theme/modern-ops-sweep.md`.
8. **No emoji as icons (v1.19.169)**: use `<Icon name="…" />` from
   `ui/Icon.tsx` (one stroke set, scales with the text) or the tab
   icons in `icons/TabIcons.tsx`. Add a path to the set rather than
   reaching for a glyph. Buttons: prefer the `.btn` classes; the named
   `xBtn` style consts in tabs were normalised to five looks (primary,
   accent, secondary, success, danger) — keep new ones on those.
   Exceptions that stay text: the map-canvas labels in
   `map/layers/unitLayer.ts` / `RoutePlayback`, and the co-editor
   group name in `InviteManager` (it is data sent to the server).
9. **Kneeboard card sets (v1.19.170)**: `kneeboardSettings.deck` is
   `'lean'` (default) or `'classic'`. The lean pages (Flight + comms,
   Route / Steerpoints, Diverts + weather, one-page Threats) are built
   ONCE in `kneeboard/lean/leanDeck.ts` (`buildLeanFlightDeck`) and
   taken by all three callers: the preview carousel, the .zip download
   (both in `KneeboardTab.tsx`) and the .miz injection
   (`ExportPanel.tsx`). Add or change a lean page there, not in three
   places — the classic set is built three times and has drifted.
   Lean rules: never emit an empty page, print each number once, hide
   empty sections. Page-fit pixel budgets live in `lean/leanLayout.ts`;
   data builders in `lean/leanData.ts` (pure, tested in
   `lean/lean.test.ts`). Filenames are numbered (`_01_Flight`) because
   DCS orders kneeboard pages by filename. Export size is a setting
   (`kneeboardSettings.exportScale`, `kneeboard/exportScale.ts`): cards
   are always LAID OUT at 600 x 850, and scale 2 only raises the PNG's
   pixel density, so never size a card from the export size. Inside `.kb-surface`
   `border-radius` is forced to 0, so draw squares, not dots. Card
   `.tsx` files export components only (lint) — helpers go in a `.ts`.
10. **ATC mode (v1.19.172)**: a fifth app mode (`plannerMode.ts`
   `AppMode` = `'atc'`; `isStandaloneMode()` covers Live / AAR / ATC)
   in `editor/atc/AtcView.tsx`, also reachable with no mission via
   `?atc=1`. It switches the server's AI controllers on and off. The
   ATC listener (the DCS-ATC repo, `voice/opt_link.py`) dials OUT to
   `POST /api/atc/agent/sync` with a pairing key, so no port is opened
   on the DCS server; the browser reads state and queues switches
   through `/api/groups/<gid>/profiles/<pid>/atc*`
   (`backend/services/atc_link.py`). State and the switch queue live
   in memory (one gevent worker); only the key's SHA-256 is stored
   (`server_profiles.atc_key_hash`, `migrations/0006_atc_link.sql`).
   Rules: the name on a hold is the Discord name, taken server-side;
   a switch is never applied late (withdrawn if not picked up,
   dropped after 30 s if not confirmed); `tools_atc` roles switch,
   `manage` pairs. The wire format is shared with DCS-ATC: change
   both repos together. Pure view helpers in `editor/atc/atcModel.ts`
   (tested); backend tests in `tests/test_atc_link.py`.
11. **Mission compare (v1.19.177)**: `backend/services/mission_compare.py`
   (`compare_miz(before, after)`, routes in `services/compare_routes.py`,
   `POST /api/compare`) and the Compare tab (`editor/tabs/CompareTab.tsx`).
   It compares PARSED tables, not text: a re-saved mission must report
   nothing, groups and units are matched by name. A group, unit or zone
   whose name changed is paired again by its id (`_pair_by`: a group also
   by same side, units and place) and reported as kind `renamed`, old
   name in `before`, new in `after` (v1.19.178). Read-only on both
   files. Use it (or the function) before claiming what a build or a
   download changed in a mission.
12. **Forced options, exact path (v1.19.177)**: the Options panel
   (`editor/tabs/ForcedOptionsTab.tsx`, Mission → Options) works on
   `forcedOptionsRaw`, the table as DCS stores it, and stages ONE
   `forcedOptionsExact` edit holding the whole table to force.
   `backend/services/forced_options.py` `replace_exact` returns the text
   untouched when the mission already forces exactly that, and otherwise
   rewrites only that table. The list of enforceable options and their
   types is in two places that must stay in step: `SPEC` there and
   `OPTION_GROUPS` in `frontend/src/utils/forcedOptions.ts` (source: the
   install's `MissionEditor/modules/Options/optionsDb.lua`). The app ships
   no presets: groups differ (CSG-3's templates force 23 options on
   purpose). The older `forcedOptions` edit and `missionOptions` view
   remain for old clients; nothing in the UI stages them any more.
   DCS's Mission Editor reads forced options from the mission file only
   (`me_mission.lua`: `OptionsData.setForcedOptions(mission.forcedOptions)`),
   so the exact path does not touch the `.miz`'s `options` file.
13. **Injected kneeboard pages are listed in ONE place (v1.19.177)**:
   `kneeboard/injectedCards.ts` `forEachInjectedCard(env, addCard, list?)`.
   The download (`ExportPanel`) renders what it is handed; the "What
   each aircraft gets" card (`editor/components/PilotPagesPanel.tsx`,
   `kneeboard/pilotPages.ts`) only lists it, with the pages already in
   the .miz (`kneeboardPages` from `backend/services/kneeboard_pages.py`).
   Add or change an injected card THERE, not in ExportPanel. Mission
   kneeboards are per aircraft TYPE: every pilot of a type sees all
   flights of that type.
14. **Magnetic variation (v1.19.177)**: DCS has no per-map figure. It
   evaluates IGRF-12 for the mission's month and year
   (`magvar.init(Month, Year)`, `Data/MagVar/COF_IGRF/IGRF12.COF`).
   `backend/services/magvar.py` sends that date's coefficients as
   `magModel`; `frontend/src/utils/magvar.ts` evaluates them per point
   (`declination`, `toMagnetic`). Tested against published WMM2015 check
   values. A course printed without a model must be labelled true.
15. **Campaign workspace (v1.19.177)**: `editor/campaign/CampaignView.tsx`
   (`?campaign=1` or Mission maker → Campaign), `utils/campaign.ts`,
   `api/campaign.ts`. Each mission is a short session of its own
   (upload → `planEdits` → download → `/api/compare` → close), one at a
   time, so a run never holds more than one of the server's session
   slots. It builds on the ordinary edit path: no batch-only backend code.
16. **SOP Check, second set (v1.19.177)**: `sop/complianceChecks.ts`
   (radio preset buttons vs the comm plan; forced options vs the preset
   chosen as the standard, `store/optionPresetStore.ts`; `reportText`).
   Both look at staged edits, so a row goes when its fix is queued.
   Find and replace: the backend now reads `useRegex` (what the Renamer
   sends) as well as `regex`, and follows the preview's rules
   (case-insensitive, `$1` groups).
17. **Tanker speeds (v1.19.177)**: `SOP.tankerSpeeds` is a speed-by-altitude
   table, each column marked boom or basket (editor:
   `editor/components/TankerSpeedsEditor.tsx`, filled by pasting a sheet).
   `sop/tankerSpeeds.ts` `checkTankerSpeeds` reads the speed a tanker
   gives gas at from its Orbit / RecoveryTanker task params, NOT from the
   waypoint: DCS flies the task's speed, and the Mission Editor copies the
   waypoint speed into the task only while the task's panel is open and
   `speedEdited` is unset (`me_action_param_panels.lua`). `tankerFlight(g)`
   is the one place that knows this. Report only: no edit stages an orbit
   speed.
18. **Units on the target print (v1.19.186)**: the DETAIL target card draws
   units at their real size: `kneeboard/unitFootprints.ts` (metres per DCS
   type), `unitShapes.ts` (top-down pieces in metres), `unitPhoto.tsx`
   (greys, edge, shadow), `tickLabels.ts` (labels that cover nothing). A
   type with no known size returns null and keeps its symbol: never draw
   "to scale" at a guessed size. The standard chip is too far out for a
   vehicle and keeps the fixed-size symbols (`unitGlyphs.tsx`). Blur is SVG
   `feGaussianBlur`, which html2canvas keeps; CSS `filter` it drops.

## Test mission fixtures

- `planner/backend/tests/fixtures/simple.miz` (30KB, Case III Joe, 25
  clients, has weather + groups but no laser-capable units — laser tests
  skip)
- Larger real missions live on Fett's machines (e.g. the Kola "Mission
  5.2" F-18/F-16/Apache SOP mission, and a folder of ~29 .miz files).
  Paths differ per PC (the dev box moved to a new PC in 2026-11) — ask
  Fett for one rather than assuming a path.

## Dev servers

- **Frontend**: `http://localhost:5173` (Vite HMR). Start with
  `cd planner/frontend && node node_modules/vite/bin/vite.js --host`
- **Backend**: `http://localhost:5001` (Flask dev). Start with
  `cd planner/backend && python app.py`
- Restart the backend manually when you edit Python (no reloader).
  Frontend HMR handles itself.

## Auth & environment variables (v0.11.0)

DCS:OPT has an **optional Discord login** (identity gate only — `identify`
scope, no email, no guild check, **no database**). The flow is: landing page →
"Log in with Discord" *or* "Continue as guest" → the upload screen. Invite
(`/join/...`) links bypass the gate. Code lives in `backend/services/auth.py`
(signed-cookie session via `itsdangerous`; token exchange via stdlib `urllib`)
and `frontend/src/store/authStore.ts` + `panels/LandingPage.tsx`.

**It degrades gracefully**: when the env vars below are unset, the Discord
button bounces back to `/?auth_error=unconfigured` and `/api/auth/me` returns
`{user: null}` — guest mode still works. So the feature ships dark and lights
up once Fett provisions the Discord app.

Server env vars (they lived in Railway's Variables tab until 2026-12-26):
- `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` — from discord.com/developers
- `DISCORD_REDIRECT_URI` — was `https://dcsopt.up.railway.app/api/auth/discord/callback`
  on the old live site (gone). Dev uses `http://localhost:5173/api/auth/discord/callback` via the
  Vite proxy. Both must be registered under the Discord app's OAuth2 → Redirects.
- `APP_SECRET_KEY` — long random string; signs the login cookie. **Rotating it
  logs everyone out** (existing cookies fail to verify).

Auth routes: `GET /api/auth/discord/login`, `GET /api/auth/discord/callback`,
`GET /api/auth/me`, `POST /api/auth/logout`. Registered in `app.py` before the
SPA catch-all. Tests in `backend/tests/test_auth.py`.

## Useful commands

```bash
# Run the test suite
cd planner/backend && python -m pytest tests/ -v

# Install dev deps
pip install -r requirements-dev.txt

# Repo-wide known-bug linter (same as the CI `review` job)
python scripts/review.py --all
```

## In-flight plan

Ongoing architecture-stabilization work. The master plan file
(`synthetic-napping-pinwheel.md`) lived on the old PC and wasn't carried
over; the checklist below is the surviving copy. Current phase:

- [x] 1.1 pytest foundation
- [x] 1.2 silent-failure surfacing (EditResults → X-Edit-Results header → toast)
- [ ] 1.3 Claude-in-the-loop E2E scenario runner
- [x] 1.4 Claude diff reviewer (`./scripts/review.sh` + `.claude/review-prompt.md`)
- [ ] 2.1 Read-back verification on every edit function
- [ ] 2.2 Supabase session persistence (the named reason for this branch)

## Roadmap (parked)

Things we've discussed but explicitly deferred. Don't start these
without Fett's go-ahead.

- **BYOK AI features** (Bring Your Own Anthropic Key). **Foundation
  shipped in v0.8.0** and ALL parked features shipped by v1.19.70 —
  `ai/aiStore.ts` (key + model in localStorage),
  `ai/anthropicClient.ts` + `geminiClient.ts` (direct browser →
  provider), AI Settings modal on the upload screen, vision-based
  SOP image extraction (`sopExtractor.ts`), smarter commander's
  intent (`commandersIntent.ts`), threat narrative paragraphs
  (`threatNarrative.ts`), brief writer with mission-flow rewrite
  (`briefWriter.ts`), brief-presenter speaker notes
  (`speakerNotes.ts`), and custom-template token auto-mapping
  (`templateMapper.ts`). Every AI feature has a graceful no-key
  fallback so the brief still renders without one.
  Pattern: user pastes their personal Anthropic / Gemini API key
  in a Settings panel, key is stored client-side only (browser
  localStorage), AI calls go directly from the browser to the
  provider using `anthropic-dangerous-direct-browser-access: true`
  (Anthropic) or the Gemini REST API. Their key, their bill —
  the server never sees it.
  Any FUTURE AI feature must preserve the no-key fallback rule.

- **Per-flight editor UI** (Phase 3b). Currently flight briefs are
  auto-only — the package render rebuilds them fresh each time from
  mission data. Editor would let mission makers tweak per-flight
  tasking, fuel ladder, notes before render. Wait until testers ask
  for it — they may be happy with the auto-build.

- **~~Per-slide map images~~ — SHIPPED.** Both the wing/cover route
  overview map (`route_overview_base64` → brief_renderer.py:1106) and
  the per-flight route map (`route_map_base64` → brief_renderer.py:
  1723) are built client-side in BriefGenTab via captureOverviewImage
  / captureRouteImage and rendered into PPTX slides. Discovered while
  re-auditing the parked list 2026-06-09.

- **~~Weapon-employment kneeboards~~ — SHIPPED.** Built and wired:
  `kneeboard/weaponData.ts` (WEAPONS catalog, **21 stores** as of
  v1.19.147) + `kneeboard/WeaponCard.tsx` (paginated card: ENVELOPE /
  EMPLOYMENT PROFILE / SWITCHOLOGY / COMMON MISTAKES + NATOPS
  disclaimer). Auto-injection is real: `matchWeaponsToLoadout(pylonNames)`
  scans each flight's actual pylon display-names (case-insensitive
  substring `matches[]`) and the `weaponsAuto` card key in
  `KneeboardTab.tsx` injects exactly the cards for what that flight
  carries; a manual picker also lists all stores. **Match patterns were
  verified against the live pydcs WEAPONS_DB — 0 collisions, 93/~Hornet
  stores routed** (pods/tanks/smoke/practice/TALD correctly card-less).
  Footgun when adding stores: patterns are plain substrings, so short
  ones collide (`LAU-10` ⊂ `LAU-105` Sidewinder rail; bare `Paveway` ⊂
  GBU-24; bare `Harpoon` ⊂ AGM-84E SLAM). Re-run the collision check in
  `planner/backend` against `reference.loader.get_weapons()` after edits.
  Original parked spec below (for reference):

- ~~**Weapon-employment kneeboards**~~ for newer pilots and training
  missions. Per-weapon reference cards modeled on the SAM threat-
  cards style (DEFEND banner up top, layout faithful to existing
  squadron cards). Each card covers a single store: AGM-65 family,
  AGM-84 (HARM/SLAM-ER), AGM-88, AIM-7/9/120, JDAM (GBU-31/32/38),
  GBU-10/12/16/24, etc. Content per card: WEZ envelope + min/max
  range, employment profile (ALT/AS/dive angle), HUD/MFD pages
  used, switchology cheatsheet, common mistakes. Output is PNG via
  the same headless-Chrome HTML→PNG pipeline used for the SAM
  cards. Tied to a per-flight loadout: when a player flight is
  carrying e.g. an AIM-9X, the AIM-9X card auto-injects into that
  flight's KNEEBOARD/<aircraft>/IMAGES on download. Useful for
  Hornet School training missions where the student loadout is
  known. Medium effort; doable in a single phase once the SAM-card
  template is generalized into a reusable HTML template.

## User profile (Fett)

- Callsign **Fett**. Squadron **VMFA-224(AW) Bengals**. Runs a
  Hornet School training program.
- DCS setup: WinWing stick/throttle/MFDs, F/A-18C primary.
- Preferred hotkey for TOLD workflow: "Double Ugly" = 2 fuel tanks
  on pylons 5 & 7 (centerline + inboard right). Pylon 3 left free
  for weapons. Already wired into LoadoutTab presets.
- Timezone Mountain. Works in chunks — sessions may resume days later.
  Assume context was lost.
