"""Inline trigger read / compile / rewrite (services/trigger_rules.py).

The Triggers tab used to be blind on every mission saved by the current DCS
Mission Editor (inline format): rule bodies came back empty, and deletes,
reorders and on/off changes never reached the .miz. These tests pin the
replacement: real bodies are read, a rule is editable only when our compiler
reproduces DCS's own compiled trig exactly, and saves rebuild trigrules +
trig in the requested order.
"""
import copy
import glob
import os
import zipfile
from pathlib import Path

import pytest

from services.miz_parser import parse_mission_text
from services import trigger_rules as T

FIXTURE = Path(__file__).parent / "fixtures" / "simple.miz"
MISSIONS_DIR = Path(os.path.expanduser("~")) / "Saved Games" / "DCS.dcs_serverrelease" / "Missions"


def _text() -> str:
    return zipfile.ZipFile(FIXTURE).read("mission").decode("utf-8")


def _state(text: str):
    md = parse_mission_text(text)
    return md, T.read_rules(md)


def _save(text: str, rules, **kw):
    md = parse_mission_text(text)
    return T.save_rules(text, md, copy.deepcopy(rules), **kw)


def _trig(md, section: str, i: int):
    """Decoded trig[section][i] (the parser leaves some escapes raw)."""
    return T._unesc(T._at((md.get("trig") or {}).get(section), i))


def _assert_consistent(text: str):
    """Every editable rule's compiled trig must match our compiler at its
    (possibly new) index — i.e. renumbering kept trig aligned."""
    md, rules = _state(text)
    for r in rules:
        if not r["editable"]:
            continue
        comp = T.compile_rule([c["raw"] for c in r["conditions"]],
                              [a["raw"] for a in r["actions"]], r["predicate"], r["id"])
        assert comp is not None
        for s in T.COMPILED_SECTIONS:
            assert comp.get(s) == _trig(md, s, r["id"]), (r["name"], s)
    return md, rules


# ── read ───────────────────────────────────────────────────────────────────

def test_reads_inline_bodies_and_marks_editable():
    _, rules = _state(_text())
    assert len(rules) == 5
    assert all(r["editable"] for r in rules)
    first = rules[0]
    assert first["eventType"] == "onMissionStart"
    assert [a["type"] for a in first["actions"]] == ["RADIO_ITEM_COALITION"] * 4
    assert first["actions"][0]["raw"]["predicate"] == "a_add_radio_item_for_coalition"
    assert rules[1]["eventType"] == "switched"          # triggerFront
    assert rules[1]["conditions"][0]["type"] == "FLAG_IS_TRUE"


# ── no-op + structural edits ───────────────────────────────────────────────

def test_noop_save_preserves_triggers():
    text = _text()
    md, rules = _state(text)
    out, warnings = _save(text, rules)
    md2 = parse_mission_text(out)
    assert warnings == []
    assert md2["trigrules"] == md["trigrules"]
    for s in T.TRIG_SECTIONS:
        for i in range(1, 6):
            assert _trig(md2, s, i) == _trig(md, s, i)


def test_delete_middle_rule_renumbers_trig():
    text = _text()
    _, rules = _state(text)
    names = [r["name"] for r in rules]
    out, _ = _save(text, [r for r in rules if r["id"] != 2])
    md, after = _assert_consistent(out)
    assert [r["name"] for r in after] == names[:1] + names[2:]
    assert _trig(md, "func", 5) is None          # old last slot gone


def test_reorder_rules():
    text = _text()
    _, rules = _state(text)
    out, _ = _save(text, list(reversed(rules)))
    _, after = _assert_consistent(out)
    assert [r["name"] for r in after] == [r["name"] for r in reversed(rules)]


def test_toggle_enabled_writes_trig_flag():
    text = _text()
    _, rules = _state(text)
    rules[2]["enabled"] = False
    out, _ = _save(text, rules)
    md, after = _state(out)
    assert after[2]["enabled"] is False
    assert _trig(md, "flag", 3) is False
    assert after[1]["enabled"] is True


def test_rename_keeps_body():
    text = _text()
    _, rules = _state(text)
    rules[3]["name"] = 'Lights "Launch" mode'
    out, _ = _save(text, rules)
    _, after = _assert_consistent(out)
    assert after[3]["name"] == 'Lights "Launch" mode'
    assert after[3]["actions"] == rules[3]["actions"]


# ── edits + new rules ──────────────────────────────────────────────────────

def test_edit_editable_rule_recompiles():
    text = _text()
    _, rules = _state(text)
    clear = next(a for a in rules[1]["actions"] if a["type"] == "CLEAR_FLAG")
    clear["params"]["flag"] = "4242"
    out, _ = _save(text, rules)
    md, after = _assert_consistent(out)
    assert 'a_clear_flag("4242")' in _trig(md, "actions", 2)


def test_new_rule_is_compiled():
    text = _text()
    _, rules = _state(text)
    lua = 'local t = { name = "x\\\\" } trigger.action.outText("}{", 5)'
    rules.append({
        "id": 99, "name": "New rule", "enabled": True, "eventType": "once",
        "conditions": [{"type": "TIME_MORE_THAN", "params": {"seconds": 5}}],
        "actions": [{"type": "DO_SCRIPT", "params": {"lua": lua}}],
    })
    out, warnings = _save(text, rules)
    assert warnings == []
    md, after = _assert_consistent(out)
    assert len(after) == 6
    assert after[5]["actions"][0]["params"]["lua"] == lua
    assert _trig(md, "conditions", 6) == "return(c_time_after(5) )"
    assert _trig(md, "actions", 6).endswith(" mission.trig.func[6]=nil;")
    # Braces/quotes inside script text must not confuse a second save.
    out2, _ = _save(out, after)
    assert parse_mission_text(out2)["trigrules"] == md["trigrules"]


def test_same_name_new_rule_replaces_in_place():
    """Carrier / ATIS / F10 generators push a new rule with an existing
    name to mean "replace it"."""
    text = _text()
    _, rules = _state(text)
    rules.append({
        "id": 500, "name": "CVN Lights Off", "enabled": True, "eventType": "switched",
        "conditions": [{"type": "FLAG_IS_TRUE", "params": {"flag": "88"}}],
        "actions": [{"type": "CLEAR_FLAG", "params": {"flag": "89"}}],
    })
    out, _ = _save(text, rules)
    _, after = _assert_consistent(out)
    assert len(after) == 5
    off = after[2]
    assert off["name"] == "CVN Lights Off"
    assert off["conditions"][0]["params"]["flag"] == "88"


def test_mission_without_triggers_gets_compiled_rules():
    """The old indexed path wrote trigrules but left trig empty, so rules
    added to a trigger-less mission never fired."""
    text = _text()
    _, rules = _state(text)
    empty, _ = _save(text, [], allow_mass_delete=True)
    assert _state(empty)[1] == []
    out, _ = _save(empty, [{
        "id": 1, "name": "Only", "enabled": True, "eventType": "once",
        "conditions": [{"type": "FLAG_IS_TRUE", "params": {"flag": "5"}}],
        "actions": [{"type": "GROUP_ACTIVATE", "params": {"group": "12"}}],
    }])
    md, after = _assert_consistent(out)
    assert after[0]["editable"]
    assert _trig(md, "actions", 1).startswith("a_activate_group(12);")


# ── guards ─────────────────────────────────────────────────────────────────

def test_mass_delete_refused_without_flag():
    text = _text()
    _, rules = _state(text)
    with pytest.raises(T.TriggerSaveError):
        _save(text, rules[:1])
    out, _ = _save(text, rules[:1], allow_mass_delete=True)
    assert len(_state(out)[1]) == 1


def test_read_only_rule_can_move_but_not_change():
    text = _text()
    _, rules = _state(text)
    rules.append({
        "id": 77, "name": "Country sound", "enabled": True, "eventType": "once",
        "conditions": [{"type": "TIME_MORE_THAN", "params": {"seconds": 1}}],
        "actions": [{"type": "DCS_RAW", "params": {},
                     "raw": {"predicate": "a_out_sound_c", "file": "ResKey_1",
                             "start_delay": 0, "country": 2}}],
    })
    out, warnings = _save(text, rules)
    assert warnings == ["Country sound"]              # saved, but not compiled
    _, after = _state(out)
    ro = after[5]
    assert ro["editable"] is False and "a_out_sound_c" in ro["readOnlyReason"]

    edited = copy.deepcopy(after)
    edited[5]["conditions"][0]["params"]["seconds"] = 9
    with pytest.raises(T.TriggerSaveError):
        _save(out, edited)

    moved = [after[5]] + after[:5]
    moved[0] = {**moved[0], "name": "Country sound (renamed)"}
    out2, _ = _save(out, moved)
    _, after2 = _assert_consistent(out2)
    assert after2[0]["name"] == "Country sound (renamed)"
    assert after2[0]["actions"][0]["raw"]["predicate"] == "a_out_sound_c"

    out3, _ = _save(out2, after2[1:])
    assert len(_state(out3)[1]) == 5


# ── API ────────────────────────────────────────────────────────────────────

def test_api_save_returns_fresh_rules(client, uploaded_session):
    sid = uploaded_session["sessionId"]
    got = client.get(f"/api/triggers?sessionId={sid}").get_json()
    rules = got["rules"]
    assert rules[0]["actions"], "inline bodies are returned"
    res = client.post("/api/triggers", json={
        "sessionId": sid, "triggers": {"rules": list(reversed(rules))},
    })
    assert res.status_code == 200, res.get_json()
    body = res.get_json()
    assert [r["id"] for r in body["rules"]] == [1, 2, 3, 4, 5]
    assert body["rules"][0]["name"] == rules[-1]["name"]
    assert body["idMap"] == {"5": 1, "4": 2, "3": 3, "2": 4, "1": 5}
    assert body["warnings"] == []
    bad = client.post("/api/triggers", json={"sessionId": sid, "triggers": {"rules": []}})
    assert bad.status_code == 422


# ── real missions (local only) ─────────────────────────────────────────────

@pytest.mark.skipif(not MISSIONS_DIR.is_dir(), reason="local DCS missions not available")
def test_real_missions_noop_roundtrip():
    paths = sorted(glob.glob(str(MISSIONS_DIR / "*.miz")))[:60]
    assert paths
    for p in paths:
        text = zipfile.ZipFile(p).read("mission").decode("utf-8")
        md, rules = _state(text)
        out, _ = _save(text, rules)
        md2 = parse_mission_text(out)
        assert md2["trigrules"] == md["trigrules"], p
        for s in T.TRIG_SECTIONS:
            for i in range(1, len(rules) + 1):
                assert _trig(md2, s, i) == _trig(md, s, i), (p, s, i)


# ── compiled-format details (ported from the old append-path tests) ────────

def _one_rule(rule):
    """Save `rule` as the only trigger of the fixture; return (md, rules)."""
    out, warnings = _save(_text(), [rule], allow_mass_delete=True)
    assert warnings == []
    return _assert_consistent(out)


def test_message_rule_compiles_out_text():
    md, rules = _one_rule({
        "id": 1, "name": "msg", "eventType": "once", "enabled": True,
        "conditions": [{"type": "TIME_MORE_THAN", "params": {"seconds": 600}}],
        "actions": [{"type": "MESSAGE_TO_ALL", "params": {"text": 'Say "hi"', "duration": 10}}],
    })
    assert _trig(md, "actions", 1) == 'a_out_text_delay("Say \\"hi\\"", 10, false, 0); mission.trig.func[1]=nil;'
    assert rules[0]["actions"][0]["params"] == {"text": 'Say "hi"', "duration": 10}


def test_continuous_rule_has_no_self_disarm():
    md, _ = _one_rule({
        "id": 1, "name": "cont", "eventType": "continuous", "enabled": True,
        "conditions": [{"type": "FLAG_IS_TRUE", "params": {"flag": "5"}}],
        "actions": [{"type": "CLEAR_FLAG", "params": {"flag": "6"}}],
    })
    assert _trig(md, "conditions", 1) == 'return(c_flag_is_true("5") )'
    assert "func[1]=nil" not in _trig(md, "actions", 1)
    assert _trig(md, "func", 1) == "if mission.trig.conditions[1]() then mission.trig.actions[1]() end"


def test_start_rule_goes_to_funcStartup():
    md, _ = _one_rule({
        "id": 1, "name": "start", "eventType": "onMissionStart", "enabled": True,
        "conditions": [],
        "actions": [{"type": "DO_SCRIPT_FILE", "params": {"file": "Moose_.lua"}}],
    })
    assert _trig(md, "conditions", 1) == "return(true)"
    assert _trig(md, "func", 1) is None
    assert _trig(md, "funcStartup", 1) == "if mission.trig.conditions[1]() then mission.trig.actions[1]() end"
    rule = T._rule_list(md["trigrules"])[0]
    assert T._items(rule["actions"]) == [{"file": "Moose_.lua", "predicate": "a_do_script_file"}]


def test_switched_rule_uses_dcs_toggle_wrapper():
    md, rules = _one_rule({
        "id": 1, "name": "sw", "eventType": "switched", "enabled": True,
        "conditions": [{"type": "FLAG_IS_TRUE", "params": {"flag": 7101}}],
        "actions": [{"type": "CARRIER_LIGHTS", "params": {"unit": 965, "lightsMode": -2}}],
    })
    assert rules[0]["predicate"] == "triggerFront"
    assert _trig(md, "conditions", 1) == "return(c_flag_is_true(7101) )"
    assert _trig(md, "func", 1).startswith("if mission.trig.conditions[1]() then if not mission.trig.flag[1]")


def test_output_values_survive_a_real_lua_interpreter():
    """Escaping check with real Lua: quotes, backslashes and newlines in
    names and scripts must come back exactly, in both trigrules and trig."""
    lupa = pytest.importorskip("lupa")
    # Python source: \\\\ = two real backslashes (a Lua escaped backslash),
    # \\" = backslash-quote, \n = a real newline in the script.
    lua_src = 'local s = "a\\\\b"\nif x then print("q\\"q") end -- }{'
    name = 'Name with "quotes" and \\ backslash'
    text = _text()
    _, rules = _state(text)
    rules.append({"id": 9, "name": name, "eventType": "once", "enabled": True,
                  "conditions": [], "actions": [{"type": "DO_SCRIPT", "params": {"lua": lua_src}}]})
    out, _ = _save(text, rules)
    L = lupa.LuaRuntime()
    L.execute(out)
    m = L.globals().mission
    assert m.trigrules[6].comment == name
    assert m.trigrules[6].actions[1].text == lua_src
    assert m.trig.actions[6] == T.compile_rule([], [{"predicate": "a_do_script", "text": lua_src}],
                                               "triggerOnce", 6)["actions"]
    # Reused (unchanged) rules still load and keep their compiled code.
    assert m.trig.funcStartup[1] == "if mission.trig.conditions[1]() then mission.trig.actions[1]() end"
