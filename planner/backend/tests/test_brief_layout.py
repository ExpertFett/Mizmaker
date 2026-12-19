"""Wing brief: the slide layout (switch a section off, move one) knows every
slide the deck holds.

Before v1.19.179 the layout list did not know the Situation, Weather, Control
Measures, Package Timeline, AAR Plan and Rules of Engagement slides. As soon
as one section was switched off or moved, all of those went to the end of the
deck, after everything else. In four themes (Dossier, Topographic, Terminal,
Swiss) the Situation and Commander's Intent slides open with a lead-in
("SECTION · SITUATION") and were not recognised either.
"""
import io
import os
import re

import pytest
from pptx import Presentation

from services.brief_builder import _default_roe
from services.brief_renderer import (
    render_wing_brief, _SECTION_LABEL_PREFIXES, _layout_sections,
    _section_of_slide, _slide_section_header)
from services.brief_themes import THEMES
from tests.test_brief_overflow import LONG, _aar, _brief

THEME_IDS = [t["id"] for t in THEMES]
# The Brief tab's list before this change: 13 rows, Situation as its two halves.
OLD_IDS = ["theatre", "scenario", "intent", "route_overview", "threat_brief", "threats",
           "air_threats", "flights", "comms", "mission_flow", "timeline", "notes", "popup"]
NEW_IDS = [k for k in _SECTION_LABEL_PREFIXES if k not in ("theatre", "scenario", "weapons")]


def _full(**over) -> dict:
    """A brief with every kind of slide that needs no picture."""
    brief = _brief(
        weather_brief="Clear, light winds.", metar="METAR SYRIA 100600L 10008KT 9999 SKC",
        control_measures=[{"kind": "BULLSEYE", "name": "ROCK", "ll": "N36 00.0 E038 00.0",
                           "mgrs": "37S DA 00000 00000", "elevation": "1,200 ft"}],
        commanders_intent="PURPOSE\nRecover the crew.",
        threat_narrative="The threat picture, in prose.",
        air_threats=[{"composition": "2x MiG-29", "airframe_class": "4th gen", "weapons": "R-27", "notes": ""}],
        package_timeline=[{"callsign": "Victory-1", "role": "CAP", "push_min": 0, "land_min": 90,
                           "tot_min": 30, "push_z": "0600Z", "land_z": "0730Z"}],
        tanker_assignments=_aar(3),
        mission_flow="1. Push\n2. Strike", notes="Weapons tight.",
        roe=_default_roe(),
    )
    brief.update(over)
    return brief


def _deck(brief, **kw):
    return Presentation(io.BytesIO(render_wing_brief(brief, **kw)))


def _order(prs):
    """The deck as section ids, a section's pages counted once; None is the cover."""
    out = []
    for slide in prs.slides:
        sid = _section_of_slide(slide)
        if not out or out[-1] != sid:
            out.append(sid)
    return out


def _sections(ids, off=()):
    return [{"id": i, "enabled": i not in off} for i in ids]


def _moved(ids, what, after):
    ids = [i for i in ids if i != what]
    ids.insert(ids.index(after) + 1, what)
    return ids


BUILT = ["situation", "weather", "control_measures", "intent", "threat_brief", "threats",
         "air_threats", "flights", "package_timeline", "comms", "aar_plan", "mission_flow",
         "timeline", "notes", "roe"]


class TestTheListKnowsEverySlide:
    def test_an_untouched_deck_is_in_the_listed_order(self):
        assert _order(_deck(_full())) == [None] + BUILT
        assert [k for k in _SECTION_LABEL_PREFIXES if k in BUILT] == BUILT

    def test_the_brief_tabs_list_names_the_same_sections_in_the_same_order(self):
        tsx = os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "src",
                           "editor", "tabs", "BriefGenTab.tsx")
        if not os.path.exists(tsx):
            pytest.skip("frontend source not present")
        src = open(tsx, encoding="utf-8").read()
        block = src[src.index("const SLIDE_SECTIONS"):]
        ids = re.findall(r"\{ id: '([a-z_]+)'", block[:block.index("];")])
        assert ids == NEW_IDS
        assert set(BUILT) <= set(ids)


class TestOneSectionOff:
    @pytest.mark.parametrize("ids", [NEW_IDS, OLD_IDS], ids=["new list", "older list"])
    def test_the_rest_stays_where_it_was(self, ids):
        prs = _deck(_full(), sections=_sections(ids, off={"flights"}))
        assert _order(prs) == [None] + [s for s in BUILT if s != "flights"]

    @pytest.mark.parametrize("sid", ["situation", "weather", "control_measures",
                                     "package_timeline", "aar_plan", "roe"])
    def test_each_slide_that_had_no_row_can_be_switched_off(self, sid):
        prs = _deck(_full(), sections=_sections(NEW_IDS, off={sid}))
        assert _order(prs) == [None] + [s for s in BUILT if s != sid]

    def test_a_long_situation_goes_with_all_its_slides(self):
        on = _deck(_full(scenario=LONG))
        off = _deck(_full(scenario=LONG), sections=_sections(NEW_IDS, off={"situation"}))
        pages = sum(1 for s in on.slides if _section_of_slide(s) == "situation")
        assert pages > 2
        assert len(off.slides) == len(on.slides) - pages
        assert "situation" not in _order(off)


class TestMoving:
    def test_a_moved_section_takes_all_its_slides_in_order(self):
        ids = _moved(NEW_IDS, "situation", after="comms")
        prs = _deck(_full(scenario=LONG), sections=_sections(ids))
        order = _order(prs)
        assert order.index("situation") == order.index("comms") + 1
        heads = [_slide_section_header(s) for s in prs.slides if _section_of_slide(s) == "situation"]
        n = len(heads)
        assert heads[1:] == [f"SITUATION ({i}/{n})" for i in range(2, n + 1)]

    def test_rules_of_engagement_can_lead(self):
        ids = ["roe"] + [i for i in NEW_IDS if i != "roe"]
        assert _order(_deck(_full(), sections=_sections(ids)))[:3] == [None, "roe", "situation"]

    def test_a_slide_the_list_does_not_name_follows_the_one_it_was_built_after(self):
        # The older list has no row for the AAR plan: it stays behind Comms.
        ids = ["comms"] + [i for i in OLD_IDS if i != "comms"]
        order = _order(_deck(_full(), sections=_sections(ids)))
        assert order[:3] == [None, "comms", "aar_plan"]
        assert order.index("weather") == order.index("situation") + 1
        assert order[-2:] == ["notes", "roe"]

    def test_when_that_one_is_off_it_follows_the_one_before(self):
        order = _order(_deck(_full(), sections=_sections(OLD_IDS, off={"comms"})))
        assert "comms" not in order
        assert order.index("aar_plan") == order.index("package_timeline") + 1


class TestOlderList:
    def test_theatre_and_scenario_stand_for_the_situation_slide(self):
        rows = _layout_sections(_sections(OLD_IDS))
        assert [r["id"] for r in rows][:3] == ["situation", "theatre", "scenario"]

    def test_one_half_off_keeps_the_slide(self):
        for half in ("theatre", "scenario"):
            order = _order(_deck(_full(), sections=_sections(OLD_IDS, off={half})))
            assert order[:2] == [None, "situation"], half

    def test_both_halves_off_drops_it_and_weather_leads(self):
        order = _order(_deck(_full(), sections=_sections(OLD_IDS, off={"theatre", "scenario"})))
        assert order[:2] == [None, "weather"]
        assert "situation" not in order

    def test_a_list_that_names_situation_is_left_alone(self):
        rows = _sections(NEW_IDS)
        assert _layout_sections(rows) == rows


class TestCover:
    @pytest.mark.parametrize("theme", THEME_IDS)
    @pytest.mark.parametrize("name", ["Weather Front", "Situation Normal", "Comms Out"])
    def test_the_cover_stays_first_whatever_the_mission_is_called(self, theme, name):
        brief = _full(theme=theme, mission_name=name)
        plain = _deck(brief)
        laid = _deck(brief, sections=_sections(NEW_IDS, off={"weather", "situation", "comms"}))
        gone = sum(1 for s in list(plain.slides)[1:]
                   if _section_of_slide(s) in ("weather", "situation", "comms"))
        assert len(laid.slides) == len(plain.slides) - gone
        assert _slide_section_header(laid.slides[0]) == _slide_section_header(plain.slides[0])

    def test_on_a_squadron_template_the_situation_slide_follows_the_layout(self):
        from tests.test_brief_renderer import _make_base_template
        tpl = _make_base_template(1)
        on = _deck(_full(), base_template_b64=tpl)
        off = _deck(_full(), base_template_b64=tpl, sections=_sections(NEW_IDS, off={"situation"}))
        assert _order(on)[:2] == [None, "situation"]
        assert _order(off)[:2] == [None, "weather"]


class TestEveryTheme:
    @pytest.mark.parametrize("theme", THEME_IDS)
    def test_situation_and_intent_are_recognised(self, theme):
        order = _order(_deck(_full(theme=theme)))
        assert order[:2] == [None, "situation"]
        assert "intent" in order

    @pytest.mark.parametrize("theme", THEME_IDS)
    def test_intent_can_be_switched_off_and_situation_moved(self, theme):
        ids = _moved(NEW_IDS, "situation", after="comms")
        order = _order(_deck(_full(theme=theme), sections=_sections(ids, off={"intent"})))
        assert "intent" not in order
        assert order.index("situation") == order.index("comms") + 1


def _note(slide):
    return slide.notes_slide.notes_text_frame.text if slide.has_notes_slide else ""


class TestSpeakerNotes:
    NOTES = {"theatre": "Where we are.", "scenario": "What happened.", "intent": "What we do."}

    @pytest.mark.parametrize("theme", THEME_IDS)
    def test_the_situation_slide_carries_the_theatre_and_scenario_notes(self, theme):
        prs = _deck(_full(theme=theme, speaker_notes=self.NOTES))
        by = {_section_of_slide(s): _note(s) for s in prs.slides}
        assert by["situation"] == "Where we are.\n\nWhat happened."
        assert by["intent"] == "What we do."

    def test_one_note_alone(self):
        prs = _deck(_full(speaker_notes={"scenario": "What happened."}))
        assert _note(prs.slides[1]) == "What happened."

    def test_a_long_situation_has_its_note_on_the_first_slide_only(self):
        prs = _deck(_full(scenario=LONG, speaker_notes=self.NOTES))
        notes = [_note(s) for s in prs.slides if _section_of_slide(s) == "situation"]
        assert notes[0] == "Where we are.\n\nWhat happened."
        assert set(notes[1:]) == {""}


def _template(blank_second=False, cover_note=""):
    """A squadron template: a cover slide, and optionally an empty second one
    (the renderer drops it)."""
    import base64
    from pptx.util import Inches
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    cover = prs.slides.add_slide(prs.slide_layouts[6])
    cover.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1)).text_frame.text = "Title"
    if cover_note:
        cover.notes_slide.notes_text_frame.text = cover_note
    if blank_second:
        prs.slides.add_slide(prs.slide_layouts[6])
    out = io.BytesIO()
    prs.save(out)
    return base64.b64encode(out.getvalue()).decode("ascii")


class TestSquadronTemplate:
    """On a template our own cover is dropped: the template's first slide is
    the cover. The notes pass still took the first slide we added for it, so
    the Situation slide got the cover's note and lost its own."""
    NOTES = {"cover": "Welcome.", "theatre": "Where we are.", "scenario": "What happened.",
             "comms": "Read the card."}

    @pytest.mark.parametrize("blank_second", [False, True], ids=["one slide", "blank second slide"])
    def test_the_cover_note_is_on_the_templates_cover(self, blank_second):
        prs = _deck(_full(speaker_notes=self.NOTES), base_template_b64=_template(blank_second))
        slides = list(prs.slides)
        assert _note(slides[0]) == "Welcome."
        assert _section_of_slide(slides[1]) == "situation"
        assert _note(slides[1]) == "Where we are.\n\nWhat happened."
        by = {_section_of_slide(s): _note(s) for s in slides[1:]}
        assert by["comms"] == "Read the card."

    def test_a_note_the_template_already_has_is_kept(self):
        prs = _deck(_full(speaker_notes=self.NOTES),
                    base_template_b64=_template(cover_note="Squadron standing note."))
        assert _note(prs.slides[0]) == "Squadron standing note.\n\nWelcome."

    def test_without_a_cover_note_the_templates_cover_is_left_alone(self):
        prs = _deck(_full(speaker_notes={"comms": "Read the card."}), base_template_b64=_template())
        assert _note(prs.slides[0]) == ""

    def test_without_a_template_the_note_is_on_our_cover_as_before(self):
        prs = _deck(_full(speaker_notes=self.NOTES))
        assert _note(prs.slides[0]) == "Welcome."
        assert _note(prs.slides[1]) == "Where we are.\n\nWhat happened."

    @pytest.mark.parametrize("blank_second", [False, True], ids=["one slide", "blank second slide"])
    def test_the_first_content_slide_follows_the_layout(self, blank_second):
        tpl = _template(blank_second)
        off = _deck(_full(), base_template_b64=tpl, sections=_sections(NEW_IDS, off={"situation"}))
        assert _order(off)[:2] == [None, "weather"]
        moved = _deck(_full(), base_template_b64=tpl,
                      sections=_sections(_moved(NEW_IDS, "situation", after="comms")))
        order = _order(moved)
        assert order[1] == "weather" and order.index("situation") == order.index("comms") + 1

    def test_with_a_blank_second_slide_the_first_content_slide_gets_its_banner(self):
        prs = _deck(_full(classified=True), base_template_b64=_template(blank_second=True))
        slides = list(prs.slides)
        assert _section_of_slide(slides[1]) == "situation"
        texts = [sh.text_frame.text for sh in slides[1].shapes if sh.has_text_frame]
        assert sum(1 for t in texts if "SECRET" in t.upper()) == 2      # top and bottom
        assert not any("SECRET" in sh.text_frame.text.upper()
                       for sh in slides[0].shapes if sh.has_text_frame)
