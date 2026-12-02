"""Mission compare (services/mission_compare.py + /api/compare)."""

from __future__ import annotations

import io
import re
import zipfile

import pytest

from services.mission_compare import _groups_section, _triggers_section, compare_miz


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

    def test_a_renamed_group_is_one_line_not_one_added_and_one_removed(self, simple_miz_bytes):
        base_text = zipfile.ZipFile(io.BytesIO(simple_miz_bytes)).read("mission").decode("utf-8")
        name = re.search(r'\["name"\] = "([^"]+)",\s*\n\s*\["start_time"\]', base_text)
        if not name:
            pytest.skip("fixture layout: group name not found next to start_time")
        renamed = remake(simple_miz_bytes, lambda m: m.replace(name.group(0), name.group(0).replace(name.group(1), "Renamed Group"), 1))
        r = compare_miz(simple_miz_bytes, renamed)
        items = section(r, "groups")
        assert [(i["kind"], i["before"], i["after"]) for i in items] == [("renamed", name.group(1), "Renamed Group")]
        assert "detail" not in items[0]                      # nothing but the name changed
        assert {"label": "Groups renamed", "count": 1} in r["summary"] and r["sameContent"] is False
        assert not any(s["label"] in ("Groups added", "Groups removed", "Groups changed") for s in r["summary"])
        back = section(compare_miz(renamed, simple_miz_bytes), "groups")
        assert [(i["kind"], i["before"], i["after"]) for i in back] == [("renamed", "Renamed Group", name.group(1))]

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


def unit(name, uid, typ="F-16C_50", x=0.0, y=0.0, **more):
    return {"name": name, "unitId": uid, "type": typ, "x": x, "y": y, "skill": "High", **more}


def group(name, gid, units, x=0.0, y=0.0, **more):
    return {"name": name, "groupId": gid, "x": x, "y": y, "units": units, "route": {"points": []}, **more}


def mission(*groups, side="blue", category="plane", zones=()):
    return {"coalition": {side: {"country": [{"name": "USA", category: {"group": list(groups)}}]}},
            "triggers": {"zones": list(zones)}}


def kinds(section_):
    return [(i["kind"], i.get("before"), i.get("after") if i["kind"] == "renamed" else None, i["label"]) for i in section_["items"]]


class TestRenames:
    """A thing whose name changed is the same thing: one "renamed" line."""

    def test_group_found_again_by_its_id(self):
        a = mission(group("Tanker", 5, [unit("Tanker-1", 9, "S-3B Tanker")]))
        b = mission(group("Texaco", 5, [unit("Texaco-1", 9, "S-3B Tanker")]))
        sec, counts = _groups_section(a, b)
        assert kinds(sec) == [("renamed", "Tanker", "Texaco", "Texaco")]
        assert sec["items"][0]["detail"] == ["Unit renamed: Tanker-1 -> Texaco-1"]
        assert counts == {"added": 0, "removed": 0, "renamed": 1, "changed": 0}

    def test_the_rest_of_a_renamed_groups_changes_are_still_listed(self):
        a = mission(group("Tanker", 5, [unit("Tanker-1", 9, "S-3B Tanker")], frequency=251.0))
        b = mission(group("Texaco", 5, [unit("Texaco-1", 9, "S-3B Tanker", skill="Ace")], frequency=317.5))
        detail = _groups_section(a, b)[0]["items"][0]["detail"]
        assert "Frequency: 251.000 -> 317.500" in detail
        assert "Unit renamed: Tanker-1 -> Texaco-1" in detail
        assert "Texaco-1: skill High -> Ace" in detail
        assert not any(d.startswith(("Unit removed", "Unit added")) for d in detail)

    def test_group_found_again_by_place_when_the_ids_were_renumbered(self):
        a = mission(group("SA-2 North", 5, [unit("n1", 9, "SNR_75V"), unit("n2", 10, "S_75M_Volhov")], x=1000.2, y=-40.0))
        b = mission(group("SAM Alpha", 41, [unit("a1", 90, "SNR_75V"), unit("a2", 91, "S_75M_Volhov")], x=1000.2, y=-40.0),
                    category="plane")
        sec, counts = _groups_section(a, b)
        assert kinds(sec) == [("renamed", "SA-2 North", "SAM Alpha", "SAM Alpha")]
        # no ids in common, so the units are paired by seat
        assert sec["items"][0]["detail"] == ["Unit renamed: n1 -> a1", "Unit renamed: n2 -> a2"]

    def test_a_different_group_is_still_added_and_removed(self):
        a = mission(group("Bengal", 5, [unit("Bengal-1", 9)], x=0.0))
        other_id_and_place = mission(group("Dodge", 6, [unit("Dodge-1", 12)], x=5000.0))
        assert sorted(k[0] for k in kinds(_groups_section(a, other_id_and_place)[0])) == ["added", "removed"]
        # the id was used again for another kind of aircraft somewhere else
        other_type = mission(group("Shell", 5, [unit("Shell-1", 9, "KC-135")], x=5000.0))
        assert sorted(k[0] for k in kinds(_groups_section(a, other_type)[0])) == ["added", "removed"]

    def test_two_candidates_are_never_guessed_between(self):
        # two identical groups on the same spot, no ids to tell them apart
        def g(name):
            e = group(name, None, [unit(name + "-1", None, "Hawk ln")], x=10.0, y=10.0)
            del e["groupId"]
            return e
        sec, counts = _groups_section(mission(g("A1"), g("A2")), mission(g("B1"), g("B2")))
        assert counts == {"added": 2, "removed": 2, "renamed": 0, "changed": 0}

    def test_many_renamed_units_are_one_line(self):
        a = mission(group("Hawg", 5, [unit(f"Hawg-{i}", 20 + i) for i in range(1, 5)]))
        b = mission(group("Hawg", 5, [unit(f"Boar-{i}", 20 + i) for i in range(1, 5)]))
        sec, counts = _groups_section(a, b)
        assert kinds(sec) == [("changed", None, None, "Hawg")]
        assert sec["items"][0]["detail"] == ["4 units renamed: Hawg-1 -> Boar-1, and so on"]

    def test_a_unit_swapped_for_another_type_is_not_a_rename(self):
        a = mission(group("Hawg", 5, [unit("Hawg-1", 21, "A-10C_2")]))
        b = mission(group("Hawg", 5, [unit("Viper-1", 30, "F-16C_50")]))
        detail = _groups_section(a, b)[0]["items"][0]["detail"]
        assert detail == ["Unit removed: Hawg-1 (A-10C_2)", "Unit added: Viper-1 (F-16C_50)"]

    def test_a_renamed_zone(self):
        zone = lambda name, zid, x=0.0, radius=3000: {"name": name, "zoneId": zid, "type": 0, "x": x, "y": 0.0, "radius": radius}
        a = mission(zones=[zone("Kill box", 3), zone("Gone", 4)])
        b = mission(zones=[zone("KB Alpha", 3, radius=5000), zone("New", 7, x=90000.0)])
        items = _triggers_section(a, b)["items"]
        assert [(i["kind"], i["label"]) for i in items] == [("added", "Zone: New"), ("removed", "Zone: Gone"), ("renamed", "Zone: KB Alpha")]
        assert items[2]["before"] == "Zone: Kill box" and items[2]["after"] == "KB Alpha"
        assert items[2]["detail"] == ["radius 3000 m -> 5000 m"]
        only_name = _triggers_section(mission(zones=[zone("One", 1)]), mission(zones=[zone("Uno", 1)]))["items"]
        assert [(i["kind"], "detail" in i) for i in only_name] == [("renamed", False)]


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
