"""Short brief: the same wing brief with the fat cut.

A 25-flight mission with a long description printed 28 to 30 slides, and 19 of
them were four sections: the whole mission text, one threat row per SAM site,
a card for every enemy airframe armed or not, and one row per flight. A mass
brief talks through far less than that. `trim()` takes the brief the builder
made and returns the one a Short deck prints:

  Situation        the parts of the mission text a brief must say and as much of
                   the rest as a word budget holds, or exactly the headings the
                   planner left ticked
  Air threats      airframes that can shoot; the rest are named in one line
  Control measures no tanker tracks (Comms, AAR Plan and the route map have
                   them). Bullseye alone moves to the Surface Threats slide
  Package timeline off when there is a Timeline
  AAR plan         one row per tanker with its flights
  Friendly forces  flights that differ only by their number share a row
  Mission flow     off while it is still the generated text (it repeats the
                   Timeline)
  Timeline         rows the builder marked as a guess are off
  Comms            rows with no value are off

Both lengths print Surface Threats as one entry per system with its sites: one
row per site was six slides of a Full deck. And both leave off the standard
Rules of Engagement page when the mission text printed has a ROE section: the
page said WEAPONS TIGHT to a brief that clears the target hot. Nothing else in
a Full brief (`length` missing or "full") changes. Nothing here invents or rewrites a fact:
rows are regrouped or left out. Pure functions over plain dicts, so the Brief
tab's edits survive: the renderer trims whatever it is sent.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Sequence

from services import brief_flow

# About four Situation slides of running text in the default deck.
SITUATION_BUDGET_WORDS = 820

# What a brief must say, and what is background or is printed again on a later
# slide. Matched on a heading's own words, whole words only.
_CORE_RE = re.compile(r"\b(SITUATION|MISSION|OBJECTIVES?|OPERATION|ROE|RULES OF ENGAGEMENT|"
                      r"TASKS?|FLIGHTS?|EXECUTION|INTENT)\b")
_ROE_RE = re.compile(r"\b(ROE|RULES OF ENGAGEMENT)\b")
_REFERENCE_RE = re.compile(r"\b(ANNEX|APPENDIX|BACKGROUND|REFERENCE|SUPPORT|WHO IS WHO|"
                           r"NEIGHBOU?RS|THEATRE|THEATER|ENEMY FORCES|FRIENDLY FORCES)\b")

_TIER_RANK = {"STRATEGIC": 5, "TACTICAL": 4, "MIXED": 4, "SHORAD": 3,
              "MANPAD": 2, "AAA": 1, "OTHER": 0}

# NATO reporting names, as a threat brief says them.
_REPORTING_NAME = {
    "SA-2": "SA-2 Guideline", "SA-3": "SA-3 Goa", "SA-5": "SA-5 Gammon",
    "SA-6": "SA-6 Gainful", "SA-8": "SA-8 Gecko", "SA-9": "SA-9 Gaskin",
    "SA-10": "SA-10 Grumble", "SA-11": "SA-11 Gadfly", "SA-13": "SA-13 Gopher",
    "SA-15": "SA-15 Gauntlet", "SA-19": "SA-19 Grison", "Hawk": "HAWK",
}

_BLANK_VALUES = {"", "-", "–", "—"}


def is_short(brief: Optional[Dict[str, Any]]) -> bool:
    return str((brief or {}).get("length") or "").strip().lower() == "short"


# ---------------------------------------------------------------- situation

def heading_key(head: Optional[str]) -> str:
    """A heading as the tick list stores it: its text, spaces squeezed."""
    return " ".join((head or "").split())


def situation_parts(text: Optional[str]) -> List[Dict[str, Any]]:
    """The mission text as the tick list shows it: one entry per heading, in
    order, with the words under it. A heading used twice is one entry. Text
    before the first heading has no entry: it always prints."""
    parts: List[Dict[str, Any]] = []
    index: Dict[str, int] = {}
    for sec in brief_flow.text_sections(text):
        if sec["head"] is None:
            continue
        key = heading_key(sec["head"])
        words = sum(len(ln.split()) for ln in sec["lines"])
        if key in index:
            parts[index[key]]["words"] += words
        else:
            index[key] = len(parts)
            parts.append({"key": key, "words": words})
    return parts


def _lead(head: str) -> str:
    """A heading's own words: what is before any " - " or "("."""
    return re.split(r" - |\(", head, maxsplit=1)[0].upper()


def has_own_roe(text: Optional[str]) -> bool:
    """The mission text has a ROE section with something in it."""
    return any(sec["head"] and sec["lines"] and _ROE_RE.search(_lead(sec["head"]))
               for sec in brief_flow.text_sections(text))


def _heading_kind(head: str) -> str:
    """"core", "reference" or "other"."""
    lead = _lead(head)
    if _CORE_RE.search(lead):
        return "core"
    return "reference" if _REFERENCE_RE.search(lead) else "other"


def default_situation_off(text: Optional[str],
                          budget: int = SITUATION_BUDGET_WORDS) -> List[str]:
    """The headings a Short brief leaves off until the planner says otherwise.

    Text already inside the budget is left alone. Past it: what a brief must
    say (situation, mission, tasks, ROE) always stays, however long it is;
    background and what a later slide prints (support, who is who, annexes,
    the enemy and friendly paragraphs) goes; the rest stays in the order
    written while the budget lasts. Order alone will not do: the first cut of
    this kept the opening sections, and lost the ROE of three missions that
    print it after their tasking."""
    secs = brief_flow.text_sections(text)
    words = [sum(len(ln.split()) for ln in sec["lines"]) for sec in secs]
    if sum(words) <= budget:
        return []
    kinds = ["core" if sec["head"] is None else _heading_kind(sec["head"]) for sec in secs]
    on = {heading_key(sec["head"]) for sec, kind in zip(secs, kinds) if kind == "core"}
    used = sum(n for sec, n in zip(secs, words)
               if sec["head"] is None or heading_key(sec["head"]) in on)
    off: List[str] = []
    for sec, n, kind in zip(secs, words, kinds):
        key = heading_key(sec["head"])
        if kind == "core" or key in on or key in off:
            continue
        if kind == "other" and used + n <= budget:
            used += n
            on.add(key)
        else:
            off.append(key)
    return off


def filter_situation(text: Optional[str], off: Sequence[str]) -> str:
    """The mission text without the sections whose heading is in `off`."""
    drop = {heading_key(h) for h in (off or [])}
    if not drop:
        return text or ""
    kept: List[str] = []
    for sec in brief_flow.text_sections(text):
        if sec["head"] is not None and heading_key(sec["head"]) in drop:
            continue
        lines = ([sec["head"]] if sec["head"] is not None else []) + list(sec["lines"])
        kept.append("\n".join(lines))
    return "\n\n".join(kept)


# ------------------------------------------------------------------ threats

def group_threats(rows: Optional[Sequence[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Threat-area rows -> one entry per system.

    A row's `system` is the longest-reaching system on that site (set by the
    builder); rows without one, such as a row typed in by hand, group by what
    they say they hold. Every site keeps its position: 38 rows become 7
    entries that still list 38 positions."""
    groups: Dict[str, Dict[str, Any]] = {}
    for r in rows or []:
        system = str(r.get("system") or "").strip()
        key = system or str(r.get("composition") or r.get("name") or "?").strip() or "?"
        g = groups.get(key)
        if g is None:
            g = groups[key] = {
                "system": _REPORTING_NAME.get(system, system) if system else key,
                "tier": "OTHER", "sites": [], "also": [], "guns": [],
                "range_nm": 0.0, "range_km": 0.0,
            }
        tier = str((r.get("system_tier") if system else None) or r.get("tier") or "OTHER")
        if _TIER_RANK.get(tier, 0) > _TIER_RANK.get(g["tier"], 0):
            g["tier"] = tier
        g["sites"].append(str(r.get("location") or "—"))
        for field in ("also", "guns"):
            for item in r.get(field) or []:
                if item and item not in g[field]:
                    g[field].append(item)
        for field in ("range_nm", "range_km"):
            try:
                g[field] = max(g[field], float(r.get(field) or 0))
            except (TypeError, ValueError):
                pass
    out = sorted(groups.values(),
                 key=lambda g: (-_TIER_RANK.get(g["tier"], 0), -g["range_km"], g["system"]))
    for g in out:
        g["also"] = sorted(g["also"], key=_system_order)
    return out


def _system_order(name: str):
    m = re.match(r"^SA-(\d+)$", name)
    return (0, int(m.group(1)), "") if m else (2 if name == "AAA" else 1, 0, name)


# ------------------------------------------------------------------ flights

_NUMBERED_RE = re.compile(r"^(.*\D)([- ])(\d+)$")


def group_flights(rows: Optional[Sequence[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Flights that differ only by their number share a row.

    Victory-2 and Victory-3, both four F-14Bs on the same frequency from the
    same deck, print as "Victory-2 / 3" with "2×4" aircraft. A flight whose
    callsign does not end in a number, or that differs in anything else,
    keeps its own row."""
    out: List[Dict[str, Any]] = []
    index: Dict[tuple, int] = {}
    numbers: Dict[int, List[str]] = {}
    for f in rows or []:
        m = _NUMBERED_RE.match(str(f.get("callsign") or ""))
        if not m:
            out.append(dict(f))
            continue
        key = (m.group(1), m.group(2), f.get("aircraft"), str(f.get("count")), f.get("role"),
               f.get("frequency"), f.get("tacan") or "", f.get("home_plate"))
        if key in index:
            numbers[index[key]].append(m.group(3))
            continue
        index[key] = len(out)
        numbers[len(out)] = [m.group(3)]
        out.append(dict(f))
    for i, nums in numbers.items():
        if len(nums) > 1:
            nums.sort(key=int)
            m = _NUMBERED_RE.match(str(out[i]["callsign"]))
            out[i]["callsign"] = f"{m.group(1)}{m.group(2)}{' / '.join(nums)}"
            out[i]["count"] = f"{len(nums)}×{out[i].get('count')}"
    return out


def _flight_list(names: Sequence[str]) -> str:
    """["Victory-1", "Victory-3", "Reaper"] -> "Victory-1 / 3, Reaper"."""
    numbers: Dict[str, List[str]] = {}
    for name in names:
        m = _NUMBERED_RE.match(name)
        nums = numbers.setdefault(m.group(1) + m.group(2) if m else name, [])
        if m:
            nums.append(m.group(3))
    return ", ".join(stem + " / ".join(sorted(nums, key=int)) for stem, nums in numbers.items())


def group_tankers(rows: Optional[Sequence[Dict[str, Any]]],
                  control_measures: Optional[Sequence[Dict[str, Any]]] = None) -> List[Dict[str, str]]:
    """One row per tanker with the flights it serves, busiest first. The track
    altitude comes from the Control Measures table, which a Short deck does not
    print for tankers."""
    alt = {str(c.get("name")): str(c.get("elevation") or "")
           for c in control_measures or [] if c.get("kind") == "TANKER TRACK"}
    groups: Dict[tuple, Dict[str, Any]] = {}
    for r in rows or []:
        key = tuple(str(r.get(k) or "") for k in ("tanker", "freq", "tacan"))
        g = groups.setdefault(key, {
            "tanker": key[0], "freq": key[1], "tacan": key[2],
            "altitude": alt.get(key[0]) or "—", "names": []})
        g["names"].append(str(r.get("flight") or ""))
    out = sorted(groups.values(), key=lambda g: -len(g["names"]))
    for g in out:
        g["flights"] = _flight_list(g.pop("names"))
    return out


# --------------------------------------------------------------------- trim

def trim(brief: Dict[str, Any]) -> Dict[str, Any]:
    """The brief a Short deck prints. `brief` itself is not changed."""
    out = dict(brief)

    scenario = brief.get("scenario") or ""
    off = brief.get("situation_off")
    if not isinstance(off, list):
        off = default_situation_off(scenario)
    out["scenario"] = filter_situation(scenario, off)

    out["threat_groups"] = group_threats(brief.get("threats"))

    # A card is for an aircraft there is something to say about. One the
    # airframe table does not know only gets named.
    air = list(brief.get("air_threats") or [])
    armed = [a for a in air if not a.get("unarmed")]
    known = [a for a in armed if a.get("airframe_class") != "Unknown type"
             or a.get("weapons") != "verify in mission"] or armed
    if known and len(known) < len(air):
        out["air_threats"] = known
        out["air_also"] = [str(a.get("composition")) for a in armed
                           if a not in known and a.get("composition")]
        out["air_unarmed"] = [str(a.get("composition")) for a in air
                              if a.get("unarmed") and a.get("composition")]

    cms = list(brief.get("control_measures") or [])
    out["tanker_groups"] = group_tankers(brief.get("tanker_assignments"), cms)
    if out["tanker_groups"]:
        cms = [c for c in cms if c.get("kind") != "TANKER TRACK"]
    if len(cms) == 1 and cms[0].get("kind") == "BULLSEYE" and cms[0].get("ll") and out["threat_groups"]:
        out["bullseye_ll"] = cms[0]["ll"]
        cms = []
    out["control_measures"] = cms

    flights = list(brief.get("flights") or [])
    out["flight_count"] = len(flights)
    out["flights"] = group_flights(flights)

    out["timeline"] = [r for r in (brief.get("timeline") or []) if not r.get("estimated")]
    if out["timeline"]:
        out["package_timeline"] = []

    flow = (brief.get("mission_flow") or "").strip()
    if flow and flow == (brief.get("mission_flow_auto") or "").strip():
        out["mission_flow"] = ""

    out["comms"] = [c for c in (brief.get("comms") or [])
                    if str(c.get("value") or "").strip() not in _BLANK_VALUES]
    return out


def apply(brief: Dict[str, Any]) -> Dict[str, Any]:
    """What the renderer calls first: the trimmed brief for a Short deck. A
    Full deck gets its threat sites grouped by system. Neither prints the
    standard ROE page beside the mission's own ROE."""
    out = trim(brief) if is_short(brief) else {
        **brief, "threat_groups": group_threats(brief.get("threats"))}
    if (out.get("roe") or {}).get("stock") and has_own_roe(out.get("scenario")):
        out["roe"] = None
    return out
