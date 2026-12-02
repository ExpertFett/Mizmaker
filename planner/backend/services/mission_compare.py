"""Mission compare: what differs between two versions of a mission (.miz).

`compare_miz(before, after)` reads both archives and returns a report a
person can act on: mission settings, forced options, groups added / removed /
changed (route, units, loadout, radios), triggers and zones, and every file in
the archive that was added, removed or changed (scripts, kneeboard pages,
sounds...). Nothing is written anywhere; both files are only read.

The mission tables are compared as parsed data, not as text, so a file that
was merely re-saved (different key order, different indentation) reports no
differences. Groups are matched by name and units by name, because ids and
list positions move when a mission is edited. A group, unit or zone whose
name changed is found again by its id (a group also by standing in the same
place with the same units) and is reported once, as "renamed", not as one
removed and one added.

Shape of the report (all lists may be empty):

    {"before": {name, bytes, entries}, "after": {...}, "identical": bool,
     "summary": [{label, count}],
     "sections": [{id, title, items: [{kind, label, before?, after?, detail?}]}]}

`kind` is "added" | "removed" | "renamed" | "changed". A changed group is one
item whose `detail` lists each change on its own line. A renamed item has the
old name in `before`, the new name in `after`, and anything else that changed
in `detail`.
"""

from __future__ import annotations

import collections
import io
import math
import zipfile
from typing import Any, Optional

from services.miz_parser import check_zip_limits, parse_mission_text

SIDES = ("blue", "red", "neutrals")
CATEGORIES = ("plane", "helicopter", "vehicle", "ship", "static")
CATEGORY_LABEL = {"plane": "aircraft", "helicopter": "helicopter", "vehicle": "ground", "ship": "ship", "static": "static"}
MAX_DETAIL = 14           # lines of detail kept per changed group / file
TEXT_SUFFIXES = (".lua", ".txt", ".json", ".xml", ".cfg", ".csv")
TEXT_NAMES = ("mission", "options", "warehouses", "theatre", "dictionary", "mapResource")
M_PER_NM = 1852.0
M_TO_FT = 3.28084
MS_TO_KT = 1.943844


# --------------------------------------------------------------------------
# small helpers
# --------------------------------------------------------------------------
def _fmt(v: Any) -> str:
    """A value as short text for the report."""
    if v is None:
        return "not set"
    if isinstance(v, bool):
        return "on" if v else "off"
    if isinstance(v, float):
        return f"{v:.6g}"
    if isinstance(v, str):
        return v if len(v) <= 70 else v[:67] + "..."
    if isinstance(v, dict):
        return f"table of {len(v)}"
    if isinstance(v, list):
        return f"list of {len(v)}"
    return str(v)


def _same(a: Any, b: Any) -> bool:
    """Equal as data: numbers within a hair of each other (a re-save prints
    them with different digits), tables by content, order of keys ignored."""
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-6)
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b))
    return type(a) is type(b) and a == b


def _deep_diff(a: Any, b: Any, path: str = "", out: Optional[list] = None, limit: int = 400) -> list:
    """Every leaf that differs, as (path, before, after). Stops at `limit`."""
    out = [] if out is None else out
    if len(out) >= limit or _same(a, b):
        return out
    if isinstance(a, dict) and isinstance(b, dict):
        for k in list(a.keys()) + [k for k in b if k not in a]:
            _deep_diff(a.get(k), b.get(k), f"{path}.{k}" if path else str(k), out, limit)
    elif isinstance(a, list) and isinstance(b, list):
        for i in range(max(len(a), len(b))):
            _deep_diff(a[i] if i < len(a) else None, b[i] if i < len(b) else None, f"{path}[{i + 1}]", out, limit)
    else:
        out.append((path, a, b))
    return out


def _as_list(v: Any) -> list:
    if isinstance(v, list):
        return v
    if isinstance(v, dict):
        return list(v.values())
    return []


def _dist_nm(a: dict, b: dict) -> float:
    try:
        return math.hypot(float(b.get("x", 0)) - float(a.get("x", 0)), float(b.get("y", 0)) - float(a.get("y", 0))) / M_PER_NM
    except (TypeError, ValueError):
        return 0.0


def _ft(m: Any) -> str:
    try:
        return f"{round(float(m) * M_TO_FT / 10) * 10:,} ft"
    except (TypeError, ValueError):
        return _fmt(m)


def _kt(ms: Any) -> str:
    try:
        return f"{round(float(ms) * MS_TO_KT)} kt"
    except (TypeError, ValueError):
        return _fmt(ms)


def _mhz(v: Any) -> str:
    try:
        f = float(v)
        return f"{(f / 1e6 if f > 10000 else f):.3f}"
    except (TypeError, ValueError):
        return _fmt(v)


def _store_name(clsid: Any) -> str:
    if not clsid:
        return "empty"
    try:
        from services.unit_extractor import resolve_clsid
        name = resolve_clsid(str(clsid))
        return name or str(clsid)
    except Exception:
        return str(clsid)


def _clock(seconds: Any) -> str:
    try:
        s = int(float(seconds))
        return f"{s // 3600 % 24:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"
    except (TypeError, ValueError):
        return _fmt(seconds)


def _item(kind: str, label: str, before: Any = None, after: Any = None, detail: Optional[list] = None) -> dict:
    it: dict = {"kind": kind, "label": label}
    if before is not None:
        it["before"] = before if isinstance(before, str) else _fmt(before)
    if after is not None:
        it["after"] = after if isinstance(after, str) else _fmt(after)
    if detail:
        more = len(detail) - MAX_DETAIL
        it["detail"] = detail[:MAX_DETAIL] + ([f"...and {more} more"] if more > 0 else [])
    return it


def _pair_by(gone: dict, new: dict, key, key_new=None) -> list:
    """(old name, new name) for entries of `gone` and `new` that share a key
    nothing else on either side has. A key of None never pairs. This is how a
    renamed thing is told from one removed plus one added."""
    ka: dict = collections.defaultdict(list)
    kb: dict = collections.defaultdict(list)
    for n, v in gone.items():
        k = key(v)
        if k is not None:
            ka[k].append(n)
    for n, v in new.items():
        k = (key_new or key)(v)
        if k is not None:
            kb[k].append(n)
    return [(names[0], kb[k][0]) for k, names in ka.items() if len(names) == 1 and len(kb.get(k, ())) == 1]


# --------------------------------------------------------------------------
# groups
# --------------------------------------------------------------------------
def _groups(mission: dict) -> dict:
    """name -> {side, country, category, group}. A repeated name gets #2, #3."""
    out: dict = {}
    seen: collections.Counter = collections.Counter()
    for side in SIDES:
        for country in _as_list((mission.get("coalition") or {}).get(side, {}).get("country")):
            if not isinstance(country, dict):
                continue
            for cat in CATEGORIES:
                for g in _as_list((country.get(cat) or {}).get("group") if isinstance(country.get(cat), dict) else None):
                    if not isinstance(g, dict):
                        continue
                    name = str(g.get("name") or f"(unnamed {cat})")
                    seen[name] += 1
                    key = name if seen[name] == 1 else f"{name} #{seen[name]}"
                    out[key] = {"side": side, "country": country.get("name", "?"), "category": cat, "group": g}
    return out


def _group_brief(e: dict) -> str:
    units = _as_list(e["group"].get("units"))
    types = collections.Counter(str(u.get("type", "?")) for u in units if isinstance(u, dict))
    kinds = ", ".join(f"{n} x {t}" if n > 1 else t for t, n in types.most_common(3))
    return f"{e['side']} {CATEGORY_LABEL[e['category']]}, {kinds or 'no units'}"


def _route_changes(a: dict, b: dict) -> list:
    pa, pb = _as_list((a.get("route") or {}).get("points")), _as_list((b.get("route") or {}).get("points"))
    out = []
    if len(pa) != len(pb):
        out.append(f"Route: {len(pa)} waypoints -> {len(pb)}")
    for i in range(min(len(pa), len(pb))):
        wa, wb = pa[i], pb[i]
        if not isinstance(wa, dict) or not isinstance(wb, dict) or _same(wa, wb):
            continue
        bits = []
        d = _dist_nm(wa, wb)
        if d >= 0.05:
            bits.append(f"moved {d:.1f} nm")
        if not _same(wa.get("alt"), wb.get("alt")):
            bits.append(f"altitude {_ft(wa.get('alt'))} -> {_ft(wb.get('alt'))}")
        if not _same(wa.get("speed"), wb.get("speed")):
            bits.append(f"speed {_kt(wa.get('speed'))} -> {_kt(wb.get('speed'))}")
        if wa.get("name") != wb.get("name"):
            bits.append(f"name {_fmt(wa.get('name') or '')!r} -> {_fmt(wb.get('name') or '')!r}")
        if (wa.get("type"), wa.get("action")) != (wb.get("type"), wb.get("action")):
            bits.append(f"type {wa.get('action') or wa.get('type')} -> {wb.get('action') or wb.get('type')}")
        if not _same(wa.get("ETA"), wb.get("ETA")) and not bits:
            bits.append("time changed")
        if not _same(wa.get("task"), wb.get("task")):
            n = len(_deep_diff(wa.get("task"), wb.get("task"), limit=50))
            bits.append(f"tasks changed ({n} value{'s' if n != 1 else ''})")
        known = {"x", "y", "alt", "speed", "name", "type", "action", "ETA", "task"}
        other = [p for p, _x, _y in _deep_diff({k: v for k, v in wa.items() if k not in known},
                                               {k: v for k, v in wb.items() if k not in known}, limit=20)]
        if other:
            bits.append("also " + ", ".join(sorted({p.split('.')[0].split('[')[0] for p in other})[:4]))
        if bits:
            out.append(f"WP{i}: " + "; ".join(bits))
    return out


def _unit_changes(ua: dict, ub: dict) -> list:
    out = []
    name = str(ub.get("name") or ua.get("name") or "unit")
    for key, label in (("type", "type"), ("skill", "skill"), ("livery_id", "livery"), ("onboard_num", "side number")):
        if ua.get(key) != ub.get(key):
            out.append(f"{name}: {label} {_fmt(ua.get(key))} -> {_fmt(ub.get(key))}")
    ca, cb = ua.get("callsign"), ub.get("callsign")
    ca = ca.get("name") if isinstance(ca, dict) else ca
    cb = cb.get("name") if isinstance(cb, dict) else cb
    if ca != cb:
        out.append(f"{name}: callsign {_fmt(ca)} -> {_fmt(cb)}")
    d = _dist_nm(ua, ub)
    if d >= 0.05:
        out.append(f"{name}: moved {d:.1f} nm")
    # stores
    pa = (ua.get("payload") or {}) if isinstance(ua.get("payload"), dict) else {}
    pb = (ub.get("payload") or {}) if isinstance(ub.get("payload"), dict) else {}
    sa, sb = _pylons(pa), _pylons(pb)
    for st in sorted(set(sa) | set(sb), key=lambda s: (len(s), s)):
        if sa.get(st) != sb.get(st):
            out.append(f"{name}: station {st} {_store_name(sa.get(st))} -> {_store_name(sb.get(st))}")
    for key, label in (("fuel", "fuel"), ("chaff", "chaff"), ("flare", "flares"), ("gun", "gun %")):
        if not _same(pa.get(key), pb.get(key)):
            out.append(f"{name}: {label} {_fmt(pa.get(key))} -> {_fmt(pb.get(key))}")
    # radio presets
    for path, x, y in _deep_diff(ua.get("Radio"), ub.get("Radio"), limit=40):
        if ".channels" in path or path.startswith("["):
            out.append(f"{name}: radio preset {path.replace('.channels', ' ch').strip('.')} {_mhz(x)} -> {_mhz(y)}")
    for path, x, y in _deep_diff(ua.get("AddPropAircraft"), ub.get("AddPropAircraft"), limit=20):
        out.append(f"{name}: {path} {_fmt(x)} -> {_fmt(y)}")
    known = {"type", "skill", "livery_id", "onboard_num", "callsign", "x", "y", "payload", "Radio", "AddPropAircraft",
             "name", "unitId", "heading", "psi", "alt", "speed"}
    other = _deep_diff({k: v for k, v in ua.items() if k not in known}, {k: v for k, v in ub.items() if k not in known}, limit=20)
    if other:
        out.append(f"{name}: also " + ", ".join(sorted({p.split('.')[0].split('[')[0] for p, _x, _y in other})[:5]))
    return out


def _pylons(payload: dict) -> dict:
    p = payload.get("pylons")
    out = {}
    if isinstance(p, dict):
        for k, v in p.items():
            out[str(k)] = v.get("CLSID") if isinstance(v, dict) else None
    elif isinstance(p, list):
        for i, v in enumerate(p):
            if isinstance(v, dict):
                out[str(i + 1)] = v.get("CLSID")
    return out


def _renamed_units(ua: dict, ub: dict) -> list:
    """(old name, new name) for units of one group that only got a new name:
    the same unit id and type, or failing that the same seat and type."""
    gone = {n: u for n, u in ua.items() if n not in ub}
    new = {n: u for n, u in ub.items() if n not in ua}
    pairs = _pair_by(gone, new, lambda u: None if u.get("unitId") is None else (u.get("unitId"), u.get("type")))
    for x, y in pairs:
        del gone[x], new[y]
    seat_a = {n: i for i, n in enumerate(ua)}
    seat_b = {n: i for i, n in enumerate(ub)}
    name = lambda u: str(u.get("name"))
    return pairs + _pair_by(gone, new, lambda u: (seat_a.get(name(u)), u.get("type")),
                            lambda u: (seat_b.get(name(u)), u.get("type")))


def _renamed_groups(ga: dict, gb: dict) -> list:
    """(old name, new name) for groups that are the same group under a new
    name: the same group id and lead unit type, or failing that (ids are
    renumbered when a mission is rebuilt) the same side, units and place."""
    gone = {n: e for n, e in ga.items() if n not in gb}
    new = {n: e for n, e in gb.items() if n not in ga}

    def types(e: dict) -> tuple:
        return tuple(str(u.get("type")) for u in _as_list(e["group"].get("units")) if isinstance(u, dict))

    def by_id(e: dict):
        gid = e["group"].get("groupId")
        return None if gid is None else (e["category"], gid, types(e)[:1])

    def by_place(e: dict):
        try:
            return (e["side"], e["category"], types(e), round(float(e["group"].get("x"))), round(float(e["group"].get("y"))))
        except (TypeError, ValueError):
            return None

    pairs = _pair_by(gone, new, by_id)
    for x, y in pairs:
        del gone[x], new[y]
    return pairs + _pair_by(gone, new, by_place)


def _group_changes(ea: dict, eb: dict) -> list:
    a, b = ea["group"], eb["group"]
    out = []
    if ea["side"] != eb["side"] or ea["country"] != eb["country"]:
        out.append(f"Side: {ea['side']} / {ea['country']} -> {eb['side']} / {eb['country']}")
    if not _same(a.get("frequency"), b.get("frequency")):
        out.append(f"Frequency: {_mhz(a.get('frequency'))} -> {_mhz(b.get('frequency'))}")
    for key, label in (("task", "Task"), ("modulation", "Modulation"), ("lateActivation", "Late activation"),
                       ("uncontrolled", "Uncontrolled"), ("hidden", "Hidden on map"), ("communication", "Radio on")):
        if not _same(a.get(key), b.get(key)):
            out.append(f"{label}: {_fmt(a.get(key))} -> {_fmt(b.get(key))}")
    if not _same(a.get("start_time"), b.get("start_time")):
        out.append(f"Start time: +{_clock(a.get('start_time') or 0)} -> +{_clock(b.get('start_time') or 0)}")
    out += _route_changes(a, b)
    ua = {str(u.get("name")): u for u in _as_list(a.get("units")) if isinstance(u, dict)}
    ub = {str(u.get("name")): u for u in _as_list(b.get("units")) if isinstance(u, dict)}
    renamed = _renamed_units(ua, ub)
    old_names, new_names = {x for x, _y in renamed}, {y for _x, y in renamed}
    for n in ua:
        if n not in ub and n not in old_names:
            out.append(f"Unit removed: {n} ({ua[n].get('type')})")
    for n in ub:
        if n not in ua and n not in new_names:
            out.append(f"Unit added: {n} ({ub[n].get('type')})")
    if len(renamed) > 2:
        out.append(f"{len(renamed)} units renamed: {renamed[0][0]} -> {renamed[0][1]}, and so on")
    else:
        out += [f"Unit renamed: {x} -> {y}" for x, y in renamed]
    for x, y in renamed:
        out += _unit_changes(ua[x], ub[y])
    for n in ua:
        if n in ub and not _same(ua[n], ub[n]):
            out += _unit_changes(ua[n], ub[n])
    known = {"frequency", "task", "modulation", "lateActivation", "uncontrolled", "hidden", "communication", "start_time",
             "route", "units", "name", "groupId", "x", "y"}
    other = _deep_diff({k: v for k, v in a.items() if k not in known}, {k: v for k, v in b.items() if k not in known}, limit=20)
    if other:
        out.append("Also: " + ", ".join(sorted({p.split('.')[0].split('[')[0] for p, _x, _y in other})[:6]))
    return out


def _groups_section(ma: dict, mb: dict) -> tuple[dict, dict]:
    ga, gb = _groups(ma), _groups(mb)
    renamed = _renamed_groups(ga, gb)
    old_names, new_names = {x for x, _y in renamed}, {y for _x, y in renamed}
    items = []
    for n in sorted(gb):
        if n not in ga and n not in new_names:
            items.append(_item("added", n, after=_group_brief(gb[n])))
    for n in sorted(ga):
        if n not in gb and n not in old_names:
            items.append(_item("removed", n, before=_group_brief(ga[n])))
    for x, y in sorted(renamed, key=lambda p: p[1]):
        items.append(_item("renamed", y, before=x, after=y, detail=_group_changes(ga[x], gb[y])))
    changed = 0
    for n in sorted(ga):
        if n in gb and not _same(ga[n]["group"], gb[n]["group"]) or (n in gb and (ga[n]["side"], ga[n]["country"]) != (gb[n]["side"], gb[n]["country"])):
            ch = _group_changes(ga[n], gb[n])
            if ch:
                changed += 1
                items.append(_item("changed", n, detail=ch))
    counts = {"added": sum(1 for i in items if i["kind"] == "added"), "removed": sum(1 for i in items if i["kind"] == "removed"),
              "renamed": len(renamed), "changed": changed}
    return {"id": "groups", "title": "Groups", "items": items}, counts


# --------------------------------------------------------------------------
# mission-level settings, options, triggers, zones
# --------------------------------------------------------------------------
def _settings_section(ma: dict, mb: dict) -> dict:
    items = []
    for key, label, fmt in (("theatre", "Map", _fmt), ("start_time", "Start time", _clock), ("sortie", "Sortie name", _fmt),
                            ("descriptionText", "Briefing text key", _fmt), ("version", "Mission format version", _fmt)):
        if not _same(ma.get(key), mb.get(key)):
            items.append(_item("changed", label, fmt(ma.get(key)), fmt(mb.get(key))))
    da, db = ma.get("date") or {}, mb.get("date") or {}
    if not _same(da, db):
        d = lambda x: f"{x.get('Year', '?')}-{int(x.get('Month', 0)):02d}-{int(x.get('Day', 0)):02d}" if isinstance(x, dict) else _fmt(x)
        items.append(_item("changed", "Date", d(da), d(db)))
    for path, x, y in _deep_diff(ma.get("weather"), mb.get("weather"), limit=40):
        items.append(_item("changed", "Weather: " + path, x, y))
    ra, rb = ma.get("requiredModules") or {}, mb.get("requiredModules") or {}
    ka = set(ra) if isinstance(ra, dict) else set(map(str, ra))
    kb = set(rb) if isinstance(rb, dict) else set(map(str, rb))
    for m in sorted(kb - ka):
        items.append(_item("added", "Required module: " + m))
    for m in sorted(ka - kb):
        items.append(_item("removed", "Required module: " + m))
    for side in ("blue", "red"):
        ba = ((ma.get("coalition") or {}).get(side) or {}).get("bullseye")
        bb = ((mb.get("coalition") or {}).get(side) or {}).get("bullseye")
        if isinstance(ba, dict) and isinstance(bb, dict) and _dist_nm(ba, bb) >= 0.05:
            items.append(_item("changed", f"{side.capitalize()} bullseye", after=f"moved {_dist_nm(ba, bb):.1f} nm"))
    na, nb = len(_all_drawings(ma)), len(_all_drawings(mb))
    if na != nb:
        items.append(_item("changed", "Drawings", f"{na}", f"{nb}"))
    return {"id": "settings", "title": "Mission settings", "items": items}


def _all_drawings(m: dict) -> list:
    out = []
    for layer in _as_list((m.get("drawings") or {}).get("layers")):
        if isinstance(layer, dict):
            out += _as_list(layer.get("objects"))
    return out


def _options_section(ma: dict, mb: dict) -> dict:
    fa = ma.get("forcedOptions") if isinstance(ma.get("forcedOptions"), dict) else {}
    fb = mb.get("forcedOptions") if isinstance(mb.get("forcedOptions"), dict) else {}
    items = []
    for k in sorted(set(fa) | set(fb), key=str.lower):
        if k not in fa:
            items.append(_item("added", k, after=_lua_value(fb[k])))
        elif k not in fb:
            items.append(_item("removed", k, before=_lua_value(fa[k])))
        elif not _same(fa[k], fb[k]):
            if isinstance(fa[k], dict) and isinstance(fb[k], dict):
                for path, x, y in _deep_diff(fa[k], fb[k], limit=20):
                    items.append(_item("changed", f"{k}.{path}", _lua_value(x), _lua_value(y)))
            else:
                items.append(_item("changed", k, _lua_value(fa[k]), _lua_value(fb[k])))
    return {"id": "options", "title": "Forced options", "items": items}


def _lua_value(v: Any) -> str:
    """Forced options are shown as DCS stores them, so a type change (0 -> false) is visible."""
    if v is None:
        return "not forced"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, str):
        return f'"{v}"'
    return _fmt(v)


def _triggers_section(ma: dict, mb: dict) -> dict:
    def rules(m):
        out, seen = {}, collections.Counter()
        for r in _as_list(m.get("trigrules")):
            if isinstance(r, dict):
                name = str(r.get("comment") or "(no name)")
                seen[name] += 1
                out[name if seen[name] == 1 else f"{name} #{seen[name]}"] = r
        return out

    ra, rb = rules(ma), rules(mb)
    items = []
    for n in rb:
        if n not in ra:
            items.append(_item("added", "Trigger: " + n))
    for n in ra:
        if n not in rb:
            items.append(_item("removed", "Trigger: " + n))
    for n in ra:
        if n in rb and not _same(ra[n], rb[n]):
            diffs = _deep_diff(ra[n], rb[n], limit=30)
            parts = sorted({p.split('.')[0].split('[')[0] for p, _x, _y in diffs})
            items.append(_item("changed", "Trigger: " + n, detail=[f"{len(diffs)} value{'s' if len(diffs) != 1 else ''} differ in: " + ", ".join(parts)]))

    def zones(m):
        return {str(z.get("name")): z for z in _as_list((m.get("triggers") or {}).get("zones")) if isinstance(z, dict)}

    def zone_changes(a, b):
        """What differs between two versions of a zone, its name aside."""
        bits = []
        d = _dist_nm(a, b)
        if d >= 0.02:
            bits.append(f"moved {d:.2f} nm")
        if not _same(a.get("radius"), b.get("radius")):
            bits.append(f"radius {_fmt(a.get('radius'))} m -> {_fmt(b.get('radius'))} m")
        rest = lambda z: {k: v for k, v in z.items() if k != "name"}
        return bits or ([] if _same(rest(a), rest(b)) else ["properties changed"])

    za, zb = zones(ma), zones(mb)
    renamed = _pair_by({n: z for n, z in za.items() if n not in zb}, {n: z for n, z in zb.items() if n not in za},
                       lambda z: None if z.get("zoneId") is None else (z.get("zoneId"), z.get("type")))
    old_names, new_names = {x for x, _y in renamed}, {y for _x, y in renamed}
    for n in sorted(zb):
        if n not in za and n not in new_names:
            items.append(_item("added", "Zone: " + n))
    for n in sorted(za):
        if n not in zb and n not in old_names:
            items.append(_item("removed", "Zone: " + n))
    for x, y in sorted(renamed, key=lambda p: p[1]):
        items.append(_item("renamed", "Zone: " + y, before="Zone: " + x, after=y, detail=zone_changes(za[x], zb[y])))
    for n in sorted(za):
        if n in zb and not _same(za[n], zb[n]):
            items.append(_item("changed", "Zone: " + n, detail=zone_changes(za[n], zb[n])))
    return {"id": "triggers", "title": "Triggers and zones", "items": items}


# --------------------------------------------------------------------------
# the archive
# --------------------------------------------------------------------------
def _file_kind(name: str) -> str:
    low = name.lower()
    if low.startswith("kneeboard/"):
        return "kneeboard"
    if low.endswith(".lua") and low.startswith("l10n/"):
        return "script"
    if low.endswith((".ogg", ".wav", ".mp3")):
        return "sound"
    if low.endswith((".png", ".jpg", ".jpeg", ".bmp", ".dds")):
        return "image"
    return "file"


def _line_delta(a: bytes, b: bytes) -> str:
    """How many lines went and came, ignoring line endings (cheap enough for a 4 MB script)."""
    la = collections.Counter(a.replace(b"\r\n", b"\n").split(b"\n"))
    lb = collections.Counter(b.replace(b"\r\n", b"\n").split(b"\n"))
    removed = sum((la - lb).values())
    added = sum((lb - la).values())
    if not added and not removed:
        return "line endings only"
    return f"+{added:,} / -{removed:,} lines"


def _files_sections(za: zipfile.ZipFile, zb: zipfile.ZipFile, mission_same: bool) -> tuple[dict, dict, dict]:
    na, nb = {i.filename: i for i in za.infolist()}, {i.filename: i for i in zb.infolist()}
    files, pages = [], []
    counts = {"added": 0, "removed": 0, "changed": 0}

    def put(name: str, item: dict) -> None:
        (pages if _file_kind(name) == "kneeboard" else files).append(item)
        counts[item["kind"]] += 1

    for n in sorted(nb):
        if n not in na and not n.endswith("/"):
            put(n, _item("added", n, after=f"{nb[n].file_size:,} bytes"))
    for n in sorted(na):
        if n not in nb and not n.endswith("/"):
            put(n, _item("removed", n, before=f"{na[n].file_size:,} bytes"))
    for n in sorted(na):
        if n not in nb or n.endswith("/"):
            continue
        if na[n].CRC == nb[n].CRC and na[n].file_size == nb[n].file_size:
            continue
        da, db = za.read(n), zb.read(n)
        if da == db:
            continue
        base = n.rsplit("/", 1)[-1]
        detail = None
        if n == "mission":
            if mission_same:
                continue          # re-saved: same data, different text. Not a change worth a line.
            detail = ["The mission tables differ: see the sections above."]
        elif base in TEXT_NAMES or n.lower().endswith(TEXT_SUFFIXES):
            delta = _line_delta(da, db)
            if delta == "line endings only":
                continue
            detail = [delta]
        put(n, _item("changed", n, f"{len(da):,} bytes", f"{len(db):,} bytes", detail))
    return ({"id": "files", "title": "Scripts and other files", "items": files},
            {"id": "kneeboards", "title": "Kneeboard pages in the mission", "items": pages}, counts)


# --------------------------------------------------------------------------
def compare_miz(before: bytes, after: bytes, before_name: str = "before.miz", after_name: str = "after.miz") -> dict:
    """The report described at the top of this module. `before` is the older file."""
    check_zip_limits(before)
    check_zip_limits(after)
    za, zb = zipfile.ZipFile(io.BytesIO(before)), zipfile.ZipFile(io.BytesIO(after))
    ma = parse_mission_text(za.read("mission").decode("utf-8", "replace"))
    mb = parse_mission_text(zb.read("mission").decode("utf-8", "replace"))

    settings = _settings_section(ma, mb)
    options = _options_section(ma, mb)
    groups, gcount = _groups_section(ma, mb)
    triggers = _triggers_section(ma, mb)
    files, pages, _fc = _files_sections(za, zb, _same(ma, mb))
    sections = [settings, options, groups, triggers, files, pages]

    summary = []
    for label, n in (("Mission settings changed", len(settings["items"])), ("Forced options changed", len(options["items"])),
                     ("Groups added", gcount["added"]), ("Groups removed", gcount["removed"]),
                     ("Groups renamed", gcount["renamed"]), ("Groups changed", gcount["changed"]),
                     ("Triggers and zones changed", len(triggers["items"])), ("Files changed", len(files["items"])),
                     ("Kneeboard pages changed", len(pages["items"]))):
        if n:
            summary.append({"label": label, "count": n})
    return {
        "before": {"name": before_name, "bytes": len(before), "entries": len(za.namelist())},
        "after": {"name": after_name, "bytes": len(after), "entries": len(zb.namelist())},
        "identical": before == after,
        "sameContent": not summary,
        "summary": summary,
        "sections": sections,
    }
