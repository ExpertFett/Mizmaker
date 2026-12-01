"""Tests for the ATC voice link (services/atc_link.py): pairing keys, the
listener's check-in, and the browser's state + AI on/off switches.

Same fake Supabase client and stubbed Discord login as test_groups."""

from __future__ import annotations

import threading
import time

import pytest

from services import atc_link
from tests.test_groups import fake_sb  # noqa: F401  (fixture)


def login(monkeypatch, discord_id: str, username: str = "User"):
    who = {"id": discord_id, "username": username}
    monkeypatch.setattr("services.groups.current_user", lambda: who)
    monkeypatch.setattr("services.atc_link.current_user", lambda: who)


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    """No waiting in tests, and nothing left over from the last one."""
    atc_link.reset()
    monkeypatch.setattr(atc_link, "IDLE_HOLD_S", 0.05)
    monkeypatch.setattr(atc_link, "WATCH_HOLD_S", 0.05)
    yield
    atc_link.reset()


STATE = {"fields": [{"field": "Incirlik", "live": True, "atis": None, "rows": [
    {"key": "Incirlik@360.100", "mhz": 360.1, "titles": "Tower", "held": False, "who": "", "since": 0,
     "log": [], "tuned": []}]}], "srs_port": 5002}


def setup_server(client, monkeypatch, sb):
    """Admin 'Fett' creates a group with one server; returns (gid, pid)."""
    login(monkeypatch, "admin1", "Fett")
    gid = client.post("/api/groups", json={"name": "VMFA-224"}).get_json()["id"]
    r = client.post(f"/api/groups/{gid}/profiles", json={"name": "Main Server"})
    assert r.status_code == 201, r.get_json()
    pid = sb.tables["server_profiles"][0]["id"]
    return gid, pid


def add_member(sb, gid, discord_id, role):
    uid = f"u-{discord_id}"
    sb.tables.setdefault("users", []).append({"id": uid, "discord_id": discord_id, "username": discord_id})
    sb.tables.setdefault("group_members", []).append({"group_id": gid, "user_id": uid, "role": role})


def pair(client, gid, pid):
    r = client.post(f"/api/groups/{gid}/profiles/{pid}/atc/key")
    assert r.status_code == 200, r.get_json()
    return r.get_json()["key"]


def sync(client, key, **body):
    return client.post("/api/atc/agent/sync", json=body, headers={"Authorization": f"Bearer {key}"})


# --------------------------------------------------------------------------
class TestPairing:
    def test_admin_generates_a_key_and_only_its_hash_is_stored(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        prefix, key_pid, secret = key.split(".")
        assert prefix == "atc1" and key_pid == pid and len(secret) >= 40
        row = fake_sb.tables["server_profiles"][0]
        assert row["atc_key_hash"] == atc_link._digest(secret)
        assert secret not in str(row)
        profiles = client.get(f"/api/groups/{gid}/profiles").get_json()["profiles"]
        assert profiles[0]["hasAtcKey"] is True and "atc_key_hash" not in profiles[0]

    def test_only_an_admin_may_pair(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        add_member(fake_sb, gid, "tower1", "atc")
        login(monkeypatch, "tower1")
        assert client.post(f"/api/groups/{gid}/profiles/{pid}/atc/key").status_code == 403
        login(monkeypatch, "stranger")
        assert client.post(f"/api/groups/{gid}/profiles/{pid}/atc/key").status_code == 403

    def test_not_logged_in(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        monkeypatch.setattr("services.atc_link.current_user", lambda: None)
        assert client.get(f"/api/groups/{gid}/profiles/{pid}/atc").status_code == 401
        assert client.post(f"/api/groups/{gid}/profiles/{pid}/atc/hold", json={"all": True, "on": True}).status_code == 401

    def test_a_new_key_ends_the_old_one_at_once(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        old = pair(client, gid, pid)
        assert sync(client, old, state=STATE).status_code == 200
        new = pair(client, gid, pid)
        assert new != old
        assert sync(client, old, state=STATE).status_code == 401
        assert sync(client, new, state=STATE).status_code == 200

    def test_unpair(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        assert sync(client, key, state=STATE).status_code == 200
        r = client.delete(f"/api/groups/{gid}/profiles/{pid}/atc/key")
        assert r.status_code == 200 and r.get_json()["paired"] is False
        assert sync(client, key, state=STATE).status_code == 401
        body = client.get(f"/api/groups/{gid}/profiles/{pid}/atc").get_json()
        assert body["paired"] is False and body["online"] is False and body["state"] is None

    def test_a_database_without_the_column_says_what_to_run(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)

        class Boom:
            def table(self, name):
                if name == "server_profiles":
                    return self
                return fake_sb.table(name)

            def select(self, *a, **k):
                return fake_sb.table("server_profiles").select()

            def update(self, *_a, **_k):
                raise RuntimeError("column atc_key_hash does not exist")

        from services import supabase_client
        supabase_client.set_client(Boom())
        try:
            r = client.post(f"/api/groups/{gid}/profiles/{pid}/atc/key")
        finally:
            supabase_client.set_client(fake_sb)
        assert r.status_code == 409 and "0006_atc_link.sql" in r.get_json()["error"]


class TestListenerAuth:
    @pytest.mark.parametrize("key", [
        "", "nope", "atc1.not-a-uuid.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        "atc2.00000000-0000-0000-0000-000000000000.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    ])
    def test_bad_keys_are_refused(self, client, fake_sb, monkeypatch, key):
        setup_server(client, monkeypatch, fake_sb)
        assert sync(client, key, state=STATE).status_code == 401

    def test_wrong_secret_for_a_real_server(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        pair(client, gid, pid)
        assert sync(client, f"atc1.{pid}." + "A" * 43, state=STATE).status_code == 401

    def test_a_server_that_was_never_paired(self, client, fake_sb, monkeypatch):
        _gid, pid = setup_server(client, monkeypatch, fake_sb)
        assert sync(client, f"atc1.{pid}." + "A" * 43, state=STATE).status_code == 401

    def test_no_bearer_header(self, client, fake_sb, monkeypatch):
        setup_server(client, monkeypatch, fake_sb)
        assert client.post("/api/atc/agent/sync", json={"state": STATE}).status_code == 401

    def test_body_must_be_json(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        r = client.post("/api/atc/agent/sync", data="hello", headers={"Authorization": f"Bearer {key}"})
        assert r.status_code == 400


class TestState:
    def test_nothing_until_the_listener_checks_in(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        pair(client, gid, pid)
        body = client.get(f"/api/groups/{gid}/profiles/{pid}/atc").get_json()
        assert body["paired"] is True and body["online"] is False and body["state"] is None
        assert body["canSwitch"] is True and body["canPair"] is True and body["me"] == "Fett"

    def test_state_and_unchanged_poll(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        r = sync(client, key, state=STATE, version="1.2")
        assert r.get_json() == {"commands": [], "watching": False, "superseded": False}
        body = client.get(f"/api/groups/{gid}/profiles/{pid}/atc").get_json()
        assert body["online"] is True and body["state"] == STATE and body["version"] == "1.2"
        again = client.get(f"/api/groups/{gid}/profiles/{pid}/atc?rev={body['rev']}").get_json()
        assert again.get("unchanged") is True and "state" not in again
        # the browser looking makes the listener check in fast
        assert sync(client, key, state=STATE).get_json()["watching"] is True

    def test_listener_gone_quiet_reads_as_offline(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        sync(client, key, state=STATE)
        atc_link._links[pid].seen_at -= atc_link.ONLINE_S + 1
        body = client.get(f"/api/groups/{gid}/profiles/{pid}/atc").get_json()
        assert body["online"] is False and body["state"] == STATE     # last picture kept, marked offline
        r = client.post(f"/api/groups/{gid}/profiles/{pid}/atc/hold", json={"all": True, "on": True})
        assert r.status_code == 409

    def test_roles(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        sync(client, key, state=STATE)
        add_member(fake_sb, gid, "tower1", "atc")
        add_member(fake_sb, gid, "watcher", "operator")
        login(monkeypatch, "tower1")
        body = client.get(f"/api/groups/{gid}/profiles/{pid}/atc").get_json()
        assert body["canSwitch"] is True and body["canPair"] is False
        login(monkeypatch, "watcher")
        body = client.get(f"/api/groups/{gid}/profiles/{pid}/atc").get_json()
        assert body["canSwitch"] is False and body["state"] == STATE
        r = client.post(f"/api/groups/{gid}/profiles/{pid}/atc/hold", json={"all": True, "on": True})
        assert r.status_code == 403
        login(monkeypatch, "stranger")
        assert client.get(f"/api/groups/{gid}/profiles/{pid}/atc").status_code == 403

    def test_wrong_group_for_the_server(self, client, fake_sb, monkeypatch):
        _gid, pid = setup_server(client, monkeypatch, fake_sb)
        other = client.post("/api/groups", json={"name": "Other"}).get_json()["id"]
        assert client.get(f"/api/groups/{other}/profiles/{pid}/atc").status_code == 404


class TestSwitch:
    def _browser(self, flask_app, gid, pid, body, out):
        def go():
            r = flask_app.test_client().post(f"/api/groups/{gid}/profiles/{pid}/atc/hold", json=body)
            out.append((r.status_code, r.get_json()))
        t = threading.Thread(target=go)
        t.start()
        return t

    def _wait_queued(self, pid, n=1):
        end = time.time() + 3
        while time.time() < end:
            link = atc_link._links.get(pid)
            if link and len(link.queue) >= n:
                return
            time.sleep(0.01)
        raise AssertionError("the switch was never queued")

    def test_take_a_frequency_end_to_end(self, flask_app, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        sync(client, key, state=STATE)
        out = []
        t = self._browser(flask_app, gid, pid, {"rows": ["Incirlik@360.100"], "on": True, "who": "Somebody Else"}, out)
        self._wait_queued(pid)
        cmds = sync(client, key, state=STATE).get_json()["commands"]
        assert cmds == [{"id": 1, "rows": ["Incirlik@360.100"], "all": False, "on": True, "who": "Fett"}]
        # the listener applies it, then confirms with its next check-in
        sync(client, key, state=STATE, acks=[{"id": 1, "changed": 1}])
        t.join(5)
        assert out == [(200, {"ok": True, "applied": True, "pending": False, "changed": 1})]
        assert atc_link._links[pid].queue == []

    def test_hand_back_carries_no_name_and_all_is_passed_through(self, flask_app, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        sync(client, key, state=STATE)
        out = []
        t = self._browser(flask_app, gid, pid, {"all": True, "on": False, "rows": ["ignored@1.000"]}, out)
        self._wait_queued(pid)
        cmds = sync(client, key).get_json()["commands"]
        assert cmds == [{"id": 1, "rows": [], "all": True, "on": False, "who": ""}]
        sync(client, key, acks=[{"id": 1, "changed": 3}])
        t.join(5)
        assert out[0][0] == 200 and out[0][1]["changed"] == 3

    @pytest.mark.parametrize("body", [
        {"on": True}, {"rows": [], "on": True}, {"rows": "Incirlik@360.100", "on": True},
        {"rows": ["Incirlik"], "on": True}, {"rows": ["Incirlik@360.1"], "on": True},
        {"rows": [5], "on": True}, {"rows": ["a@1.000"] * 801, "on": True},
    ])
    def test_bad_rows_are_refused(self, client, fake_sb, monkeypatch, body):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        sync(client, key, state=STATE)
        assert client.post(f"/api/groups/{gid}/profiles/{pid}/atc/hold", json=body).status_code == 400

    def test_withdrawn_when_the_listener_never_picks_it_up(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        sync(client, key, state=STATE)
        out, code = atc_link.switch(pid, ["Incirlik@360.100"], False, True, "Fett", wait_s=0.05)
        assert code == 504 and out["applied"] is False and out["pending"] is False
        assert sync(client, key).get_json()["commands"] == []      # it cannot land later

    def test_handed_over_but_not_confirmed_is_sent_again_then_dropped(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        sync(client, key, state=STATE)
        res = []
        t = threading.Thread(target=lambda: res.append(
            atc_link.switch(pid, ["Incirlik@360.100"], False, True, "Fett", wait_s=0.4)))
        t.start()
        self._wait_queued(pid)
        assert len(sync(client, key).get_json()["commands"]) == 1
        t.join(5)
        assert res[0][1] == 202 and res[0][0]["pending"] is True
        # the listener restarted before confirming: it gets the switch again
        assert len(sync(client, key).get_json()["commands"]) == 1
        # ...but not once it is stale
        atc_link._links[pid].queue[0]["created"] -= atc_link.CMD_TTL_S + 1
        assert sync(client, key).get_json()["commands"] == []
        assert atc_link._links[pid].queue == []

    def test_a_newer_check_in_ends_an_older_one(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        pair(client, gid, pid)
        res = []
        t = threading.Thread(target=lambda: res.append(atc_link.agent_sync(pid, {"state": STATE}, hold_s=5)))
        t.start()
        end = time.time() + 3
        while pid not in atc_link._links or atc_link._links[pid].gen < 1:
            assert time.time() < end
            time.sleep(0.01)
        newer = atc_link.agent_sync(pid, {"state": STATE}, hold_s=0.01)
        t.join(3)
        assert not t.is_alive() and res[0]["superseded"] is True and res[0]["commands"] == []
        assert newer["superseded"] is False

    def test_unpairing_ends_a_waiting_check_in_quietly(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        res = []
        t = threading.Thread(target=lambda: res.append(atc_link.agent_sync(pid, {"state": STATE}, hold_s=5)))
        t.start()
        end = time.time() + 3
        while pid not in atc_link._links or atc_link._links[pid].gen < 1:
            assert time.time() < end
            time.sleep(0.01)
        assert client.delete(f"/api/groups/{gid}/profiles/{pid}/atc/key").status_code == 200
        t.join(3)
        # not "another listener has this key": the next check-in is simply refused
        assert not t.is_alive() and res[0] == {"commands": [], "watching": False, "superseded": False}
        assert sync(client, key, state=STATE).status_code == 401

    def test_an_oversized_check_in_is_refused(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        key = pair(client, gid, pid)
        monkeypatch.setattr(atc_link, "MAX_STATE_BYTES", 200)
        r = sync(client, key, state={"fields": [], "pad": "x" * 500})
        assert r.status_code == 413
        assert sync(client, key, state={"fields": []}).status_code == 200

    def test_a_browser_opening_the_page_wakes_an_idle_check_in(self, client, fake_sb, monkeypatch):
        gid, pid = setup_server(client, monkeypatch, fake_sb)
        pair(client, gid, pid)
        monkeypatch.setattr(atc_link, "IDLE_HOLD_S", 5)
        res = []
        t = threading.Thread(target=lambda: res.append(atc_link.agent_sync(pid, {"state": STATE})))
        t.start()
        end = time.time() + 3
        while pid not in atc_link._links or atc_link._links[pid].gen < 1:
            assert time.time() < end
            time.sleep(0.01)
        t0 = time.time()
        atc_link.view(pid)
        t.join(3)
        assert not t.is_alive() and time.time() - t0 < 2 and res[0]["watching"] is True
