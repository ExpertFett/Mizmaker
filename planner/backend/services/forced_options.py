"""Forced options, exactly as DCS stores them (v1.19.177).

The older path (`forcedOptions` edit, miz_parser.normalise_forced_options)
shows the client a simplified view: on/off keys as booleans, some enums as
numbers. That view cannot say "geffect is the string realistic" or "birds is
the number 0", and writing from it is how missions ended up with keys DCS does
not have and values of the wrong type.

This module is the exact path, used by the Options panel and its presets:

  raw_forced_options(mission_dict)   the table as parsed, types untouched
  option_issues(raw)                 keys DCS does not list, values of the wrong type
                                     (the Options panel has the same check in
                                     frontend/src/utils/forcedOptions.ts; keep
                                     SPEC and that file's list in step)
  replace_exact(text, table)         make the mission force exactly `table`

`replace_exact` writes nothing when the mission already forces exactly that
table (same keys, same values, same types). Otherwise it rewrites the one
table and leaves every other byte of the mission alone.
"""

from __future__ import annotations

import re
from typing import Any

# Options a mission can enforce in DCS 2.9 (Options/optionsDb.lua
# setEnforceable, as recorded in the local DCS reference, section 5.3).
# A tuple lists the allowed string values.
SPEC: dict[str, Any] = {
    "easyFlight": "bool", "radio": "bool", "permitCrash": "bool", "easyCommunication": "bool",
    "padlock": "bool", "fuel": "bool", "weapons": "bool", "immortal": "bool", "miniHUD": "bool",
    "cockpitVisualRM": "bool", "externalViews": "bool", "gWarmUp": "bool", "userMarks": "bool",
    "RBDAI": "bool", "cockpitStatusBarAllowed": "bool", "wakeTurbulence": "bool",
    "unrestrictedSATNAV": "bool", "accidental_failures": "bool",
    "birds": "number",
    "labels": (0, 1, 2, 3, 4),          # none, full, abbreviated, symbol only, dot neutral
    "spottingDot": (0, 1, 2, 3),        # off, 1 pixel, 2 pixels, auto
    "geffect": ("none", "reduced", "realistic"),
    "civTraffic": ("", "low", "medium", "high"),
    "optionsView": ("optview_onlymap", "optview_myaircraft", "optview_allies", "optview_onlyallies",
                    "optview_all", "optview_extended"),
    "optionsViewExtended": "table",
    "Supercarrier": "table",
}
# Keys with a known story, so the note can say more than "not listed".
KNOWN_STRAYS = {
    "easyComms": "written by DCS:OPT downloads before v1.19.173; DCS's own key is easyCommunication",
    "easyRadar": "an option from older DCS versions; current DCS does not list it",
    "spectatorExternalViews": "not an option DCS lists as enforceable",
    "helicopterSimplifiedFlightModel": "not an option DCS lists as enforceable",
    "iconsTheme": "not an option DCS lists as enforceable",
}
_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
MAX_DEPTH = 6


def raw_forced_options(mission_dict: dict) -> dict:
    """The mission's forcedOptions table as parsed. {} when it has none."""
    f = mission_dict.get("forcedOptions")
    return f if isinstance(f, dict) else {}


def _kind(v: Any) -> str:
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, str):
        return "string"
    if isinstance(v, (dict, list)):
        return "table"
    return "nil"


def option_issues(raw: dict) -> list[dict]:
    """[{key, level, text}] for everything in the table DCS would not write itself.

    level "warn": a value of the wrong type or outside the allowed names.
    level "info": a key DCS does not list (it is ignored, not harmful).
    """
    out = []
    for key, value in raw.items():
        spec = SPEC.get(key)
        if spec is None:
            out.append({"key": key, "level": "info",
                        "text": KNOWN_STRAYS.get(key, "not an option DCS 2.9 lists as enforceable; DCS ignores it")})
            continue
        got = _kind(value)
        if isinstance(spec, tuple):
            want = _kind(spec[0])
            if got != want:
                what = "a name" if want == "string" else "a number"
                out.append({"key": key, "level": "warn",
                            "text": f"is a {got} here; DCS stores {what} ({', '.join(repr(s) for s in spec)})"})
            elif value not in spec:
                out.append({"key": key, "level": "warn",
                            "text": f"{value!r} is not one of DCS's values for it ({', '.join(repr(s) for s in spec)})"})
        elif got != spec:
            want = {"bool": "true / false", "number": "a number", "table": "a table"}[spec]
            out.append({"key": key, "level": "warn", "text": f"is a {got} here; DCS stores {want}"})
    return out


# --------------------------------------------------------------------------
# writing
# --------------------------------------------------------------------------
def _check(value: Any, depth: int = 0) -> None:
    if depth > MAX_DEPTH:
        raise ValueError("forced options: nested too deeply")
    if isinstance(value, dict):
        for k, v in value.items():
            if not isinstance(k, str) or not _KEY_RE.match(k):
                raise ValueError(f"forced options: bad key {k!r}")
            _check(v, depth + 1)
    elif isinstance(value, list):
        for v in value:
            _check(v, depth + 1)
    elif isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            raise ValueError("forced options: not a finite number")
    elif not isinstance(value, (bool, int, str)):
        raise ValueError(f"forced options: cannot write a {type(value).__name__}")


def _lua(value: Any, key: str, indent: str, unit: str, nl: str) -> str:
    """`value` the way the Mission Editor writes it. Tables open on their own
    line and close with the `-- end of` comment."""
    from services.unit_editor import _lua_str_escape
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return str(int(value)) if value == int(value) else repr(value)
    if isinstance(value, str):
        return '"' + _lua_str_escape(value).replace("\r", "\\r") + '"'
    items = list(value.items()) if isinstance(value, dict) else [(n + 1, v) for n, v in enumerate(value)]
    lines = ["", indent + "{"]
    for k, v in items:
        name = f'["{k}"]' if isinstance(k, str) else f"[{k}]"
        text = _lua(v, str(k), indent + unit, unit, nl)
        tail = f', -- end of {name}' if isinstance(v, (dict, list)) else ","
        lines.append(f"{indent}{unit}{name} = {text}{tail}")
    lines.append(indent + "}")
    return nl.join(lines)


def replace_exact(text: str, table: Any) -> str:
    """The mission text forcing exactly `table`. Returns `text` itself when it already does."""
    from slpp import SLPP
    from services.miz_parser import _normalize_slpp_keys
    from services.unit_editor import _forced_options_span, _same_json

    if not isinstance(table, dict):
        raise ValueError("forced options: value must be an object")
    _check(table)
    nl = "\r\n" if "\r\n" in text else "\n"
    span = _forced_options_span(text)

    if span is None:
        if not table:
            return text
        end_m = re.search(r"\n\} -- end of mission", text, re.IGNORECASE)
        at = end_m.start() + 1 if end_m else text.rfind("}")
        if at <= 0:
            raise ValueError("forced options: cannot find the end of the mission table")
        prev = text.rfind("\n", 0, max(at - 1, 0)) + 1
        base = re.match(r"[ \t]*", text[prev:at]).group(0) or "\t"
        unit = "    " if base.startswith(" ") else "\t"
        block = f'{base}["forcedOptions"] = {_lua(table, "forcedOptions", base, unit, nl)}, -- end of ["forcedOptions"]{nl}'
        if end_m is None and not text[:at].endswith("\n"):
            block = nl + block
        return text[:at] + block + text[at:]

    key_start, open_idx, close_idx = span
    current = _normalize_slpp_keys(SLPP().decode(text[open_idx:close_idx + 1]))
    current = current if isinstance(current, dict) else {}
    if _same_json(current, table):
        return text

    # Keys that stay keep their place; new ones follow, sorted. A stable order
    # keeps the difference between two versions of a mission small.
    order = [k for k in current if k in table] + sorted(k for k in table if k not in current)
    ordered = {k: table[k] for k in order}
    line_start = text.rfind("\n", 0, key_start) + 1
    lead = text[line_start:key_start]
    base = lead if not lead.strip() else ""
    unit = "    " if base.startswith(" ") else "\t"
    new = '["forcedOptions"] = ' + _lua(ordered, "forcedOptions", base, unit, nl)
    return text[:key_start] + new + text[close_idx + 1:]
