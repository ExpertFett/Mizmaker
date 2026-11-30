# Backlog

Living list of ideas + open work. Not a hard plan — items here are
candidates, not commitments. Roughly ordered by user-visible impact,
not effort.

## New features (picked 2026-11-29)

Fett picked all four from the step-4 brainstorm.

- ~~**Route rehearsal playback.**~~ Shipped v1.19.164 — "▶ Rehearse routes"
  on the map: scrubber + play at ×1–×300, moving markers (red inside enemy
  SAM rings), list of every ring entry with jump-to. Logic in
  `utils/routePlayback.ts`, UI in `map/controls/RoutePlayback.tsx`.
  Possible next: tanker-join / TOT markers on the timeline.
- ~~**Plan vs actual AAR.**~~ Shipped v1.19.166 — from an imported Tacview
  recording: per flight, waypoints hit (within 3 nm), timing vs plan, miss
  distance; per-waypoint breakdown. Also: the Tacview importer now streams
  (handles 70 MB+ recordings) and recovers unfinalised `.zip.acmi` files
  (most DCS server recordings — no zip central directory). Possible next:
  draw actual tracks on the map; Olympus live tracks as a second source;
  smarter matching for orbit/CAP waypoints.
- ~~**Package conflict check.**~~ Shipped v1.19.165 — "Package Check" tab
  (Planning section, both modes): radio nets, TACAN/ICLS, laser codes,
  tanker coverage/overbooking, mid-air (2 nm / 1,000 ft). Timed items open
  route rehearsal at that moment. Logic in `utils/packageCheck.ts`.
- ~~**Phone kneeboard via QR.**~~ Shipped v1.19.167 — Map sidebar → Share
  Session → pick a flight → "📱 Phone kneeboard (QR)". New read-only
  `viewer` role (any non-GET refused server-side; hidden from participants
  and ready checks); phone view shows 8 cards with day/night + swipe, live
  via the session stream. Limits: uses default card settings (host's
  kneeboard settings/notes live in their browser), and the host's staged
  unit edits (loadout, freqs) show once saved to the session. Possible
  next: sync kneeboard settings to the session.

## Map UX

- ~~**Map unit-type filter dropdown.**~~ Shipped in v0.9.24 — inline
  collapsible "Unit Types (N/5)" dropdown in the LayerSwitcher with
  per-category checkboxes for plane / helicopter / ship / vehicle /
  static, plus All / None bulk toggles. Replaces the v0.9.23 single
  Statics toggle.

## Collaboration / Roles

- **Per-unit visibility for flight leads (intel control).**
  - ✅ v0.9.25 shipped: useVisibilityStore + Visibility tab + map
    render filter for unit markers and routes. Mission makers see
    every group; flight leads see only what's opted in.
  - ✅ v0.9.26 shipped: planner-private `["plannerHiddenGroups"]`
    writer + parser; visibility plan round-trips through download
    / re-upload.
  - ✅ v0.9.27 shipped: ThreatRing.groupId in the backend payload
    (future-proofing for when flight leads see threats), plus a
    "Preview as Flight Lead" toggle on the Visibility tab so the
    mission maker can render their map exactly as a joined
    participant would see it for sanity-checking the intel plan.
  - ✅ v0.9.28 shipped: right-click context menu on unit markers
    with "Hide from flight leads" / "Show to flight leads" toggle.
    Closes the visibility feature loop — quick path for ad-hoc
    hides while looking at the map, bulk Visibility tab for
    multi-group operations.

## Persistence

- ~~**Goals/DMPI roundtrip integration test.**~~ Shipped in
  v0.9.31 — `test_planner_roundtrip_e2e.py` exercises the full
  upload → edit → download → re-upload pipeline for goals,
  DMPIs, and hidden-from-flight-leads groups. Catches any
  regression in the planner-private persistence layer before a
  real user hits it.
- ~~**Phase 2 Supabase implementation.**~~ Shipped — `SUPABASE_URL` is
  set on Railway and sessions survive restarts. v1.19.160 extended it to
  events, edited mission text, hidden groups and live start time.

## Debug auto-fix

- **LHA waypoint speed clamp.** Issue is detected but no auto-fix
  attached because waypoint edits go through the route-edit endpoint
  rather than the `unitEdits` dispatcher. Either wire the debug Apply
  path through both code paths, OR add a unit-edit handler that
  mutates the session's `group_waypoints` dict before .miz repack.

## Frontend hygiene

- **Move inline hex to tokens.** v1.19.168 restyled the app with a
  literal sweep, so most components still carry hard-coded slate hex
  rather than `var(--x)` / `EDITOR.x`. Opportunistic — touch a tab,
  swap its literals for tokens and its hand-rolled buttons for `.btn`.
- **Migrate more tabs to TextInput / Select primitives.** v0.9.18
  did GoalsTab + DmpiTab. Top candidates by inline-style hits:
  AtisConfigTab, CarrierSetupPanel, BatchEditTab, DatalinkTab.
  Opportunistic — touch a tab, swap its inputs.
- **Split big files.** v1.19.162 moved TriggerTab's scenario parser +
  script library and DtcTab's types/presets into modules. Still large:
  LiveMap (~3.7k), BriefGenTab (~3k), TriggerTab (~2k), DtcTab (~2.5k),
  WeatherTab (~1.5k) — mostly single big components, so a real refactor.

## Long-term

- **Proper Lua parsing.** Replace ±N-char regex window editing with
  parse → mutate → serialise. Big rewrite — needs the test suite as
  a regression net, which we now have.
