"""Session route auth: tokens are required, unguessable, never leaked, and
roles are enforced (mission maker / co-editor / flight lead)."""

from __future__ import annotations

import io

import pytest


@pytest.fixture
def setup(flask_app, simple_miz_bytes):
    host = flask_app.test_client()
    up = host.post("/api/upload",
                   data={"file": (io.BytesIO(simple_miz_bytes), "simple.miz")},
                   content_type="multipart/form-data").get_json()
    sid, host_token = up["sessionId"], up["hostToken"]
    groups = [g["groupName"] for g in up["groups"] if g.get("waypoints")]
    assert len(groups) >= 2
    anon = flask_app.test_client()
    anon.environ_base.pop("HTTP_AUTHORIZATION", None)
    return {"host": host, "anon": anon, "sid": sid, "host_token": host_token,
            "groups": groups, "app": flask_app}


def _invite(s, **body):
    r = s["host"].post(f"/api/sessions/{s['sid']}/invite", json=body)
    assert r.status_code == 200, r.data
    return r.get_json()["inviteToken"]


def _as(s, token):
    c = s["app"].test_client()
    c.environ_base["HTTP_AUTHORIZATION"] = f"Bearer {token}"
    return c


def _move(client, sid, group):
    return client.post(f"/api/sessions/{sid}/edit", json={
        "groupName": group, "action": "update", "wpIndex": 1,
        "data": {"field": "name", "value": "X"}})


class TestTokens:
    def test_invite_token_is_random_and_stable_per_group(self, setup):
        a = _invite(setup, groupName=setup["groups"][0])
        b = _invite(setup, groupName=setup["groups"][0])
        c = _invite(setup, groupName=setup["groups"][1])
        assert a == b            # re-invite keeps existing link working
        assert a != c
        assert len(a) >= 20

    def test_state_and_join_never_expose_tokens(self, setup):
        tok = _invite(setup, groupName=setup["groups"][0])
        state = setup["host"].get(f"/api/sessions/{setup['sid']}/state")
        assert state.status_code == 200
        assert tok not in state.get_data(as_text=True)
        assert setup["host_token"] not in state.get_data(as_text=True)
        join = setup["anon"].get(f"/api/sessions/{setup['sid']}/join?token={tok}")
        assert join.status_code == 200
        assert list(join.get_json()["participants"].keys()) != [tok]
        assert setup["host_token"] not in join.get_data(as_text=True)


class TestRequiresToken:
    @pytest.mark.parametrize("method,path,body", [
        ("post", "/api/sessions/{sid}/edit", {"groupName": "x", "action": "add"}),
        ("post", "/api/sessions/{sid}/unit-edit", {"edit": {"groupName": "x"}}),
        ("get", "/api/sessions/{sid}/state", None),
        ("get", "/api/sessions/{sid}/stream", None),
        ("get", "/api/sessions/{sid}/events", None),
        ("delete", "/api/sessions/{sid}/events", None),
        ("post", "/api/sessions/{sid}/drawings", {"drawings": []}),
        ("post", "/api/download", {"sessionId": "{sid}"}),
        ("post", "/api/close", {"sessionId": "{sid}"}),
        ("get", "/api/triggers?sessionId={sid}", None),
        ("delete", "/api/audio/l10n/DEFAULT/x.ogg?sessionId={sid}", None),
        ("get", "/api/sessions/{sid}/debug", None),
    ])
    def test_anonymous_is_rejected(self, setup, method, path, body):
        sid = setup["sid"]
        if body:
            body = {k: (v.format(sid=sid) if isinstance(v, str) else v) for k, v in body.items()}
        r = getattr(setup["anon"], method)(path.format(sid=sid), json=body)
        assert r.status_code == 403, (path, r.status_code)

    def test_bogus_token_is_rejected(self, setup):
        r = _move(_as(setup, "not-a-real-token"), setup["sid"], setup["groups"][0])
        assert r.status_code == 403


class TestRoles:
    def test_flight_lead_edits_only_own_group(self, setup):
        own, other = setup["groups"][:2]
        lead = _as(setup, _invite(setup, groupName=own))
        assert _move(lead, setup["sid"], own).status_code == 200
        assert _move(lead, setup["sid"], other).status_code == 403
        r = lead.post(f"/api/sessions/{setup['sid']}/unit-edit",
                      json={"edit": {"groupName": other, "field": "x"}})
        assert r.status_code == 403

    def test_co_editor_edits_any_group(self, setup):
        co = _as(setup, _invite(setup, role="co_editor"))
        for g in setup["groups"][:2]:
            assert _move(co, setup["sid"], g).status_code == 200

    def test_only_host_can_close_or_invite(self, setup):
        lead = _as(setup, _invite(setup, groupName=setup["groups"][0]))
        co = _as(setup, _invite(setup, role="co_editor"))
        for c in (lead, co):
            assert c.post("/api/close", json={"sessionId": setup["sid"]}).status_code == 403
            assert c.post(f"/api/sessions/{setup['sid']}/invite",
                          json={"groupName": setup["groups"][1]}).status_code == 403
            assert c.post(f"/api/sessions/{setup['sid']}/freeze").status_code == 403
        assert setup["host"].post("/api/close", json={"sessionId": setup["sid"]}).status_code == 200
        assert setup["host"].get(f"/api/sessions/{setup['sid']}/state").status_code == 404

    def test_flight_lead_cannot_change_mission_wide_data(self, setup):
        lead = _as(setup, _invite(setup, groupName=setup["groups"][0]))
        sid = setup["sid"]
        assert lead.post("/api/triggers", json={"sessionId": sid, "triggers": {"rules": []}}).status_code == 403
        assert lead.delete(f"/api/audio/l10n/DEFAULT/x.ogg?sessionId={sid}").status_code == 403
        assert lead.post(f"/api/sessions/{sid}/drawings", json={"drawings": []}).status_code == 403
        # ...but can read
        assert lead.get(f"/api/triggers?sessionId={sid}").status_code == 200
        assert lead.get(f"/api/sessions/{sid}/drawings").status_code == 200

    def test_token_in_query_works_for_media_urls(self, setup):
        r = setup["anon"].get(f"/api/audio/list?sessionId={setup['sid']}&token={setup['host_token']}")
        assert r.status_code == 200


class TestLuaEscaping:
    def test_forced_options_cannot_break_out_of_string(self):
        from services.unit_editor import _replace_forced_options
        from slpp import slpp as lua
        t = 'mission = {\n    ["forcedOptions"] =\n    {\n    },\n}'
        out = _replace_forced_options(t, {'k"]=1,x': 'v" os.exit() --'})
        parsed = lua.decode(out[out.index("{"):])
        assert parsed["forcedOptions"] == {'k"]=1,x': 'v" os.exit() --'}


class TestZipLimits:
    @staticmethod
    def _zip(**entries):
        import zipfile
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for name, data in entries.items():
                zf.writestr(name, data)
        return buf.getvalue()

    def test_total_size_cap(self):
        from services.miz_parser import check_zip_limits
        data = self._zip(mission=b"\0" * 50_000)
        check_zip_limits(data, max_total=100_000)
        with pytest.raises(ValueError):
            check_zip_limits(data, max_total=10_000)

    def test_mission_entry_cap(self, monkeypatch):
        import services.miz_parser as mp
        monkeypatch.setattr(mp, "MAX_MISSION_ENTRY", 1000)
        with pytest.raises(ValueError):
            mp.extract_mission_from_miz(self._zip(mission=b"x" * 5000))

    def test_manual_inflate_is_bounded(self):
        import zlib
        from services.archive_reader import _decompress
        c = zlib.compressobj(9, zlib.DEFLATED, -zlib.MAX_WBITS)
        bomb = c.compress(b"\0" * 1_000_000) + c.flush()
        with pytest.raises(ValueError):
            _decompress(bomb, 8, 1000)
        assert len(_decompress(bomb, 8, 1_000_000)) == 1_000_000


class TestNetGuard:
    def test_private_hosts_blocked_when_deployed(self, monkeypatch):
        from services import net_guard
        monkeypatch.delenv("ALLOW_PRIVATE_HOSTS", raising=False)
        monkeypatch.setenv("RAILWAY_ENVIRONMENT", "production")
        for h in ("127.0.0.1", "10.0.0.5", "169.254.169.254", "localhost", "::1"):
            with pytest.raises(ValueError):
                net_guard.check_public_host(h)
        net_guard.check_public_host("8.8.8.8")

    def test_private_hosts_allowed_locally(self, monkeypatch):
        from services import net_guard
        for k in ("ALLOW_PRIVATE_HOSTS", "RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID"):
            monkeypatch.delenv(k, raising=False)
        net_guard.check_public_host("127.0.0.1")
        monkeypatch.setenv("ALLOW_PRIVATE_HOSTS", "0")
        with pytest.raises(ValueError):
            net_guard.check_public_host("127.0.0.1")


class TestFindReplaceRegex:
    def test_normal_regex_still_works(self):
        from services.unit_editor import _find_replace_names
        t = '["name"] = "Enfield-1",\n["name"] = "Uzi-2",'
        out, n = _find_replace_names(t, r"(\w+)-(\d)", r"\2-\1", True, True, True)
        assert n == 2 and '"1-Enfield"' in out

    def test_pathological_regex_times_out(self):
        import time
        from services.unit_editor import _find_replace_names
        t = '["name"] = "' + "a" * 30 + '!",'
        start = time.time()
        try:
            _find_replace_names(t, r"^(a|aa)+$", "x", True, True, True)
        except ValueError:
            pass
        assert time.time() - start < 5

    def test_unhandled_errors_hide_traceback(self, flask_app, monkeypatch):
        endpoint = next(r.endpoint for r in flask_app.url_map.iter_rules() if r.rule == "/api/health")

        def _boom():
            raise RuntimeError("secret internals")
        monkeypatch.setitem(flask_app.view_functions, endpoint, _boom)
        monkeypatch.setitem(flask_app.config, "TESTING", False)
        monkeypatch.setitem(flask_app.config, "PROPAGATE_EXCEPTIONS", False)
        r = flask_app.test_client().get("/api/health")
        assert r.status_code == 500
        assert b"secret internals" not in r.data
        assert r.get_json() == {"error": "Internal server error"}


class TestIntelFiltering:
    def test_filter_keeps_only_own_side_and_unhidden(self):
        from app import _filter_for_flight_lead
        payload = {
            "groups": [
                {"groupId": 1, "groupName": "Uzi", "coalition": "blue"},
                {"groupId": 2, "groupName": "Trap", "coalition": "blue"},
                {"groupId": 3, "groupName": "SA-11", "coalition": "red"},
            ],
            "units": [{"unitId": 10, "groupId": 1}, {"unitId": 20, "groupId": 2}, {"unitId": 30, "groupId": 3}],
            "threats": [{"groupId": 3, "coalition": "red"}],
            "clientUnits": [{"groupName": "Uzi"}, {"groupName": "Trap"}],
            "suggestions": [{"unitId": 10}, {"unitId": 30}],
            "dtcFlights": ["Uzi", "Trap"],
            "drawings": [{"layer": "Blue"}, {"layer": "Red"}, {"layer": "Author"}, {"layer": "Common"}],
            "triggerZones": [{"name": "z"}],
            "countries": [{"coalition": "blue"}, {"coalition": "red"}],
            "overview": {"descriptionBlueTask": "b", "descriptionRedTask": "r"},
        }
        out = _filter_for_flight_lead({"hidden_groups": [2]}, payload, "Uzi")
        assert [g["groupId"] for g in out["groups"]] == [1]
        assert [u["unitId"] for u in out["units"]] == [10]
        assert out["threats"] == []
        assert out["clientUnits"] == [{"groupName": "Uzi"}]
        assert out["suggestions"] == [{"unitId": 10}]
        assert out["dtcFlights"] == ["Uzi"]
        assert {d["layer"] for d in out["drawings"]} == {"Blue", "Common"}
        assert out["triggerZones"] == []
        assert out["countries"] == [{"coalition": "blue"}]
        assert out["overview"] == {"descriptionBlueTask": "b"}

    def test_visibility_route_hides_group_from_flight_lead(self, setup):
        sid, (own, other) = setup["sid"], setup["groups"][:2]
        join = setup["host"].get(f"/api/sessions/{sid}/join?token={setup['host_token']}").get_json()
        other_id = next(g["groupId"] for g in join["groups"] if g["groupName"] == other)
        r = setup["host"].post(f"/api/sessions/{sid}/visibility", json={"hiddenGroupIds": [other_id]})
        assert r.status_code == 200

        tok = _invite(setup, groupName=own)
        lead = setup["anon"].get(f"/api/sessions/{sid}/join?token={tok}").get_json()
        names = {g["groupName"] for g in lead["groups"]}
        assert own in names and other not in names
        assert "plannerHiddenGroups" not in lead
        # host still sees everything, plus the hidden list
        host = setup["host"].get(f"/api/sessions/{sid}/join?token={setup['host_token']}").get_json()
        assert other in {g["groupName"] for g in host["groups"]}
        assert host["plannerHiddenGroups"] == [other_id]
        # flight leads can't change it
        assert _as(setup, tok).post(f"/api/sessions/{sid}/visibility",
                                    json={"hiddenGroupIds": []}).status_code == 403


class TestViewer:
    """Kneeboard QR links: read-only, one flight, filtered like a flight lead."""

    def test_viewer_can_read_but_never_write(self, setup):
        own = setup["groups"][0]
        tok = _invite(setup, groupName=own, role="viewer")
        v = _as(setup, tok)
        sid = setup["sid"]
        join = setup["anon"].get(f"/api/sessions/{sid}/join?token={tok}").get_json()
        assert join["role"] == "viewer" and join["assignedGroup"] == own
        assert v.get(f"/api/sessions/{sid}/state").status_code == 200
        assert v.get(f"/api/sessions/{sid}/events").status_code == 200
        writes = [
            ("post", f"/api/sessions/{sid}/edit", {"groupName": own, "action": "update", "wpIndex": 1,
                                                   "data": {"field": "name", "value": "X"}}),
            ("post", f"/api/sessions/{sid}/unit-edit", {"edit": {"groupName": own, "field": "x"}}),
            ("post", f"/api/sessions/{sid}/events", {"event": {"type": "note"}}),
            ("post", f"/api/sessions/{sid}/ready", {}),
            ("post", f"/api/sessions/{sid}/aar", {"format": "md"}),
            ("post", "/api/download", {"sessionId": sid}),
            ("post", f"/api/sessions/{sid}/drawings", {"drawings": []}),
        ]
        for method, path, body in writes:
            r = getattr(v, method)(path, json=body)
            assert r.status_code == 403, (path, r.status_code)

    def test_viewer_link_is_separate_and_hidden_from_participants(self, setup):
        own = setup["groups"][0]
        lead = _invite(setup, groupName=own)
        view = _invite(setup, groupName=own, role="viewer")
        assert view != lead
        assert view == _invite(setup, groupName=own, role="viewer")   # stable
        setup["anon"].get(f"/api/sessions/{setup['sid']}/join?token={view}")
        parts = setup["host"].get(f"/api/sessions/{setup['sid']}/state").get_json()["participants"]
        assert [p["name"] for p in parts.values()] == ["Flight Lead"]

    def test_connected_viewer_does_not_block_all_ready(self, setup):
        own = setup["groups"][0]
        lead_tok = _invite(setup, groupName=own)
        view_tok = _invite(setup, groupName=own, role="viewer")
        sid = setup["sid"]
        for t in (lead_tok, view_tok):
            setup["anon"].get(f"/api/sessions/{sid}/join?token={t}")
        r = _as(setup, lead_tok).post(f"/api/sessions/{sid}/ready", json={})
        assert r.get_json()["allReady"] is True
