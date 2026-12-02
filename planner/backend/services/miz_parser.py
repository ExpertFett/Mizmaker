"""
.miz file parser — extracts mission data with full waypoint detail.

A .miz file is a ZIP archive containing Lua table files.
The 'mission' entry holds the main mission data as a Lua table.
We parse it with SLPP (pure-Python Lua table parser), then traverse the
coalition→country→category→group hierarchy.
"""

import io
import json
import logging
import math
import re
import zipfile
from typing import Dict, List, Any, Optional

from slpp import SLPP

logger = logging.getLogger(__name__)

from services.projection import dcs_to_latlon, THEATERS
from services.forced_options import raw_forced_options as _raw_forced
from services.magvar import model_for as _mag_model_for

from reference.loader import get_sam_threat_ranges, get_ewr_ranges, get_airbases, get_lotatc_airbases

SAM_THREAT_RANGES: Dict[str, int] = get_sam_threat_ranges()
# EW radars ride in their own list (ewRadars[]), NOT threats[] — threats[] feeds
# briefs, AI narratives, route exposure and MEZ auto-fill, all of which mean
# "things that shoot". A 300 km EW ring in there would flag every leg.
EWR_RANGES: Dict[str, int] = get_ewr_ranges()
_THEATER_AIRBASES = get_airbases()
_LOTATC_AIRBASES = get_lotatc_airbases()

# Cache enriched airbase lists by theater so we only walk pydcs once.
_AIRBASE_CACHE: Dict[str, list] = {}


def _load_pydcs_airports(theater: str) -> list:
    """
    Query pydcs for this theater's airports and project to lat/lon.
    pydcs has richer airbase data than our JSON for Normandy, TheChannel,
    and Falklands (which are missing from data/airbases.json entirely).
    Returns [] for any theater pydcs doesn't know about.
    """
    try:
        from dcs import terrain as _terrain
        cls = getattr(_terrain, theater, None)
        if cls is None:
            return []
        t = cls()
        airports = getattr(t, "airports", None)
        if not airports:
            return []
    except Exception as e:
        import logging
        logging.getLogger(__name__).warning("pydcs airport load failed for %s: %s", theater, e)
        return []

    if theater not in THEATERS:
        return []

    out = []
    for ap in airports.values():
        pos = getattr(ap, "position", None)
        if pos is None:
            continue
        try:
            lat, lon = dcs_to_latlon(pos.x, pos.y, theater)
        except Exception:
            continue

        # Enrich with the LotATC-style detail the Airbase Reference card
        # wants: runway names + magnetic headings, and the four ATC radio
        # channels in MHz. Older/static-only airbases may lack one or
        # more of these — leave them out rather than emit None so the
        # frontend can treat absence as "unknown" cleanly. (v1.19.28)
        entry: dict = {"name": ap.name, "lat": lat, "lon": lon, "coalition": "neutral"}
        try:
            entry["id"] = int(getattr(ap, "id"))
        except Exception:
            pass
        atc = getattr(ap, "atc_radio", None)
        if atc is not None:
            radios = {}
            for src, dst in (("hf_hz", "hf_mhz"), ("vhf_low_hz", "vhf_low_mhz"),
                             ("vhf_high_hz", "vhf_high_mhz"), ("uhf_hz", "uhf_mhz")):
                v = getattr(atc, src, None)
                if isinstance(v, (int, float)) and v > 0:
                    radios[dst] = round(v / 1_000_000.0, 3)
            if radios:
                entry["atc_radio"] = radios
        runways = getattr(ap, "runways", None)
        if runways:
            rw_out = []
            for rw in runways:
                main = getattr(rw, "main", None)
                opp = getattr(rw, "opposite", None)
                names = []
                hdgs = []
                if main is not None:
                    nm = str(getattr(main, "name", "") or "").strip()
                    hd = getattr(main, "heading", None)
                    if nm: names.append(nm)
                    if isinstance(hd, (int, float)): hdgs.append(int(hd))
                if opp is not None:
                    nm = str(getattr(opp, "name", "") or "").strip()
                    hd = getattr(opp, "heading", None)
                    if nm: names.append(nm)
                    if isinstance(hd, (int, float)): hdgs.append(int(hd))
                rw_out.append({
                    "name": str(getattr(rw, "name", "") or "").strip() or "/".join(names),
                    "ends": names,
                    "headings": hdgs,
                })
            if rw_out:
                entry["runways"] = rw_out
        out.append(entry)
    return out


def _load_theater_airbases(theater: str) -> list:
    """
    Load airbase positions for this theater.

    Merge strategy (pydcs ∪ static JSON) — pydcs is authoritative for
    position; the JSON fills in any airbases pydcs doesn't know about.
    Theaters neither source covers (Kola, Afghanistan, Iraq, Sinai,
    GermanyCW, SouthEastAsia, TopEndAustralia) return [] and we log
    once so it's visible in server logs.
    """
    # Hand back a fresh copy, never the cached objects themselves. Callers
    # stamp per-mission state onto these records (airfield ownership from the
    # warehouses file, for one), and writing into the cache would leak one
    # mission's front line into every later parse in the same process —
    # including other users' sessions on the shared server. Shallow is enough:
    # only top-level keys are ever assigned.
    if theater in _AIRBASE_CACHE:
        return [dict(ab) for ab in _AIRBASE_CACHE[theater]]

    pydcs_bases = _load_pydcs_airports(theater)
    json_raw = _THEATER_AIRBASES.get(theater, [])
    json_bases = [
        {"name": ab["name"], "lat": ab.get("lat"), "lon": ab.get("lon"), "coalition": "neutral"}
        for ab in json_raw
    ]
    lotatc_raw = _LOTATC_AIRBASES.get(theater, [])
    lotatc_bases = [
        {"name": ab["name"], "lat": ab["lat"], "lon": ab["lon"], "coalition": "neutral"}
        for ab in lotatc_raw
    ]

    # Merge order — pydcs > airbases.json > LotAtc. pydcs is authoritative
    # for theaters it covers; airbases.json fills in known gaps; LotAtc is
    # the last-resort source for newer theaters (Kola, GermanyCW, SinaiMap)
    # neither of the others has data for. Earlier sources win on name
    # collision so authoritative data isn't overwritten.
    by_name: Dict[str, dict] = {}
    for ab in lotatc_bases:
        by_name[ab["name"]] = ab
    for ab in json_bases:
        if ab.get("lat") is None or ab.get("lon") is None:
            continue
        by_name[ab["name"]] = ab
    for ab in pydcs_bases:
        by_name[ab["name"]] = ab

    merged = sorted(by_name.values(), key=lambda x: x["name"])
    _AIRBASE_CACHE[theater] = merged

    if not merged:
        import logging
        logging.getLogger(__name__).warning(
            "No airbase data for theater '%s' — map will show no airfields. "
            "pydcs, airbases.json, and airbases_lotatc.json all returned empty.",
            theater,
        )
    return [dict(ab) for ab in merged]


CATEGORIES = ["plane", "helicopter", "vehicle", "ship", "static"]
COALITIONS = ["blue", "red", "neutrals"]


# Zip-bomb guards. zipfile never returns more than an entry's declared
# file_size, so checking declared sizes up front is a real cap.
MAX_UNZIPPED_TOTAL = 1024 * 1024 * 1024   # 1 GB across the whole archive
MAX_MISSION_ENTRY = 256 * 1024 * 1024     # the mission Lua itself
MAX_ARCHIVE_ENTRIES = 20000


def check_zip_limits(data: bytes, max_total: int = MAX_UNZIPPED_TOTAL) -> None:
    """Raise ValueError if the archive would unzip to something unreasonable."""
    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
        infos = zf.infolist()
    if len(infos) > MAX_ARCHIVE_ENTRIES:
        raise ValueError(f"Archive has too many entries ({len(infos)})")
    total = sum(i.file_size for i in infos)
    if total > max_total:
        raise ValueError(
            f"Archive unzips to {total // (1024 * 1024)} MB, over the "
            f"{max_total // (1024 * 1024)} MB limit")


def extract_mission_from_miz(miz_bytes: bytes) -> str:
    """Extract the 'mission' Lua text from a .miz ZIP archive."""
    with zipfile.ZipFile(io.BytesIO(miz_bytes), "r") as zf:
        if zf.getinfo("mission").file_size > MAX_MISSION_ENTRY:
            raise ValueError("mission file is too large")
        return zf.read("mission").decode("utf-8")


def _normalize_slpp_keys(obj):
    """Recursively convert integer-keyed dicts from slpp into lists where appropriate.

    slpp parses sequential Lua tables as dicts with int keys {1: ..., 2: ...}.
    The rest of the code expects lists for sequential data and dicts with string keys otherwise.
    """
    if isinstance(obj, dict):
        # Check if all keys are ints (sequential Lua table)
        if obj and all(isinstance(k, int) for k in obj.keys()):
            max_key = max(obj.keys())
            result = [_normalize_slpp_keys(obj.get(i)) for i in range(1, max_key + 1)]
            return result
        else:
            return {str(k) if isinstance(k, int) else k: _normalize_slpp_keys(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [_normalize_slpp_keys(item) for item in obj]
    else:
        return obj


def parse_mission_text(text: str) -> dict:
    """Parse Lua mission text into a Python dict using slpp.

    Handles BOTH DCS mission Lua formats:
      A. Single literal:   `mission = { theatre = "X", date = {...}, ... }`
      B. Successive set:   `mission = {}`
                           `mission["theatre"] = "X"`
                           `mission["date"] = {...}`
                           ...
    Format B is what DCS emits for some user-edited / template missions
    (notably "THE GULF WAR TEMPLATE.miz" reported 2026-06-XX). Earlier
    parser only handled A — it stopped at the empty `{}` and the rest of
    the file was ignored, producing an empty dict + "theatre = None".

    Uses a fresh SLPP() instance per call — the default `slpp.slpp` is a
    module-level singleton with mutable parser state, which is NOT thread-
    safe under Flask's default threaded request handler.
    """
    # Locate `mission = ` (anchor for both formats).
    match = re.search(r'^mission\s*=\s*', text, re.MULTILINE)
    if not match:
        raise ValueError("No 'mission' table found in Lua text")
    table_text = text[match.end():]
    lua = SLPP()
    mission = lua.decode(table_text)
    if mission is None:
        raise ValueError("Failed to parse mission Lua table")
    # Format B detection: if the initial decode returned an empty/near-empty
    # dict but the file continues with `mission["key"] = ...` assignments,
    # parse those individually and merge them in.
    if isinstance(mission, dict) and not mission:
        mission = _parse_mission_indexed_form(text)
    return _normalize_slpp_keys(mission)


# Each `mission["key"] = <value>` assignment, top-level only. Value spans
# from the `=` to the start of the next `mission["..."]` assignment or EOF.
_MISSION_INDEXED_RE = re.compile(
    r'^mission\["([^"]+)"\]\s*=\s*',
    re.MULTILINE,
)


def _parse_mission_indexed_form(text: str) -> dict:
    """Parse the `mission["key"] = value` assignment form (Format B).

    For each top-level `mission["key"] = ` anchor, slice the value text from
    after the `=` to just before the next `mission[...]` anchor (or EOF),
    decode it with slpp, and store under the key. Falls back to skipping any
    assignment whose value can't be decoded — better than failing the whole
    mission for one unparseable field.
    """
    matches = list(_MISSION_INDEXED_RE.finditer(text))
    if not matches:
        # Nothing to do — return empty so the caller gets a usable dict and
        # downstream code can fail clearly on missing 'theatre' etc.
        return {}
    out: dict = {}
    for i, m in enumerate(matches):
        key = m.group(1)
        value_start = m.end()
        value_end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        value_text = text[value_start:value_end].rstrip()
        # Trim trailing newlines + the `mission` of the next assignment.
        # SLPP.decode is tolerant of trailing content but cleaner to strip.
        try:
            lua = SLPP()
            value = lua.decode(value_text)
        except Exception:
            value = None
        if value is not None:
            out[key] = value
    return out


def _fill_route_legs(waypoints: list) -> None:
    """Add per-leg distance and cumulative time to a route, in place.

    Four kneeboard cards read `leg_distance_nm` and `cumulative_eta` — the
    lineup card's distance and ETE columns, the route detail card, the fuel
    ladder, and the strip map's doghouses. Nothing ever produced either
    field. The parser emitted the mission's own `ETA` under a different name
    and never computed distance at all, so every one of those cards has been
    rendering dashes and a zero fuel burn.

    Distance is great-circle between consecutive waypoints. Time prefers the
    mission's own ETAs, which are what a route with locked timing actually
    flies to, and falls back to distance over planned speed when a mission
    does not set them — a fuel ladder computed from a made-up schedule is
    still better than one that reports burning nothing.
    """
    prev = None
    derived_cum = 0.0
    mission_etas = [w.get("eta_seconds") or 0 for w in waypoints]
    # Trust the mission's ETAs only if they actually describe a schedule:
    # present, and never going backwards.
    usable_eta = (
        any(e > 0 for e in mission_etas)
        and all(b >= a for a, b in zip(mission_etas, mission_etas[1:]))
    )

    for wp in waypoints:
        lat, lon = wp.get("lat"), wp.get("lon")
        if prev is not None and lat is not None and lon is not None                 and prev.get("lat") is not None and prev.get("lon") is not None:
            wp["leg_distance_nm"] = _great_circle_nm(
                prev["lat"], prev["lon"], lat, lon)
        else:
            wp["leg_distance_nm"] = 0.0

        # Planned groundspeed for this leg, knots.
        kts = (wp.get("speed_ms") or 0) * 1.94384449
        if kts > 0 and wp["leg_distance_nm"] > 0:
            derived_cum += (wp["leg_distance_nm"] / kts) * 3600.0

        wp["cumulative_eta"] = (
            float(wp.get("eta_seconds") or 0) if usable_eta else round(derived_cum, 1)
        )
        prev = wp


def _great_circle_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in nautical miles."""
    r = 3440.065
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(min(1.0, math.sqrt(a))), 2)


def normalize_freq_mhz(value) -> float:
    """Radio frequency in MHz, whatever unit the mission stored it in.

    DCS is not consistent about this. Group frequencies come through in MHz
    (251.0), but unit frequencies are Hz — a carrier reads 127500000 for
    127.5 MHz — and both live in the same file. A card that formatted the raw
    number printed "127500000.000 AM".

    Normalising on magnitude is safe because the ranges do not overlap: no
    real radio frequency is 1000 MHz or more in this context (DCS radios top
    out around 400 MHz), and none is below 1 MHz, so anything at 1e6 or above
    must be Hz and anything from 1e3 up must be kHz.
    """
    try:
        f = float(value)
    except (TypeError, ValueError):
        return 0.0
    if f <= 0:
        return 0.0
    if f >= 1e6:
        return f / 1e6          # Hz
    if f >= 1e3:
        return f / 1e3          # kHz
    return f                    # already MHz


def _merge_warehouse_airfields(airbases: list, warehouses_text: str | None) -> None:
    """Stamp real ownership and supply state onto the theater airbase list.

    Airbases come from static per-theater data, which has no notion of who
    holds a field in THIS mission — every record reads "neutral". The .miz's
    `warehouses` file does: an `airports` table keyed by the same numeric id
    pydcs uses, carrying `coalition` ("BLUE"/"RED"/"NEUTRAL") plus the
    unlimited-fuel/munitions/aircraft flags that decide whether a jet can
    actually turn around there.

    Mutates `airbases` in place. Silently no-ops on a missing or unparseable
    warehouses file — a divert list without ownership is worse than one with
    it, but far better than a 500.
    """
    if not warehouses_text:
        return
    try:
        body = warehouses_text[warehouses_text.index("=") + 1:]
        warehouses = SLPP().decode(body)
    except Exception as e:  # noqa: BLE001 - never let this break a parse
        logger.warning("warehouses parse failed, airfield ownership unavailable: %s", e)
        return
    if not isinstance(warehouses, dict):
        return
    airports = warehouses.get("airports")
    if not isinstance(airports, dict):
        return

    for ab in airbases:
        entry = airports.get(ab.get("id"))
        if not isinstance(entry, dict):
            continue
        side = str(entry.get("coalition", "")).strip().lower()
        if side in ("blue", "red", "neutral"):
            ab["coalition"] = side
        ab["supplies"] = {
            "fuel": bool(entry.get("unlimitedFuel")),
            "munitions": bool(entry.get("unlimitedMunitions")),
            "aircraft": bool(entry.get("unlimitedAircrafts")),
        }


def extract_full_mission_data(
    mission_dict: dict,
    theater: str,
    options_text: str | None = None,
    warehouses_text: str | None = None,
) -> dict:
    """
    Extract complete mission data for the frontend.

    `warehouses_text` is the raw Lua from the .miz's `warehouses` file. When
    supplied, each airbase gets its real `coalition` and a `supplies` block;
    without it every airbase stays "neutral", which is what the mission file
    itself reports.

    `options_text` is the raw Lua text from the .miz's `options` file (if
    available). When supplied, `missionOptionDefaults` carries the
    options/difficulty value of every option the mission does not force,
    for display. `missionOptions` is only ever what the mission forces.

    Returns dict with: overview, groups[], units[], threats[], ewRadars[], airbases[]
    """
    has_projection = theater in THEATERS

    overview = _extract_overview(mission_dict, theater)
    groups = []
    units = []
    threats = []
    ew_radars = []
    airbases = []

    # Load static airbase data for this theater, then overlay this mission's
    # actual airfield ownership + supply state from the .miz warehouses file.
    airbases = _load_theater_airbases(theater)
    _merge_warehouse_airfields(airbases, warehouses_text)

    coalition_data = mission_dict.get("coalition", {})
    for side in COALITIONS:
        side_data = coalition_data.get(side, {})

        countries = side_data.get("country", {})
        if isinstance(countries, dict):
            countries = list(countries.values())

        for country in countries:
            if not isinstance(country, dict):
                continue
            country_name = country.get("name", "Unknown")

            for category in CATEGORIES:
                cat_data = country.get(category, {})
                if not isinstance(cat_data, dict):
                    continue
                group_list = cat_data.get("group", {})
                if isinstance(group_list, dict):
                    group_list = list(group_list.values())

                for group in group_list:
                    if not isinstance(group, dict):
                        continue
                    g = _extract_group(group, side, country_name, category, theater, has_projection)
                    groups.append(g)

                    for unit in g["units"]:
                        units.append(unit)
                        # Check for SAM/AAA threats
                        if unit["type"] in SAM_THREAT_RANGES:
                            threats.append({
                                "name": unit["name"],
                                "type": unit["type"],
                                "x": unit["x"],
                                "y": unit["y"],
                                "lat": unit.get("lat"),
                                "lon": unit.get("lon"),
                                "range": SAM_THREAT_RANGES[unit["type"]],
                                "coalition": side,
                                # Group link so the v0.9.25 visibility
                                # filter (mission-maker-controlled
                                # intel control) can drop threat rings
                                # for hidden groups on the flight-lead
                                # map. Without this a hidden SAM
                                # leaks via its ring even though its
                                # marker is suppressed.
                                "groupId": g["groupId"],
                            })
                        elif unit["type"] in EWR_RANGES:
                            ew_radars.append({
                                "name": unit["name"],
                                "type": unit["type"],
                                "x": unit["x"],
                                "y": unit["y"],
                                "lat": unit.get("lat"),
                                "lon": unit.get("lon"),
                                "range": EWR_RANGES[unit["type"]],
                                "coalition": side,
                                "groupId": g["groupId"],
                                "role": "ew",
                            })

    drawings = _extract_drawings(mission_dict, theater, has_projection)
    trigger_zones = _extract_trigger_zones(mission_dict, theater, has_projection)
    mission_options = _extract_mission_options(mission_dict)
    mission_option_defaults = _extract_mission_option_defaults(mission_options, options_text)

    return {
        "overview": overview,
        "groups": groups,
        "units": units,
        "threats": threats,
        "ewRadars": ew_radars,
        "airbases": airbases,
        "drawings": drawings,
        "triggerZones": trigger_zones,
        "missionOptions": mission_options,
        "missionOptionDefaults": mission_option_defaults,
        # IGRF-12 coefficients for the mission's month and year: the model
        # DCS evaluates for magnetic variation. The client evaluates it per
        # point (utils/magvar.ts). None when the mission has no usable date.
        "magModel": _mag_model_for((mission_dict.get("date") or {}).get("Year"),
                                   (mission_dict.get("date") or {}).get("Month", 1)),
        # The forcedOptions table exactly as stored (types untouched).
        # For the Options panel.
        "forcedOptionsRaw": _raw_forced(mission_dict),
    }


def _parse_dcs_color(color_str: str) -> str:
    """Convert DCS color '0xRRGGBBAA' to CSS 'rgba(R,G,B,A)'."""
    if not color_str or not color_str.startswith("0x"):
        return "rgba(255,255,255,1)"
    try:
        hex_val = color_str[2:]
        r = int(hex_val[0:2], 16)
        g = int(hex_val[2:4], 16)
        b = int(hex_val[4:6], 16)
        a = int(hex_val[6:8], 16) / 255 if len(hex_val) >= 8 else 1
        return f"rgba({r},{g},{b},{a:.2f})"
    except (ValueError, IndexError):
        return "rgba(255,255,255,1)"


def _extract_drawings(d: dict, theater: str, has_projection: bool) -> list:
    """Extract map drawings from mission data."""
    drawings_data = d.get("drawings", {})
    layers = drawings_data.get("layers", {})
    if isinstance(layers, dict):
        layers = list(layers.values())

    result = []
    for layer in layers:
        if not isinstance(layer, dict):
            continue
        layer_name = layer.get("name", "")
        objects = layer.get("objects", {})
        if isinstance(objects, dict):
            objects = list(objects.values())

        for obj in objects:
            if not isinstance(obj, dict):
                continue
            if not obj.get("visible", True):
                continue

            ptype = obj.get("primitiveType", "")
            base_x = _num(obj.get("mapX"))
            base_y = _num(obj.get("mapY"))

            drawing = {
                "type": ptype,
                "name": obj.get("name", ""),
                "layer": layer_name,
                "color": _parse_dcs_color(obj.get("colorString", "")),
                "fillColor": _parse_dcs_color(obj.get("fillColorString", "")) if obj.get("fillColorString") else None,
                "thickness": _num(obj.get("thickness", 2)),
            }

            if ptype == "TextBox":
                drawing["text"] = obj.get("text", "") or obj.get("name", "")
                drawing["fontSize"] = _num(obj.get("fontSize", 12))
                if has_projection:
                    lat, lon = dcs_to_latlon(base_x, base_y, theater)
                    drawing["lat"] = lat
                    drawing["lon"] = lon

            elif ptype == "Line":
                raw_pts = obj.get("points", {})
                if isinstance(raw_pts, dict):
                    raw_pts = [raw_pts[k] for k in sorted(raw_pts.keys(), key=lambda k: int(k) if str(k).isdigit() else 0)]
                coords = []
                for pt in raw_pts:
                    if isinstance(pt, dict):
                        px = base_x + _num(pt.get("x"))
                        py = base_y + _num(pt.get("y"))
                        if has_projection:
                            lat, lon = dcs_to_latlon(px, py, theater)
                            coords.append([lon, lat])
                if coords:
                    drawing["coords"] = coords
                    drawing["closed"] = obj.get("closed", False)
                    drawing["style"] = obj.get("style", "solid")

            elif ptype == "Polygon":
                mode = obj.get("polygonMode", "")
                drawing["polygonMode"] = mode

                if mode == "circle":
                    drawing["radius"] = _num(obj.get("radius", 0))
                    if has_projection:
                        lat, lon = dcs_to_latlon(base_x, base_y, theater)
                        drawing["lat"] = lat
                        drawing["lon"] = lon

                else:
                    # rect, oval, free, arrow — all have pre-calculated points
                    raw_pts = obj.get("points", {})
                    if isinstance(raw_pts, dict):
                        raw_pts = [raw_pts[k] for k in sorted(raw_pts.keys(), key=lambda k: int(k) if str(k).isdigit() else 0)]
                    coords = []
                    for pt in raw_pts:
                        if isinstance(pt, dict):
                            px = base_x + _num(pt.get("x"))
                            py = base_y + _num(pt.get("y"))
                            if has_projection:
                                lat, lon = dcs_to_latlon(px, py, theater)
                                coords.append([lon, lat])
                    if coords:
                        drawing["coords"] = coords

            if drawing.get("coords") or drawing.get("lat") is not None or drawing.get("text"):
                result.append(drawing)

    return result


def _extract_overview(d: dict, theater: str) -> dict:
    date = d.get("date", {})
    wx = d.get("weather", {})
    wind = wx.get("wind", {})
    qnh_mmhg = wx.get("qnh", 760)

    # Bullseye lives in `coalition.{blue|red}.bullseye = {x, y}`. Each
    # side gets its own bullseye in DCS; the brief uses blue's. Convert
    # to lat/lon when we have a projection for the theater so downstream
    # consumers (brief builder, kneeboard cards) don't need the raw x/y.
    coalition_data = d.get("coalition", {}) or {}
    bullseye = {}
    for side in ("blue", "red"):
        side_data = coalition_data.get(side) or {}
        be = side_data.get("bullseye") or {}
        be_x = _num(be.get("x"))
        be_y = _num(be.get("y"))
        if be_x or be_y:
            entry = {"x": be_x, "y": be_y}
            if theater in THEATERS:
                try:
                    lat, lon = dcs_to_latlon(be_x, be_y, theater)
                    entry["lat"] = lat
                    entry["lon"] = lon
                except Exception:
                    pass
            bullseye[side] = entry

    return {
        "theater": theater,
        "sortie": d.get("sortie", ""),
        "date": f"{date.get('Year', 2000)}-{date.get('Month', 1):02d}-{date.get('Day', 1):02d}",
        "start_time": d.get("start_time", 0),
        "description": d.get("descriptionText", ""),
        "descriptionBlueTask": d.get("descriptionBlueTask", ""),
        "descriptionRedTask": d.get("descriptionRedTask", ""),
        "bullseye": bullseye,  # {"blue": {x, y, lat, lon}, "red": {...}}
        "weather": {
            "wind": {
                "atGround": {"speed": _num(wind.get("atGround", {}).get("speed")), "dir": _num(wind.get("atGround", {}).get("dir"))},
                "at2000": {"speed": _num(wind.get("at2000", {}).get("speed")), "dir": _num(wind.get("at2000", {}).get("dir"))},
                "at8000": {"speed": _num(wind.get("at8000", {}).get("speed")), "dir": _num(wind.get("at8000", {}).get("dir"))},
            },
            "temperature_c": _num(wx.get("season", {}).get("temperature", 15)),
            "qnh_mmhg": qnh_mmhg,
            "qnh_inhg": round(qnh_mmhg * 0.03937, 2),
            "qnh_hpa": round(qnh_mmhg * 1.33322, 1),
            "clouds_base_m": _num(wx.get("clouds", {}).get("base", 0)),
            "clouds_density": int(_num(wx.get("clouds", {}).get("density", 0))),
            "clouds_thickness": _num(wx.get("clouds", {}).get("thickness", 200)),
            "clouds_precipitation": int(_num(wx.get("clouds", {}).get("iprecptns", 0))),
            "clouds_preset": wx.get("clouds", {}).get("preset", ""),
            "visibility_m": _num(wx.get("visibility", {}).get("distance", 80000)),
            "fog_enabled": wx.get("enable_fog", False) or wx.get("fog2", {}).get("mode", 0) == 2,
            "fog_visibility": _num(wx.get("fog", {}).get("visibility", 0)),
            "fog_thickness": _num(wx.get("fog", {}).get("thickness", 0)),
            "dust_enabled": wx.get("enable_dust", False),
            "dust_density": _num(wx.get("dust_density", 0)),
            "turbulence": _num(wx.get("groundTurbulence", 0)),
            "halo_preset": wx.get("halo", {}).get("preset", "auto"),
        },
    }


# forcedOptions keys the client sees as on/off. `birds` is a NUMBER in DCS
# (0 = off) and is shown as on/off here; the writer puts a number back
# (unit_editor._forced_option_literal).
FORCED_BOOL_KEYS = [
    "padlock", "permitCrash", "immortal", "fuel",
    "miniHUD", "easyRadar", "easyFlight",
    "externalViews", "birds", "userMarks", "wakeTurbulence",
    "accidental_failures", "easyComms", "RBDAI",
    # Added in v0.9.4 — common DCS ME forcedOptions absent from the
    # original list. weapons = "Unlimited Weapons" force toggle.
    # spectatorExternalViews = let MP spectators use external views.
    # helicopterSimplifiedFlightModel = the SFM/PFM toggle on helos.
    "weapons", "spectatorExternalViews", "helicopterSimplifiedFlightModel",
    # The key DCS itself writes for easy comms. `easyComms` above is not
    # a DCS key; it stays listed only because older downloads from this
    # app wrote it into forcedOptions.
    "easyCommunication",
]
# Integer/enum fields. NOTE: optionsView and civTraffic accept BOTH
# numeric and string forms in DCS; the string normalisation below
# converts strings to numbers so a numeric enum select renders them.
FORCED_ENUM_KEYS = [
    "labels", "civTraffic", "geffect", "optionsView",
]
# String enum fields, carried through as-is.
FORCED_STRING_ENUM_KEYS = [
    "iconsTheme",  # "nato" / "russian" / "generic"
]

# DCS uses both "optview_*" strings (newer .miz) and 0-3 ints (older).
# Normalised to ints for the client, which uses numeric enum keys.
OPTIONS_VIEW_STR_TO_INT = {
    "optview_all":         0,
    "optview_myallies":    1,
    "optview_onlymap":     2,
    "optview_myaircraft":  3,
}
# civTraffic similarly: "off" / "low" / "medium" / "high" → 0..3.
CIV_TRAFFIC_STR_TO_INT = {
    "off": 0, "low": 1, "medium": 2, "high": 3,
}
# The way back, for writing a changed value into a mission that stores
# the string form. Only the names that are both in the maps above and in
# DCS's own list of values; a number with no entry here is refused by
# the writer instead of being written as a guess.
FORCED_ENUM_INT_TO_STR = {
    "optionsView": {0: "optview_all", 2: "optview_onlymap", 3: "optview_myaircraft"},
    "civTraffic": {1: "low", 2: "medium", 3: "high"},
}


def normalise_forced_options(forced: dict) -> dict:
    """A forcedOptions table as the client sees it: flat key → value, with
    on/off keys as booleans and the string enums above as numbers.

    The writer (unit_editor._replace_forced_options) compares an incoming
    edit against this same view of the block on disk, so the two must not
    drift apart: a key whose normalised value is unchanged is never
    rewritten, which is what keeps `birds = 0` a number.
    """
    result: dict = {}
    for k in FORCED_BOOL_KEYS:
        v = forced.get(k)
        if v is not None:
            result[k] = bool(v)
    for k in FORCED_ENUM_KEYS:
        v = forced.get(k)
        if v is None:
            continue
        # Normalise string enums to ints when DCS shipped them as strings.
        if isinstance(v, str):
            if k == "optionsView" and v in OPTIONS_VIEW_STR_TO_INT:
                result[k] = OPTIONS_VIEW_STR_TO_INT[v]
                continue
            if k == "civTraffic" and v.lower() in CIV_TRAFFIC_STR_TO_INT:
                result[k] = CIV_TRAFFIC_STR_TO_INT[v.lower()]
                continue
        result[k] = v
    for k in FORCED_STRING_ENUM_KEYS:
        v = forced.get(k)
        if v is not None:
            result[k] = v

    # Also grab any keys we didn't explicitly list (future-proof)
    for k, v in forced.items():
        if k not in result:
            result[k] = v

    return result


def _extract_mission_options(d: dict) -> dict:
    """The options this mission FORCES on every player, and nothing else.

    DCS forcedOptions controls what players can/cannot do:
    - labels, padlock, externalViews, birds, civTraffic, easyFlight, etc.
    These are set in the ME under 'Mission Options'. A key that is present
    is enforced; an absent key is each player's own choice.

    This used to be topped up from the `options` file's difficulty block
    (v0.5.2), so an unforced key showed a value instead of "Not Set". The
    download then wrote the whole set back, which turned the mission
    maker's personal settings into forced options for everyone. Those
    values now travel separately: see _extract_mission_option_defaults.
    """
    forced = d.get("forcedOptions", {})
    if not isinstance(forced, dict):
        forced = {}
    return normalise_forced_options(forced)


def _extract_mission_option_defaults(forced: dict, options_text: str | None) -> dict:
    """options/difficulty values for the keys the mission does NOT force.

    Display only. The `options` file in a .miz is the mission maker's own
    settings at save time: a hint at what an unforced key is likely to be,
    never something to write into forcedOptions.

    `forced` is the result of _extract_mission_options. Keys use the
    forcedOptions spelling, which is the difficulty spelling too.
    """
    if not options_text:
        return {}
    known = set(FORCED_BOOL_KEYS) | set(FORCED_ENUM_KEYS) | set(FORCED_STRING_ENUM_KEYS)
    wanted = {
        k: v for k, v in _parse_options_difficulty(options_text).items()
        if k in known and k not in forced
    }
    return normalise_forced_options(wanted)


# Match `["key"] = value` pairs inside the difficulty block. Captures the
# RHS up to comma or newline so we can classify it.
_DIFFICULTY_KV_RE = re.compile(
    r'\["(?P<key>[^"]+)"\]\s*=\s*(?P<val>[^,\n]+?)\s*(?=[,\n])'
)


def _parse_options_difficulty(options_text: str) -> dict:
    """Extract scalar `["key"] = value` pairs from the options/difficulty block.

    Returns a dict mapping key → bool / int / float / str. Feeds
    missionOptionDefaults (display only).
    """
    diff_match = re.search(r'\["difficulty"\]\s*=\s*\n?\s*\{', options_text)
    if not diff_match:
        return {}

    # Brace-match to find the end of the difficulty block
    brace_start = options_text.index('{', diff_match.start())
    depth = 1
    i = brace_start + 1
    while i < len(options_text) and depth > 0:
        ch = options_text[i]
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
        i += 1
    diff_text = options_text[brace_start:i]

    out: dict = {}
    for m in _DIFFICULTY_KV_RE.finditer(diff_text):
        key = m.group("key")
        raw = m.group("val").strip().rstrip(',').strip()
        if raw == "true":
            out[key] = True
        elif raw == "false":
            out[key] = False
        elif raw.startswith('"') and raw.endswith('"'):
            out[key] = raw[1:-1]
        else:
            try:
                out[key] = int(raw)
            except ValueError:
                try:
                    out[key] = float(raw)
                except ValueError:
                    pass
    return out


def _extract_tacan_from_tasks(waypoints: list) -> dict | None:
    """Recursively search waypoint task dicts for ActivateBeacon TACAN params."""
    def _search(obj):
        if not isinstance(obj, dict):
            return None
        # Direct ActivateBeacon command
        if obj.get("id") == "ActivateBeacon":
            params = obj.get("params", {})
            ch = params.get("channel")
            if ch:
                return {
                    "channel": int(ch),
                    "band": "Y" if params.get("modeChannel") == "Y" or params.get("modeChannel") == 2 else "X",
                    "callsign": str(params.get("callsign", "")),
                }
        # WrappedAction containing an ActivateBeacon
        action = obj.get("action")
        if isinstance(action, dict):
            r = _search(action)
            if r:
                return r
        # ComboTask / list of tasks
        tasks = obj.get("tasks")
        if isinstance(tasks, dict):
            tasks = list(tasks.values())
        if isinstance(tasks, list):
            for t in tasks:
                r = _search(t)
                if r:
                    return r
        # Params may contain nested structures
        params = obj.get("params")
        if isinstance(params, dict):
            r = _search(params)
            if r:
                return r
        return None

    for wp in waypoints:
        task = wp.get("task")
        if task and isinstance(task, dict):
            result = _search(task)
            if result:
                return result
    return None


def _extract_icls_from_tasks(waypoints: list) -> dict | None:
    """Recursively search waypoint task dicts for ActivateICLS params."""
    def _search(obj):
        if not isinstance(obj, dict):
            return None
        if obj.get("id") == "ActivateICLS":
            params = obj.get("params", {})
            ch = params.get("channel")
            if ch:
                return {"channel": int(ch)}
        action = obj.get("action")
        if isinstance(action, dict):
            r = _search(action)
            if r:
                return r
        tasks = obj.get("tasks")
        if isinstance(tasks, dict):
            tasks = list(tasks.values())
        if isinstance(tasks, list):
            for t in tasks:
                r = _search(t)
                if r:
                    return r
        params = obj.get("params")
        if isinstance(params, dict):
            r = _search(params)
            if r:
                return r
        return None

    for wp in waypoints:
        task = wp.get("task")
        if task and isinstance(task, dict):
            result = _search(task)
            if result:
                return result
    return None


def _extract_group(
    group: dict,
    coalition: str,
    country: str,
    category: str,
    theater: str,
    has_projection: bool,
) -> dict:
    group_id = group.get("groupId", 0)
    group_name = group.get("name", "")

    # Extract units
    raw_units = group.get("units", {})
    if isinstance(raw_units, dict):
        raw_units = list(raw_units.values())

    extracted_units = []
    for u in raw_units:
        if not isinstance(u, dict):
            continue
        unit = {
            "unitId": u.get("unitId", 0),
            "name": u.get("name", ""),
            "type": u.get("type", ""),
            "x": _num(u.get("x")),
            "y": _num(u.get("y")),
            "skill": u.get("skill", ""),
            # Unit radio, in MHz. Ships carry theirs here rather than on the
            # group — a carrier's group frequency is 0 while the unit holds
            # the real number — so without this the recovery frequency for a
            # deck-launched flight was simply missing.
            "frequency": normalize_freq_mhz(u.get("frequency")),
            # Facing in degrees true (mission stores radians) — drives the
            # oriented unit silhouettes on target imagery.
            "heading_deg": round(math.degrees(_num(u.get("heading"))) % 360.0, 1),
            "category": category,
            "coalition": coalition,
            "country": country,
            "groupName": group_name,
            "groupId": group_id,
        }
        if has_projection and unit["x"] and unit["y"]:
            lat, lon = dcs_to_latlon(unit["x"], unit["y"], theater)
            unit["lat"] = lat
            unit["lon"] = lon
        # Internal fuel (kg) from the unit payload — drives real fuel ladders /
        # brief T/O-fuel instead of a fixed placeholder.
        _payload = u.get("payload")
        if isinstance(_payload, dict) and _payload.get("fuel") is not None:
            unit["fuel_kg"] = _num(_payload.get("fuel"))
        extracted_units.append(unit)

    # Extract waypoints from route.points
    route = group.get("route", {})
    raw_points = route.get("points", {})
    if isinstance(raw_points, dict):
        # Lua 1-indexed keys → sort numerically
        sorted_keys = sorted(raw_points.keys(), key=lambda k: int(k) if str(k).isdigit() else 0)
        raw_points = [raw_points[k] for k in sorted_keys]

    waypoints = []
    for i, pt in enumerate(raw_points):
        if not isinstance(pt, dict):
            continue
        wp = {
            "waypoint_number": i,  # 0-indexed to match DCS jet steerpoints
            "waypoint_name": pt.get("name", f"WP{i}"),
            "waypoint_type": pt.get("type", ""),
            "waypoint_action": pt.get("action", ""),
            "x": _num(pt.get("x")),
            "y": _num(pt.get("y")),
            "altitude_m": _num(pt.get("alt", 0)),
            "altitude_type": pt.get("alt_type", "BARO"),
            "speed_ms": _num(pt.get("speed", 0)),
            "eta_seconds": _num(pt.get("ETA", 0)),
            "eta_locked": pt.get("ETA_locked", True),
            "speed_locked": pt.get("speed_locked", True),
            "airdrome_id": pt.get("airdromeId"),
            # Carrier-deck link for cold/hot starts on the boat. Land starts use
            # airdromeId; carrier starts use helipadId (+ linkUnit), both = the
            # carrier's unitId. Dropping these turns a deck start into an AIR
            # start when the edited route is re-serialized.
            "helipad_id": pt.get("helipadId"),
            "link_unit": pt.get("linkUnit"),
            "task": pt.get("task"),  # preserve original task data for round-trip
        }
        if has_projection and wp["x"] and wp["y"]:
            lat, lon = dcs_to_latlon(wp["x"], wp["y"], theater)
            wp["lat"] = lat
            wp["lon"] = lon
        waypoints.append(wp)

    _fill_route_legs(waypoints)

    # Extract TACAN beacon data from waypoint tasks (tankers, carriers)
    tacan = _extract_tacan_from_tasks(waypoints)
    icls = _extract_icls_from_tasks(waypoints)

    return {
        "groupId": group_id,
        "groupName": group_name,
        "coalition": coalition,
        "country": country,
        "category": category,
        "task": group.get("task", ""),
        "frequency": normalize_freq_mhz(group.get("frequency")),
        "modulation": group.get("modulation", 0),
        "tacan": tacan,
        "icls": icls,
        "units": extracted_units,
        "waypoints": waypoints,
    }


def _num(val) -> float:
    """Safely convert to float, default 0."""
    if val is None:
        return 0.0
    try:
        return float(val)
    except (ValueError, TypeError):
        return 0.0


def _find_unit_position(d: dict, unit_id: int) -> Optional[tuple]:
    """Find a unit's (x, y) position by unitId across all coalitions."""
    coalition_data = d.get("coalition", {})
    for side in ("blue", "red", "neutrals"):
        side_data = coalition_data.get(side, {})
        countries = side_data.get("country", {})
        if isinstance(countries, dict):
            countries = list(countries.values())
        for country in countries:
            if not isinstance(country, dict):
                continue
            for cat in ("plane", "helicopter", "vehicle", "ship", "static"):
                cat_data = country.get(cat, {})
                if not isinstance(cat_data, dict):
                    continue
                groups = cat_data.get("group", {})
                if isinstance(groups, dict):
                    groups = list(groups.values())
                for group in groups:
                    if not isinstance(group, dict):
                        continue
                    units = group.get("units", {})
                    if isinstance(units, dict):
                        units = list(units.values())
                    for u in units:
                        if not isinstance(u, dict):
                            continue
                        if u.get("unitId") == unit_id:
                            return (_num(u.get("x")), _num(u.get("y")))
    return None


def _extract_trigger_zones(d: dict, theater: str, has_projection: bool) -> list:
    """Extract trigger zones from the mission dict."""
    triggers = d.get("triggers", {})
    zones_data = triggers.get("zones", {})

    if isinstance(zones_data, list):
        zones_list = zones_data
    elif isinstance(zones_data, dict):
        zones_list = list(zones_data.values())
    else:
        return []

    zones = []
    for z in zones_list:
        if not isinstance(z, dict):
            continue

        x = _num(z.get("x"))
        y = _num(z.get("y"))
        radius = _num(z.get("radius", 0))
        name = z.get("name", "")
        zone_id = z.get("zoneId", 0)
        hidden = z.get("hidden", False)
        zone_type = z.get("type", 0)  # 0=circle, 2=polygon

        # Parse color
        color_data = z.get("color", {})
        if isinstance(color_data, dict):
            r = int(_num(color_data.get(1, color_data.get("1", 1))) * 255)
            g = int(_num(color_data.get(2, color_data.get("2", 1))) * 255)
            b = int(_num(color_data.get(3, color_data.get("3", 1))) * 255)
            a = _num(color_data.get(4, color_data.get("4", 0.15)))
            color = f"rgba({r},{g},{b},{a})"
        else:
            color = "rgba(255,255,255,0.15)"

        zone: Dict[str, Any] = {
            "zoneId": zone_id,
            "name": name,
            "x": x,
            "y": y,
            "radius": radius,
            "color": color,
            "hidden": hidden,
            "type": zone_type,
        }

        if has_projection and x and y:
            lat, lon = dcs_to_latlon(x, y, theater)
            zone["lat"] = lat
            zone["lon"] = lon

        # Polygon vertices (type 2)
        # When a zone has linkUnit, vertices are OFFSETS from the linked
        # unit's position, not absolute map coordinates.
        vertices = z.get("verticies", z.get("vertices", {}))
        if vertices:
            if isinstance(vertices, dict):
                verts_list = [vertices[k] for k in sorted(vertices.keys(), key=lambda k: int(k) if str(k).isdigit() else 0)]
            else:
                verts_list = vertices

            # Determine the actual center for offset calculation
            link_unit_id = z.get("linkUnit")
            offset_x, offset_y = 0.0, 0.0
            if link_unit_id is not None:
                unit_pos = _find_unit_position(d, link_unit_id)
                if unit_pos:
                    offset_x, offset_y = unit_pos

            coords = []
            for v in verts_list:
                if isinstance(v, dict):
                    vx = _num(v.get("x")) + offset_x
                    vy = _num(v.get("y")) + offset_y
                    if has_projection and vx and vy:
                        vlat, vlon = dcs_to_latlon(vx, vy, theater)
                        coords.append([vlat, vlon])
                    else:
                        coords.append([vx, vy])
            zone["vertices"] = coords

        zones.append(zone)

    return zones
