"""Mission compare (services/mission_compare.py + /api/compare)."""

from __future__ import annotations

import io
import re
import zipfile

import pytest

from services.mission_compare import compare_miz


def remake(miz: bytes, edit_mission=None, add=None, drop=None, replace=None) -> bytes:
    """A copy of the archive with the mission text edited and files added / dropped / replaced."""
    zin = zipfile.ZipFile(io.BytesIO(miz))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for i in zin.infolist():
            if drop and i.filename in drop:
                continue
            data = zin.read(i.filename)
            if i.filename == "mission" and edit_mission:
                data = edit_mission(data.decode("utf-8")).encode("utf-8")
            if replace and i.filename in replace:
                data = replace[i.filename]
            z.writestr(i.filename, data)
        for name, data in (add or {}).items():
            z.writestr(name, data)
    return out.getvalue()


def section(report, sid):
    return next(s for s in report["sections"] if s["id"] == sid)["items"]


def labels(report, sid, kind=None):
    return [i["label"] for i in section(report, sid) if kind is None or i["kind"] == kind]


class TestCompare:
    def test_a_mission_against_itself(self, simple_miz_bytes):
        r = compare_miz(simple_miz_bytes, simple_miz_bytes)
        assert r["identical"] is True and r["sameContent"] is True and r["summary"] == []
        assert all(s["items"] == [] for s in r["sections"])

    def test_a_resave_with_different_text_but_the_same_data_is_not_a_change(self, simple_miz_bytes):
        # trailing spaces after "=" and Windows line endings: other bytes, same tables
        resaved = remake(simple_miz_bytes, lambda m: m.replace("\n", "\r\n"))
        r = compare_miz(simple_miz_bytes, resaved)
        assert r["identical"] is False and r["sameContent"] is True, r["summary"]

    def test_forced_options_show_added_removed_changed_and_type(self, simple_miz_bytes):
        def forced(body):
            def edit(m):
                a = m.index('["forcedOptions"]')
                b = m.index("{", a)
                depth, j = 0, b
                while True:
                    depth += m[j] == "{"
                    depth -= m[j] == "}"
                    if depth == 0:
                        break
                    j += 1
                return m[:a] + '["forcedOptions"] = \n\t{\n' + body + '\t}' + m[j + 1:]
            return edit

        base = remake(simple_miz_bytes, forced('\t\t["birds"] = 0,\n\t\t["labels"] = 3,\n'))
        r = compare_miz(base, remake(base, forced('\t\t["birds"] = false,\n\t\t["wakeTurbulence"] = true,\n')))
        items = {i["label"]: i for i in section(r, "options")}
        assert items["birds"]["kind"] == "changed" and items["birds"]["before"] == "0" and items["birds"]["after"] == "false"
        assert items["wakeTurbulence"]["kind"] == "added" and items["wakeTurbulence"]["after"] == "true"
        assert items["labels"]["kind"] == "removed" and items["labels"]["before"] == "3"
        assert {"label": "Forced options changed", "count": 3} in r["summary"]

    def test_group_route_and_unit_changes_are_described(self, simple_miz_bytes):
        base_text = zipfile.ZipFile(io.BytesIO(simple_miz_bytes)).read("mission").decode("utf-8")
        alt = re.search(r'\["alt"\] = (\d+(?:\.\d+)?),', base_text)
        skill = re.search(r'\["skill"\] = "([^"]+)",', base_text)
        assert alt and skill

        def edit(m):
            m = m.replace(alt.group(0), '["alt"] = 9144,', 1)
            return m.replace(skill.group(0), '["skill"] = "Ace",' if skill.group(1) != "Ace" else '["skill"] = "Good",', 1)

        r = compare_miz(simple_miz_bytes, remake(simple_miz_bytes, edit))
        changed = [i for i in section(r, "groups") if i["kind"] == "changed"]
        assert changed, r["summary"]
        text = "\n".join(d for i in changed for d in i["detail"])
        assert "30,000 ft" in text or "altitude" in text or "alt" in text
        assert "skill" in text
        assert any(s["label"] == "Groups changed" for s in r["summary"])

    def test_added_and_removed_groups(self, simple_miz_bytes):
        base_text = zipfile.ZipFile(io.BytesIO(simple_miz_bytes)).read("mission").decode("utf-8")
        name = re.search(r'\["name"\] = "([^"]+)",\s*\n\s*\["start_time"\]', base_text)
        if not name:
            pytest.skip("fixture layout: group name not found next to start_time")
        renamed = remake(simple_miz_bytes, lambda m: m.replace(name.group(0), name.group(0).replace(name.group(1), "Renamed Group"), 1))
        r = compare_miz(simple_miz_bytes, renamed)
        assert "Renamed Group" in labels(r, "groups", "added")
        assert name.group(1) in labels(r, "groups", "removed")

    def test_files_and_kneeboard_pages(self, simple_miz_bytes):
        after = remake(simple_miz_bytes, add={"KNEEBOARD/IMAGES/Threat_Card.png": b"\x89PNG fake",
                                              "l10n/DEFAULT/New.lua": b"env.info('hi')\n"})
        r = compare_miz(simple_miz_bytes, after)
        assert labels(r, "kneeboards", "added") == ["KNEEBOARD/IMAGES/Threat_Card.png"]
        assert "l10n/DEFAULT/New.lua" in labels(r, "files", "added")
        back = compare_miz(after, simple_miz_bytes)
        assert labels(back, "kneeboards", "removed") == ["KNEEBOARD/IMAGES/Threat_Card.png"]

    def test_a_changed_script_reports_lines(self, simple_miz_bytes):
        a = remake(simple_miz_bytes, add={"l10n/DEFAULT/S.lua": b"one\ntwo\nthree\n"})
        b = remake(a, replace={"l10n/DEFAULT/S.lua": b"one\nTWO\nthree\nfour\n"})
        item = next(i for i in section(compare_miz(a, b), "files") if i["label"] == "l10n/DEFAULT/S.lua")
        assert item["kind"] == "changed" and item["detail"] == ["+2 / -1 lines"]
        crlf = remake(a, replace={"l10n/DEFAULT/S.lua": b"one\r\ntwo\r\nthree\r\n"})
        assert "l10n/DEFAULT/S.lua" not in labels(compare_miz(a, crlf), "files")


class TestRoute:
    def test_session_form_defaults_to_the_other_file_being_older(self, client, simple_miz_bytes):
        up = client.post("/api/upload", data={"file": (io.BytesIO(simple_miz_bytes), "now.miz")}, content_type="multipart/form-data")
        sid = up.get_json()["sessionId"]
        older = remake(simple_miz_bytes, add={"KNEEBOARD/IMAGES/Old.png": b"x"})
        r = client.post("/api/compare", data={"sessionId": sid, "file": (io.BytesIO(older), "old.miz")}, content_type="multipart/form-data")
        assert r.status_code == 200, r.get_json()
        body = r.get_json()
        assert body["before"]["name"] == "old.miz" and body["after"]["name"] == "now.miz"
        assert [i["kind"] for s in body["sections"] if s["id"] == "kneeboards" for i in s["items"]] == ["removed"]
        r2 = client.post("/api/compare", data={"sessionId": sid, "otherIs": "after", "file": (io.BytesIO(older), "old.miz")},
                         content_type="multipart/form-data")
        assert r2.get_json()["before"]["name"] == "now.miz"

    def test_two_files_without_a_session(self, flask_app, simple_miz_bytes):
        c = flask_app.test_client()
        r = c.post("/api/compare", data={"before": (io.BytesIO(simple_miz_bytes), "a.miz"), "after": (io.BytesIO(simple_miz_bytes), "b.miz")},
                   content_type="multipart/form-data")
        assert r.status_code == 200 and r.get_json()["identical"] is True

    def test_bad_requests(self, flask_app, client, simple_miz_bytes):
        c = flask_app.test_client()
        assert c.post("/api/compare", data={}, content_type="multipart/form-data").status_code == 400
        assert c.post("/api/compare", data={"before": (io.BytesIO(b"not a zip"), "a.miz"), "after": (io.BytesIO(b"nope"), "b.miz")},
                      content_type="multipart/form-data").status_code == 400
        up = client.post("/api/upload", data={"file": (io.BytesIO(simple_miz_bytes), "now.miz")}, content_type="multipart/form-data")
        sid = up.get_json()["sessionId"]
        assert client.post("/api/compare", data={"sessionId": sid}, content_type="multipart/form-data").status_code == 400
        # another caller without the session's token
        assert c.post("/api/compare", data={"sessionId": sid, "file": (io.BytesIO(simple_miz_bytes), "x.miz")},
                      content_type="multipart/form-data").status_code == 403
