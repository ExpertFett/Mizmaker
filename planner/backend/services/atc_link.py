"""ATC voice link: the group's ATC listener dials OUT to DCS:OPT.

The AI controllers (DCS-ATC, `voice/tower_listener.py`) run next to the DCS
server, usually on a home network. The listener's own control panel (port
8099) is a LAN page. Rather than open that port to the internet, the listener
keeps one outbound HTTPS request open to this module:

  listener  POST /api/atc/agent/sync   {state, acks}  ->  {commands, watching}
            Authorization: Bearer atc1.<profile id>.<secret>

  browser   GET    /api/groups/<gid>/profiles/<pid>/atc        link status + state
            POST   /api/groups/<gid>/profiles/<pid>/atc/hold   AI off / on for frequencies
            POST   /api/groups/<gid>/profiles/<pid>/atc/key    new pairing key (admin)
            DELETE /api/groups/<gid>/profiles/<pid>/atc/key    unpair (admin)

Only the SHA-256 of the pairing secret is stored (server_profiles.
atc_key_hash, migrations/0006_atc_link.sql). The listener's state and the
queue of switches live in memory: this is a rendezvous, not a record, and a
backend restart costs the listener one reconnect.

"AI off" is the listener's own "a human holds this position": the AI neither
speaks nor answers on that frequency, and the mission stays quiet there. The
name on the hold is the logged-in Discord name, taken here, never from the
browser.

A switch is never applied late. One the listener has not picked up when the
browser stops waiting is withdrawn, and one that was handed over but never
confirmed is dropped after CMD_TTL_S.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from typing import Optional

from flask import jsonify, request

from services.auth import current_user
from services.supabase_client import get_supabase

KEY_PREFIX = "atc1"
ONLINE_S = 45.0           # the listener counts as connected when it checked in this recently
IDLE_HOLD_S = 20.0        # how long a check-in waits for a switch when nobody has the page open
WATCH_HOLD_S = 2.5        # ...and while a browser is looking, so the picture stays fresh
WATCH_FOR_S = 15.0        # one browser poll keeps the fast cadence this long
CMD_TTL_S = 30.0          # a switch handed over but never confirmed is dropped after this
APPLY_WAIT_S = 8.0        # how long the browser's request waits for the listener to confirm
AUTH_CACHE_S = 60.0       # a verified key is trusted this long before the database is asked again
MEMBER_CACHE_S = 30.0     # who may see a server's ATC page, for the state poll only
MAX_STATE_BYTES = 2 * 1024 * 1024
MAX_ROWS = 800            # frequencies in one switch
MAX_QUEUE = 40
LINK_IDLE_S = 6 * 3600    # forget a server nobody has touched for this long

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_SECRET = re.compile(r"^[A-Za-z0-9_\-]{30,80}$")
_ROW_KEY = re.compile(r"^[^\x00-\x1f@]{1,60}@\d{1,4}\.\d{3}$")   # <field>@<mhz to 3 places>


def _digest(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


def _clean_who(who) -> str:
    return "".join(ch for ch in str(who or "") if ch.isprintable())[:40].strip()


# --------------------------------------------------------------------------
# Rendezvous: one Link per server profile, in memory.
# --------------------------------------------------------------------------
class _Link:
    def __init__(self) -> None:
        self.cond = threading.Condition()
        self.state: Optional[dict] = None
        self.rev = ""                 # content hash of the state, so an unchanged poll is cheap
        self.state_at = 0.0
        self.seen_at = 0.0            # last listener check-in
        self.touched_at = time.time()
        self.watch_until = 0.0
        self.version = ""
        self.gen = 0                  # check-in counter: a newer check-in ends an older one
        self.closed = False           # the key was replaced or removed: nothing more is handed out
        self.next_id = 1
        self.queue: list[dict] = []   # switches not yet confirmed by the listener
        self.done: dict[int, dict] = {}


_links: dict[str, _Link] = {}
_links_lock = threading.Lock()

_auth_lock = threading.Lock()
_good: dict[str, tuple[str, float]] = {}      # pid -> (digest, trusted until)
_bad: dict[str, tuple[str, float]] = {}       # pid -> (digest, refused until): the same wrong key, not asked twice
_members: dict[tuple, tuple] = {}             # (discord id, gid, pid) -> (role, username, paired, until)


def _link(pid: str, create: bool = True) -> Optional[_Link]:
    now = time.time()
    with _links_lock:
        for k in [k for k, v in _links.items() if now - v.touched_at > LINK_IDLE_S]:
            del _links[k]
        link = _links.get(pid)
        if link is None and create:
            link = _links[pid] = _Link()
        if link is not None:
            link.touched_at = now
        return link


def forget(pid: str) -> None:
    """Drop everything held for a server: its key was replaced or removed."""
    with _links_lock:
        link = _links.pop(pid, None)
    with _auth_lock:
        _good.pop(pid, None)
        _bad.pop(pid, None)
        for k in [k for k in _members if k[2] == pid]:
            del _members[k]
    if link is not None:
        with link.cond:
            link.closed = True        # ends a check-in that is still waiting, and hands it nothing
            link.cond.notify_all()


def reset() -> None:
    """Tests: start from nothing."""
    with _links_lock:
        _links.clear()
    with _auth_lock:
        _good.clear()
        _bad.clear()
        _members.clear()


def agent_sync(pid: str, body: dict, hold_s: Optional[float] = None) -> dict:
    """One listener check-in: take its state and confirmations, then wait for a
    switch to hand back (or until the hold time runs out)."""
    link = _link(pid)
    started = time.time()
    with link.cond:
        link.gen += 1
        mine = link.gen
        link.seen_at = started
        link.version = _clean_who(body.get("version"))
        state = body.get("state")
        if isinstance(state, dict):
            link.state = state
            link.state_at = started
            link.rev = hashlib.sha1(
                json.dumps(state, sort_keys=True, separators=(",", ":")).encode("utf-8")
            ).hexdigest()[:16]

        acked: dict[int, int] = {}
        for a in body.get("acks") or []:
            try:
                acked[int(a.get("id"))] = int(a.get("changed") or 0)
            except (AttributeError, TypeError, ValueError):
                continue
        keep = []
        for c in link.queue:
            if c["id"] in acked:
                link.done[c["id"]] = {"at": started, "changed": acked[c["id"]], "expired": False}
            elif started - c["created"] > CMD_TTL_S:
                link.done[c["id"]] = {"at": started, "changed": 0, "expired": True}
            else:
                # Handed over before but not confirmed: that reply was lost
                # (or the listener restarted). Hand it over again; taking or
                # releasing a position twice changes nothing.
                c["sent"] = False
                keep.append(c)
        link.queue = keep
        for cid in [cid for cid, d in link.done.items() if started - d["at"] > 120]:
            del link.done[cid]
        link.cond.notify_all()

        while True:
            due = [c for c in link.queue if not c["sent"]]
            if due or link.gen != mine or link.closed:
                break
            now = time.time()
            hold = hold_s if hold_s is not None else (WATCH_HOLD_S if link.watch_until > now else IDLE_HOLD_S)
            left = started + hold - now
            if left <= 0:
                break
            link.cond.wait(left)

        now = time.time()
        if link.closed:
            # The key this check-in came with is no longer valid. Say nothing
            # special: the listener's next check-in is refused, and that is
            # the message it reports.
            return {"commands": [], "watching": False, "superseded": False}
        superseded = link.gen != mine
        out = []
        if not superseded:
            link.seen_at = now
            for c in due:
                c["sent"] = True
                out.append({"id": c["id"], "rows": c["rows"], "all": c["all"], "on": c["on"], "who": c["who"]})
        return {"commands": out, "watching": link.watch_until > now, "superseded": superseded}


def view(pid: str, rev: str = "") -> dict:
    """What the browser shows: is the listener connected, and its last state."""
    link = _link(pid, create=False)
    if link is None:
        return {"online": False, "lastSeenS": None, "rev": "", "state": None, "version": ""}
    with link.cond:
        now = time.time()
        if link.watch_until <= now:
            link.cond.notify_all()    # wake an idle check-in: someone is looking now
        link.watch_until = now + WATCH_FOR_S
        out = {
            "online": bool(link.seen_at) and now - link.seen_at < ONLINE_S,
            "lastSeenS": round(now - link.seen_at, 1) if link.seen_at else None,
            "rev": link.rev,
            "version": link.version,
        }
        if rev and rev == link.rev:
            out["unchanged"] = True
        else:
            out["state"] = link.state
        return out


def switch(pid: str, rows: list, all_rows: bool, on: bool, who: str,
           wait_s: float = APPLY_WAIT_S) -> tuple[dict, int]:
    """Queue one switch and wait for the listener to confirm it."""
    link = _link(pid, create=False)
    now = time.time()
    if link is None or not link.seen_at or now - link.seen_at >= ONLINE_S:
        return {"error": "The ATC listener is not connected"}, 409
    with link.cond:
        if len(link.queue) >= MAX_QUEUE:
            return {"error": "Too many switches are waiting for the listener"}, 429
        cid = link.next_id
        link.next_id += 1
        cmd = {"id": cid, "rows": rows, "all": all_rows, "on": on, "who": who, "created": now, "sent": False}
        link.queue.append(cmd)
        link.cond.notify_all()
        end = now + wait_s
        while cid not in link.done:
            left = end - time.time()
            if left <= 0:
                break
            link.cond.wait(left)
        res = link.done.get(cid)
        if res is None and not cmd["sent"]:
            # The listener never picked it up. Withdraw it, so it cannot land
            # later when nobody expects it.
            link.queue = [c for c in link.queue if c["id"] != cid]
            return {"ok": False, "applied": False, "pending": False,
                    "error": "The ATC listener did not answer; nothing was changed"}, 504
        if res is None:
            return {"ok": True, "applied": False, "pending": True}, 202
        if res["expired"]:
            return {"ok": False, "applied": False, "pending": False,
                    "error": "The ATC listener did not confirm the switch"}, 504
        return {"ok": True, "applied": True, "pending": False, "changed": res["changed"]}, 200


# --------------------------------------------------------------------------
# Pairing keys
# --------------------------------------------------------------------------
def new_key(pid: str) -> tuple[str, str]:
    """(key to show once, digest to store)."""
    secret = secrets.token_urlsafe(32)
    return f"{KEY_PREFIX}.{pid}.{secret}", _digest(secret)


def verify_key(key: str) -> Optional[str]:
    """The profile id a pairing key belongs to, or None."""
    parts = (key or "").split(".")
    if len(parts) != 3 or parts[0] != KEY_PREFIX:
        return None
    pid, secret = parts[1].lower(), parts[2]
    if not _UUID.match(pid) or not _SECRET.match(secret):
        return None
    digest = _digest(secret)
    now = time.time()
    with _auth_lock:
        ok = _good.get(pid)
        if ok and ok[1] > now and hmac.compare_digest(ok[0], digest):
            return pid
        no = _bad.get(pid)
        if no and no[1] > now and hmac.compare_digest(no[0], digest):
            return None
    sb = get_supabase()
    if sb is None:
        return None
    try:
        rows = (sb.table("server_profiles").select("id, atc_key_hash").eq("id", pid).execute().data) or []
    except Exception:
        return None       # database unreachable, or the column is not there yet
    stored = str((rows[0].get("atc_key_hash") if rows else "") or "")
    good = bool(stored) and hmac.compare_digest(stored, digest)
    with _auth_lock:
        if good:
            _good[pid] = (digest, now + AUTH_CACHE_S)
            _bad.pop(pid, None)
        else:
            _bad[pid] = (digest, now + 10.0)
    return pid if good else None


# --------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------
_MIGRATION_HINT = ("If migrations/0006_atc_link.sql has not been run in the Supabase SQL editor yet, "
                   "run it and try again.")


def register_atc_routes(app) -> None:
    """Attach the ATC link routes. Register before the SPA catch-all."""
    from services.groups import ensure_user, role_has, role_in_group

    def _member(gid: str, pid: str, fresh: bool):
        """(sb, role, username, paired, error) for the caller on this server.
        `fresh` asks the database every time; the state poll, which runs every
        few seconds per viewer, may reuse a short-lived answer."""
        discord = current_user()
        if not discord:
            return None, None, None, None, (jsonify({"error": "Not logged in"}), 401)
        sb = get_supabase()
        if sb is None:
            return None, None, None, None, (jsonify({"error": "Live features not configured on this server"}), 503)
        ck = (str(discord.get("id")), gid, pid)
        now = time.time()
        if not fresh:
            with _auth_lock:
                hit = _members.get(ck)
            if hit and hit[3] > now:
                return sb, hit[0], hit[1], hit[2], None
        try:
            user = ensure_user(sb, discord)
        except Exception as e:
            return None, None, None, None, (jsonify({"error": f"User lookup failed: {e}"}), 500)
        role = role_in_group(sb, user["id"], gid)
        if role is None:
            return None, None, None, None, (jsonify({"error": "Not a member"}), 403)
        rows = (sb.table("server_profiles").select("*").eq("id", pid).eq("group_id", gid).execute().data) or []
        if not rows:
            return None, None, None, None, (jsonify({"error": "Profile not found"}), 404)
        paired = bool(rows[0].get("atc_key_hash"))
        username = _clean_who(user.get("username")) or "controller"
        with _auth_lock:
            _members[ck] = (role, username, paired, now + MEMBER_CACHE_S)
            for k in [k for k, v in _members.items() if v[3] <= now]:
                del _members[k]
        return sb, role, username, paired, None

    # ---- Listener --------------------------------------------------------
    @app.route("/api/atc/agent/sync", methods=["POST"])
    def atc_agent_sync():
        auth = request.headers.get("Authorization", "")
        pid = verify_key(auth[7:].strip() if auth.startswith("Bearer ") else "")
        if not pid:
            return jsonify({"error": "Unknown pairing key"}), 401
        # Read with a cap of our own: a chunked body has no Content-Length,
        # and the app-wide limit is sized for mission uploads.
        if (request.content_length or 0) > MAX_STATE_BYTES:
            return jsonify({"error": "State too large"}), 413
        raw = request.stream.read(MAX_STATE_BYTES + 1)
        if len(raw) > MAX_STATE_BYTES:
            return jsonify({"error": "State too large"}), 413
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            body = None
        if not isinstance(body, dict):
            return jsonify({"error": "JSON body required"}), 400
        return jsonify(agent_sync(pid, body))

    # ---- Browser ---------------------------------------------------------
    @app.route("/api/groups/<gid>/profiles/<pid>/atc", methods=["GET"])
    def atc_state(gid, pid):
        _sb, role, username, paired, err = _member(gid, pid, fresh=False)
        if err:
            return err
        out = view(pid, request.args.get("rev", ""))
        out.update({
            "paired": paired,
            "canSwitch": role_has(role, "tools_atc"),
            "canPair": role_has(role, "manage"),
            "me": username,
        })
        return jsonify(out)

    @app.route("/api/groups/<gid>/profiles/<pid>/atc/hold", methods=["POST"])
    def atc_hold(gid, pid):
        _sb, role, username, _paired, err = _member(gid, pid, fresh=True)
        if err:
            return err
        if not role_has(role, "tools_atc"):
            return jsonify({"error": "Your role cannot switch ATC positions"}), 403
        body = request.get_json(silent=True) or {}
        on = bool(body.get("on"))
        all_rows = body.get("all") is True
        rows = body.get("rows") or []
        if all_rows:
            rows = []
        elif (not isinstance(rows, list) or not rows or len(rows) > MAX_ROWS
              or not all(isinstance(r, str) and _ROW_KEY.match(r) for r in rows)):
            return jsonify({"error": "rows must be a list of <field>@<mhz> keys, or all=true"}), 400
        out, code = switch(pid, rows, all_rows, on, username if on else "")
        return jsonify(out), code

    @app.route("/api/groups/<gid>/profiles/<pid>/atc/key", methods=["POST", "DELETE"])
    def atc_key(gid, pid):
        sb, role, _username, _paired, err = _member(gid, pid, fresh=True)
        if err:
            return err
        if not role_has(role, "manage"):
            return jsonify({"error": "Admin only"}), 403
        key, digest = new_key(pid) if request.method == "POST" else (None, None)
        try:
            sb.table("server_profiles").update({"atc_key_hash": digest}).eq("id", pid).eq("group_id", gid).execute()
        except Exception as e:
            return jsonify({"error": f"Could not save the pairing key ({e}). {_MIGRATION_HINT}"}), 409
        forget(pid)       # the old key stops working now, not when a cache runs out
        if key is None:
            return jsonify({"ok": True, "paired": False})
        return jsonify({"ok": True, "paired": True, "key": key})
