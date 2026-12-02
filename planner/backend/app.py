"""
DCS Mission Map Planner — Flask backend.

Routes:
  POST /api/upload              — Upload .miz, parse, return full mission JSON
  POST /api/download            — Apply edits, repack .miz, stream file
  POST /api/export/json         — Export planning data as JSON
  GET  /api/sam-ranges          — SAM/AAA threat range data
  GET  /api/projections         — Theater projection parameters
  GET  /api/terrain/{theater}/roads — DCS terrain road/rail network (static gz)
  GET  /api/elevation/{lat}/{lon} — SRTM terrain elevation
  GET  /api/launcher-settings/{clsid} — Weapon settings schema
  GET  /api/weather/presets     — Weather presets
  POST /api/dtc/generate        — Generate F/A-18C DTC file
  POST /api/dtc/preview         — Preview DTC data
  GET  /api/dtc/blank           — Blank DTC template
  POST /api/close               — Close session
  GET  /api/triggers             — Get parsed triggers from loaded mission
  POST /api/triggers             — Update triggers in mission
  GET  /api/audio/list           — List audio files in .miz
  POST /api/audio/upload         — Upload audio file to .miz
  DELETE /api/audio/<path>       — Remove audio file from .miz
  GET  /api/audio/stream/<path>  — Stream audio file for preview
  POST /api/sessions/{id}/invite — Generate invite link for a flight lead
  GET  /api/sessions/{id}/join   — Join session via invite token
  GET  /api/sessions/{id}/stream — SSE event stream for real-time updates
  GET  /api/sessions/{id}/state  — Get current session state (for reconnection)
"""

import json
import os
import time
import uuid
from flask import Flask, request, jsonify, send_file, send_from_directory, Response, abort, make_response
from flask_sock import Sock
from flask_cors import CORS
import io
import hmac
import secrets
import hashlib
from gevent.queue import Queue
from gevent import sleep as gsleep

import logging
# Configure logging deterministically at import time. Without this, the first
# lazy `logging.warning(...)` call (we use several) auto-installs a root handler
# mid-run, after which werkzeug's request logs — which propagate to root — start
# printing TWICE. Pinning the config up front + stopping werkzeug from
# propagating makes each request log exactly once. No-op shape under
# gunicorn/gevent in prod (basicConfig only adds a handler if root has none).
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("werkzeug").propagate = False

from services.miz_parser import (
    check_zip_limits,
    extract_mission_from_miz,
    parse_mission_text,
    extract_full_mission_data,
    SAM_THREAT_RANGES,
)
from services.miz_editor import (
    replace_group_waypoints, repack_miz,
    extract_dictionary_from_miz, apply_briefing_edits_to_dictionary,
    extract_options_from_miz, extract_warehouses_from_miz,
    apply_forced_options_to_options_file,
    set_waypoint_orbit, clear_waypoint_orbit,
)
from services.unit_editor import apply_unit_edits, forced_options_changes
from services.trigger_editor import (
    extract_triggers,
    list_audio_files,
    get_audio_bytes,
    add_audio_to_miz,
    remove_audio_from_miz,
)
from services.unit_extractor import (
    find_client_units,
    find_laser_capable_units,
    get_all_units_for_donor_selection,
    extract_all_groups,
    extract_livery_data,
    extract_statistics,
    extract_countries,
    generate_datalink_suggestions,
    get_pylon_options,
    get_launcher_settings,
    LASER_CLSIDS,
    WEATHER_PRESETS,
    AIR_TASKS, GROUND_TASKS, SHIP_TASKS,
)
from services.dtc_builder import (
    extract_flight_for_dtc,
    build_dtc_from_flight,
    build_dtc_from_edits,
    serialize_dtc,
    FA18_DEFAULTS,
)
from services.projection import THEATERS
from services.waypoint_service import recompute_route

# MCT Community Standards v2.0.0 interop (mctoolbox.uk). Vendored under
# backend/mct_community/ rather than pip-installed: Railway builds from
# requirements.txt and a local path dependency would not deploy. The
# canonical copy lives in Claude Dump/MCT-Interop — re-sync from there.
from mct_community import validate as mct_validate
from mct_community.adapters import dcsopt as mct_dcsopt
from services.stats import bump_missions_edited, get_missions_edited
# Session store selection: when SUPABASE_URL is configured, sessions persist to
# Supabase (survive Railway restarts); otherwise fall back to the in-memory
# store (identical to prior behaviour). The Supabase module is imported lazily
# so envs without creds never need the `supabase` package at import time.
from services.session_store import default_store as _inmem_store
if os.environ.get("SUPABASE_URL"):
    from services.session_store_supabase import SupabaseSessionStore
    _store = SupabaseSessionStore()
    print("[session_store] using Supabase-backed persistence", flush=True)
else:
    _store = _inmem_store
    print("[session_store] using in-memory store (set SUPABASE_URL to persist)", flush=True)
from services.auth import register_auth_routes
import srtm

# Initialize SRTM elevation data (downloads HGT tiles on first use, caches locally)
_srtm_data = srtm.get_data()

# Serve built frontend from /static in production, or run with Vite proxy in dev
static_dir = os.path.join(os.path.dirname(__file__), "static")
# Disable Flask's built-in static serving — our catch-all handles everything.
# static_url_path="" conflicts with the SPA catch-all (both match /<path:path>).
logger = logging.getLogger(__name__)

# Upper bound on one batch elevation request. A route profile samples a few
# hundred points; anything far past that is a mistake or an attempt to use
# the endpoint as a bulk terrain scraper.
MAX_ELEVATION_POINTS = 2000

app = Flask(__name__, static_folder=None)

# The SPA is served from this same origin (and proxied by Vite in dev), so
# browsers never need CORS. Only allow listed origins; CORS_ORIGINS
# (comma-separated) overrides for any external tool that needs it.
_cors_origins = [o.strip() for o in os.environ.get(
    "CORS_ORIGINS",
    "https://dcsopt.up.railway.app,http://localhost:5173,http://127.0.0.1:5173",
).split(",") if o.strip()]
CORS(app, origins=_cors_origins)


@app.errorhandler(500)
def _internal_error(_e):
    """Unhandled exceptions: log the traceback server-side, never send it."""
    return jsonify({"error": "Internal server error"}), 500

# WebSocket support (v1.19.112) — flask-sock rides the SAME gunicorn gevent
# worker that already serves our SSE streams (session_stream / comms_stream),
# so no new worker class is needed. Used by the SRS voice bridge. (Verified the
# `-k gevent` worker upgrades WebSockets + round-trips frames in a local spike.)
sock = Sock(app)


# --- SRS voice bridge (browser ⇄ cloud bridge ⇄ SRS via External-AWACS Mode) ---
# Config is global env for v1 (per-group SRS profile is a v2 follow-up). Degrades
# gracefully: an unset host or coalition password returns None and the panel is
# told "not configured", exactly like the SRS status poll (services/srs_status.py).
def _srs_voice_config(coalition: str):
    host = os.environ.get("SRS_VOICE_HOST", "").strip()
    if not host:
        return None
    try:
        port = int(os.environ.get("SRS_VOICE_PORT", "5002") or "5002")
    except ValueError:
        port = 5002
    if coalition == "red":
        password = os.environ.get("SRS_EAM_PASSWORD_RED", "").strip()
        cint = 1  # SRS coalition ints: 1=Red, 2=Blue (0=Spectator)
    else:
        password = os.environ.get("SRS_EAM_PASSWORD_BLUE", "").strip()
        cint = 2
    if not password:
        return None
    return {"host": host, "port": port, "password": password, "coalition": cint}


@sock.route("/api/groups/<gid>/srs/ws")
def _srs_voice_ws(ws, gid):
    """Full-duplex SRS voice for a Live-panel member. Member-gated (same auth as
    the comms SSE stream). The browser sends Opus frames + control JSON; the
    bridge relays to the squadron's SRS server. Only ever talks to this member —
    the SRS host + EAM password stay server-side."""
    from services.auth import current_user
    from services.supabase_client import get_supabase
    from services.groups import ensure_user, role_in_group

    def _fail(error: str) -> None:
        try:
            ws.send(json.dumps({"type": "status", "state": "error", "error": error}))
        except Exception:
            pass

    # Auth — mirror groups._ctx(): logged in + Supabase configured + a member.
    discord = current_user()
    if not discord:
        return _fail("Not logged in.")
    sb = get_supabase()
    if sb is None:
        return _fail("Live features are not configured on this server.")
    try:
        user = ensure_user(sb, discord)
    except Exception as e:  # noqa: BLE001 — surface the reason, don't crash the WS
        return _fail(f"User lookup failed: {e}")
    if role_in_group(sb, user["id"], gid) is None:
        return _fail("You are not a member of this group.")

    # Loopback "radio check" — echo the browser's own frames, no SRS needed.
    # Still member-gated, but doesn't require the SRS server to be configured.
    if request.args.get("loopback") == "1":
        from services.srs_voice.bridge import run_loopback
        run_loopback(ws)
        return

    coalition = (request.args.get("coalition") or "blue").strip().lower()
    if coalition not in ("blue", "red"):
        coalition = "blue"
    cfg = _srs_voice_config(coalition)
    if cfg is None:
        return _fail("SRS voice is not configured on this server.")

    try:
        freq = float(request.args.get("freq") or 251_000_000)
    except (ValueError, TypeError):
        freq = 251_000_000.0
    try:
        mod = int(request.args.get("mod") or 0)
    except (ValueError, TypeError):
        mod = 0
    name = ((request.args.get("name") or user.get("username") or "DCS:OPT").strip() or "DCS:OPT")[:32]
    unit_id = int.from_bytes(os.urandom(3), "big") or 1

    from services.srs_voice.bridge import run_bridge
    run_bridge(
        ws,
        host=cfg["host"], port=cfg["port"], coalition=cfg["coalition"],
        password=cfg["password"], name=name, freq_hz=freq, modulation=mod,
        unit_id=unit_id, log=lambda m: app.logger.info("[srs] %s", m),
    )

app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024  # 200 MB — kneeboard mod packs can be 50-100+ MB
from services.auth import _secret as _app_secret
app.secret_key = _app_secret()

# Discord OAuth (identify-only) identity gate. Registered before the SPA
# catch-all so /api/auth/* are matched as specific routes. Degrades to guest-
# only when DISCORD_* env vars are unset (see services/auth.py).
register_auth_routes(app)

# Live "DM terminal" — multi-tenant groups + server profiles (/api/groups*).
# Membership-gated; degrades to 503 when Supabase isn't configured.
from services.groups import register_group_routes
register_group_routes(app)

# ATC voice link: the group's ATC listener dials out to us (no port to open
# on the DCS server); the ATC tab reads its state and queues AI on/off switches.
from services.atc_link import register_atc_routes
register_atc_routes(app)

# Session storage. The dict + lock + helpers that lived here moved to
# services.session_store as part of Phase 2 (Supabase migration). Step 1
# of that plan is keeping the in-memory backend; Step 2 will swap in a
# Supabase-backed implementation behind the same interface so sessions
# survive Railway restarts. Keep these aliases so existing call sites
# read the same way.
sessions = _store._sessions          # exposed for SSE diagnostics; do NOT mutate directly
_lock = _store.lock                   # short alias; legacy callers still use `with _lock:`
SESSION_TTL = _store.ttl_seconds      # imported elsewhere?  preserve as a public name
MAX_SESSIONS = _store.max_sessions
_create_session = _store.create
_get_session = _store.get


# --------------------------------------------------------------------------
# Session auth. Every session-scoped route resolves the caller's role from
# the bearer token (header, or ?token= for EventSource / <audio> URLs):
#   mission_maker — the uploader (host_token)
#   co_editor     — invited peer, can edit everything
#   flight_lead   — invited, may only edit their assigned group
#   viewer        — read-only phone/tablet kneeboard link for one flight
#                   (QR code); every non-GET request is refused
# --------------------------------------------------------------------------

HOST_ROLES = ("mission_maker",)
MANAGER_ROLES = ("mission_maker", "co_editor")


def _request_token() -> str:
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:].strip()
    return (request.args.get("token") or "").strip()


def _session_role(session, token):
    """Role for this token in this session, or None."""
    if not session or not token:
        return None
    host = session.get("host_token") or ""
    if host and hmac.compare_digest(token, host):
        return "mission_maker"
    p = (session.get("participants") or {}).get(token)
    if p:
        return p.get("role") or "flight_lead"
    return None


def _session_auth(sid, roles=None, not_found="Session not found"):
    """(session, token, role) for the caller, or abort with 404/403."""
    session = _get_session(sid) if sid else None
    if not session:
        abort(make_response(jsonify({"error": not_found}), 404))
    token = _request_token()
    role = _session_role(session, token)
    if role is None:
        abort(make_response(jsonify({"error": "Missing or invalid session token"}), 403))
    if roles is not None and role not in roles:
        abort(make_response(jsonify({"error": "Not authorized for this action"}), 403))
    # Viewer links (kneeboard QR codes) are read-only everywhere, whatever
    # the route's own role checks say.
    if role == "viewer" and request.method not in ("GET", "HEAD", "OPTIONS"):
        abort(make_response(jsonify({"error": "This is a read-only kneeboard link"}), 403))
    return session, token, role


def _participant_id(token: str) -> str:
    """Opaque, stable id for a participant — never expose the token itself."""
    return hashlib.sha256(token.encode()).hexdigest()[:12]


# Mission compare: what differs between two versions of a mission.
from services.compare_routes import register_compare_routes
from services.kneeboard_pages import list_kneeboard_pages
register_compare_routes(app, lambda sid: _session_auth(sid))


def _public_participants(session):
    # Kneeboard viewers aren't planners — keep them out of the participant
    # bar and ready checks.
    return {
        _participant_id(t): {"name": p["name"], "group": p["group"],
                             "connected": p["connected"], "ready": p.get("ready", False)}
        for t, p in session["participants"].items()
        if p.get("role") != "viewer"
    }


def _warehouses_for(session) -> str | None:
    """This session's `warehouses` Lua, or None.

    Carries real per-airfield ownership + supply state, which the mission file
    itself does not — see extract_warehouses_from_miz. Never raises: a divert
    list without ownership still renders, a 500 does not.
    """
    try:
        return extract_warehouses_from_miz(session["miz_bytes"])
    except Exception:  # noqa: BLE001
        return None

_cleanup_sessions = _store.cleanup


# --------------------------------------------------------------------------
# Health — liveness probe for smoke tests, dev scripts, and future uptime
# monitoring. Cheap and side-effect-free. Also reports session count so
# `curl /api/health` is useful for eyeballing server state.
# --------------------------------------------------------------------------

@app.route("/api/sample_covers", methods=["GET"])
def sample_covers():
    """Curated list of public-domain / CC0 imagery for the Brief cover-
    image picker + Upload-page hero gallery. Source manifest lives at
    data/sample_covers.json — entries are vetted for redistribution
    (DOD / NASA / USGS / Wikimedia CC0 only). Frontend silently hides
    broken thumbnails so a partial manifest is fine. (v1.19.35)

    v1.19.55 — remap JSON's snake_case keys into the camelCase shape the
    frontend expects ({thumbnailUrl, fullUrl, attribution, source,
    category}). Without this the thumbnails never loaded because the
    field names didn't match. (Tester report: "previews aren't loading".)
    """
    try:
        import json as _json, os as _os
        manifest_path = _os.path.join(_os.path.dirname(__file__), "data", "sample_covers.json")
        with open(manifest_path, "r", encoding="utf-8") as _f:
            data = _json.load(_f)
        raw_covers = data.get("covers", []) or []
        # Field remap: snake_case (JSON authoring convention) → camelCase
        # (frontend convention). Tolerant of either case so old + new
        # manifests both work.
        covers = []
        for c in raw_covers:
            if not isinstance(c, dict):
                continue
            covers.append({
                "id": c.get("id") or "",
                "title": c.get("title") or "",
                # Category: optional — tag/group used by the gallery's
                # filter chips. We don't enforce a controlled vocabulary.
                "category": c.get("category") or (
                    c.get("tags", [None])[0] if isinstance(c.get("tags"), list) else ""
                ),
                "thumbnailUrl": c.get("thumbnailUrl") or c.get("thumb_url") or "",
                "fullUrl": c.get("fullUrl") or c.get("full_url") or "",
                # "credit" is the field name in the v1.19.41 manifest;
                # "attribution" is the older one the frontend reads.
                "attribution": c.get("attribution") or c.get("credit") or "",
                "source": c.get("source") or c.get("source_url") or "",
            })
        return jsonify({"covers": covers, "count": len(covers)})
    except Exception as e:
        return jsonify({"covers": [], "count": 0, "error": str(e)})


@app.route("/api/charts/fetch_faa/<icao>", methods=["GET"])
def fetch_faa_chart(icao):
    """Best-effort FAA airport-diagram fetcher for US fields covered by
    the Nevada / Marianas / Normandy theaters. FAA charts are PD (17
    USC §105). Hits aeronav.faa.gov for the current cycle's airport
    diagram, converts PDF→PNG if Poppler is available, returns the
    PNG bytes. Fails soft when the chart isn't published or PDF
    conversion isn't installed. (v1.19.35)"""
    from services import chart_fetcher
    icao = (icao or "").upper().strip()
    if not icao or len(icao) > 5:
        return jsonify({"error": "ICAO required (4 chars)"}), 400
    result = chart_fetcher.fetch_faa_airport_diagram(icao)
    if not result.get("ok"):
        return jsonify({"error": result.get("error", "fetch failed")}), 404
    fmt = result.get("format", "png")
    if fmt == "pdf":
        # No Poppler installed — hand off the raw PDF so the frontend
        # can fall back to PDF.js or just save it. Hint the caller via
        # the response header so they don't try to overlay it directly.
        resp = send_file(
            io.BytesIO(result["pdf"]),
            mimetype="application/pdf",
            as_attachment=False,
            download_name=f"{icao}_airport_diagram.pdf",
        )
        resp.headers["X-Chart-Format"] = "pdf"
        resp.headers["X-Chart-Note"] = result.get("note", "")
        return resp
    img_bytes = result["png"]
    resp = send_file(
        io.BytesIO(img_bytes),
        mimetype="image/png",
        as_attachment=False,
        download_name=f"{icao}_airport_diagram.png",
    )
    resp.headers["X-Chart-Format"] = "png"
    return resp


@app.route("/api/health", methods=["GET"])
def health():
    with _lock:
        n_sessions = len(sessions)
    return jsonify({
        "status": "ok",
        "sessions": n_sessions,
        "sessions_max": MAX_SESSIONS,
    })


@app.route("/api/stats", methods=["GET"])
def stats():
    """Public app stats for the homepage + the operator's pre-deploy check.

    v1.19.74 — extended beyond the cumulative missions-edited counter
    with LIVE usage signals so "is anyone using the tool right now?"
    has a real answer:
      - active_sessions:    mission sessions inside their 2h TTL
      - connected_clients:  browser tabs with an open SSE stream RIGHT
                            NOW (the truthiest "people on" number)
      - participants:       invited members across all sessions
                            (joined at some point; may not be connected)
    """
    n_clients = 0
    n_participants = 0
    with _lock:
        for s in sessions.values():
            n_clients += len(s.get("sse_clients", []))
            n_participants += len(s.get("participants", {}))
    return jsonify({
        "missions_edited": get_missions_edited(),
        "active_sessions": len(sessions),
        "connected_clients": n_clients,
        "participants": n_participants,
    })


@app.route("/api/sessions/<sid>/signup_sheet", methods=["GET"])
def session_signup_sheet(sid):
    """Generate a signup sheet for the loaded mission.

    Query param `format` selects xlsx (default) / csv / md. Sheet columns
    match what RosterTab auto-detects on the way back IN, so a filled sheet
    round-trips: post to Discord → pilots fill names → upload back via Roster
    tab → callsigns + slot names land on the .miz.
    """
    session, _token, _role = _session_auth(sid)

    fmt = (request.args.get("format") or "xlsx").lower()
    if fmt not in ("xlsx", "csv", "md"):
        return jsonify({"error": "format must be xlsx, csv, or md"}), 400

    try:
        mission_dict = parse_mission_text(session.get("mission_text", session["original_mission_text"]))
        mission_data = extract_full_mission_data(
            mission_dict, session.get("theater", "Unknown"),
            warehouses_text=_warehouses_for(session))
    except Exception as e:
        return jsonify({"error": f"Failed to parse mission: {e}"}), 500

    # Resolve mission name the same way the brief builder does — sortie via
    # the .miz dictionary, falling back to filename then "Untitled Mission".
    overview = mission_data.get("overview") or {}
    sortie = overview.get("sortie") or ""
    try:
        from services.miz_editor import extract_dictionary_from_miz
        from services.brief_builder import parse_dictionary, resolve_dict_key
        dictionary_text = extract_dictionary_from_miz(session["miz_bytes"])
        dictionary = parse_dictionary(dictionary_text)
        resolved = str(resolve_dict_key(sortie, dictionary)).strip() if sortie else ""
        if resolved and not resolved.startswith("DictKey_"):
            mission_name = resolved
        else:
            mission_name = session.get("filename") or "Untitled Mission"
    except Exception:
        mission_name = session.get("filename") or "Untitled Mission"
    theater = session.get("theater", "Unknown")

    try:
        from services import signup_sheet
        if fmt == "xlsx":
            try:
                data = signup_sheet.build_xlsx(mission_data, mission_name=mission_name, theater=theater)
            except ImportError:
                return jsonify({"error": "XLSX support not installed (openpyxl missing). Use format=csv instead."}), 503
            return send_file(
                io.BytesIO(data),
                mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                as_attachment=True,
                download_name=f"{_safe_filename(mission_name)}_signup.xlsx",
            )
        if fmt == "csv":
            data = signup_sheet.build_csv(mission_data, mission_name=mission_name, theater=theater)
            return send_file(
                io.BytesIO(data), mimetype="text/csv", as_attachment=True,
                download_name=f"{_safe_filename(mission_name)}_signup.csv",
            )
        # md
        data = signup_sheet.build_markdown(mission_data, mission_name=mission_name, theater=theater)
        return send_file(
            io.BytesIO(data), mimetype="text/markdown", as_attachment=True,
            download_name=f"{_safe_filename(mission_name)}_signup.md",
        )
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Signup sheet generation failed: {e}"}), 500


@app.route("/api/sessions/<sid>/events", methods=["GET", "POST"])
def session_events(sid):
    """Live session event log — append (POST) and read (GET).

    Each event is a free-form dict; the AAR renderer recognises a handful
    of known `type` values (kill / loss / weapon / rtb / note) and surfaces
    unknown types via a generic fallback. See services/aar.py for the
    schema. Every appended event is stamped with `recorded_at` (server
    epoch) so the order stays stable across client clock drift.

    POST body shapes:
      { "event": {...} }      — append a single event
      { "events": [...] }     — append a batch

    Frontend Live mode is responsible for computing `time_min` (minutes
    since the Live session start) — the server doesn't try to compute it
    because the "live start" notion is client-local (multiple members
    may connect at different real-world times).

    GET returns: {events: [...], live_started_at: <epoch|null>}
    """
    session, _token, _role = _session_auth(sid)
    session.setdefault("events", [])
    if request.method == "GET":
        return jsonify({
            "events": list(session.get("events", [])),
            "live_started_at": session.get("live_started_at"),
        })
    body = request.get_json(silent=True) or {}
    raw = body.get("events")
    if raw is None and body.get("event") is not None:
        raw = [body.get("event")]
    if not isinstance(raw, list):
        return jsonify({"error": "events must be a list (or pass event: <obj>)"}), 400
    now = time.time()
    added = 0
    with _lock:
        if session.get("live_started_at") is None and raw:
            session["live_started_at"] = now
        for ev in raw:
            if not isinstance(ev, dict):
                continue
            ev = dict(ev)
            ev.setdefault("recorded_at", now)
            session["events"].append(ev)
            added += 1
    return jsonify({"appended": added, "total": len(session["events"])})


@app.route("/api/sessions/<sid>/events", methods=["DELETE"])
def session_events_clear(sid):
    """Clear the live event log for this session — used after a mission
    scrub or before starting a new run on the same .miz."""
    session, _token, _role = _session_auth(sid, roles=MANAGER_ROLES)
    with _lock:
        session["events"] = []
        session["live_started_at"] = None
    return jsonify({"cleared": True})


@app.route("/api/sessions/<sid>/aar", methods=["POST"])
def session_aar(sid):
    """Generate an After-Action Review for the loaded mission.

    POST body (JSON):
      {format: "md"|"csv"|"xlsx", signups: {callsign: pilot},
       events: [{time_min, type, ...}], notes: str, duration_min: int}

    Everything is optional. With no events + no signups + no notes the AAR
    ships as a skeleton (participant table + empty engagement log + an
    "(add narrative)" notes placeholder) the runner fills in by hand.

    The route is POST-only on purpose: the events log can be sizeable for
    long missions, and we want the signups dict to be free-form rather
    than crammed into a GET querystring.
    """
    session, _token, _role = _session_auth(sid)

    body = request.get_json(silent=True) or {}
    fmt = (body.get("format") or "md").lower()
    if fmt not in ("xlsx", "csv", "md"):
        return jsonify({"error": "format must be xlsx, csv, or md"}), 400

    try:
        mission_dict = parse_mission_text(session.get("mission_text", session["original_mission_text"]))
        mission_data = extract_full_mission_data(
            mission_dict, session.get("theater", "Unknown"),
            warehouses_text=_warehouses_for(session))
    except Exception as e:
        return jsonify({"error": f"Failed to parse mission: {e}"}), 500

    # Mission-name resolution (same as signup sheet).
    overview = mission_data.get("overview") or {}
    sortie = overview.get("sortie") or ""
    try:
        from services.miz_editor import extract_dictionary_from_miz
        from services.brief_builder import parse_dictionary, resolve_dict_key
        dictionary_text = extract_dictionary_from_miz(session["miz_bytes"])
        dictionary = parse_dictionary(dictionary_text)
        resolved = str(resolve_dict_key(sortie, dictionary)).strip() if sortie else ""
        if resolved and not resolved.startswith("DictKey_"):
            mission_name = resolved
        else:
            mission_name = session.get("filename") or "Untitled Mission"
    except Exception:
        mission_name = session.get("filename") or "Untitled Mission"
    theater = session.get("theater", "Unknown")

    signups = body.get("signups") or {}
    # Fall back to the session's live-recorded events when the caller
    # doesn't supply any in the request — covers the common case where
    # the DM clicks "Generate AAR" after a Live session has been
    # populating events automatically.
    events = body.get("events")
    if not events:
        events = list(session.get("events") or [])
    notes = str(body.get("notes") or "")
    duration_min = body.get("duration_min")

    try:
        from services import aar
        kw = dict(mission_name=mission_name, theater=theater,
                  signups=signups, events=events, notes=notes, duration_min=duration_min)
        if fmt == "xlsx":
            try:
                data = aar.build_xlsx(mission_data, **kw)
            except ImportError:
                return jsonify({"error": "XLSX support not installed (openpyxl missing). Use format=csv instead."}), 503
            return send_file(
                io.BytesIO(data),
                mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                as_attachment=True,
                download_name=f"{_safe_filename(mission_name)}_aar.xlsx",
            )
        if fmt == "csv":
            data = aar.build_csv(mission_data, **kw)
            return send_file(
                io.BytesIO(data), mimetype="text/csv", as_attachment=True,
                download_name=f"{_safe_filename(mission_name)}_aar.csv",
            )
        data = aar.build_markdown(mission_data, **kw)
        return send_file(
            io.BytesIO(data), mimetype="text/markdown", as_attachment=True,
            download_name=f"{_safe_filename(mission_name)}_aar.md",
        )
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"AAR generation failed: {e}"}), 500


def _safe_filename(name: str) -> str:
    """Replace anything that's not a-z / 0-9 / dash / underscore with '_'."""
    import re as _re
    cleaned = _re.sub(r'[^A-Za-z0-9_-]+', '_', name or 'mission').strip('_')
    return cleaned or "mission"


@app.route("/api/roster/parse", methods=["POST"])
def roster_parse():
    """Parse a CSV/TSV/XLSX roster upload into {headers: [...], rows: [{header: value}]}.

    Frontend RosterTab routes XLSX files here (CSV paste stays client-side).
    XLSX needs openpyxl (declared in requirements.txt); if it's missing on a
    deploy, returns a clear 503 so the frontend can surface a useful message.
    """
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded"}), 400
    f = request.files["file"]
    name = (f.filename or "").lower()
    try:
        if name.endswith(".csv") or name.endswith(".tsv"):
            import csv, io as _io
            text = f.read().decode("utf-8", errors="replace")
            delim = "\t" if name.endswith(".tsv") else ","
            rows_raw = [r for r in csv.reader(_io.StringIO(text), delimiter=delim)
                        if any((c or "").strip() for c in r)]
            if not rows_raw:
                return jsonify({"headers": [], "rows": []})
            headers = [h.strip() for h in rows_raw[0]]
            rows = [{headers[i]: ((r[i] if i < len(r) else "") or "").strip()
                     for i in range(len(headers))} for r in rows_raw[1:]]
            return jsonify({"headers": headers, "rows": rows})
        if name.endswith(".xlsx") or name.endswith(".xlsm"):
            try:
                import openpyxl
            except ImportError:
                return jsonify({"error": "XLSX support not installed on this deploy "
                                         "(openpyxl missing). Use CSV instead."}), 503
            import io as _io
            wb = openpyxl.load_workbook(_io.BytesIO(f.read()), read_only=True, data_only=True)
            ws = wb.active
            rows_raw = []
            for row in ws.iter_rows(values_only=True):
                if any(c is not None and str(c).strip() for c in row):
                    rows_raw.append([("" if c is None else str(c)) for c in row])
            if not rows_raw:
                return jsonify({"headers": [], "rows": []})
            headers = [h.strip() for h in rows_raw[0]]
            rows = [{headers[i]: (r[i] if i < len(r) else "").strip()
                     for i in range(len(headers))} for r in rows_raw[1:]]
            return jsonify({"headers": headers, "rows": rows})
        return jsonify({"error": "Unsupported file type — use .csv or .xlsx"}), 400
    except Exception as e:
        return jsonify({"error": f"Parse failed: {e}"}), 400


# --------------------------------------------------------------------------
# Upload — returns full mission data including 856-equivalent extraction
# --------------------------------------------------------------------------

@app.route("/api/upload", methods=["POST"])
def upload():
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400

    f = request.files["file"]
    if not f.filename or not f.filename.lower().endswith(".miz"):
        return jsonify({"error": "File must be a .miz file"}), 400

    miz_bytes = f.read()

    try:
        check_zip_limits(miz_bytes)
        mission_text = extract_mission_from_miz(miz_bytes)
        mission_dict = parse_mission_text(mission_text)
    except Exception as e:
        return jsonify({"error": f"Failed to parse mission: {str(e)}"}), 400

    theater = mission_dict.get("theatre", "Unknown")

    try:
        # Planner map data (groups with waypoints, units, threats, airbases, drawings)
        # Pass options text so the response can carry missionOptionDefaults:
        # the options/difficulty value of each option the mission does NOT
        # force (display only; missionOptions is the forced set alone).
        try:
            options_text_for_parse = extract_options_from_miz(miz_bytes)
        except Exception:
            options_text_for_parse = None
        data = extract_full_mission_data(
            mission_dict, theater, options_text_for_parse,
            warehouses_text=extract_warehouses_from_miz(miz_bytes))

        # Resolve DictKey references in briefing fields. DCS missions
        # store sortie/description/blue/red task as references like
        # `DictKey_descriptionText_5` and the actual user-visible text
        # lives in `l10n/DEFAULT/dictionary`. Without this resolution
        # the BriefingTab and brief generator both showed raw keys
        # instead of the briefing the mission designer actually wrote.
        try:
            from services.brief_builder import parse_dictionary, resolve_dict_key
            from services.miz_editor import extract_dictionary_from_miz
            dict_text = extract_dictionary_from_miz(miz_bytes)
            lookup = parse_dictionary(dict_text)
            ov = data.get("overview") or {}
            for fld in ("sortie", "description", "descriptionBlueTask", "descriptionRedTask"):
                v = ov.get(fld)
                if isinstance(v, str) and v.startswith("DictKey_"):
                    ov[fld] = resolve_dict_key(v, lookup)
        except Exception as e:
            # Resolution failure is non-fatal — the brief shows raw keys
            # rather than blocking the whole upload. Log so we know.
            import logging
            logging.warning(f"Briefing dict resolution failed: {e}")
            lookup = {}

        # Parse the mission goals block so the GoalsTab can seed from
        # whatever the previous editor (DCS-ME or this planner) left
        # behind. v0.9.13 added the writer; v0.9.14 closes the round
        # trip on the read side. Failures are non-fatal — empty list
        # is the safe default.
        parsed_goals: list[dict] = []
        parsed_dmpis: list[dict] = []
        parsed_hidden_groups: list[int] = []
        try:
            from services.mission_goals_parser import parse_mission_goals
            from services.planner_dmpis_parser import parse_planner_dmpis
            from services.planner_hidden_groups_parser import parse_planner_hidden_groups
            from services.miz_editor import extract_mission_text_from_miz
            mission_text_for_parse = extract_mission_text_from_miz(miz_bytes)
            parsed_goals = parse_mission_goals(mission_text_for_parse, lookup)
            # DMPIs (v0.9.15) — planner-private key. DCS-ME-authored
            # missions don't have it, in which case we get an empty list.
            parsed_dmpis = parse_planner_dmpis(mission_text_for_parse)
            # Visibility filter (v0.9.26) — IDs of groups the mission
            # maker had marked hidden from flight leads. Same
            # planner-private-key pattern as plannerDmpis.
            parsed_hidden_groups = parse_planner_hidden_groups(mission_text_for_parse)
        except Exception as e:
            import logging
            logging.warning(f"Goals/DMPI/visibility parse failed: {e}")

        for group in data["groups"]:
            if group["waypoints"]:
                group["waypoints"] = recompute_route(group["waypoints"])

        # 856-equivalent extraction (client units, loadouts, datalink, liveries, etc.)
        client_units = find_client_units(mission_dict)
        laser_units = find_laser_capable_units(mission_dict)
        all_units_donor = get_all_units_for_donor_selection(mission_dict)
        all_groups_renamer = extract_all_groups(mission_dict)
        livery_data = extract_livery_data(mission_dict)
        statistics = extract_statistics(mission_dict)
        countries = extract_countries(mission_dict)
        suggestions = generate_datalink_suggestions(client_units)

        # Pylon options for all aircraft types found in client units
        aircraft_types = list(set(u["type"] for u in client_units))
        pylon_options = {}
        for at in aircraft_types:
            opts = get_pylon_options(at)
            if opts:
                pylon_options[at] = opts

        # DTC-capable flight groups (unique group names with client units)
        dtc_flights = list(set(u["groupName"] for u in client_units))

    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Failed to extract mission data: {str(e)}"}), 400

    # Build server-authoritative waypoint state from parsed groups
    group_waypoints = {}
    for group in data["groups"]:
        group_waypoints[group["groupName"]] = group["waypoints"]

    try:
        sid, host_token = _create_session(miz_bytes, mission_text, theater, f.filename, group_waypoints)
        _new_session = _get_session(sid)   # takes the store lock itself
        with _lock:
            _new_session["hidden_groups"] = [int(g) for g in parsed_hidden_groups]
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Failed to create session: {str(e)}"}), 500

    try:
        return jsonify({
            "sessionId": sid,
            "hostToken": host_token,
            "filename": f.filename,
            "theater": theater,
            # Kneeboard pages already in the mission, per folder, for the
            # "what each aircraft gets" list. (v1.19.177)
            "kneeboardPages": list_kneeboard_pages(miz_bytes),
            # Planner map data
            **data,
            # 856-equivalent data
            "clientUnits": client_units,
            "laserCapableUnits": laser_units,
            "allUnitsDonor": all_units_donor,
            "pylonOptions": pylon_options,
            "suggestions": suggestions,
            "allGroupsRenamer": all_groups_renamer,
            "liveryData": livery_data,
            "laserClsids": sorted(LASER_CLSIDS, key=str),
            "dtcFlights": dtc_flights,
            "statistics": statistics,
            "countries": countries,
            "taskLists": {
                "air": AIR_TASKS,
                "ground": GROUND_TASKS,
                "ship": SHIP_TASKS,
            },
            # Parsed `["goals"]` block (v0.9.14). Empty list when the
            # mission has no goals or the parse failed. Frontend seeds
            # useGoalsStore from this on session load so re-uploading
            # a planner-generated .miz brings the goals back.
            "missionGoals": parsed_goals,
            # Parsed planner-private `["plannerDmpis"]` block (v0.9.15).
            # Empty list for DCS-ME-authored missions (no key) and for
            # planner missions that haven't touched the DMPI tab yet.
            "plannerDmpis": parsed_dmpis,
            # Visibility filter — group IDs hidden from flight leads
            # (v0.9.26). Frontend seeds useVisibilityStore on session
            # load. Empty list for DCS-ME-authored / un-touched
            # missions.
            "plannerHiddenGroups": parsed_hidden_groups,
        })
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Failed to serialize response: {str(e)}"}), 500


# --------------------------------------------------------------------------
# Waypoint editing — server is the source of truth
# --------------------------------------------------------------------------

@app.route("/api/sessions/<sid>/edit", methods=["POST"])
def session_edit(sid):
    session, token, role = _session_auth(sid)

    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    group_name = body.get("groupName")
    action = body.get("action")  # move, add, delete, reorder, update
    wp_index = body.get("wpIndex")
    data = body.get("data", {})

    if not group_name or group_name not in session["group_waypoints"]:
        return jsonify({"error": f"Group '{group_name}' not found"}), 404

    # Reject edits if session is frozen
    if session.get("status") == "frozen":
        return jsonify({"error": "Session is frozen — editing disabled"}), 423

    # Flight leads may only edit their own group; host + co-editors edit all.
    if role not in MANAGER_ROLES and session["participants"][token]["group"] != group_name:
        return jsonify({"error": "Not authorized to edit this group"}), 403

    wps = session["group_waypoints"][group_name]

    try:
        if action == "move" and wp_index is not None:
            if 0 <= wp_index < len(wps):
                wps[wp_index] = {**wps[wp_index], **data}

        elif action == "add":
            new_wp = data.get("waypoint", data)
            wps.append(new_wp)

        elif action == "delete" and wp_index is not None:
            if 0 < wp_index < len(wps):  # can't delete WP0
                wps.pop(wp_index)
                # Renumber
                for i, wp in enumerate(wps):
                    wp["waypoint_number"] = i

        elif action == "reorder":
            from_idx = body.get("fromIndex")
            to_idx = body.get("toIndex")
            if from_idx is not None and to_idx is not None and from_idx > 0 and to_idx > 0:
                wp = wps.pop(from_idx)
                wps.insert(to_idx, wp)
                for i, w in enumerate(wps):
                    w["waypoint_number"] = i

        elif action == "update" and wp_index is not None:
            field = data.get("field")
            value = data.get("value")
            if field and 0 <= wp_index < len(wps):
                if field == "name": wps[wp_index]["waypoint_name"] = value
                elif field == "alt": wps[wp_index]["altitude_m"] = value
                elif field == "speed": wps[wp_index]["speed_ms"] = value
                elif field == "alt_type": wps[wp_index]["altitude_type"] = value
                elif field == "speed_ref": wps[wp_index]["speed_ref"] = value
                elif field == "speed_input": wps[wp_index]["speed_input"] = value

        elif action == "loiter" and wp_index is not None and 0 <= wp_index < len(wps):
            # CAP / hold: add or remove an Orbit task on this waypoint. The orbit
            # is injected into the waypoint's task dict; replace_group_waypoints
            # serializes it on download (real DCS structure, no raw-Lua splicing).
            if data.get("enabled"):
                dur_min = data.get("durationMin")
                set_waypoint_orbit(
                    wps[wp_index],
                    pattern=data.get("pattern", "Race-Track"),
                    altitude_m=data.get("altitudeM"),
                    speed_ms=data.get("speedMs"),
                    duration_sec=int(round(float(dur_min) * 60)) if dur_min else 0,
                )
            else:
                clear_waypoint_orbit(wps[wp_index])

        # Recompute route leg data
        wps = recompute_route(wps)
        session["group_waypoints"][group_name] = wps
        session["dirty_groups"].add(group_name)
        session["last_activity"] = time.time()

        # Broadcast route update to all connected clients
        _broadcast(session, "route_update", {"groupName": group_name, "waypoints": wps}, exclude_token=token)

        return jsonify({"ok": True, "groupName": group_name, "waypoints": wps})

    except Exception as e:
        return jsonify({"error": f"Edit failed: {str(e)}"}), 400


# --------------------------------------------------------------------------
# Unit edits — loadouts, datalink, laser, livery, etc. (server-authoritative)
# --------------------------------------------------------------------------

@app.route("/api/sessions/<sid>/unit-edit", methods=["POST"])
def session_unit_edit(sid):
    """Store a unit edit on the server. Applied at download time."""
    session, token, role = _session_auth(sid)

    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    edit = body.get("edit")
    if not edit:
        return jsonify({"error": "No edit data"}), 400

    # Flight leads may only edit units in their own group.
    if role not in MANAGER_ROLES:
        if edit.get("groupName") != session["participants"][token]["group"]:
            return jsonify({"error": "Not authorized to edit this group"}), 403

    with _lock:
        session["unit_edits"].append(edit)
        session["last_activity"] = time.time()

    # Broadcast to other clients so they see the change
    _broadcast(session, "unit_edit", edit, exclude_token=token)

    return jsonify({"ok": True, "editCount": len(session["unit_edits"])})


# --------------------------------------------------------------------------
# SSE broadcast — push events to all connected clients
# --------------------------------------------------------------------------

def _broadcast(session, event_type, data, exclude_token=None):
    """Push event to all SSE clients in a session."""
    event = {"type": event_type, "data": data}
    dead = []
    for client in list(session.get("sse_clients", [])):
        if exclude_token and client.get("token") == exclude_token:
            continue
        try:
            client["queue"].put_nowait(event)
        except Exception:
            dead.append(client)
    for d in dead:
        try:
            session["sse_clients"].remove(d)
        except ValueError:
            pass


# --------------------------------------------------------------------------
# Collaborative session management
# --------------------------------------------------------------------------

@app.route("/api/sessions/<sid>/invite", methods=["POST"])
def session_invite(sid):
    session, _token, _role = _session_auth(sid, roles=HOST_ROLES)

    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    group_name = body.get("groupName")
    role_hint = body.get("role")  # v1.19.63 — optional explicit role
    participant_name = body.get("participantName", "Flight Lead")

    # v1.19.63 — co-editor invites have no flight assignment. The host
    # explicitly signals this with role="co_editor" (or by sending an
    # empty groupName along with role hint). Treated as a peer of the
    # mission maker: can edit everything, isn't pinned to one flight.
    is_viewer = role_hint == "viewer"
    is_co_editor = not is_viewer and (role_hint == "co_editor" or (role_hint and not group_name))

    if not is_co_editor:
        if not group_name or group_name not in session["group_waypoints"]:
            return jsonify({"error": f"Group '{group_name}' not found"}), 404

    role = "viewer" if is_viewer else "co_editor" if is_co_editor else "flight_lead"
    group = None if is_co_editor else group_name

    # Random, unguessable token. Re-inviting the same group/role hands back
    # the existing link so links already sent keep working. Co-editors carry
    # group=None so join-time role resolution picks "co_editor".
    with _lock:
        invite_token = next(
            (t for t, p in session["participants"].items()
             if p.get("group") == group and p.get("role") == role),
            None,
        )
        if invite_token:
            session["participants"][invite_token]["name"] = participant_name
        else:
            invite_token = secrets.token_urlsafe(18)
            session["participants"][invite_token] = {
                "name": participant_name,
                "group": group,
                "role": role,
                "connected": False,
                "ready": False,
            }

    return jsonify({
        "inviteToken": invite_token,
        "joinUrl": f"/join/{sid}?token={invite_token}",
        "groupName": group_name,
        "role": role,
    })


# --------------------------------------------------------------------------
# Intel filtering. Flight leads only receive their own coalition's groups,
# minus the ones the mission maker hid in the Visibility tab — enforced here,
# not just in the map render, so nothing hidden reaches their browser.
# --------------------------------------------------------------------------

_GROUP_LISTS = ("groups", "units", "threats", "ewRadars", "laserCapableUnits",
                "clientUnits", "allUnitsDonor", "allGroupsRenamer")


def _filter_for_flight_lead(session, payload, assigned_group):
    hidden = {int(g) for g in session.get("hidden_groups") or []}
    groups = payload.get("groups") or []
    side = next((g.get("coalition") for g in groups
                 if g.get("groupName") == assigned_group), None) or "blue"
    allowed_ids = {g["groupId"] for g in groups
                   if g.get("coalition") == side and g.get("groupId") not in hidden}
    allowed_names = {g["groupName"] for g in groups if g.get("groupId") in allowed_ids}

    def keep(item):
        if not isinstance(item, dict):
            return True
        if "groupId" in item:
            return item["groupId"] in allowed_ids
        if "groupName" in item:
            return item["groupName"] in allowed_names
        return item.get("coalition") in (None, side)

    out = dict(payload)
    for key in _GROUP_LISTS:
        if isinstance(out.get(key), list):
            out[key] = [i for i in out[key] if keep(i)]
    for key in ("liveryData", "countries"):
        if isinstance(out.get(key), list):
            out[key] = [i for i in out[key] if i.get("coalition") == side]
    allowed_units = {u.get("unitId") for u in out.get("units") or []}
    out["suggestions"] = [s for s in out.get("suggestions") or [] if s.get("unitId") in allowed_units]
    out["dtcFlights"] = [n for n in out.get("dtcFlights") or [] if n in allowed_names]
    # In-game F10 shows a side its own layer + Common; Author is maker-private.
    shown_layers = {side.lower(), "common"}
    out["drawings"] = [d for d in out.get("drawings") or []
                       if str(d.get("layer") or "").lower() in shown_layers]
    out["triggerZones"] = []
    out["statistics"] = {}
    if isinstance(out.get("overview"), dict):
        ov = dict(out["overview"])
        for k in ("descriptionRedTask", "descriptionBlueTask", "descriptionNeutralsTask"):
            if k != f"description{side.capitalize()}Task":
                ov.pop(k, None)
        out["overview"] = ov
    return out


@app.route("/api/sessions/<sid>/visibility", methods=["POST"])
def session_visibility(sid):
    """Mission maker / co-editor sets which groups flight leads can't see."""
    session, token, _role = _session_auth(sid, roles=MANAGER_ROLES)
    body = request.get_json(silent=True) or {}
    ids = body.get("hiddenGroupIds")
    if not isinstance(ids, list):
        return jsonify({"error": "hiddenGroupIds must be a list"}), 400
    try:
        hidden = sorted({int(g) for g in ids})
    except (TypeError, ValueError):
        return jsonify({"error": "hiddenGroupIds must be integers"}), 400
    with _lock:
        changed = hidden != sorted(session.get("hidden_groups") or [])
        session["hidden_groups"] = hidden
        session["last_activity"] = time.time()
    if changed:
        _broadcast(session, "visibility_update", {}, exclude_token=token)
    return jsonify({"ok": True, "hiddenGroupIds": hidden})


@app.route("/api/sessions/<sid>/join", methods=["GET"])
def session_join(sid):
    session = _get_session(sid)
    if not session:
        return jsonify({"error": "Session not found"}), 404

    token = request.args.get("token")
    if not token:
        return jsonify({"error": "No token provided"}), 400

    # Check if it's the host
    is_host = _session_role(session, token) == "mission_maker"

    # Check if it's an invited participant
    participant = session["participants"].get(token)

    if not is_host and not participant:
        return jsonify({"error": "Invalid invite token"}), 403

    with _lock:
        if participant:
            participant["connected"] = True
        session["last_activity"] = time.time()

    # Build response — filtered by role. v1.19.63: respect the
    # participant's stored role (mission_maker / co_editor /
    # flight_lead). Co-editors are peers of the mission maker for edit
    # purposes — same payload, no group assignment.
    assigned_group = participant["group"] if participant else None
    if participant:
        role = participant.get("role") or "flight_lead"
    else:
        role = "mission_maker"

    # Return mission data + role info (same shape as upload response)
    theater = session["theater"]
    try:
        mission_dict = parse_mission_text(session["original_mission_text"])
        data = extract_full_mission_data(
            mission_dict, theater, warehouses_text=_warehouses_for(session))

        # Apply current server waypoint state to groups
        for group in data["groups"]:
            if group["groupName"] in session["group_waypoints"]:
                group["waypoints"] = session["group_waypoints"][group["groupName"]]
                group["waypoints"] = recompute_route(group["waypoints"])

        # 856-equivalent extraction (same as upload)
        client_units = find_client_units(mission_dict)
        all_units_donor = get_all_units_for_donor_selection(mission_dict)
        all_groups_renamer = extract_all_groups(mission_dict)
        livery_data = extract_livery_data(mission_dict)
        statistics = extract_statistics(mission_dict)
        countries = extract_countries(mission_dict)
        suggestions = generate_datalink_suggestions(client_units)

        aircraft_types = list(set(u["type"] for u in client_units))
        pylon_options = {}
        for at in aircraft_types:
            opts = get_pylon_options(at)
            if opts:
                pylon_options[at] = opts

        dtc_flights = list(set(u["groupName"] for u in client_units))

        payload = {
            "sessionId": sid,
            "token": token,
            "role": role,
            "assignedGroup": assigned_group,
            "filename": session["filename"],
            "theater": theater,
            "participants": _public_participants(session),
            "kneeboardPages": list_kneeboard_pages(session["miz_bytes"]),
            **data,
            "clientUnits": client_units,
            "allUnitsDonor": all_units_donor,
            "pylonOptions": pylon_options,
            "suggestions": suggestions,
            "allGroupsRenamer": all_groups_renamer,
            "liveryData": livery_data,
            "laserClsids": sorted(LASER_CLSIDS, key=str),
            "dtcFlights": dtc_flights,
            "statistics": statistics,
            "countries": countries,
            "taskLists": {
                "air": AIR_TASKS,
                "ground": GROUND_TASKS,
                "ship": SHIP_TASKS,
            },
        }
        if role in MANAGER_ROLES:
            payload["plannerHiddenGroups"] = list(session.get("hidden_groups") or [])
        else:
            payload = _filter_for_flight_lead(session, payload, assigned_group)
        return jsonify(payload)
    except Exception as e:
        app.logger.exception("join failed for %s", sid)
        return jsonify({"error": "Failed to load session"}), 500


@app.route("/api/sessions/<sid>/original", methods=["GET"])
def session_original(sid):
    """The original uploaded .miz, exactly as received.

    The mission library keeps the ORIGINAL bytes client-side so a mission can
    be reopened later; a session resumed after a refresh has no blob in the
    browser any more, which silently exempted resumed sessions from the
    library. This hands the bytes back. Same token gate as /join — host or
    invited participant."""
    session = _get_session(sid)
    if not session:
        return jsonify({"error": "Session not found"}), 404
    token = request.args.get("token")
    if not token or (token != session.get("host_token")
                     and token not in session.get("participants", {})):
        return jsonify({"error": "Invalid token"}), 403
    from flask import Response
    fname = (session.get("filename") or "mission.miz").replace('"', '')
    return Response(
        session["miz_bytes"],
        mimetype="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.route("/api/sessions/<sid>/state", methods=["GET"])
def session_state(sid):
    """Get current session state — for reconnection."""
    session, _token, _role = _session_auth(sid)

    # Return just the current waypoint state for all groups
    return jsonify({
        "group_waypoints": session["group_waypoints"],
        "participants": _public_participants(session),
        "status": session["status"],
    })


HEARTBEAT_INTERVAL = 30  # seconds — Cloudflare kills idle connections at 100s


@app.route("/api/sessions/<sid>/stream")
def session_stream(sid):
    """SSE event stream with heartbeat keepalives for Cloudflare compatibility."""
    session, token, _role = _session_auth(sid)
    q = Queue()
    client = {"queue": q, "token": token}
    session["sse_clients"].append(client)

    def generate():
        # Send immediately so Cloudflare/Traefik see a response right away
        yield ": connected\n\n"
        try:
            while True:
                try:
                    event = q.get(timeout=HEARTBEAT_INTERVAL)
                    yield f"event: {event['type']}\ndata: {json.dumps(event['data'])}\n\n"
                except Exception:
                    # Timeout — send heartbeat to keep Cloudflare alive
                    yield ": heartbeat\n\n"
        except GeneratorExit:
            pass
        finally:
            try:
                session["sse_clients"].remove(client)
            except (ValueError, KeyError):
                pass

    return Response(
        generate(),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


# --------------------------------------------------------------------------
# Ready check + session lifecycle
# --------------------------------------------------------------------------

@app.route("/api/sessions/<sid>/ready-check", methods=["POST"])
def session_ready_check(sid):
    """Mission maker requests all flight leads to confirm their routes are final."""
    session, _token, _role = _session_auth(sid, roles=HOST_ROLES)

    with _lock:
        session["status"] = "ready_check"
        for p in session["participants"].values():
            p["ready"] = False

    _broadcast(session, "ready_check", {"requestedBy": "host"})
    return jsonify({"ok": True, "status": "ready_check"})


@app.route("/api/sessions/<sid>/ready", methods=["POST"])
def session_ready(sid):
    """Flight lead confirms their route is final."""
    session, token, _role = _session_auth(sid)
    participant = session["participants"].get(token)
    if not participant:
        return jsonify({"error": "Not a participant"}), 403

    with _lock:
        participant["ready"] = True

    _broadcast(session, "ready_response", {
        "name": participant["name"],
        "group": participant["group"],
        "ready": True,
    })

    # Check if all participants are ready
    # Read-only kneeboard viewers can't mark ready, so they don't count.
    all_ready = all(p["ready"] for p in session["participants"].values()
                    if p["connected"] and p.get("role") != "viewer")
    if all_ready:
        _broadcast(session, "all_ready", {})

    return jsonify({"ok": True, "allReady": all_ready})


@app.route("/api/sessions/<sid>/freeze", methods=["POST"])
def session_freeze(sid):
    """Mission maker freezes the session — no more edits allowed."""
    session, _token, _role = _session_auth(sid, roles=HOST_ROLES)

    with _lock:
        session["status"] = "frozen"

    _broadcast(session, "session_frozen", {})
    return jsonify({"ok": True, "status": "frozen"})


@app.route("/api/sessions/<sid>/unfreeze", methods=["POST"])
def session_unfreeze(sid):
    """Mission maker unfreezes the session."""
    session, _token, _role = _session_auth(sid, roles=HOST_ROLES)

    with _lock:
        session["status"] = "planning"

    _broadcast(session, "session_unfrozen", {})
    return jsonify({"ok": True, "status": "planning"})


# --------------------------------------------------------------------------
# Download — apply waypoint + unit edits, repack .miz
# --------------------------------------------------------------------------

@app.route("/api/download", methods=["POST"])
def download():
    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    sid = body.get("sessionId")
    unit_edits = body.get("unitEdits", [])
    kneeboard_data = body.get("kneeboards", [])

    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    try:
        # Start with trigger-updated text if available, otherwise original
        mission_text = session.get("mission_text", session["original_mission_text"])

        # 1. Replace waypoints only for groups that were actually edited
        dirty = session.get("dirty_groups", set())
        for group_name in dirty:
            waypoints = session["group_waypoints"].get(group_name)
            if not waypoints:
                continue
            mission_text = replace_group_waypoints(mission_text, group_name, waypoints)

        # 2. Apply unit-level surgical edits (856's edit engine)
        if unit_edits:
            import os as _os
            _dbg = _os.path.join(_os.path.dirname(__file__), "download_debug.log")
            _wdbg = _os.path.join(_os.path.dirname(__file__), "weather_debug.log")
            try:
                with open(_wdbg, "w", encoding="utf-8") as _f:
                    _f.write("")
                with open(_dbg, "w", encoding="utf-8") as _f:
                    _f.write(f"edits: {len(unit_edits)}\n")
                    for e in unit_edits:
                        val = e.get('value')
                        if e.get('field') == 'weather':
                            _f.write(f"  WEATHER: {val}\n")
                        else:
                            _f.write(f"  field={e.get('field')} unitId={e.get('unitId')} value={str(val)[:200]}\n")
            except Exception:
                pass
            original_len = len(mission_text)
            mission_text, edit_results = apply_unit_edits(mission_text, unit_edits)
            try:
                with open(_dbg, "a", encoding="utf-8") as _f:
                    _f.write(f"text changed: {original_len} -> {len(mission_text)} ({len(mission_text)-original_len:+d})\n")
                    for r in edit_results:
                        _f.write(f"  {r.get('status', '?').upper()}: {r}\n")
            except Exception:
                pass
        else:
            edit_results = []

        # Decode kneeboard base64 data to raw bytes
        kneeboards = None
        if kneeboard_data:
            import base64
            kneeboards = []
            for kb in kneeboard_data:
                kneeboards.append({
                    "aircraft_type": kb["aircraft_type"],
                    "filename": kb["filename"],
                    "data": base64.b64decode(kb["data"]),
                })

        # 3. Briefing text lives in l10n/DEFAULT/dictionary (DCS localization
        # mechanism). The DictKey references we need to resolve only exist in
        # the ORIGINAL mission text — apply_unit_edits' briefing handler has
        # already rewritten them in the working copy. Use original text for
        # DictKey lookup so the dictionary update finds the right entries.
        new_dictionary_text = None
        if any(e.get("field") == "briefing" for e in unit_edits):
            current_dict = extract_dictionary_from_miz(session["miz_bytes"])
            if current_dict is not None:
                new_dictionary_text = apply_briefing_edits_to_dictionary(
                    session["original_mission_text"], current_dict, unit_edits,
                )

        # 4. forcedOptions is mirrored in the top-level `options` file's
        # ["difficulty"] block — that's what DCS ME displays. Keep the two
        # in sync so the user's option toggles are visible in the ME.
        # Only the keys the edit CHANGES are mirrored, measured against the
        # mission as it was before this download: a client that sends the
        # options back untouched must leave the options file alone too.
        new_options_text = None
        forced_options_edits = [e for e in unit_edits if e.get("field") == "forcedOptions"]
        if forced_options_edits:
            try:
                # Each edit is a complete set, so the last one decides.
                changed, _removed = forced_options_changes(
                    session.get("mission_text", session["original_mission_text"]),
                    forced_options_edits[-1].get("value") or {},
                )
            except Exception:
                changed = {}  # the edit itself is reported via X-Edit-Results
            current_options = extract_options_from_miz(session["miz_bytes"]) if changed else None
            if current_options is not None:
                new_options_text = apply_forced_options_to_options_file(current_options, changed)

        miz_bytes = repack_miz(
            session["miz_bytes"], mission_text,
            kneeboards=kneeboards,
            new_dictionary_text=new_dictionary_text,
            new_options_text=new_options_text,
        )

        resp = send_file(
            io.BytesIO(miz_bytes),
            mimetype="application/zip",
            as_attachment=True,
            download_name=session["filename"],
        )

        # Homepage "missions edited" counter: a successful repack/download is
        # one completed edit. Best-effort — never lets a stats hiccup break the
        # download (bump_missions_edited swallows its own errors).
        bump_missions_edited()

        # Surface edit results to the client so they can see when an edit
        # they queued was silently dropped. Base64-encoded JSON in a custom
        # header to avoid messing with the binary body. If results somehow
        # exceed the header size limit (~8KB typical), truncate gracefully.
        try:
            import base64, json
            payload = json.dumps({"results": edit_results}, separators=(",", ":"))
            encoded = base64.b64encode(payload.encode("utf-8")).decode("ascii")
            if len(encoded) <= 7000:
                resp.headers["X-Edit-Results"] = encoded
            else:
                summary = {
                    "results": [
                        {"field": r.get("field"), "status": r.get("status")}
                        for r in edit_results
                    ],
                    "truncated": True,
                }
                resp.headers["X-Edit-Results"] = base64.b64encode(
                    json.dumps(summary, separators=(",", ":")).encode("utf-8"),
                ).decode("ascii")
            # Tell the browser to actually expose this custom header to JS
            resp.headers["Access-Control-Expose-Headers"] = "X-Edit-Results"
        except Exception:
            pass

        return resp
    except Exception as e:
        return jsonify({"error": f"Download failed: {str(e)}"}), 400


# --------------------------------------------------------------------------
# Export
# --------------------------------------------------------------------------

@app.route("/api/export/json", methods=["POST"])
def export_json():
    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    sid = body.get("sessionId")
    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    try:
        mission_dict = parse_mission_text(session["original_mission_text"])
        data = extract_full_mission_data(
            mission_dict, session["theater"],
            warehouses_text=_warehouses_for(session))

        # Apply server-authoritative waypoint state
        for group in data["groups"]:
            server_wps = session["group_waypoints"].get(group["groupName"])
            if server_wps:
                group["waypoints"] = server_wps
            if group["waypoints"]:
                group["waypoints"] = recompute_route(group["waypoints"])

        return jsonify({
            "theater": session["theater"],
            "filename": session["filename"],
            "groups": data["groups"],
        })
    except Exception as e:
        return jsonify({"error": f"Export failed: {str(e)}"}), 400


def _read_miz_dictionary(miz_bytes: bytes) -> dict:
    """Pull l10n/DEFAULT/dictionary out of a .miz.

    DCS keeps user-facing strings (sortie name, briefing, task text) here
    and stores only DictKey references in the mission file. Without this
    the community export would publish raw keys like "DictKey_sortie_5"
    as the package name.
    """
    import io
    import zipfile

    try:
        with zipfile.ZipFile(io.BytesIO(miz_bytes)) as z:
            raw = z.read("l10n/DEFAULT/dictionary").decode("utf-8", errors="replace")
    except (KeyError, zipfile.BadZipFile, TypeError):
        return {}
    try:
        from slpp import SLPP
        body = raw.split("=", 1)[1] if "=" in raw else raw
        parsed = SLPP().decode(body.strip())
    except Exception:
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {k: v for k, v in parsed.items() if isinstance(v, str)}


@app.route("/api/export/community", methods=["POST"])
def export_community():
    """Export the session as MCT Community Standard v2.0.0 document(s).

    This is the interop export - the format other milsim tools (MCT /
    mctoolbox.uk and anything else adopting the standard) can import.
    The existing /api/export/json stays as-is; it emits our raw DCS-group
    shape and nothing consumes it externally.

    Body:
        sessionId   required
        coalition   "blue" | "red" | "all"  (default "all")
        format      "op-task-air" | "flightplan"  (default "op-task-air")
        validate    bool, default true - validate before returning

    A document carries exactly one coalition, so "all" returns one
    document per side that actually has flights.
    """
    body = request.get_json() or {}
    sid = body.get("sessionId")
    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    want_side = str(body.get("coalition") or "all").lower()
    fmt = str(body.get("format") or "op-task-air").lower()
    do_validate = body.get("validate", True)

    try:
        mission_dict = parse_mission_text(session["original_mission_text"])
        data = extract_full_mission_data(
            mission_dict, session["theater"],
            warehouses_text=_warehouses_for(session))

        # Same server-authoritative waypoint state the JSON export applies,
        # so both exports describe the same routes.
        for group in data["groups"]:
            server_wps = session["group_waypoints"].get(group["groupName"])
            if server_wps:
                group["waypoints"] = server_wps
            if group["waypoints"]:
                group["waypoints"] = recompute_route(group["waypoints"])

        dictionary = _read_miz_dictionary(session.get("miz_bytes"))

        sides = mct_dcsopt.coalitions_present(data)
        if want_side != "all":
            sides = [s for s in sides if s == want_side]
        if not sides:
            return jsonify({
                "error": f"No flights found for coalition '{want_side}'",
                "available": mct_dcsopt.coalitions_present(data),
            }), 400

        emit = (mct_dcsopt.to_flight_plan if fmt == "flightplan"
                else mct_dcsopt.to_op_task_air)

        documents, problems = [], []
        for side in sides:
            doc = emit(
                data,
                theater=session["theater"],
                coalition=side,
                dictionary=dictionary,
                filename=session.get("filename"),
                tool_source="DCS:OPT",
            )
            if do_validate:
                result = mct_validate.validate(doc)
                if not result.is_valid:
                    problems.append({
                        "coalition": side,
                        "errors": [{"path": e.path, "message": e.message}
                                   for e in result.errors[:25]],
                    })
            documents.append(doc)

        payload = {
            "schema_version": mct_validate.load_schema(
                documents[0]["schema"])["$id"].split("/")[-2],
            "documents": documents,
            "valid": not problems,
        }
        if problems:
            payload["validation"] = problems
        return jsonify(payload)
    except Exception as e:
        return jsonify({"error": f"Community export failed: {str(e)}"}), 400


# --------------------------------------------------------------------------
# Weapon / Launcher settings
# --------------------------------------------------------------------------

@app.route("/api/launcher-settings/<path:clsid>", methods=["GET"])
def launcher_settings(clsid):
    settings = get_launcher_settings(clsid)
    if settings is None:
        return jsonify({"error": "CLSID not found"}), 404
    return jsonify(settings)


# --------------------------------------------------------------------------
# Weather presets
# --------------------------------------------------------------------------

@app.route("/api/sop/extract-archive", methods=["POST"])
def extract_archive():
    """Extract a squadron kneeboard mod archive (.ozp / .zip) and return each
    image file as base64. Handles standard deflate AND method 93 (Zstandard)
    used by CSG-3 and other DCS mod packs.
    """
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    archive_bytes = f.read()
    if not archive_bytes:
        return jsonify({"error": "Empty file"}), 400

    try:
        from services.archive_reader import read_archive
        entries = read_archive(archive_bytes)
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Archive extraction failed: {str(e)}"}), 400

    IMAGE_EXT = (".png", ".jpg", ".jpeg", ".gif", ".webp")
    import base64, os
    results = []
    for name, body in entries:
        lower = name.lower()
        if not lower.endswith(IMAGE_EXT):
            continue
        mime = (
            "image/png" if lower.endswith(".png") else
            "image/jpeg" if lower.endswith((".jpg", ".jpeg")) else
            "image/gif" if lower.endswith(".gif") else
            "image/webp" if lower.endswith(".webp") else
            "application/octet-stream"
        )
        results.append({
            "path": name,
            "filename": os.path.basename(name),
            "mimeType": mime,
            "dataBase64": base64.b64encode(body).decode("ascii"),
        })

    return jsonify({
        "filename": f.filename,
        "imageCount": len(results),
        "images": results,
    })


@app.route("/api/weather/presets", methods=["GET"])
def weather_presets():
    return jsonify(WEATHER_PRESETS)


# --------------------------------------------------------------------------
# Liveries (from baked livery_db.json)
# --------------------------------------------------------------------------

from reference.loader import get_liveries
_LIVERY_DB = get_liveries()


@app.route("/api/liveries", methods=["GET"])
def liveries_list():
    """List all aircraft types with available liveries."""
    return jsonify({t: len(livs) for t, livs in _LIVERY_DB.items()})


@app.route("/api/liveries/<path:unit_type>", methods=["GET"])
def liveries_for_type(unit_type):
    """List available liveries for a specific aircraft type."""
    livs = _LIVERY_DB.get(unit_type, [])
    return jsonify(livs)


# --------------------------------------------------------------------------
# DTC endpoints
# --------------------------------------------------------------------------

@app.route("/api/dtc/generate", methods=["POST"])
def dtc_generate():
    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    sid = body.get("sessionId")
    group_name = body.get("groupName")
    dtc_name = body.get("dtcName", group_name)
    edits = body.get("edits")

    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    try:
        mission_dict = parse_mission_text(session["original_mission_text"])
        flight_data = extract_flight_for_dtc(mission_dict, group_name)
        if not flight_data:
            return jsonify({"error": f"Flight '{group_name}' not found"}), 404

        # Overlay server-authoritative waypoints if the group was edited
        server_wps = session["group_waypoints"].get(group_name)
        if server_wps and group_name in session.get("dirty_groups", set()):
            flight_data["waypoints"] = server_wps

        flight_data["theatre"] = session["theater"]
        # Attach mission threats so the SA page auto-fills MEZ markers (enemy side).
        try:
            flight_data["threats"] = extract_full_mission_data(mission_dict, session["theater"]).get("threats", [])
        except Exception:
            flight_data["threats"] = []
        dtc = build_dtc_from_flight(flight_data, dtc_name)

        if edits:
            dtc = build_dtc_from_edits(dtc, edits)

        dtc_bytes = serialize_dtc(dtc)
        filename = f"{dtc_name or group_name}.dtc"

        return send_file(
            io.BytesIO(dtc_bytes),
            mimetype="application/json",
            as_attachment=True,
            download_name=filename,
        )
    except Exception as e:
        return jsonify({"error": f"DTC generation failed: {str(e)}"}), 400


@app.route("/api/dtc/batch", methods=["POST"])
def dtc_batch():
    """Build a .dtc for EVERY player flight and return them zipped together.

    Request: {"sessionId": "...", "flights": ["Uzi", ...] (optional),
              "autoTacan": true}
    Auto-assigns a deconflicted A/A (Y-band) TACAN channel per flight so
    flights can yardstick off one another — skipping any channel a tanker or
    carrier already uses. One click instead of exporting each jet by hand.
    (v1.19.155)
    """
    body = request.get_json(silent=True) or {}
    sid = body.get("sessionId")
    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    auto_tacan = body.get("autoTacan", True)
    try:
        mission_dict = parse_mission_text(session["original_mission_text"])
        full = extract_full_mission_data(mission_dict, session["theater"])
        threats = full.get("threats", []) or []
        groups = full.get("groups", []) or []

        # Flight list: client-supplied (its dtcFlights) or derived from the
        # session's client units.
        flights = body.get("flights")
        if not flights:
            cu = find_client_units(mission_dict) or []
            flights = sorted({u.get("groupName") for u in cu if u.get("groupName")})
        flights = [f for f in (flights or []) if f]

        # Channels already used by tankers / carriers / anyone — don't collide.
        used = set()
        for g in groups:
            tc = g.get("tacan") or {}
            ch = tc.get("channel")
            try:
                used.add(int(ch))
            except (TypeError, ValueError):
                pass

        chan = 37  # A/A yardstick base (Y band)
        files = []
        for gname in flights:
            fd = extract_flight_for_dtc(mission_dict, gname)
            if not fd:
                continue
            server_wps = session["group_waypoints"].get(gname)
            if server_wps and gname in session.get("dirty_groups", set()):
                fd["waypoints"] = server_wps
            fd["theatre"] = session["theater"]
            fd["threats"] = threats
            dtc = build_dtc_from_flight(fd, gname)
            if auto_tacan:
                while chan in used:
                    chan += 1
                used.add(chan)
                try:
                    dtc["data"]["WYPT"]["NAV_SETTINGS"]["TACAN"] = {
                        "Channel": chan, "ChannelMode": 2, "Mode": 2, "OnOff": True}
                except (KeyError, TypeError):
                    pass
                chan += 1
            safe = str(gname).replace("/", "_").replace("\\", "_")
            files.append((f"{safe}.dtc", serialize_dtc(dtc)))

        if not files:
            return jsonify({"error": "No player flights found to build DTCs for"}), 404

        import zipfile as _zipfile
        buf = io.BytesIO()
        with _zipfile.ZipFile(buf, "w", _zipfile.ZIP_DEFLATED) as z:
            for name, data in files:
                z.writestr(name, data)
        buf.seek(0)
        return send_file(buf, mimetype="application/zip", as_attachment=True,
                         download_name="DTC_all_flights.zip")
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Batch DTC generation failed: {e}"}), 400


@app.route("/api/dtc/preview", methods=["POST"])
def dtc_preview():
    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    sid = body.get("sessionId")
    group_name = body.get("groupName")

    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    try:
        mission_dict = parse_mission_text(session["original_mission_text"])
        flight_data = extract_flight_for_dtc(mission_dict, group_name)
        if not flight_data:
            return jsonify({"error": f"Flight '{group_name}' not found"}), 404

        # Overlay server-authoritative waypoints if the group was edited
        server_wps = session["group_waypoints"].get(group_name)
        if server_wps and group_name in session.get("dirty_groups", set()):
            flight_data["waypoints"] = server_wps

        flight_data["theatre"] = session["theater"]
        # Attach mission threats so the SA page auto-fills MEZ markers (enemy side).
        try:
            flight_data["threats"] = extract_full_mission_data(mission_dict, session["theater"]).get("threats", [])
        except Exception:
            flight_data["threats"] = []
        dtc = build_dtc_from_flight(flight_data, group_name)

        return jsonify({
            "groupName": group_name,
            "aircraftType": flight_data.get("aircraft_type", ""),
            "theatre": session["theater"],
            "dtc": dtc,
        })
    except Exception as e:
        return jsonify({"error": f"DTC preview failed: {str(e)}"}), 400


@app.route("/api/dtc/blank", methods=["GET"])
def dtc_blank():
    import copy
    return jsonify(copy.deepcopy(FA18_DEFAULTS))


# --------------------------------------------------------------------------
# Static data endpoints
# --------------------------------------------------------------------------

@app.route("/api/sam-ranges", methods=["GET"])
def sam_ranges():
    return jsonify(SAM_THREAT_RANGES)


@app.route("/api/projections", methods=["GET"])
def projections():
    return jsonify(THEATERS)


@app.route("/api/terrain/<theater>/roads", methods=["GET"])
def terrain_roads(theater):
    """Road/rail network extracted from the DCS terrain files.

    Static per-theater data generated offline by tools/extract_terrain.py
    and committed under data/terrain/. Stored gzipped and served as-is with
    Content-Encoding so the browser inflates it natively.
    """
    if not theater.replace("_", "").isalnum():
        return jsonify({"error": "bad theater"}), 400
    path = os.path.join(
        os.path.dirname(__file__), "data", "terrain", f"{theater}.roads.json.gz")
    if not os.path.exists(path):
        return jsonify({"error": f"no road data for {theater}"}), 404
    resp = send_file(path, mimetype="application/json")
    resp.headers["Content-Encoding"] = "gzip"
    # The data only changes when a DCS terrain update ships and the
    # extractor re-runs — a day of browser cache is safe.
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@app.route("/api/elevation/<float:lat>/<float:lon>", methods=["GET"])
def elevation(lat, lon):
    """Elevation in metres at one point.

    Was SRTM-only, which covers 60S-60N — so every Kola query (69N) returned
    null. Now falls through to the global tile set. See services/elevation.py.
    """
    try:
        from services.elevation import get_elevation as _get_elev
        return jsonify({"elevation": _get_elev(lat, lon, _srtm_data)})
    except Exception:  # noqa: BLE001
        return jsonify({"elevation": None})


@app.route("/api/elevation/batch", methods=["POST"])
def elevation_batch():
    """Elevations for many points at once.

    Body: {"points": [[lat, lon], ...]}
    Returns: {"elevations": [metres | null, ...]} — same order and length.

    A route terrain profile wants a few hundred samples along a line. One
    request that groups them by source tile is the difference between a
    handful of tile fetches and one per point.
    """
    body = request.get_json(silent=True) or {}
    points = body.get("points")
    if not isinstance(points, list):
        return jsonify({"error": "points must be a list of [lat, lon]"}), 400
    if len(points) > MAX_ELEVATION_POINTS:
        return jsonify({
            "error": f"too many points (max {MAX_ELEVATION_POINTS})",
        }), 400
    try:
        from services.elevation import get_elevations
        return jsonify({"elevations": get_elevations(points, _srtm_data)})
    except Exception as e:  # noqa: BLE001
        logger.warning("elevation batch failed: %s", e)
        return jsonify({"elevations": [None] * len(points)})


@app.route("/api/sessions/<sid>/debug", methods=["GET"])
def debug_mission(sid):
    """Run debug analysis on the loaded mission."""
    session, _token, _role = _session_auth(sid)

    try:
        from services.mission_debugger import run_debug_analysis

        mission_text = session["original_mission_text"]
        mission_dict = parse_mission_text(mission_text)
        theater = session.get("theater", "Unknown")

        data = extract_full_mission_data(
            mission_dict, theater, warehouses_text=_warehouses_for(session))
        client_units = find_client_units(mission_dict)
        overview = data.get("overview", {})

        issues = run_debug_analysis(data["groups"], client_units, overview, mission_dict)
        return jsonify({"issues": issues})
    except Exception as e:
        import traceback
        tb = traceback.format_exc()
        print(f"DEBUG ANALYSIS ERROR:\n{tb}")
        return jsonify({"error": f"Debug analysis failed: {str(e)}"}), 500


@app.route("/api/close", methods=["POST"])
def close_session():
    body = request.get_json()
    sid = body.get("sessionId") if body else None
    session, _token, _role = _session_auth(sid, roles=HOST_ROLES)
    for c in list(session.get("sse_clients", [])):
        try:
            c["queue"].put_nowait({"type": "session_ended", "data": {}})
        except Exception:
            pass
    _store.delete(sid)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------
# Planner Drawings (user-created overlays)
# --------------------------------------------------------------------------

@app.route("/api/sessions/<sid>/drawings", methods=["GET"])
def get_planner_drawings(sid):
    session, _token, _role = _session_auth(sid)
    return jsonify({"drawings": session.get("planner_drawings", [])})


@app.route("/api/sessions/<sid>/drawings", methods=["POST"])
def save_planner_drawings(sid):
    session, _token, _role = _session_auth(sid, roles=MANAGER_ROLES)
    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400
    with _lock:
        session["planner_drawings"] = body.get("drawings", [])
    _broadcast(session, "drawings_update", {"drawings": session["planner_drawings"]})
    return jsonify({"ok": True})


# --------------------------------------------------------------------------
# Triggers & Audio
# --------------------------------------------------------------------------

@app.route("/api/triggers", methods=["GET"])
def get_triggers():
    """Get parsed triggers from the loaded mission."""
    sid = request.args.get("sessionId")
    session, _token, _role = _session_auth(sid)

    try:
        mission_dict = parse_mission_text(session.get("mission_text", session["original_mission_text"]))
        trigger_data = extract_triggers(mission_dict)
        audio_files = list_audio_files(session["miz_bytes"])
        # Scripts already bundled in the .miz (basename, lowercased). The
        # framework-trigger add uses this to avoid re-loading a script the
        # mission already loads — e.g. a MOOSE-heavy carrier mission that
        # already ships Moose_.lua. A second MOOSE load resets MOOSE mid-
        # mission and wipes MENU_COALITION F10 menus (Fett's carrier bug).
        loaded_scripts = []
        try:
            import io as _io
            import zipfile as _zf
            with _zf.ZipFile(_io.BytesIO(session["miz_bytes"])) as _z:
                loaded_scripts = sorted({
                    n.split("/")[-1].lower() for n in _z.namelist()
                    if n.lower().endswith(".lua")
                })
        except Exception:
            pass
        return jsonify({**trigger_data, "audioFiles": audio_files, "loadedScripts": loaded_scripts})
    except Exception as e:
        app.logger.exception("trigger route failed")
        return jsonify({"error": str(e)}), 500


@app.route("/api/triggers", methods=["POST"])
def save_triggers():
    """Update triggers in the mission (immediate apply to session)."""
    body = request.get_json()
    if not body:
        return jsonify({"error": "No JSON body"}), 400

    sid = body.get("sessionId")
    session, _token, _role = _session_auth(sid, roles=MANAGER_ROLES)

    trigger_data = body.get("triggers")
    if not trigger_data:
        return jsonify({"error": "No trigger data"}), 400

    # The incoming list is the FULL desired rule list (order = trigger
    # order; a rule missing from it is deleted). trigger_rules rebuilds
    # trigrules + the compiled trig tables to match, reusing unchanged
    # rules verbatim and refusing anything that could break the mission.
    from services.trigger_rules import save_rules, TriggerSaveError
    rules = trigger_data.get("rules")
    if not isinstance(rules, list):
        return jsonify({"error": "No trigger rules"}), 400
    try:
        current_text = session.get("mission_text", session["original_mission_text"])
        md = parse_mission_text(current_text)
        id_map: dict = {}
        new_text, warnings = save_rules(
            current_text, md, rules,
            allow_mass_delete=bool(body.get("allowMassDelete")),
            id_map_out=id_map,
        )
        fresh = extract_triggers(parse_mission_text(new_text))
        with _lock:
            session["mission_text"] = new_text
        return jsonify({
            "ok": True,
            "rules": fresh.get("rules", []),
            "flags": fresh.get("flags", []),
            "warnings": warnings,
            "idMap": {str(k): v for k, v in id_map.items()},
        })
    except TriggerSaveError as e:
        return jsonify({"error": str(e)}), 422
    except Exception:
        app.logger.exception("trigger save failed")
        return jsonify({"error": "Trigger save failed"}), 500



@app.route("/api/audio/list", methods=["GET"])
def audio_list():
    """List audio files in the .miz archive."""
    sid = request.args.get("sessionId")
    session, _token, _role = _session_auth(sid)

    audio_files = list_audio_files(session["miz_bytes"])
    return jsonify({"audioFiles": audio_files})


@app.route("/api/audio/upload", methods=["POST"])
def audio_upload():
    """Upload an audio file and embed it in the .miz archive."""
    sid = request.form.get("sessionId")
    session, _token, _role = _session_auth(sid, roles=MANAGER_ROLES)

    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400

    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "No filename"}), 400

    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in (".wav", ".ogg", ".mp3"):
        return jsonify({"error": "File must be .wav, .ogg, or .mp3"}), 400

    audio_data = f.read()

    if session["miz_bytes"] is None:
        return jsonify({"error": "Cannot add audio to a raw mission file — must be a .miz archive"}), 400

    try:
        new_miz = add_audio_to_miz(session["miz_bytes"], f.filename, audio_data)
        with _lock:
            session["miz_bytes"] = new_miz
        return jsonify({
            "ok": True,
            "filename": f.filename,
            "path": f"l10n/DEFAULT/{f.filename}",
            "sizeBytes": len(audio_data),
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/audio/<path:filepath>", methods=["DELETE"])
def audio_delete(filepath):
    """Remove an audio file from the .miz archive."""
    sid = request.args.get("sessionId")
    session, _token, _role = _session_auth(sid, roles=MANAGER_ROLES)
    try:
        new_miz = remove_audio_from_miz(session["miz_bytes"], filepath)
        with _lock:
            session["miz_bytes"] = new_miz
        return jsonify({"ok": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/audio/stream/<path:filepath>", methods=["GET"])
def audio_stream(filepath):
    """Stream an audio file from the .miz for preview playback."""
    sid = request.args.get("sessionId")
    session, _token, _role = _session_auth(sid)

    audio_bytes = get_audio_bytes(session["miz_bytes"], filepath)
    if audio_bytes is None:
        return jsonify({"error": "Audio file not found"}), 404

    ext = os.path.splitext(filepath)[1].lower()
    mime_map = {".wav": "audio/wav", ".ogg": "audio/ogg", ".mp3": "audio/mpeg"}
    mimetype = mime_map.get(ext, "application/octet-stream")

    return send_file(io.BytesIO(audio_bytes), mimetype=mimetype)


# --------------------------------------------------------------------------
# Brief generator — squadron PowerPoint template token replacement.
# Stateless: client posts the template + a resolved {token: value} dict,
# server returns the rendered .pptx. Mission-data → token resolution
# lives entirely in the frontend so the brief generator is independent
# of mission-data shape changes.
# --------------------------------------------------------------------------

@app.route("/api/brief/scan", methods=["POST"])
def brief_scan():
    """Inspect a .pptx template and return the unique token paths it uses.

    Request: multipart/form-data with field 'file' containing the .pptx.
    Response: {"tokens": ["mission.theater", "flight[0].callsign", ...]}
    """
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    if not f.filename or not f.filename.lower().endswith(".pptx"):
        return jsonify({"error": "Template must be a .pptx file"}), 400
    template_bytes = f.read()
    if not template_bytes:
        return jsonify({"error": "Empty template"}), 400

    try:
        from services.brief_renderer import scan_template
        tokens = scan_template(template_bytes)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Scan failed: {e}"}), 500

    return jsonify({"filename": f.filename, "tokens": tokens})


@app.route("/api/brief/render", methods=["POST"])
def brief_render():
    """Substitute {{tokens}} in a .pptx template and return the rendered file.

    Request: multipart/form-data with:
      - 'file': the .pptx template
      - 'values': JSON string of {token_path: substituted_value}
      - 'format' (query param or form field): 'pptx' | 'pdf' | 'png' | 'jpg'
        Default 'pptx'. PNG/JPG return a ZIP with one image per slide.
    Tokens absent from `values` are left as literal `{{token}}` so the
    user can spot what didn't get filled.

    PDF/PNG/JPG paths require LibreOffice on the server. Returns 503 with
    a helpful message if it's not installed.
    """
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    if not f.filename or not f.filename.lower().endswith(".pptx"):
        return jsonify({"error": "Template must be a .pptx file"}), 400
    template_bytes = f.read()
    if not template_bytes:
        return jsonify({"error": "Empty template"}), 400

    values_raw = request.form.get("values", "{}")
    try:
        values = json.loads(values_raw)
    except json.JSONDecodeError as e:
        return jsonify({"error": f"Bad values JSON: {e}"}), 400
    if not isinstance(values, dict):
        return jsonify({"error": "values must be a JSON object"}), 400
    values = {k: ("" if v is None else str(v)) for k, v in values.items()}

    # Format selection — accept from query param or form field.
    fmt = (request.args.get("format") or request.form.get("format") or "pptx").lower()
    if fmt not in ("pptx", "pdf", "png", "jpg"):
        return jsonify({"error": f"Unsupported format: {fmt}"}), 400

    try:
        from services.brief_renderer import (
            render_template, convert_pptx, LibreOfficeNotFoundError,
        )
        rendered_pptx = render_template(template_bytes, values)
        out_bytes, mime = convert_pptx(rendered_pptx, fmt)
    except LibreOfficeNotFoundError as e:
        return jsonify({"error": str(e)}), 503
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Render failed: {e}"}), 500

    base = f.filename[:-len(".pptx")] if f.filename.lower().endswith(".pptx") else f.filename
    # PNG/JPG come back as a ZIP of per-slide images
    if fmt in ("png", "jpg"):
        out_name = f"{base}_brief_{fmt}.zip"
    elif fmt == "pdf":
        out_name = f"{base}_brief.pdf"
    else:
        out_name = f"{base}_brief.pptx"

    return send_file(
        io.BytesIO(out_bytes),
        mimetype=mime,
        as_attachment=True,
        download_name=out_name,
    )


@app.route("/api/brief/build-wing", methods=["POST"])
def brief_build_wing():
    """Build a WingBrief from the session's parsed mission data.

    Request: JSON {"sessionId": "..."}
    Response: WingBrief dict — all sections pre-filled with sensible defaults
    that the frontend editor displays for review/edit before render.
    """
    body = request.get_json(silent=True) or {}
    sid = body.get("sessionId")
    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    # Re-parse the mission to get a fresh structured view. The brief is
    # built from the original (non-edited) mission text — edits the user
    # has queued aren't applied here because the brief should reflect the
    # baseline mission state.
    try:
        from services.miz_parser import parse_mission_text, extract_full_mission_data
        from services.miz_editor import extract_dictionary_from_miz
        from services.brief_builder import build_wing_brief
        mission_dict = parse_mission_text(session["original_mission_text"])
        mission_data = extract_full_mission_data(
            mission_dict, session["theater"],
            warehouses_text=_warehouses_for(session))
        # Pull the dictionary so DictKey_* refs resolve to user-visible text.
        dictionary_text = extract_dictionary_from_miz(session["miz_bytes"])
        # Planner DMPIs → control-measures TARGET rows (v1.19.137). Parsed
        # from the mission's private plannerDmpis block; empty on a fresh miz.
        try:
            from services.planner_dmpis_parser import parse_planner_dmpis
            _dmpis = parse_planner_dmpis(session["original_mission_text"])
        except Exception:
            _dmpis = []

        def _elev_ft_source(lat, lon):
            """metres at (lat, lon) — the builder converts to feet."""
            try:
                from services.elevation import get_elevation as _ge
                return _ge(lat, lon, _srtm_data)
            except Exception:
                return None

        brief = build_wing_brief(
            mission_data=mission_data,
            theater=session["theater"],
            filename=session.get("filename") or "",
            dictionary_text=dictionary_text,
            popup_attacks=body.get("popupAttacks") or [],
            dmpis=_dmpis,
            elevation_fn=_elev_ft_source,
        )
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Brief build failed: {e}"}), 500

    return jsonify(brief)


@app.route("/api/brief/dtc-steerpoints", methods=["POST"])
def brief_dtc_steerpoints():
    """Parse a premade Hornet .dtc into CONTROL MEASURES steerpoint rows.

    Request: {"sessionId": "...", "dtc": {...}}  (dtc = parsed .dtc JSON)
    Response: {"steerpoints": [{kind, name, ll, mgrs, elevation}, ...]}

    The .dtc's own `terrain` drives the DCS x/y -> lat/lon projection; the
    session (optional) provides SRTM elevation for the ELEV column. (v1.19.154)
    """
    body = request.get_json(silent=True) or {}
    dtc = body.get("dtc")
    if not isinstance(dtc, dict):
        return jsonify({"error": "dtc object required"}), 400
    session = _get_session(body.get("sessionId")) if body.get("sessionId") else None
    if session and _session_role(session, _request_token()) is None:
        session = None
    theater = (session or {}).get("theater", "") or ""

    def _elev_m(lat, lon):
        try:
            from services.elevation import get_elevation as _ge
            return _ge(lat, lon, _srtm_data)
        except Exception:
            return None

    try:
        from services.brief_builder import parse_dtc_steerpoints
        steerpoints = parse_dtc_steerpoints(dtc, theater=theater, elevation_fn=_elev_m)
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"DTC parse failed: {e}"}), 500
    return jsonify({"steerpoints": steerpoints})


@app.route("/api/brief/pkt", methods=["POST"])
def brief_pkt():
    """Build + render a PKT intelligence packet (.pptx) from a session's
    mission. One-shot download — the packet is auto-generated (recognition +
    how-to-fight), not an editable dict like the wing brief. (v1.19.143)
    """
    body = request.get_json(silent=True) or {}
    sid = body.get("sessionId")
    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")
    try:
        from services.miz_parser import parse_mission_text, extract_full_mission_data
        from services.pkt_builder import build_pkt
        from services.pkt_renderer import render_pkt
        mission_dict = parse_mission_text(session["original_mission_text"])
        mission_data = extract_full_mission_data(
            mission_dict, session["theater"], warehouses_text=_warehouses_for(session))
        pkt = build_pkt(
            mission_data=mission_data, theater=session["theater"],
            filename=session.get("filename") or "",
            marking=(body.get("marking") or "TOP SECRET // REL TO COALITION"),
            decl_on=(body.get("declOn") or ""))
        pptx_bytes = render_pkt(pkt)
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"PKT build failed: {e}"}), 500
    name = (pkt.get("packet_id") or "PKT") + ".pptx"
    return send_file(
        io.BytesIO(pptx_bytes),
        mimetype="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        as_attachment=True, download_name=name)


@app.route("/api/brief/preview-template", methods=["POST"])
def brief_preview_template():
    """Render a custom .pptx template (with {{tokens}} substituted) to
    per-slide PNGs for the custom-template flow's inline preview.

    Mirrors /api/brief/preview-wing but for the upload-your-own-template
    path so the user can see their template filled in before download.

    Request: multipart/form-data with:
      - 'file': the .pptx template
      - 'values': JSON string of {token_path: substituted_value}
      - 'dpi' (optional): raster DPI (default 100, capped 60-200)
    Response: {"slides": ["<base64 png>", ...]}

    Requires LibreOffice on the server — returns 503 when unavailable.
    """
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    if not f.filename or not f.filename.lower().endswith(".pptx"):
        return jsonify({"error": "Template must be a .pptx file"}), 400
    template_bytes = f.read()
    if not template_bytes:
        return jsonify({"error": "Empty template"}), 400

    values_raw = request.form.get("values", "{}")
    try:
        values = json.loads(values_raw)
    except json.JSONDecodeError as e:
        return jsonify({"error": f"Bad values JSON: {e}"}), 400
    if not isinstance(values, dict):
        return jsonify({"error": "values must be a JSON object"}), 400
    values = {k: ("" if v is None else str(v)) for k, v in values.items()}

    dpi = int(request.form.get("dpi") or 100)
    dpi = max(60, min(dpi, 200))

    try:
        from services.brief_renderer import (
            render_template, convert_pptx, _rasterize_pdf,
            LibreOfficeNotFoundError,
        )
        rendered_pptx = render_template(template_bytes, values)
        pdf_bytes, _ = convert_pptx(rendered_pptx, "pdf")
        slide_pngs = _rasterize_pdf(pdf_bytes, "png", dpi=dpi)
    except LibreOfficeNotFoundError as e:
        return jsonify({"error": str(e), "needs_libreoffice": True}), 503
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        import traceback; traceback.print_exc()
        return jsonify({"error": f"Preview render failed: {e}"}), 500

    import base64
    return jsonify({
        "slides": [base64.b64encode(b).decode("ascii") for b in slide_pngs],
    })


@app.route("/api/brief/preview-wing", methods=["POST"])
def brief_preview_wing():
    """Render an (edited) WingBrief to per-slide PNGs for the editor's
    inline preview pane. Returns a JSON array of base64 PNGs (one per
    slide) so the frontend can display without zip-parsing client-side.

    Request: JSON {"brief": {...WingBrief...}, "dpi": 100 (optional)}
    Response: {"slides": ["<base64 png>", ...]}

    Requires LibreOffice on the server — returns 503 with a helpful
    message when unavailable.
    """
    body = request.get_json(silent=True) or {}
    brief = body.get("brief")
    dpi = int(body.get("dpi") or 100)
    # Optional base64 .pptx to build the brief on top of (v0.9.79), plus
    # the content top-margin (inches) used to clear a template's header
    # band (v0.9.81).
    template_b64 = body.get("template") or None
    top_margin = body.get("top_margin")
    sections = body.get("sections")  # optional [{id, enabled}] slide layout
    bg_image = body.get("bg_image")  # optional PNG/JPEG backdrop (base64)
    if not isinstance(brief, dict):
        return jsonify({"error": "brief object required"}), 400
    # Cap DPI to something reasonable — preview doesn't need print quality
    dpi = max(60, min(dpi, 200))

    try:
        from services.brief_renderer import (
            render_wing_brief, convert_pptx, _rasterize_pdf,
            LibreOfficeNotFoundError,
        )
        # PPTX → PDF (LibreOffice) → per-page PNG (pypdfium2). Skip the
        # zip-bundling that the public PNG export does — the editor needs
        # the raw slide images.
        pptx_bytes = render_wing_brief(brief, base_template_b64=template_b64, top_margin_in=top_margin, sections=sections, bg_image_b64=bg_image)
        pdf_bytes, _ = convert_pptx(pptx_bytes, "pdf")
        slide_pngs = _rasterize_pdf(pdf_bytes, "png", dpi=dpi)
    except LibreOfficeNotFoundError as e:
        return jsonify({"error": str(e), "needs_libreoffice": True}), 503
    except Exception as e:
        import traceback; traceback.print_exc()
        return jsonify({"error": f"Preview render failed: {e}"}), 500

    import base64
    return jsonify({
        "slides": [base64.b64encode(b).decode("ascii") for b in slide_pngs],
    })


@app.route("/api/brief/build-package", methods=["POST"])
def brief_build_package():
    """Build a complete brief package: wing brief + one per blue player flight.

    Request: JSON {"sessionId": "..."}
    Response: {"wing": WingBrief, "flights": [FlightBrief, ...]}
    The frontend can edit the wing brief before render; in Phase 3a flight
    briefs are rendered as auto-generated (no per-flight editor yet).
    """
    body = request.get_json(silent=True) or {}
    sid = body.get("sessionId")
    session, _token, _role = _session_auth(sid, not_found="Session not found or expired")

    try:
        from services.miz_parser import parse_mission_text, extract_full_mission_data
        from services.miz_editor import extract_dictionary_from_miz
        from services.brief_builder import build_wing_brief, build_flight_briefs
        mission_dict = parse_mission_text(session["original_mission_text"])
        mission_data = extract_full_mission_data(
            mission_dict, session["theater"],
            warehouses_text=_warehouses_for(session))
        dictionary_text = extract_dictionary_from_miz(session["miz_bytes"])
        kwargs = dict(
            mission_data=mission_data, theater=session["theater"],
            filename=session.get("filename") or "",
            dictionary_text=dictionary_text,
        )
        popup_attacks = body.get("popupAttacks") or []
        wing = build_wing_brief(**kwargs, popup_attacks=popup_attacks)
        flights = build_flight_briefs(**kwargs, popup_attacks=popup_attacks)
    except Exception as e:
        import traceback; traceback.print_exc()
        return jsonify({"error": f"Package build failed: {e}"}), 500

    return jsonify({"wing": wing, "flights": flights})


@app.route("/api/brief/render-package", methods=["POST"])
def brief_render_package():
    """Render the wing brief + all flight briefs as a single .zip download.

    Request: JSON {"wing": WingBrief, "flights": [FlightBrief, ...], "format": "pptx|pdf"}
    Response: application/zip containing one file per brief at the chosen format.

    Format support: pptx and pdf in this slice. PNG/JPG package output is
    not yet supported — convert_pptx returns a per-slide ZIP for those
    formats which would require nested-zip handling. Use the per-brief
    /api/brief/render-wing endpoint for image exports.
    """
    body = request.get_json(silent=True) or {}
    wing = body.get("wing")
    flights = body.get("flights") or []
    fmt = (body.get("format") or "pptx").lower()
    template_b64 = body.get("template") or None
    top_margin = body.get("top_margin")
    sections = body.get("sections")  # optional [{id, enabled}] slide layout
    bg_image = body.get("bg_image")  # optional PNG/JPEG backdrop (base64)
    if not isinstance(wing, dict):
        return jsonify({"error": "wing brief object required"}), 400
    if not isinstance(flights, list):
        return jsonify({"error": "flights must be a list"}), 400
    if fmt not in ("pptx", "pdf"):
        return jsonify({"error": f"Package format must be pptx or pdf (got {fmt})"}), 400

    try:
        from services.brief_renderer import (
            render_wing_brief, render_flight_brief, convert_pptx,
            LibreOfficeNotFoundError,
        )
        import zipfile

        safe_name = (wing.get("mission_name") or "brief").replace("/", "_").replace("\\", "_")

        # Render every brief to pptx bytes, then convert each to the
        # requested format. We do conversions inside the loop so a single
        # malformed brief doesn't take down the whole package.
        items: list[tuple[str, bytes]] = []  # (filename_in_zip, bytes)

        wing_pptx = render_wing_brief(wing, base_template_b64=template_b64, top_margin_in=top_margin, sections=sections, bg_image_b64=bg_image)
        wing_out, _ = convert_pptx(wing_pptx, fmt)  # noqa: pptx passthrough or pdf
        items.append((f"{safe_name}_wing.{fmt}", wing_out))

        for fb in flights:
            cs = (fb.get("callsign") or "flight").replace("/", "_").replace("\\", "_").replace(" ", "_")
            fb_pptx = render_flight_brief(fb)
            fb_out, _ = convert_pptx(fb_pptx, fmt)
            items.append((f"{safe_name}_flight_{cs}.{fmt}", fb_out))

        zip_buf = io.BytesIO()
        with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for name, data in items:
                zf.writestr(name, data)

    except LibreOfficeNotFoundError as e:
        return jsonify({"error": str(e)}), 503
    except Exception as e:
        import traceback; traceback.print_exc()
        return jsonify({"error": f"Package render failed: {e}"}), 500

    return send_file(
        io.BytesIO(zip_buf.getvalue()),
        mimetype="application/zip",
        as_attachment=True,
        download_name=f"{safe_name}_brief_package_{fmt}.zip",
    )


@app.route("/api/brief/render-wing", methods=["POST"])
def brief_render_wing():
    """Render an (edited) WingBrief dict to .pptx / .pdf / .png.zip / .jpg.zip.

    Request: JSON {"brief": {...WingBrief...}, "format": "pptx|pdf|png|jpg"}
    """
    body = request.get_json(silent=True) or {}
    brief = body.get("brief")
    fmt = (body.get("format") or "pptx").lower()
    template_b64 = body.get("template") or None
    top_margin = body.get("top_margin")
    sections = body.get("sections")  # optional [{id, enabled}] slide layout
    bg_image = body.get("bg_image")  # optional PNG/JPEG backdrop (base64)
    if not isinstance(brief, dict):
        return jsonify({"error": "brief object required"}), 400
    if fmt not in ("pptx", "pdf", "png", "jpg"):
        return jsonify({"error": f"Unsupported format: {fmt}"}), 400

    try:
        from services.brief_renderer import (
            render_wing_brief, convert_pptx, LibreOfficeNotFoundError,
        )
        pptx_bytes = render_wing_brief(brief, base_template_b64=template_b64, top_margin_in=top_margin, sections=sections, bg_image_b64=bg_image)
        out_bytes, mime = convert_pptx(pptx_bytes, fmt)
    except LibreOfficeNotFoundError as e:
        return jsonify({"error": str(e)}), 503
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Render failed: {e}"}), 500

    safe_name = (brief.get("mission_name") or "wing_brief").replace("/", "_").replace("\\", "_")
    if fmt in ("png", "jpg"):
        out_name = f"{safe_name}_wing_{fmt}.zip"
    elif fmt == "pdf":
        out_name = f"{safe_name}_wing.pdf"
    else:
        out_name = f"{safe_name}_wing.pptx"

    return send_file(
        io.BytesIO(out_bytes), mimetype=mime, as_attachment=True, download_name=out_name,
    )


@app.route("/api/brief/sample-template", methods=["GET"])
def brief_sample_template():
    """Return a starter .pptx template populated with every supported token.

    Squadrons can download this, drop their logo + restyle in PowerPoint,
    and re-upload as their custom template. Generated on the fly so it
    never drifts from the documented token list.
    """
    from services.brief_renderer import generate_default_template
    pptx_bytes = generate_default_template()
    return send_file(
        io.BytesIO(pptx_bytes),
        mimetype="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        as_attachment=True,
        download_name="mission_brief_template.pptx",
    )


@app.route("/api/brief/themes", methods=["GET"])
def brief_themes():
    """List the selectable brief design themes (id, name, description, dark)."""
    from services.brief_themes import list_themes, DEFAULT_THEME
    return jsonify({"themes": list_themes(), "default": DEFAULT_THEME})


@app.route("/api/brief/capabilities", methods=["GET"])
def brief_capabilities():
    """Report which output formats this server can produce.

    Used by the frontend to disable PDF/PNG/JPG options when LibreOffice
    isn't installed (e.g. local dev), so the user gets a clear UI cue
    instead of a surprise 503.
    """
    from services.brief_renderer import is_conversion_available
    has_libreoffice = is_conversion_available()
    return jsonify({
        "formats": ["pptx"] + (["pdf", "png", "jpg"] if has_libreoffice else []),
        "libreoffice": has_libreoffice,
    })


# --------------------------------------------------------------------------
# Frontend SPA catch-all — both `/` (bare root) and `/<anything>` are
# served from the built frontend's static directory. The two decorators
# MUST stay stacked on the same function; if anything is inserted between
# them, the `/` decorator orphans onto the next function and routes the
# bare URL into the wrong handler (this happened once — a hit to `/` was
# 500ing because it landed on `brief_scan`).
# --------------------------------------------------------------------------

@app.route("/api/assets/<path:name>", methods=["GET"])
def serve_backend_asset(name):
    """Expose select read-only backend assets (Lua scripts, etc.) for the
    frontend to download. Whitelist-based so we never accidentally leak
    something sensitive."""
    WHITELIST = {
        "dcsopt-dm-bridge.lua": "scripts/dcsopt-dm-bridge.lua",
    }
    rel = WHITELIST.get(name)
    if not rel:
        return jsonify({"error": "asset not found"}), 404
    asset_dir = os.path.join(os.path.dirname(__file__), "assets")
    return send_from_directory(asset_dir, rel, mimetype="text/x-lua")


@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def serve_frontend(path):
    # Serve actual static files (JS, CSS, images) if they exist
    if path and os.path.exists(os.path.join(static_dir, path)):
        return send_from_directory(static_dir, path)
    # Everything else gets index.html (SPA client-side routing)
    return send_from_directory(static_dir, "index.html")


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5001, debug=False)
