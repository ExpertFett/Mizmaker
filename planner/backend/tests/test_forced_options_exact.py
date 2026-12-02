"""The exact forced-options path (services/forced_options.py): what the
Options panel and its presets use. Values go in and come out in DCS's own
types, and a mission that already forces the table is left byte-identical."""

from __future__ import annotations

import io
import json
import zipfile

import pytest

from services.forced_options import option_issues, raw_forced_options, replace_exact
from services.mission_compare import compare_miz
from services.miz_parser import parse_mission_text

STANDARD = {
    "Supercarrier": {"deck_crew": True}, "birds": 0, "civTraffic": "", "easyCommunication": False,
    "externalViews": True, "fuel": False, "geffect": "realistic", "immortal": False, "labels": 3,
    "optionsView": "optview_onlyallies", "permitCrash": True, "userMarks": True, "weapons": False,
}
ME = ('mission = \n{\n\t["forcedOptions"] = \n\t{\n\t\t["fuel"] = false,\n\t\t["birds"] = 0,\n'
      '\t\t["Supercarrier"] = \n\t\t{\n\t\t\t["deck_crew"] = true,\n\t\t}, -- end of ["Supercarrier"]\n'
      '\t\t["labels"] = 3,\n\t}, -- end of ["forcedOptions"]\n\t["start_time"] = 21600,\n} -- end of mission\n')
COMPACT = ('mission=\n{\n\t["forcedOptions"]=\n\t{\n\t\t["RBDAI"]=false,\n\t\t["birds"]=true,\n\t\t["labels"]=0\n\t},\n'
           '\t["goals"]=\n\t{\n\t},\n} -- end of mission\n')
SPACES = ('mission = \n{\n    ["forcedOptions"] =\n    {\n        ["easyComms"] = false,\n        ["birds"] = false,\n'
          '    }, -- end of ["forcedOptions"]\n    ["start_time"] = 0,\n} -- end of mission\n')
NONE = 'mission = \n{\n\t["start_time"] = 21600,\n} -- end of mission\n'


def forced(text):
    return raw_forced_options(parse_mission_text(text))


class TestReplaceExact:
    def test_a_mission_that_already_forces_the_table_is_returned_untouched(self):
        table = {"fuel": False, "birds": 0, "Supercarrier": {"deck_crew": True}, "labels": 3}
        assert replace_exact(ME, table) is ME
        # key order does not matter
        assert replace_exact(ME, dict(reversed(list(table.items())))) is ME

    def test_a_type_difference_is_a_difference(self):
        out = replace_exact(ME, {"fuel": False, "birds": False, "Supercarrier": {"deck_crew": True}, "labels": 3})
        assert out is not ME and '["birds"] = false,' in out
        assert forced(out)["birds"] is False

    @pytest.mark.parametrize("src", [ME, COMPACT, SPACES, NONE])
    def test_every_layout_ends_up_forcing_exactly_the_table(self, src):
        out = replace_exact(src, STANDARD)
        got = forced(out)
        assert got == STANDARD
        assert isinstance(got["birds"], int) and not isinstance(got["birds"], bool)
        assert got["geffect"] == "realistic" and got["civTraffic"] == ""
        # the rest of the mission is still there
        assert out.rstrip().endswith("} -- end of mission")
        assert out.count('["forcedOptions"] = ') == 1   # still exactly one table

    def test_nothing_outside_the_table_moves(self):
        out = replace_exact(ME, STANDARD)
        head, tail = ME.split('["forcedOptions"]', 1)
        assert out.startswith(head)
        assert out.endswith(', -- end of ["forcedOptions"]\n\t["start_time"] = 21600,\n} -- end of mission\n')

    def test_kept_keys_keep_their_order_and_new_ones_follow_sorted(self):
        out = replace_exact(ME, STANDARD)
        keys = [ln.strip().split('"')[1] for ln in out.split("\n") if ln.startswith('\t\t["')]
        assert keys[:4] == ["fuel", "birds", "Supercarrier", "labels"]
        assert keys[4:] == sorted(keys[4:])

    def test_indentation_follows_the_mission(self):
        assert '\n        ["birds"] = 0,' in replace_exact(SPACES, STANDARD)
        assert '\n\t\t["birds"] = 0,' in replace_exact(COMPACT, STANDARD)

    def test_windows_line_endings_are_kept(self):
        out = replace_exact(ME.replace("\n", "\r\n"), STANDARD)
        assert "\r\n" in out and "\n" not in out.replace("\r\n", "")

    def test_an_empty_table_unforces_everything(self):
        out = replace_exact(ME, {})
        assert forced(out) == {}
        assert replace_exact(NONE, {}) is NONE

    @pytest.mark.parametrize("bad", [None, [], "x", {"bad key": 1}, {"a": float("nan")}, {"a": {"b": {"c": {"d": {"e": {"f": {"g": {"h": 1}}}}}}}}, {"a": object}])
    def test_values_that_cannot_be_written_are_refused(self, bad):
        with pytest.raises(ValueError):
            replace_exact(ME, bad)

    def test_strings_are_escaped(self):
        out = replace_exact(ME, {"civTraffic": 'lo"w'})
        assert '["civTraffic"] = "lo\\"w",' in out
        assert forced(out)["civTraffic"] == 'lo"w'


class TestIssues:
    def test_a_clean_table_has_none(self):
        assert option_issues(STANDARD) == []

    def test_wrong_types_and_stray_keys(self):
        issues = {i["key"]: i for i in option_issues({
            "birds": True, "geffect": 2, "civTraffic": "busy", "padlock": 1, "easyComms": False, "easyRadar": False, "madeUp": 1,
            "labels": 7, "spottingDot": "auto",
        })}
        assert issues["birds"]["level"] == "warn" and "number" in issues["birds"]["text"]
        assert issues["labels"]["level"] == "warn" and "7" in issues["labels"]["text"]
        assert issues["spottingDot"]["level"] == "warn" and "a number" in issues["spottingDot"]["text"]
        assert issues["geffect"]["level"] == "warn" and "realistic" in issues["geffect"]["text"]
        assert issues["civTraffic"]["level"] == "warn"
        assert issues["padlock"]["level"] == "warn"
        assert issues["easyComms"]["level"] == "info" and "easyCommunication" in issues["easyComms"]["text"]
        assert issues["easyRadar"]["level"] == "info"
        assert issues["madeUp"]["level"] == "info"


class TestThroughTheApp:
    def test_upload_reports_the_raw_table(self, client, simple_miz_bytes):
        up = client.post("/api/upload", data={"file": (io.BytesIO(simple_miz_bytes), "m.miz")}, content_type="multipart/form-data").get_json()
        assert isinstance(up["forcedOptionsRaw"], dict)
        text = zipfile.ZipFile(io.BytesIO(simple_miz_bytes)).read("mission").decode("utf-8")
        assert up["forcedOptionsRaw"] == json.loads(json.dumps(forced(text)))

    def test_download_with_a_preset_changes_only_the_forced_options(self, client, simple_miz_bytes):
        up = client.post("/api/upload", data={"file": (io.BytesIO(simple_miz_bytes), "m.miz")}, content_type="multipart/form-data").get_json()
        r = client.post("/api/download", json={"sessionId": up["sessionId"], "kneeboards": [],
                                               "unitEdits": [{"field": "forcedOptionsExact", "value": STANDARD}]})
        assert r.status_code == 200
        out = r.data
        text = zipfile.ZipFile(io.BytesIO(out)).read("mission").decode("utf-8")
        assert forced(text) == STANDARD
        report = compare_miz(simple_miz_bytes, out)
        touched = {s["id"] for s in report["sections"] if s["items"]}
        assert touched <= {"options", "files"}, report["summary"]
        assert [i["label"] for s in report["sections"] if s["id"] == "files" for i in s["items"]] == ["mission"]

    def test_download_with_the_same_table_changes_nothing(self, client, simple_miz_bytes):
        up = client.post("/api/upload", data={"file": (io.BytesIO(simple_miz_bytes), "m.miz")}, content_type="multipart/form-data").get_json()
        r = client.post("/api/download", json={"sessionId": up["sessionId"], "kneeboards": [],
                                               "unitEdits": [{"field": "forcedOptionsExact", "value": up["forcedOptionsRaw"]}]})
        a, b = zipfile.ZipFile(io.BytesIO(simple_miz_bytes)), zipfile.ZipFile(io.BytesIO(r.data))
        assert a.read("mission") == b.read("mission")
