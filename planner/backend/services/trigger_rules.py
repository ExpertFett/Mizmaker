"""Inline-format DCS trigger rules: read, compile and rewrite.

Every mission saved by the modern DCS Mission Editor stores its triggers
twice:

* ``mission["trigrules"]`` — what the ME displays. Each rule carries its
  conditions (``["rules"]``) and actions (``["actions"]``) INLINE as dicts
  keyed by DCS's own field names, plus ``["predicate"]`` (triggerOnce /
  triggerContinuous / triggerFront / triggerStart) and ``["comment"]``.
* ``mission["trig"]`` — the COMPILED runtime tables DCS actually executes:
  ``conditions[N]`` / ``actions[N]`` / ``func[N]`` / ``funcStartup[N]`` /
  ``flag[N]``, all keyed by the rule's position N in trigrules.

This module is the single source of truth for both:

``read_rules(mission_dict)``
    Structured rules for the UI. Each condition/action keeps its original
    DCS dict under ``raw`` so nothing the UI doesn't model is lost. A rule
    is ``editable`` only when this module's compiler reproduces EXACTLY
    what DCS itself compiled for it — so an edit can never silently break
    a rule in-game. Anything else is read-only (it can still be deleted,
    reordered, renamed, or switched on/off).

``save_rules(mission_text, incoming)``
    Rebuilds trigrules + trig in the incoming order. Unchanged rules reuse
    their original text and compiled strings (renumbered); changed and new
    rules are rendered and compiled. The incoming list is the full desired
    state: a rule missing from it is deleted.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

# ── DCS predicate ↔ app type ───────────────────────────────────────────────

COND_PRED_TO_TYPE = {
    "c_time_after": "TIME_MORE_THAN",
    "c_time_before": "TIME_LESS_THAN",
    "c_flag_is_true": "FLAG_IS_TRUE",
    "c_flag_is_false": "FLAG_IS_FALSE",
    "c_flag_equals": "FLAG_EQUALS",
    "c_flag_less": "FLAG_LESS_THAN",
    "c_flag_more": "FLAG_MORE_THAN",
    "c_flag_equals_flag": "FLAG_EQUALS_FLAG",
    "c_unit_in_zone": "UNIT_IN_ZONE",
    "c_unit_alive": "UNIT_ALIVE",
    "c_unit_dead": "UNIT_DEAD",
    "c_group_alive": "GROUP_ALIVE",
    "c_group_dead": "GROUP_DEAD",
    "c_part_of_coalition_in_zone": "COALITION_IN_ZONE",
    "c_part_of_group_in_zone": "PART_OF_GROUP_IN_ZONE",
    "c_random_less": "RANDOM_LESS_THAN",
    "c_predicate": "LUA_PREDICATE",
}

ACT_PRED_TO_TYPE = {
    "a_set_flag": "SET_FLAG",
    "a_set_flag_value": "SET_FLAG",
    "a_clear_flag": "CLEAR_FLAG",
    "a_flag_increase": "FLAG_INCREASE",
    "a_flag_decrease": "FLAG_DECREASE",
    "a_out_text_delay": "MESSAGE_TO_ALL",
    "a_out_text_delay_s": "MESSAGE_TO_COALITION",
    "a_out_text_delay_c": "MESSAGE_TO_COUNTRY",
    "a_out_text_delay_g": "MESSAGE_TO_GROUP",
    "a_out_sound": "SOUND_TO_ALL",
    "a_out_sound_s": "SOUND_TO_COALITION",
    "a_out_sound_c": "SOUND_TO_COUNTRY",
    "a_out_sound_g": "SOUND_TO_GROUP",
    "a_out_sound_stop": "STOP_SOUND",
    "a_do_script": "DO_SCRIPT",
    "a_do_script_file": "DO_SCRIPT_FILE",
    "a_activate_group": "GROUP_ACTIVATE",
    "a_deactivate_group": "GROUP_DEACTIVATE",
    "a_ai_on": "AI_ON",
    "a_ai_off": "AI_OFF",
    "a_ai_task": "AI_TASK",
    "a_set_carrier_illumination_mode": "CARRIER_LIGHTS",
    "a_add_radio_item_for_coalition": "RADIO_ITEM_COALITION",
    "a_add_radio_item": "ADD_RADIO_ITEM",
    "a_remove_radio_item": "REMOVE_RADIO_ITEM",
    "a_end_mission": "END_MISSION",
    "a_explosion": "EXPLOSION",
    "a_effect_smoke_stop": "SMOKE_STOP",
}

COND_TYPE_TO_PRED = {v: k for k, v in COND_PRED_TO_TYPE.items()}
ACT_TYPE_TO_PRED = {v: k for k, v in ACT_PRED_TO_TYPE.items()}
ACT_TYPE_TO_PRED["SET_FLAG"] = "a_set_flag"          # value decides; see _act_pred
COND_TYPE_TO_PRED["CUSTOM_LUA"] = "c_predicate"
ACT_TYPE_TO_PRED["CUSTOM_LUA"] = "a_do_script"

# App param name → DCS field name, where the UI's names differ from DCS's.
APP_TO_DCS_KEYS: Dict[str, Dict[str, str]] = {
    "DO_SCRIPT": {"lua": "text"},
    "CUSTOM_LUA": {"lua": "text"},
    "LUA_PREDICATE": {"lua": "text"},
    "MESSAGE_TO_ALL": {"duration": "seconds"},
    "MESSAGE_TO_COALITION": {"coalition": "coalitionlist", "duration": "seconds"},
    "MESSAGE_TO_COUNTRY": {"duration": "seconds"},
    "MESSAGE_TO_GROUP": {"duration": "seconds"},
    "SOUND_TO_COALITION": {"coalition": "coalitionlist"},
    "COALITION_IN_ZONE": {"coalition": "coalitionlist"},
    "CARRIER_LIGHTS": {"mode": "lightsMode"},
    "RADIO_ITEM_COALITION": {"coalition": "coalitionlist", "text": "radiotext"},
    "ADD_RADIO_ITEM": {"text": "radiotext"},
    "REMOVE_RADIO_ITEM": {"text": "radiotext"},
}
DCS_TO_APP_KEYS = {t: {d: a for a, d in m.items()} for t, m in APP_TO_DCS_KEYS.items()}

EVENT_TO_PRED = {
    "once": "triggerOnce",
    "continuous": "triggerContinuous",
    "switched": "triggerFront",
    "onMissionStart": "triggerStart",
}
PRED_TO_EVENT = {v: k for k, v in EVENT_TO_PRED.items()}

TRIG_SECTIONS = ("actions", "events", "custom", "func", "flag",
                 "conditions", "customStartup", "funcStartup")
COMPILED_SECTIONS = ("conditions", "actions", "func", "funcStartup")


class TriggerSaveError(ValueError):
    """Save refused — the message is safe to show the user."""


# ── helpers ────────────────────────────────────────────────────────────────

def _items(x) -> List[Dict[str, Any]]:
    """SLPP gives int-keyed tables as list OR dict — normalise to a list
    of fully-decoded condition/action dicts."""
    if isinstance(x, list):
        return [_unesc(v) for v in x if isinstance(v, dict)]
    if isinstance(x, dict):
        keys = sorted((k for k in x if str(k).lstrip("-").isdigit()), key=lambda k: int(k))
        return [_unesc(x[k]) for k in keys if isinstance(x[k], dict)]
    return []


def _at(table, i: int):
    if isinstance(table, list):
        return table[i - 1] if 0 < i <= len(table) else None
    if isinstance(table, dict):
        return table.get(i, table.get(str(i)))
    return None


def _rule_list(trigrules) -> List[Dict[str, Any]]:
    if isinstance(trigrules, list):
        return [r for r in trigrules if isinstance(r, dict)]
    if isinstance(trigrules, dict):
        keys = sorted((k for k in trigrules if str(k).isdigit()), key=lambda k: int(k))
        return [trigrules[k] for k in keys if isinstance(trigrules[k], dict)]
    return []


def is_legacy_indexed(trigrules) -> bool:
    """Very old missions stored rule bodies as ints indexing into trig.
    We only support the inline format every current ME writes."""
    for r in _rule_list(trigrules):
        for key in ("rules", "actions", "conditions"):
            v = r.get(key)
            vals = v if isinstance(v, list) else (list(v.values()) if isinstance(v, dict) else [])
            if any(isinstance(a, (int, float)) and not isinstance(a, bool) for a in vals):
                return True
    return False


_ESC = {"n": "\n", "t": "\t", "r": "\r", "a": "\a", "b": "\b", "f": "\f",
        "v": "\v", "\\": "\\", '"': '"', "'": "'", "\n": "\n"}


def _unesc(v: Any) -> Any:
    """Finish decoding strings from parse_mission_text. Its SLPP decoder
    only unescapes `\\"`; `\\\\`, `\\n` and backslash-newline continuations
    come through as raw escape text. Decode them so values are the real
    Lua string contents (and _q below can re-encode them exactly)."""
    if isinstance(v, str):
        if "\\" not in v:
            return v
        return re.sub(r"\\(\d{1,3}|.|\n)",
                      lambda m: chr(int(m.group(1))) if m.group(1).isdigit()
                      else _ESC.get(m.group(1), m.group(1)), v)
    if isinstance(v, dict):
        return {k: _unesc(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_unesc(x) for x in v]
    return v


def _q(s: Any) -> str:
    """Escape text for a double-quoted Lua string."""
    return (str(s).replace("\\", "\\\\").replace('"', '\\"')
            .replace("\r\n", "\n").replace("\n", "\\n").replace("\r", "\\r"))


# ── app item ↔ DCS dict ────────────────────────────────────────────────────

def dcs_to_item(d: Dict[str, Any], kind: str) -> Dict[str, Any]:
    pred = d.get("predicate", "")
    table = COND_PRED_TO_TYPE if kind == "c" else ACT_PRED_TO_TYPE
    t = table.get(pred, "DCS_RAW")
    ren = DCS_TO_APP_KEYS.get(t, {})
    params = {ren.get(k, k): v for k, v in d.items() if k != "predicate"}
    if pred == "a_set_flag":
        params["value"] = True
    return {"type": t, "params": params, "raw": dict(d)}


def _act_pred(t: str, params: Dict[str, Any]) -> Optional[str]:
    if t == "SET_FLAG":
        v = params.get("value", True)
        if v is False:
            return "a_clear_flag"
        if v is True or v is None:
            return "a_set_flag"
        return "a_set_flag_value"
    return ACT_TYPE_TO_PRED.get(t)


def item_to_dcs(item: Dict[str, Any], kind: str) -> Optional[Dict[str, Any]]:
    """Structured app item → DCS inline dict (with predicate)."""
    if not isinstance(item, dict):
        return None
    t = item.get("type", "")
    params = item.get("params") if isinstance(item.get("params"), dict) else {}
    raw = item.get("raw") if isinstance(item.get("raw"), dict) else None
    if t == "DCS_RAW":
        return dict(raw) if raw and raw.get("predicate") else None
    pred = (COND_TYPE_TO_PRED.get(t) if kind == "c" else _act_pred(t, params))
    if not pred:
        return None
    ren = APP_TO_DCS_KEYS.get(t, {})
    out: Dict[str, Any] = {}
    if raw and raw.get("predicate") == pred:
        out.update({k: v for k, v in raw.items() if k != "predicate"})
    for k, v in params.items():
        if k in ("rawArgs",):
            continue
        out[ren.get(k, k)] = v
    if pred in ("a_set_flag", "a_clear_flag"):
        out.pop("value", None)
    out["predicate"] = pred
    return out


# ── compiler (DCS dict → runtime Lua) ──────────────────────────────────────

def _num(v) -> Optional[str]:
    if isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return str(int(f)) if f.is_integer() else repr(f)


def _flag(v) -> Optional[str]:
    """Flags keep their stored type: number → bare, string → quoted."""
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return _num(v)
    return f'"{_q(v)}"'


def _id(v) -> Optional[str]:
    """Group / unit / zone ids compile as bare numbers."""
    return _num(v)


def _text(v) -> Optional[str]:
    if v is None:
        return None
    s = str(v)
    if s.startswith("ResKey_"):
        return f'getValueResourceByKey("{_q(s)}")'
    if s.startswith("DictKey_"):
        return f'getValueDictByKey("{_q(s)}")'
    return f'"{_q(s)}"'


def _call(name: str, *args: Optional[str]) -> Optional[str]:
    if any(a is None for a in args):
        return None
    return f"{name}({', '.join(args)})"


def compile_condition(d: Dict[str, Any]) -> Optional[str]:
    p = d.get("predicate")
    g = d.get
    if p in ("c_time_after", "c_time_before"):
        return _call(p, _num(g("seconds")))
    if p in ("c_flag_is_true", "c_flag_is_false"):
        return _call(p, _flag(g("flag")))
    if p in ("c_flag_equals", "c_flag_less", "c_flag_more"):
        return _call(p, _flag(g("flag")), _num(g("value")))
    if p in ("c_group_alive", "c_group_dead"):
        return _call(p, _id(g("group")))
    if p in ("c_unit_alive", "c_unit_dead"):
        return _call(p, _id(g("unit")))
    if p == "c_unit_in_zone":
        return _call(p, _id(g("unit")), _id(g("zone")))
    if p == "c_part_of_group_in_zone":
        return _call(p, _id(g("group")), _id(g("zone")))
    if p == "c_part_of_coalition_in_zone":
        return _call(p, _text(g("coalitionlist")), _id(g("zone")))
    if p == "c_random_less":
        return _call(p, _num(g("percent")))
    if p == "c_predicate":
        return _call(p, _text(g("text")))
    return None


def compile_action(d: Dict[str, Any]) -> Optional[str]:
    p = d.get("predicate")
    g = d.get
    if p in ("a_do_script_file", "a_do_script", "a_out_sound"):
        key = "file" if p != "a_do_script" else "text"
        return _call(p, _text(g(key)))
    if p in ("a_set_flag", "a_clear_flag"):
        return _call(p, _flag(g("flag")))
    if p in ("a_set_flag_value", "a_flag_increase", "a_flag_decrease"):
        return _call(p, _flag(g("flag")), _num(g("value")))
    if p in ("a_activate_group", "a_deactivate_group", "a_ai_on", "a_ai_off"):
        return _call(p, _id(g("group")))
    if p == "a_ai_task":
        t = g("ai_task")
        if isinstance(t, dict):
            t = [t[k] for k in sorted(t, key=lambda k: int(k))]
        if not isinstance(t, list) or len(t) != 2:
            return None
        return _call(p, _id(t[0]), _id(t[1]))
    if p == "a_set_carrier_illumination_mode":
        return _call(p, _id(g("unit")), _num(g("lightsMode")))
    if p == "a_add_radio_item_for_coalition":
        return _call(p, _text(g("coalitionlist")), _text(g("radiotext")),
                     _flag(g("flag")), _num(g("value", 1)))
    if p == "a_add_radio_item":
        return _call(p, _text(g("radiotext")), _flag(g("flag")), _num(g("value", 1)))
    if p == "a_remove_radio_item":
        return _call(p, _text(g("radiotext")))
    if p == "a_out_text_delay":
        return _call(p, _text(g("text")), _num(g("seconds", 10)),
                     "true" if g("clearview") else "false", _num(g("start_delay", 0)))
    return None


def compile_rule(conds: List[Dict], acts: List[Dict], predicate: str,
                 n: int) -> Optional[Dict[str, str]]:
    """Compile one rule (DCS dicts) for trig index n, in DCS's exact format.
    Returns None when anything in it can't be compiled faithfully."""
    if predicate not in PRED_TO_EVENT:
        return None
    ccalls = [compile_condition(c) for c in conds]
    acalls = [compile_action(a) for a in acts]
    if any(c is None for c in ccalls) or any(a is None for a in acalls):
        return None
    cond = "return(true)" if not ccalls else "return(" + " and ".join(ccalls) + " )"
    act = "".join(a + ";" for a in acalls)
    if predicate == "triggerOnce":
        act += f" mission.trig.func[{n}]=nil;"
    simple = f"if mission.trig.conditions[{n}]() then mission.trig.actions[{n}]() end"
    out = {"conditions": cond, "actions": act}
    if predicate == "triggerFront":
        out["func"] = (f"if mission.trig.conditions[{n}]() then if not mission.trig.flag[{n}] then "
                       f"mission.trig.actions[{n}](); mission.trig.flag[{n}] = true;end; "
                       f"else mission.trig.flag[{n}] = false; end;")
    elif predicate == "triggerStart":
        out["funcStartup"] = simple
    else:
        out["func"] = simple
    return out


def _actual_compiled(trig: Dict, n: int) -> Dict[str, Optional[str]]:
    return {s: _unesc(_at(trig.get(s), n)) for s in COMPILED_SECTIONS}


def _matches_dcs(compiled: Optional[Dict[str, str]], actual: Dict[str, Optional[str]]) -> bool:
    if compiled is None:
        return False
    if all(v is None for v in actual.values()):
        return True   # never compiled (e.g. written by an older DCS:OPT) — ours is the reference
    return all(compiled.get(s) == actual.get(s) for s in COMPILED_SECTIONS)


# ── read ───────────────────────────────────────────────────────────────────

def read_rules(mission_dict: Dict[str, Any]) -> List[Dict[str, Any]]:
    trig = mission_dict.get("trig") if isinstance(mission_dict.get("trig"), dict) else {}
    out = []
    for n, r in enumerate(_rule_list(mission_dict.get("trigrules")), 1):
        conds, acts = _items(r.get("rules")), _items(r.get("actions"))
        pred = r.get("predicate", "triggerOnce")
        compiled = compile_rule(conds, acts, pred, n)
        editable = _matches_dcs(compiled, _actual_compiled(trig, n))
        reason = None
        if not editable:
            if compiled is None:
                unknown = sorted({d.get("predicate", "?") for d in conds if compile_condition(d) is None}
                                 | {d.get("predicate", "?") for d in acts if compile_action(d) is None})
                what = ", ".join(unknown) if unknown else pred
                reason = (f"Uses DCS trigger types DCS:OPT can't compile yet ({what}). "
                          "You can rename, reorder, switch on/off or delete it; edit its "
                          "contents in the DCS Mission Editor.")
            else:
                reason = ("DCS compiled this rule differently from how DCS:OPT would, so "
                          "editing it here could change what it does in-game. Edit its "
                          "contents in the DCS Mission Editor.")
        flag = _at(trig.get("flag"), n)
        out.append({
            "id": n,
            "name": _unesc(r.get("comment", f"Trigger {n}")),
            "enabled": True if flag is None else bool(flag),
            "oneTime": pred == "triggerOnce",
            "eventType": PRED_TO_EVENT.get(pred, "once"),
            "predicate": pred,
            "conditions": [dcs_to_item(c, "c") for c in conds],
            "actions": [dcs_to_item(a, "a") for a in acts],
            "editable": editable,
            **({"readOnlyReason": reason} if reason else {}),
        })
    return out


# ── text layout helpers ────────────────────────────────────────────────────

def _match_brace(text: str, ob: int) -> int:
    """Index just past the `}` matching the `{` at ob. Skips quoted strings
    (with proper backslash escapes) and `--` line comments."""
    depth = 0
    i = ob
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == '"':
            i += 1
            while i < n and text[i] != '"':
                i += 2 if text[i] == "\\" else 1
        elif ch == "-" and text.startswith("--", i):
            nl = text.find("\n", i)
            i = n if nl == -1 else nl
            continue
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise TriggerSaveError("Unbalanced braces in the mission's trigger tables.")


def _block_span(text: str, key: str, start: int = 0, end: Optional[int] = None
                ) -> Optional[Tuple[int, int, int]]:
    """(key_start, open_brace, close_brace_exclusive) of `["key"] = {…}`.
    Prefers the ME's one-tab-indented top-level key so a script string that
    merely mentions ["trig"] can't be mistaken for the real table."""
    hay = text[start:end] if end is not None else text[start:]
    m = (re.search(r'(?m)^\t\["%s"\]\s*=\s*\{' % re.escape(key), hay)
         or re.search(r'\["%s"\]\s*=\s*\{' % re.escape(key), hay))
    if not m:
        return None
    ks = start + m.start() + (1 if hay[m.start()] == "\t" else 0)
    ob = start + m.end() - 1
    return ks, ob, _match_brace(text, ob)


def _entries(text: str, open_b: int, close_b: int) -> List[Tuple[int, int, int]]:
    """Top-level `[N] = {…}` entries in a table body: (N, start, end_excl)."""
    out = []
    i = open_b + 1
    depth = 0
    while i < close_b - 1:
        ch = text[i]
        if ch == '"':
            i += 1
            while i < close_b and text[i] != '"':
                i += 2 if text[i] == "\\" else 1
        elif ch == "-" and text.startswith("--", i):
            nl = text.find("\n", i)
            i = close_b if nl == -1 else nl
            continue
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif ch == "[" and depth == 0:
            m = re.match(r"\[(\d+)\]\s*=\s*\{", text[i:])
            if m:
                ob = i + m.end() - 1
                ce = _match_brace(text, ob)
                out.append((int(m.group(1)), i, ce))
                i = ce
                continue
        i += 1
    return out


def _lua_value(v: Any, indent: str) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return _num(v) or "0"
    if isinstance(v, (list, dict)):
        items = v if isinstance(v, list) else [v[k] for k in sorted(v, key=lambda k: int(k))] \
            if all(str(k).isdigit() for k in v) else None
        inner = indent + "\t"
        lines = ["", indent + "{"]
        if items is not None:
            for i, x in enumerate(items, 1):
                lines.append(f"{inner}[{i}] = {_lua_value(x, inner)},")
        else:
            for k, x in v.items():
                lines.append(f'{inner}["{_q(k)}"] = {_lua_value(x, inner)},')
        lines.append(indent + "}")
        return "\n".join(lines)
    if v is None:
        return "nil"
    return f'"{_q(v)}"'


def _render_item(d: Dict[str, Any], idx: int, indent: str) -> str:
    inner = indent + "\t"
    lines = [f"{indent}[{idx}] = ", f"{indent}{{"]
    for k, v in d.items():
        if k == "predicate":
            continue
        lines.append(f'{inner}["{_q(k)}"] = {_lua_value(v, inner)},')
    lines.append(f'{inner}["predicate"] = "{_q(d.get("predicate", ""))}",')
    lines.append(f"{indent}}}, -- end of [{idx}]")
    return "\n".join(lines)


def _render_rule(name: str, predicate: str, conds: List[Dict], acts: List[Dict],
                 extra: Dict[str, Any], n: int, indent: str = "\t\t") -> str:
    """ME-style trigrules entry (without the trailing `, -- end of [n]`)."""
    i1, i2 = indent + "\t", indent + "\t\t"

    def table(key: str, items: List[Dict]) -> List[str]:
        body = [f'{i1}["{key}"] = ', f"{i1}{{"]
        for k, d in enumerate(items, 1):
            body.append(_render_item(d, k, i2))
        body.append(f'{i1}}}, -- end of ["{key}"]')
        return body

    lines = [f"[{n}] = ", f"{indent}{{"]
    lines += table("rules", conds)
    lines.append(f'{i1}["comment"] = "{_q(name)}",')
    lines.append(f'{i1}["eventlist"] = "{_q(extra.get("eventlist", ""))}",')
    for k, v in extra.items():
        if k != "eventlist":
            lines.append(f'{i1}["{_q(k)}"] = {_lua_value(v, i1)},')
    lines.append(f'{i1}["predicate"] = "{predicate}",')
    lines += table("actions", acts)
    lines.append(f"{indent}}}")
    return "\n".join(lines)


_REF_RE = re.compile(r"(mission\.trig\.(?:func|conditions|actions|flag)\[)(\d+)(\])")


def _renumber(value: str, old: int, new: int) -> str:
    if old == new:
        return value
    return _REF_RE.sub(lambda m: f"{m.group(1)}{new}{m.group(3)}" if int(m.group(2)) == old
                       else m.group(0), value)


def _set_comment(entry_text: str, name: str) -> str:
    """Rename a reused rule entry: replace its rule-level ["comment"]."""
    return re.sub(r'(\n[ \t]*\["comment"\]\s*=\s*)"(?:[^"\\]|\\.)*"',
                  lambda m: f'{m.group(1)}"{_q(name)}"', entry_text, count=1)


# ── save ───────────────────────────────────────────────────────────────────

def _norm_name(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip().lower()


def save_rules(mission_text: str, mission_dict: Dict[str, Any],
               incoming: List[Dict[str, Any]],
               allow_mass_delete: bool = False,
               id_map_out: Optional[Dict[Any, int]] = None) -> Tuple[str, List[str]]:
    """Rewrite trigrules + trig to match `incoming` (the full desired list).

    Returns (new_text, warnings) — warnings name rules saved to the ME list
    that DCS:OPT couldn't compile. Rule ids are trigrules positions, so a
    delete/reorder renumbers them; pass `id_map_out` to receive
    {incoming id: new id} so the client can follow along.
    Raises TriggerSaveError when the save would damage the mission (edit of
    a read-only rule, accidental mass delete, unsupported legacy format).
    """
    trigrules = mission_dict.get("trigrules")
    if is_legacy_indexed(trigrules):
        raise TriggerSaveError(
            "This mission uses the legacy trigger format. Open and re-save it once in "
            "the DCS Mission Editor, then upload it again.")
    trig = mission_dict.get("trig") if isinstance(mission_dict.get("trig"), dict) else {}
    orig_rules = _rule_list(trigrules)
    current = read_rules(mission_dict)
    by_id = {r["id"]: r for r in current}

    tr_span = _block_span(mission_text, "trigrules")
    entries = _entries(mission_text, tr_span[1], tr_span[2]) if tr_span else []
    if len(entries) != len(orig_rules) or [e[0] for e in entries] != list(range(1, len(entries) + 1)):
        raise TriggerSaveError(
            "Couldn't line up this mission's trigger list for a safe save. "
            "Re-upload the original .miz and try again.")
    entry_text = {n: mission_text[s:e] for n, s, e in entries}

    incoming = [r for r in incoming if isinstance(r, dict)]

    # Name-upsert compatibility: generators (carrier, ATIS, F10 menu) push a
    # NEW rule with the same name as one already in the list, meaning
    # "replace it". The new body takes over the existing rule's slot.
    kept_ids = {r.get("id") for r in incoming if r.get("id") in by_id}
    existing_by_name: Dict[str, int] = {}
    for r in incoming:
        if r.get("id") in by_id:
            existing_by_name.setdefault(_norm_name(r.get("name", "")), r["id"])
    replacements: Dict[int, Dict[str, Any]] = {}
    ordered: List[Dict[str, Any]] = []
    for r in incoming:
        if r.get("id") not in by_id:
            target = existing_by_name.get(_norm_name(r.get("name", "")))
            if target is not None and target not in replacements:
                replacements[target] = r
                continue
        ordered.append(r)
    final = [{**replacements[r["id"]], "_slot": r["id"]}
             if r.get("id") in replacements and r.get("id") in by_id else r
             for r in ordered]

    deleted = len(by_id) - len(kept_ids)
    if not allow_mass_delete and len(by_id) >= 4 and deleted > len(by_id) // 2:
        raise TriggerSaveError(
            f"Refusing to save: this would delete {deleted} of {len(by_id)} trigger rules. "
            "Reload the Triggers tab and try again.")

    warnings: List[str] = []
    rule_texts: List[str] = []
    sections: Dict[str, List[Tuple[int, Any]]] = {s: [] for s in TRIG_SECTIONS}
    reindexed = False

    for n, r in enumerate(final, 1):
        if id_map_out is not None:
            if r.get("id") is not None:
                id_map_out[r["id"]] = n
            if r.get("_slot") is not None:
                id_map_out[r["_slot"]] = n
        name = str(r.get("name") or f"Trigger {n}")
        enabled = bool(r.get("enabled", True))
        slot = r.get("_slot", r.get("id"))
        o = by_id.get(slot)
        pred = EVENT_TO_PRED.get(r.get("eventType"), r.get("predicate") or "triggerOnce")
        conds = [item_to_dcs(c, "c") for c in (r.get("conditions") or [])]
        acts = [item_to_dcs(a, "a") for a in (r.get("actions") or [])]
        if any(d is None for d in conds + acts):
            raise TriggerSaveError(f'Rule "{name}" has a condition or action DCS:OPT can\'t write.')

        if o is not None and "_slot" not in r:
            oraw = orig_rules[o["id"] - 1]
            same_body = (pred == oraw.get("predicate", "triggerOnce")
                         and conds == _items(oraw.get("rules"))
                         and acts == _items(oraw.get("actions")))
            if same_body:
                text = entry_text[o["id"]]
                text = re.sub(r"^\[\d+\]", f"[{n}]", text, count=1)
                if name != o["name"]:
                    text = _set_comment(text, name)
                rule_texts.append(text)
                for s in COMPILED_SECTIONS:
                    v = _unesc(_at(trig.get(s), o["id"]))
                    if v is not None:
                        sections[s].append((n, _renumber(str(v), o["id"], n)))
                sections["flag"].append((n, enabled))
                if o["id"] != n:
                    reindexed = True
                continue
            if not o.get("editable"):
                raise TriggerSaveError(
                    f'Rule "{o["name"]}" is read-only in DCS:OPT (it uses trigger types '
                    "we can't compile safely). Edit its contents in the DCS Mission Editor.")

        extra = {}
        base = by_id.get(slot)
        if base is not None:
            oraw = orig_rules[base["id"] - 1]
            extra = {k: _unesc(v) for k, v in oraw.items()
                     if k not in ("rules", "actions", "comment", "predicate")
                     and not isinstance(v, (dict, list))}
            if base["id"] != n:
                reindexed = True
        rule_texts.append(_render_rule(name, pred, conds, acts, extra, n))
        compiled = compile_rule(conds, acts, pred, n)
        if compiled is None:
            warnings.append(name)
        else:
            for s, v in compiled.items():
                sections[s].append((n, v))
        sections["flag"].append((n, enabled))

    # Sections DCS:OPT doesn't model must not be silently misaligned.
    keep_raw = {}
    trig_span = _block_span(mission_text, "trig")
    for s in ("events", "custom", "customStartup"):
        if trig.get(s):
            if reindexed or len(final) < len(orig_rules):
                raise TriggerSaveError(
                    f'This mission uses trig["{s}"], so rules can\'t be deleted or reordered '
                    "here. Do that in the DCS Mission Editor.")
            if trig_span:
                sp = _block_span(mission_text, s, trig_span[1], trig_span[2])
                if sp:
                    keep_raw[s] = mission_text[sp[0]:sp[2]]

    new_trigrules = _render_trigrules(rule_texts)
    new_trig = _render_trig(sections, keep_raw)
    text = _replace_block(mission_text, "trigrules", new_trigrules)
    text = _replace_block(text, "trig", new_trig)
    return text, warnings


def _render_trigrules(rule_texts: List[str]) -> str:
    lines = ['["trigrules"] = ', "\t{"]
    for n, t in enumerate(rule_texts, 1):
        lines.append(f"\t\t{t}, -- end of [{n}]")
    lines.append('\t}')
    return "\n".join(lines)


def _render_trig(sections: Dict[str, List[Tuple[int, Any]]], keep_raw: Dict[str, str]) -> str:
    lines = ['["trig"] = ', "\t{"]
    for s in TRIG_SECTIONS:
        if s in keep_raw:
            lines.append(f"\t\t{keep_raw[s]},")
            continue
        entries = sections.get(s) or []
        if not entries:
            lines.append(f'\t\t["{s}"] = {{}},')
            continue
        lines.append(f'\t\t["{s}"] = ')
        lines.append("\t\t{")
        for n, v in entries:
            val = ("true" if v else "false") if isinstance(v, bool) else f'"{_q(v)}"'
            lines.append(f"\t\t\t[{n}] = {val},")
        lines.append(f'\t\t}}, -- end of ["{s}"]')
    lines.append("\t}")
    return "\n".join(lines)


def _replace_block(text: str, key: str, new_block: str) -> str:
    """Replace `["key"] = {…}` (up to its closing brace) with new_block.
    Inserts it before the mission table's final brace when absent."""
    span = _block_span(text, key)
    if span is None:
        last = text.rstrip().rfind("}")
        return text[:last] + f"\t{new_block}, -- end of [\"{key}\"]\n" + text[last:]
    ks, _ob, ce = span
    return text[:ks] + new_block + text[ce:]
