"""Short wing brief (services/brief_trim.py): what it groups, what it leaves
off, and what it must never lose.

A 25-flight mission printed 28 slides, 19 of them in four sections. The Short
deck regroups those; these tests hold it to "regrouped or left out on
purpose", never "quietly gone": every site keeps its position, every flight
its number, ROE stays whatever the budget, and a Full deck only has its threat
sites grouped.
"""
import base64
import copy
import io
import json
import pathlib
import re

import pytest
from pptx import Presentation

from services import brief_builder as bb
from services import brief_flow
from services import brief_themes
from services import brief_trim as bt
from services.brief_renderer import render_wing_brief, _slide_section_header

THEMES = [t["id"] for t in brief_themes.THEMES]


def _para(n, word="word"):
    return " ".join([word] * n)


def _sec(head, n, word="word"):
    return f"{head}\n{_para(n, word)}"


# --------------------------------------------------------------- situation

class TestSituationParts:
    def test_one_entry_per_heading_in_order_with_its_words(self):
        text = "\n\n".join([_sec("SITUATION", 5), _sec("ROE", 3)])
        assert bt.situation_parts(text) == [
            {"key": "SITUATION", "words": 5}, {"key": "ROE", "words": 3}]

    def test_a_heading_used_twice_is_one_entry(self):
        text = "\n\n".join([_sec("SITUATION", 5), _sec("ROE", 3), _sec("SITUATION", 4)])
        assert bt.situation_parts(text) == [
            {"key": "SITUATION", "words": 9}, {"key": "ROE", "words": 3}]

    def test_text_before_the_first_heading_has_no_entry_and_always_prints(self):
        text = "Opening words.\n\n" + _sec("ROE", 3)
        assert [p["key"] for p in bt.situation_parts(text)] == ["ROE"]
        assert bt.filter_situation(text, ["ROE"]) == "Opening words."


# The Brief tab lists the headings itself, from the text as edited. The same
# cases run against its copy of the rules in briefLength.test.ts.
_SHARED = json.loads((pathlib.Path(__file__).resolve().parents[2] / "frontend" / "src" / "utils"
                      / "__fixtures__" / "briefHeadings.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", _SHARED, ids=[c["name"] for c in _SHARED])
def test_the_tab_and_the_renderer_agree_on_the_headings(case):
    assert bt.situation_parts(case["text"]) == case["parts"]
    loose = [s for s in brief_flow.text_sections(case["text"]) if s["head"] is None]
    assert sum(len(ln.split()) for s in loose for ln in s["lines"]) == case["loose"]
    assert bt.has_own_roe(case["text"]) == case.get("ownRoe", False)


class TestDefaultOff:
    def test_a_text_inside_the_budget_is_left_alone(self):
        text = "\n\n".join([_sec("SITUATION", 300), _sec("SUPPORT", 100), _sec("ENEMY FORCES", 100)])
        assert bt.default_situation_off(text) == []

    def test_roe_stays_wherever_it_is_printed(self):
        """Three missions print ROE after their tasking. A rule that kept the
        opening sections up to a budget lost it."""
        text = "\n\n".join([
            _sec("SITUATION", 200), _sec("MISSION", 50), _sec("STORY FLIGHTS - WAVE 1", 300),
            _sec("BOARD TASKING", 400), _sec("ROE", 60), _sec("SUPPORT", 100)])
        off = bt.default_situation_off(text)
        assert "ROE" not in off
        assert "BOARD TASKING" in off and "SUPPORT" in off

    def test_what_must_be_said_stays_even_past_the_budget(self):
        text = "\n\n".join([_sec("SITUATION", 900), _sec("TASKS", 900), _sec("ROE", 50),
                            _sec("THE ROUTE", 20)])
        assert bt.default_situation_off(text) == ["THE ROUTE"]

    def test_the_rest_fills_the_budget_in_order(self):
        text = "\n\n".join([_sec("SITUATION", 400), _sec("THE TARGET", 200), _sec("THE ROUTE", 300),
                            _sec("THE BOATS", 100)])
        assert bt.default_situation_off(text) == ["THE ROUTE"]

    def test_reference_headings_go_first(self):
        text = "\n\n".join([
            _sec("SITUATION", 800), _sec("WHO IS WHO", 5), _sec("THE NEIGHBOURS (who flies what)", 5),
            _sec("GUEST ANNEX", 5), _sec("ENEMY FORCES", 5), _sec("FRIENDLY FORCES", 5)])
        assert bt.default_situation_off(text) == [
            "WHO IS WHO", "THE NEIGHBOURS (who flies what)", "GUEST ANNEX",
            "ENEMY FORCES", "FRIENDLY FORCES"]

    def test_words_are_matched_whole(self):
        """AREA OF OPERATIONS is not an OPERATION line; BOARD TASKING is not
        TASKS. What follows " - " or "(" does not count either."""
        assert bt._heading_kind("AREA OF OPERATIONS") == "other"
        assert bt._heading_kind("BOARD TASKING - EVERY OTHER FLIGHT") == "other"
        assert bt._heading_kind("OPERATION SAND - M3: LAST") == "core"
        assert bt._heading_kind("THEATRE ROE") == "core"


class TestFilter:
    def test_only_the_ticked_off_parts_go(self):
        text = "\n\n".join([_sec("SITUATION", 2, "a"), _sec("ROUTES", 2, "b"), _sec("ROE", 2, "c")])
        assert bt.filter_situation(text, ["ROUTES"]) == "SITUATION\na a\n\nROE\nc c"

    def test_nothing_off_returns_the_text_as_it_is(self):
        text = "SITUATION\n  two   spaces kept\n\n\n\nROE\nx"
        assert bt.filter_situation(text, []) == text

    def test_a_heading_that_is_no_longer_there_is_ignored(self):
        assert bt.filter_situation("SITUATION\nx", ["GONE"]) == "SITUATION\nx"


# ----------------------------------------------------------------- threats

def _threat(type_, rng_km, lat, name=None):
    return {"type": type_, "name": name or f"SAM-{lat}", "range": rng_km * 1000,
            "coalition": "red", "lat": lat, "lon": 36.0}


BULL = {"blue": {"lat": 35.0, "lon": 36.0}}


class TestThreatRows:
    def test_dcs_radar_names_get_a_system_and_a_tier(self):
        """SA-2, SA-3, SA-5 and SA-6 sites print as OTHER when the unit's own
        name says nothing: DCS calls their radars SNR_75V, snr s-125 tr,
        RPC_5N62V and Kub 1S91 str."""
        for type_, system, tier in (("SNR_75V", "SA-2", "TACTICAL"), ("snr s-125 tr", "SA-3", "TACTICAL"),
                                    ("RPC_5N62V", "SA-5", "STRATEGIC"), ("Kub 1S91 str", "SA-6", "TACTICAL")):
            row = bb._build_threats([_threat(type_, 40, 35.5, name="SITE-1-1")], BULL)[0]
            assert (row["system"], row["system_tier"], row["tier"]) == (system, tier, tier), type_

    def test_a_site_is_named_by_its_longest_reaching_system(self):
        row = bb._build_threats([
            _threat("ZSU-23-4 Shilka", 2.5, 35.5), _threat("Kub 1S91 str", 24, 35.501),
            _threat("SNR_75V", 44, 35.502)], BULL)[0]
        assert row["system"] == "SA-2"
        assert set(row["also"]) == {"SA-6", "AAA"}
        assert row["guns"] == ["ZSU-23-4"]

    def test_the_enemy_paragraph_names_the_system_that_reaches_that_far(self):
        """An SA-3 beside an SA-5 was said to cover 125 NM."""
        rows = bb._build_threats([_threat("snr s-125 tr", 18, 35.5), _threat("RPC_5N62V", 232, 35.501)], BULL)
        text = bb._narrate_enemy(rows, [])
        assert "SA-5 reaches 125 NM" in text
        assert "SA-3 covers" not in text


class TestGroupThreats:
    def _rows(self):
        threats = [_threat("SNR_75V", 44, 33.0 + i) for i in range(4)]
        threats += [_threat("RPC_5N62V", 232, 40.0), _threat("ZU-23 Emplacement", 2.5, 41.0)]
        return bb._build_threats(threats, BULL)

    def test_one_entry_per_system_and_no_position_is_lost(self):
        rows = self._rows()
        groups = bt.group_threats(rows)
        assert [g["system"] for g in groups] == ["SA-5 Gammon", "SA-2 Guideline", "AAA"]
        assert sorted(p for g in groups for p in g["sites"]) == sorted(r["location"] for r in rows)

    def test_rows_typed_in_by_hand_keep_their_own_entry(self):
        groups = bt.group_threats([
            {"name": "Mystery radar", "type": "", "coalition": "red", "range_km": 12, "location": "BE 010/20"},
            {"name": "SA-99", "type": "", "coalition": "red", "range_km": 0, "location": ""}])
        assert [g["system"] for g in groups] == ["Mystery radar", "SA-99"]
        assert groups[1]["sites"] == ["—"]

    def test_none_and_empty(self):
        assert bt.group_threats(None) == [] and bt.group_threats([]) == []


# ----------------------------------------------------------------- flights

def _flight(cs, **over):
    row = {"callsign": cs, "aircraft": "F-14B", "count": 4, "role": "CAP",
           "frequency": "124.000", "tacan": "", "home_plate": "Washington"}
    row.update(over)
    return row


class TestGroupFlights:
    def test_flights_that_differ_only_by_number_share_a_row(self):
        rows = bt.group_flights([_flight("Victory-2"), _flight("Victory-3")])
        assert [(r["callsign"], r["count"]) for r in rows] == [("Victory-2 / 3", "2×4")]

    @pytest.mark.parametrize("field,value", [
        ("aircraft", "F/A-18C"), ("count", 2), ("role", "Strike"), ("frequency", "125.000"),
        ("tacan", "12Y"), ("home_plate", "Incirlik")])
    def test_any_other_difference_keeps_a_row_of_its_own(self, field, value):
        rows = bt.group_flights([_flight("Victory-2"), _flight("Victory-3", **{field: value})])
        assert [r["callsign"] for r in rows] == ["Victory-2", "Victory-3"]

    def test_the_numbers_read_in_order(self):
        rows = bt.group_flights([_flight(f"Camelot-{n}") for n in (3, 10, 1, 2)])
        assert [r["callsign"] for r in rows] == ["Camelot-1 / 2 / 3 / 10"]

    def test_names_without_a_number_are_left_alone(self):
        rows = bt.group_flights([_flight("Pedro"), _flight("Pedro"), _flight("")])
        assert [r["callsign"] for r in rows] == ["Pedro", "Pedro", ""]

    def test_the_brief_itself_is_not_changed(self):
        rows = [_flight("Victory-2"), _flight("Victory-3")]
        before = copy.deepcopy(rows)
        bt.group_flights(rows)
        assert rows == before


# -------------------------------------------------------------------- trim

def _brief(**over):
    brief = {
        "mission_name": "TEST OP", "theater": "Syria", "date": "2006-05-10", "time_zulu": "0600Z",
        "coalition": "blue", "logo_base64": "", "cover_image_base64": "",
        "theatre_overview": "Eastern Mediterranean.",
        "scenario": "\n\n".join([_sec("SITUATION", 500, "alpha"), _sec("ROUTES", 500, "bravo"),
                                 _sec("ROE", 40, "charlie")]),
        "commanders_intent": "", "mission_flow": "Launch.\nPush.", "mission_flow_auto": "Launch.\nPush.",
        "notes": "",
        "timeline": [{"phase": "Takeoff", "time_zulu": "0600Z", "note": "", "estimated": False},
                     {"phase": "TOT", "time_zulu": "0630Z", "note": "", "estimated": True}],
        "threats": [{"tier": "TACTICAL", "composition": "1× SNR_75V", "name": f"s{i}", "type": "SNR_75V",
                     "coalition": "red", "range_km": 44.4, "range_nm": 24.0, "location": f"BE {i:03d}/{i + 10}",
                     "system": "SA-2", "system_tier": "TACTICAL", "also": [], "guns": []} for i in range(20)],
        "air_threats": [
            {"composition": "8× MiG-21", "airframe_class": "Fighter", "weapons": "R-60", "notes": "n",
             "coalition": "red", "silhouette": "", "unarmed": False},
            {"composition": "2× Il-76", "airframe_class": "Transport", "weapons": "— (none)", "notes": "n",
             "coalition": "red", "silhouette": "", "unarmed": True}],
        "flights": [_flight(f"Victory-{i}") for i in (1, 2, 3)],
        "comms": [{"label": "STRIKE", "value": "288.000"}, {"label": "GCI", "value": "—"}],
    }
    brief.update(over)
    return brief


CMS = [{"kind": "BULLSEYE", "name": "ROCK", "ll": "N35° 00.000'  E036° 24.000'", "mgrs": "", "elevation": "—"},
       {"kind": "TANKER TRACK", "name": "Arco-1", "ll": "N35", "mgrs": "", "elevation": "17,000 FT MSL"}]
AAR = [{"flight": f, "tanker": t, "freq": q, "tacan": c} for f, t, q, c in (
    ("Hawg-1", "Shell", "", ""), ("Victory-3", "Arco-1", "255.5 MHz", "61Y"),
    ("Victory-1", "Arco-1", "255.5 MHz", "61Y"), ("Reaper", "Arco-1", "255.5 MHz", "61Y"))]


class TestTrim:
    def test_a_full_brief_only_gets_its_threat_sites_grouped(self):
        for brief in (_brief(), _brief(length="full"), _brief(length=None)):
            out = bt.apply(brief)
            assert {k: v for k, v in out.items() if k != "threat_groups"} == brief
            assert [len(g["sites"]) for g in out["threat_groups"]] == [20]

    def test_short_leaves_the_brief_it_was_given_alone(self):
        brief = _brief(length="short")
        before = copy.deepcopy(brief)
        bt.apply(brief)
        assert brief == before

    def test_what_short_takes_off(self):
        out = bt.apply(_brief(length="short"))
        assert "bravo" not in out["scenario"] and "charlie" in out["scenario"]
        assert len(out["threat_groups"]) == 1
        assert [a["composition"] for a in out["air_threats"]] == ["8× MiG-21"]
        assert out["air_unarmed"] == ["2× Il-76"]
        assert out["flight_count"] == 3 and len(out["flights"]) == 1
        assert [r["phase"] for r in out["timeline"]] == ["Takeoff"]
        assert out["mission_flow"] == ""
        assert [c["label"] for c in out["comms"]] == ["STRIKE"]

    def test_the_planners_ticks_win_over_the_default(self):
        assert "bravo" in bt.apply(_brief(length="short", situation_off=[]))["scenario"]
        out = bt.apply(_brief(length="short", situation_off=["ROE"]))["scenario"]
        assert "bravo" in out and "charlie" not in out

    def test_a_mission_flow_the_planner_wrote_stays(self):
        out = bt.apply(_brief(length="short", mission_flow="My own plan."))
        assert out["mission_flow"] == "My own plan."

    def test_only_unarmed_air_is_still_shown(self):
        air = [_brief()["air_threats"][1]]
        out = bt.apply(_brief(length="short", air_threats=air))
        assert out["air_threats"] == air and "air_unarmed" not in out

    def test_an_aircraft_nothing_is_known_about_is_named_not_carded(self):
        unknown = {"composition": "4× Tu-142", "airframe_class": "Unknown type", "weapons": "verify in mission",
                   "notes": "n", "coalition": "red", "silhouette": "", "unarmed": False}
        out = bt.apply(_brief(length="short", air_threats=_brief()["air_threats"] + [unknown]))
        assert [a["composition"] for a in out["air_threats"]] == ["8× MiG-21"]
        assert out["air_also"] == ["4× Tu-142"] and out["air_unarmed"] == ["2× Il-76"]
        # The only aircraft up is still shown.
        assert bt.apply(_brief(length="short", air_threats=[unknown]))["air_threats"] == [unknown]

    def test_tanker_tracks_leave_control_measures_for_the_aar_plan(self):
        roz = {"kind": "ROZ", "name": "KB 1", "ll": "N35", "mgrs": "", "elevation": "—"}
        out = bt.apply(_brief(length="short", control_measures=CMS, tanker_assignments=AAR))
        assert out["control_measures"] == [] and out["bullseye_ll"] == "N35° 00.000'  E036° 24.000'"
        assert out["tanker_groups"] == [
            {"tanker": "Arco-1", "freq": "255.5 MHz", "tacan": "61Y", "altitude": "17,000 FT MSL",
             "flights": "Victory-1 / 3, Reaper"},
            {"tanker": "Shell", "freq": "", "tacan": "", "altitude": "—", "flights": "Hawg-1"}]
        # Anything else on the slide keeps the slide, and bullseye on it.
        out = bt.apply(_brief(length="short", control_measures=CMS + [roz], tanker_assignments=AAR))
        assert [c["kind"] for c in out["control_measures"]] == ["BULLSEYE", "ROZ"]
        assert "bullseye_ll" not in out
        # No AAR plan to carry them: the tracks stay.
        assert bt.apply(_brief(length="short", control_measures=CMS))["control_measures"] == CMS

    def test_bullseye_keeps_its_slide_when_there_is_no_threat_slide_to_move_to(self):
        out = bt.apply(_brief(length="short", control_measures=CMS[:1], threats=[]))
        assert out["control_measures"] == CMS[:1]

    def test_the_package_timeline_gives_way_to_a_timeline(self):
        rows = [{"callsign": "Victory-1"}]
        assert bt.apply(_brief(length="short", package_timeline=rows))["package_timeline"] == []
        out = bt.apply(_brief(length="short", package_timeline=rows, timeline=[]))
        assert out["package_timeline"] == rows

    def test_an_old_brief_without_the_new_fields_still_trims(self):
        brief = _brief(length="short")
        for key in ("mission_flow_auto",):
            brief.pop(key)
        for t in brief["threats"]:
            for key in ("system", "system_tier", "also", "guns"):
                t.pop(key)
        for r in brief["timeline"]:
            r.pop("estimated")
        out = bt.apply(brief)
        assert out["mission_flow"] == "Launch.\nPush."
        assert len(out["timeline"]) == 2
        assert sum(len(g["sites"]) for g in out["threat_groups"]) == 20


# -------------------------------------------------------------------- deck

def _deck(brief):
    return Presentation(io.BytesIO(render_wing_brief(brief)))


def _heads(prs):
    """Section headers without the (n/m), or the "> " / "SECTION · " two themes
    put in front."""
    return [re.sub(r"^(?:>\s*|SECTION · )", "",
                   re.sub(r"\s*\(\d+/\d+\)\s*$", "", _slide_section_header(s))) for s in prs.slides]


def _text(slide):
    out = []
    for sh in slide.shapes:
        if sh.has_text_frame:
            out.append(sh.text_frame.text)
        if getattr(sh, "has_table", False) and sh.has_table:
            out += [c.text for row in sh.table.rows for c in row.cells]
    return "\n".join(out)


@pytest.mark.parametrize("theme", THEMES)
class TestShortDeck:
    def _full_and_short(self, theme, **over):
        return (_deck(_brief(theme=theme, **over)), _deck(_brief(theme=theme, length="short", **over)))

    def test_it_is_shorter_and_has_no_mission_flow(self, theme):
        full, short = self._full_and_short(theme)
        assert len(short.slides) < len(full.slides)
        assert "MISSION FLOW" in _heads(full) and "MISSION FLOW" not in _heads(short)

    def test_every_site_position_is_on_the_one_threat_slide(self, theme):
        _, short = self._full_and_short(theme)
        slides = [s for s, h in zip(short.slides, _heads(short)) if h.endswith("SURFACE THREATS")]
        assert len(slides) == 1
        text = _text(slides[0])
        assert "SA-2 Guideline" in text and "20 sites" in text
        for i in range(20):
            assert f"{i:03d}/{i + 10}" in text

    def test_a_full_deck_has_the_one_threat_slide_too(self, theme):
        full, _ = self._full_and_short(theme)
        assert sum(h.endswith("SURFACE THREATS") for h in _heads(full)) == 1

    def test_tankers_bullseye_and_the_air_picture_print(self, theme):
        air = [{"composition": f"{20 - i}× MiG-{i}", "airframe_class": "Fighter", "weapons": f"AA-{i}", "notes": "n",
                "coalition": "red", "silhouette": "", "unarmed": False} for i in range(12)]
        _, short = self._full_and_short(theme, control_measures=CMS, tanker_assignments=AAR, air_threats=air)
        heads = _heads(short)
        assert not any(h.endswith("CONTROL MEASURES") for h in heads)
        page = {h: _text(s) for s, h in zip(short.slides, heads)}
        assert "Bullseye N35° 00.000'" in next(t for h, t in page.items() if h.endswith("SURFACE THREATS"))
        aar = next(t for h, t in page.items() if h.endswith("AAR PLAN"))
        assert "Victory-1 / 3, Reaper" in aar and "17,000 FT MSL" in aar
        assert sum(h.endswith("AIR THREATS") for h in heads) == 1
        text = next(t for h, t in page.items() if h.endswith("AIR THREATS"))
        assert all(a["composition"] in text for a in air) and "Also up: " in text

    def test_the_cover_still_counts_every_flight(self, theme):
        full, short = self._full_and_short(theme)
        counts = [re.findall(r"\b(\d+) FLIGHTS?\b", _text(prs.slides[0]).upper()) for prs in (full, short)]
        assert counts[0] == counts[1]
        assert set(counts[1]) <= {"3"}        # Classic prints no count

    def test_nothing_runs_off_a_slide(self, theme):
        groups = [{"tier": "TACTICAL", "composition": "x", "name": "n", "type": "t", "coalition": "red",
                   "range_km": 10 + k, "range_nm": 5 + k, "location": f"BE {k:03d}/{i:02d}",
                   "system": f"SYS-{k}", "system_tier": "TACTICAL", "also": ["SA-3"], "guns": []}
                  for k in range(14) for i in range(15)]
        flights = [_flight(f"Flight{chr(65 + i)}-1", home_plate=f"Base {i}") for i in range(26)]
        prs = _deck(_brief(theme=theme, length="short", threats=groups, flights=flights))
        bottom = prs.slide_height
        seen = ""
        for slide, head in zip(prs.slides, _heads(prs)):
            if not head.endswith(("SURFACE THREATS", "FRIENDLY FORCES")):
                continue
            seen += _text(slide)
            for sh in slide.shapes:
                if getattr(sh, "has_table", False) and sh.has_table:
                    assert sh.top + sum(r.height for r in sh.table.rows) <= bottom
                elif sh.has_text_frame and sh.text_frame.text.strip():
                    assert sh.top < bottom
        assert all(f"SYS-{k}" in seen for k in range(14))
        assert all(f"Flight{chr(65 + i)}-1" in seen for i in range(26))


class TestRowsKeepTheHeightTheyWereCountedAt:
    def test_an_empty_cell_does_not_make_its_row_taller(self):
        """15 flights with no TACAN were counted as fitting and ran off the
        slide in PowerPoint: an empty cell with no size of its own is 18 pt."""
        flights = [_flight(f"Flight{chr(65 + i)}-1") for i in range(15)]
        prs = _deck(_brief(length="short", flights=flights))
        slides = [s for s, h in zip(prs.slides, _heads(prs)) if h == "FRIENDLY FORCES"]
        assert len(slides) == 1
        table = next(sh.table for sh in slides[0].shapes if getattr(sh, "has_table", False) and sh.has_table)
        empty = [p for row in table.rows for c in row.cells for p in c.text_frame.paragraphs if not p.runs]
        assert len(empty) == 15
        for p in empty:
            end = p._p.find("{http://schemas.openxmlformats.org/drawingml/2006/main}endParaRPr")
            assert end is not None and end.get("sz") == "1200"


@pytest.mark.parametrize("margin", [0.0, 1.2, 2.5])
def test_short_slides_fit_under_a_squadron_templates_header(margin):
    """A template moves everything down by its top margin; the threat entries
    and the flight rows have to be counted for the room that leaves."""
    base = io.BytesIO()
    prs = Presentation()
    prs.slide_width, prs.slide_height = 12192000, 6858000
    prs.slides.add_slide(prs.slide_layouts[6])
    prs.save(base)
    threats = [{"tier": "TACTICAL", "composition": "x", "name": "n", "type": "t", "coalition": "red",
                "range_km": 10, "range_nm": 5, "location": f"BE {k:03d}/{i:02d}", "system": f"SYS-{k}",
                "system_tier": "TACTICAL", "also": ["SA-3"], "guns": []} for k in range(9) for i in range(12)]
    flights = [_flight(f"Flight{chr(65 + i)}-1") for i in range(18)]
    deck = Presentation(io.BytesIO(render_wing_brief(
        _brief(length="short", threats=threats, flights=flights),
        base_template_b64=base64.b64encode(base.getvalue()).decode(), top_margin_in=margin)))
    seen = ""
    for slide, head in zip(deck.slides, _heads(deck)):
        if not head.endswith(("SURFACE THREATS", "FRIENDLY FORCES")):
            continue
        seen += _text(slide)
        for sh in slide.shapes:
            if getattr(sh, "has_table", False) and sh.has_table:
                assert sh.top + sum(r.height for r in sh.table.rows) <= deck.slide_height
            elif sh.has_text_frame and sh.text_frame.text.strip():
                assert sh.top + 180000 < deck.slide_height, sh.text_frame.text[:40]
    assert all(f"SYS-{k}" in seen for k in range(9))
    assert all(f"Flight{chr(65 + i)}-1" in seen for i in range(18))


class TestStandardRoePage:
    """It said WEAPONS TIGHT and no CAS without a JTAC beside a mission text
    that clears its targets hot."""

    @pytest.mark.parametrize("length", ["short", "full"])
    def test_left_off_beside_the_missions_own_roe(self, length):
        assert bt.apply(_brief(length=length, roe=bb._default_roe()))["roe"] is None
        heads = [_slide_section_header(s) for s in _deck(_brief(length=length, roe=bb._default_roe())).slides]
        assert "RULES OF ENGAGEMENT" not in heads and "TIMELINE" in heads

    @pytest.mark.parametrize("over", [
        {"scenario": _sec("SITUATION", 20)},                   # the mission says nothing on ROE
        {"scenario": "ROE\n\nSITUATION\nA jet is down."},        # a heading with nothing under it
        {"length": "short", "situation_off": ["ROE"]},         # its ROE is not on the slides
        {"roe": {**bb._default_roe(), "stock": False}},           # the planner wrote on it
        {"roe": {k: v for k, v in bb._default_roe().items() if k != "stock"}},
    ])
    def test_printed_otherwise(self, over):
        out = bt.apply(_brief(**{"roe": bb._default_roe(), **over}))
        assert out["roe"]["weapons_status"] == "WEAPONS TIGHT"


class TestFullDeckIsUnchanged:
    def test_length_full_is_the_deck_without_the_field(self):
        a = [_text(s) for s in _deck(_brief()).slides]
        b = [_text(s) for s in _deck(_brief(length="full")).slides]
        assert a == b
