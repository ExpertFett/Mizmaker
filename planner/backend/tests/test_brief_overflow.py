"""Wing brief: nothing runs off a slide, and nothing is dropped to make it fit.

Each test builds a brief with more of something than one slide holds and
checks that all of it is in the deck and all of it is on a slide, in every
theme. Before
v1.19.179 the Situation text, the Comms list, the AAR plan, the Timeline, the
Mission Flow, the Notes and the ROE lists each ran off the bottom edge (or,
for ROE, were cut at 6 and 8 lines without a word).
"""
import io
import re

import pytest
from pptx import Presentation
from pptx.util import Pt

from services.brief_renderer import render_wing_brief, _slide_section_header


def _brief(**over) -> dict:
    brief = {
        "mission_name": "TEST OP", "theater": "Syria",
        "date": "2006-05-10", "time_zulu": "0600Z", "coalition": "blue",
        "logo_base64": "", "cover_image_base64": "",
        "theatre_overview": "Eastern Mediterranean.", "scenario": "SITUATION\nShort.",
        "commanders_intent": "", "mission_flow": "", "notes": "",
        "timeline": [{"phase": "PUSH", "time_zulu": "0615Z", "note": "go"}],
        "threats": [], "flights": [],
        "comms": [{"label": "STRIKE", "value": "288.000"}],
    }
    brief.update(over)
    return brief


def _deck(brief, **kw):
    return Presentation(io.BytesIO(render_wing_brief(brief, **kw)))


def _titled(prs, title):
    """Slides whose section header is `title`, with or without a (n/m)."""
    out = []
    for slide in prs.slides:
        head = re.sub(r"\s*\(\d+/\d+\)\s*$", "", _slide_section_header(slide))
        if head == title:
            out.append(slide)
    return out


def _paragraphs(slide):
    return [p.text for sh in slide.shapes if sh.has_text_frame for p in sh.text_frame.paragraphs]


def _all_on_slide(prs, slide):
    for sh in slide.shapes:
        assert sh.top >= 0 and sh.top + sh.height <= prs.slide_height, (
            f"{sh.shape_type} '{getattr(sh, 'text', '')[:40]}' ends at "
            f"{(sh.top + sh.height) / 914400:.2f} in")


def _lines_fit_their_box(slide):
    """Every text box is tall enough for its own lines, unwrapped: the sum of
    its lines' heights is no more than the box. (Wrapping only adds to it;
    the wrap estimate is tested in test_brief_flow.)"""
    for sh in slide.shapes:
        if not sh.has_text_frame or len(sh.text_frame.paragraphs) < 4:
            continue
        need = 0
        for p in sh.text_frame.paragraphs:
            size = max((r.font.size or Pt(12)) for r in p.runs) if p.runs else Pt(12)
            need += size * 1.2 * (p.line_spacing or 1.0)
        assert need <= sh.height * 1.001, f"{need / 914400:.2f} in of lines in a {sh.height / 914400:.2f} in box"


LONG = "\n\n".join(
    f"SECTION {chr(65 + i)}\n" + "\n".join(f"Section {chr(65 + i)} line {j}: some briefing text." for j in range(15))
    for i in range(10))


class TestSituation:
    def test_short_text_is_one_slide_as_before(self):
        prs = _deck(_brief())
        slides = _titled(prs, "SITUATION")
        assert len(slides) == 1
        assert "Continues" not in " ".join(_paragraphs(slides[0]))

    def test_long_text_carries_on_and_none_is_lost(self):
        prs = _deck(_brief(scenario=LONG))
        slides = _titled(prs, "SITUATION")
        assert len(slides) > 2
        shown = [t for s in slides for t in _paragraphs(s)]
        for line in LONG.split("\n"):
            if line.strip():
                assert line in shown, line
        assert "Eastern Mediterranean." in shown

    def test_no_slide_holds_more_lines_than_its_box(self):
        prs = _deck(_brief(scenario=LONG))
        for slide in _titled(prs, "SITUATION"):
            _all_on_slide(prs, slide)
            _lines_fit_their_box(slide)

    def test_first_slide_says_it_continues_and_the_rest_are_numbered(self):
        prs = _deck(_brief(scenario=LONG))
        slides = _titled(prs, "SITUATION")
        n = len(slides)
        first = _paragraphs(slides[0])
        assert any(t.startswith("Continues on the next") for t in first)
        assert any(t.replace("·", "").split() == ["SITUATION", "1", "/", str(n)] for t in first)
        # The first run stays the bare label: the layout and note passes match on it.
        assert _slide_section_header(slides[0]) == "SITUATION"
        assert [_slide_section_header(s) for s in slides[1:]] == [f"SITUATION ({i}/{n})" for i in range(2, n + 1)]

    def test_the_slide_label_is_not_printed_again_as_a_heading(self):
        prs = _deck(_brief(scenario="SITUATION\nSyria. Defensive counter-air.\n\nMISSION\nRecover the crew."))
        texts = _paragraphs(_titled(prs, "SITUATION")[0])
        assert texts.count("SITUATION") == 1          # the eyebrow only
        assert "MISSION" in texts

    def test_long_text_on_a_squadron_template_too(self):
        from tests.test_brief_renderer import _make_base_template
        prs = _deck(_brief(scenario=LONG), base_template_b64=_make_base_template(1))
        slides = _titled(prs, "SITUATION")
        assert len(slides) > 2
        shown = [t for s in slides for t in _paragraphs(s)]
        assert all(line in shown for line in LONG.split("\n") if line.strip())
        for slide in slides:
            _all_on_slide(prs, slide)
            _lines_fit_their_box(slide)

    def test_commanders_intent_carries_on_the_same_way(self):
        prs = _deck(_brief(commanders_intent=LONG))
        slides = _titled(prs, "COMMANDER'S INTENT")
        assert len(slides) > 2
        assert _slide_section_header(slides[0]) == "COMMANDER'S INTENT"


class TestProseSlides:
    def test_mission_flow_notes_and_threat_brief_carry_on(self):
        prs = _deck(_brief(mission_flow=LONG, notes=LONG, threat_narrative=LONG))
        for title in ("MISSION FLOW", "SPECIAL INSTRUCTIONS / NOTES", "THREAT BRIEF"):
            slides = _titled(prs, title)
            assert len(slides) > 1, title
            shown = [t for s in slides for t in _paragraphs(s)]
            assert all(line in shown for line in LONG.split("\n") if line.strip()), title
            for slide in slides:
                _all_on_slide(prs, slide)
                _lines_fit_their_box(slide)

    def test_short_ones_are_one_unnumbered_slide(self):
        prs = _deck(_brief(mission_flow="1. Push\n2. Strike", notes="Weapons tight."))
        assert [_slide_section_header(s) for s in _titled(prs, "MISSION FLOW")] == ["MISSION FLOW"]
        assert len(_titled(prs, "SPECIAL INSTRUCTIONS / NOTES")) == 1


def _comms(n):
    return [{"label": f"NET {i}", "value": f"{250 + i}.000 MHz"} for i in range(1, n + 1)]


class TestComms:
    def test_fifteen_rows_are_all_on_the_one_slide(self):
        # A real mission: 15 rows; rows 13 to 15 were below the bottom edge.
        prs = _deck(_brief(comms=_comms(15)))
        slides = _titled(prs, "COMMS")
        assert len(slides) == 1
        texts = _paragraphs(slides[0])
        assert all(f"NET {i}" in texts for i in range(1, 16))
        _all_on_slide(prs, slides[0])

    def test_two_columns_only_when_one_is_not_enough(self):
        def columns(n):
            slide = _titled(_deck(_brief(comms=_comms(n))), "COMMS")[0]
            return len({sh.left for sh in slide.shapes
                        if sh.has_text_frame and sh.text_frame.text.startswith("NET ")})
        assert columns(11) == 1
        assert columns(12) == 2

    def test_more_than_two_columns_hold_goes_to_a_second_slide(self):
        prs = _deck(_brief(comms=_comms(30)))
        slides = _titled(prs, "COMMS")
        assert [_slide_section_header(s) for s in slides] == ["COMMS (1/2)", "COMMS (2/2)"]
        texts = [t for s in slides for t in _paragraphs(s)]
        assert all(f"NET {i}" in texts for i in range(1, 31))
        for slide in slides:
            _all_on_slide(prs, slide)


def _aar(n):
    return [{"flight": f"Flight-{i}", "tanker": "Texaco-1", "freq": "332.100 MHz", "tacan": "118Y"}
            for i in range(1, n + 1)]


def _tables(slide):
    return [sh.table for sh in slide.shapes if getattr(sh, "has_table", False) and sh.has_table]


def _table_cells(slide):
    return [c.text for t in _tables(slide) for row in t.rows for c in row.cells]


class TestAarPlan:
    def test_twelve_flights_are_one_table(self):
        slide = _titled(_deck(_brief(tanker_assignments=_aar(12))), "AAR PLAN")[0]
        assert len(_tables(slide)) == 1

    def test_eighteen_flights_are_two_tables_on_one_slide(self):
        prs = _deck(_brief(tanker_assignments=_aar(18)))
        slides = _titled(prs, "AAR PLAN")
        assert len(slides) == 1 and len(_tables(slides[0])) == 2
        cells = _table_cells(slides[0])
        assert all(f"Flight-{i}" in cells for i in range(1, 19))
        _all_on_slide(prs, slides[0])

    def test_thirty_flights_go_over_two_slides(self):
        prs = _deck(_brief(tanker_assignments=_aar(30)))
        slides = _titled(prs, "AAR PLAN")
        assert len(slides) == 2
        cells = [c for s in slides for c in _table_cells(s)]
        assert all(f"Flight-{i}" in cells for i in range(1, 31))
        for slide in slides:
            _all_on_slide(prs, slide)


class TestTimeline:
    def test_a_long_timeline_goes_over_several_slides(self):
        rows = [{"phase": f"Phase {i}", "time_zulu": f"{600 + i:04d}Z", "note": "note"} for i in range(40)]
        prs = _deck(_brief(timeline=rows))
        slides = _titled(prs, "TIMELINE")
        assert len(slides) >= 3
        cells = [c for s in slides for c in _table_cells(s)]
        assert all(f"Phase {i}" in cells for i in range(40))
        for slide in slides:
            assert len(_tables(slide)[0].rows) <= 17

    def test_long_notes_take_the_room_of_more_rows(self):
        note = "Victory-2-1 (4), Victory-3-1 (4), Winder-1-1 (4), Winder-2-1 (4), Camelot-3-1 (4) " * 4
        rows = [{"phase": f"Wave {i}", "time_zulu": "0600Z", "note": note} for i in range(12)]
        prs = _deck(_brief(timeline=rows))
        slides = _titled(prs, "TIMELINE")
        assert len(slides) >= 2
        for slide in slides:
            _all_on_slide(prs, slide)
            # Each row is as tall as it was counted, so the table ends where
            # the count says: its rows add up to the height of its frame.
            frame = next(sh for sh in slide.shapes if getattr(sh, "has_table", False) and sh.has_table)
            assert abs(sum(r.height for r in frame.table.rows) - frame.height) < 2000

    def test_twelve_rows_are_one_slide_as_before(self):
        rows = [{"phase": f"Phase {i}", "time_zulu": "0600Z", "note": "note"} for i in range(12)]
        slides = _titled(_deck(_brief(timeline=rows)), "TIMELINE")
        assert [_slide_section_header(s) for s in slides] == ["TIMELINE"]

    def test_an_empty_timeline_is_still_one_slide(self):
        assert len(_titled(_deck(_brief(timeline=[])), "TIMELINE")) == 1


def _roe(criteria, nofire):
    return {
        "weapons_status": "WEAPONS TIGHT", "threat_posture": "YELLOW",
        "hostile_authority": "MISSION COMMANDER",
        "fire_authority": "Weapons may be fired only at contacts declared HOSTILE.",
        "hostile_criteria": [{"code": f"{i:02d}", "category": "HOSTILE ACT",
                              "text": f"Criterion {i}: aircraft fires on, launches against, or damages friendly assets."}
                             for i in range(1, criteria + 1)],
        "nofire": [f"No-fire line {i}." for i in range(1, nofire + 1)],
        "abort": "Abort if fuel state, weather or comms prevent safe continuation.",
    }


class TestRoe:
    def test_the_standard_page_is_one_slide(self):
        from services.brief_builder import _default_roe
        prs = _deck(_brief(roe=_default_roe()))
        slides = _titled(prs, "RULES OF ENGAGEMENT")
        assert [_slide_section_header(s) for s in slides] == ["RULES OF ENGAGEMENT"]
        texts = _paragraphs(slides[0])
        assert "ABORT CRITERIA" in texts and "NO-FIRE / RESTRICTED" in texts
        _all_on_slide(prs, slides[0])

    def test_every_criterion_and_line_is_kept(self):
        # 9 criteria, 12 no-fire lines: the old page stopped at 6 and 8.
        prs = _deck(_brief(roe=_roe(9, 12)))
        slides = _titled(prs, "RULES OF ENGAGEMENT")
        assert len(slides) >= 2
        texts = " | ".join(t for s in slides for t in _paragraphs(s))
        assert all(f"Criterion {i}:" in texts for i in range(1, 10))
        assert all(f"No-fire line {i}." in texts for i in range(1, 13))
        assert texts.count("ABORT CRITERIA") == 1
        for slide in slides:
            _all_on_slide(prs, slide)

    def test_the_status_strip_moves_down_with_a_template_top_margin(self):
        from pptx.util import Inches
        from tests.test_brief_renderer import _make_base_template
        from services.brief_builder import _default_roe
        prs = _deck(_brief(roe=_default_roe()), base_template_b64=_make_base_template(1), top_margin_in=1.2)
        slide = _titled(prs, "RULES OF ENGAGEMENT")[0]
        strip = [sh for sh in slide.shapes if sh.has_text_frame and sh.text_frame.text.startswith("WEAPONS STATUS")]
        assert strip and strip[0].top == Inches(1.5) + Inches(1.2)

    def test_the_status_strip_is_on_the_first_slide_only(self):
        slides = _titled(_deck(_brief(roe=_roe(9, 12))), "RULES OF ENGAGEMENT")
        assert any("WEAPONS STATUS" in t for t in _paragraphs(slides[0]))
        assert not any("WEAPONS STATUS" in t for t in _paragraphs(slides[1]))


class TestSpeakerNotes:
    def test_a_section_over_several_slides_gets_its_note_once_on_the_first(self):
        prs = _deck(_brief(comms=_comms(30), speaker_notes={"comms": "Read the comm card."}))
        slides = _titled(prs, "COMMS")
        notes = [s.notes_slide.notes_text_frame.text if s.has_notes_slide else "" for s in slides]
        assert notes == ["Read the comm card.", ""]


class TestRedSideText:
    def _overview(self):
        return {"date": "2006-05-10", "start_time": 21600, "description": "Our situation.",
                "descriptionBlueTask": "Get the crew.", "descriptionRedTask": "RED-HELO-1 spawns at T+35."}

    def test_red_task_text_is_not_in_the_blue_brief(self):
        from services.brief_builder import _build_scenario
        text = _build_scenario(self._overview(), {}, groups=[], threats=[], theater="Syria")
        assert "RED-HELO-1" not in text
        assert "Our situation." in text and "Get the crew." in text

    def test_red_task_text_alone_makes_no_enemy_section(self):
        from services.brief_builder import _build_scenario
        ov = {**self._overview(), "description": "", "descriptionBlueTask": ""}
        assert "ENEMY FORCES" not in _build_scenario(ov, {}, groups=[], threats=[], theater="")


def _theme_ids():
    from services.brief_themes import THEMES
    return [t["id"] for t in THEMES]


def _of_section(prs, sid):
    from services.brief_renderer import _section_of_slide
    return [s for s in prs.slides if _section_of_slide(s) == sid]


class TestEveryTheme:
    """Eight of the fifteen themes draw the Situation and Commander's Intent
    slides their own way (a panel, a dossier page, two columns, a terminal).
    The first cut of the carry-over only reached the other seven."""

    @pytest.mark.parametrize("theme", _theme_ids())
    def test_long_situation_text_carries_on_and_none_is_lost(self, theme):
        prs = _deck(_brief(theme=theme, scenario=LONG))
        slides = _of_section(prs, "situation")
        assert len(slides) > 2
        shown = [t for s in slides for t in _paragraphs(s)]
        for line in LONG.split("\n"):
            if line.strip():
                assert line in shown, line
        assert "Eastern Mediterranean." in shown
        for slide in slides:
            _all_on_slide(prs, slide)
            _lines_fit_their_box(slide)

    @pytest.mark.parametrize("theme", _theme_ids())
    def test_long_intent_text_too(self, theme):
        prs = _deck(_brief(theme=theme, commanders_intent=LONG))
        slides = _of_section(prs, "intent")
        assert len(slides) > 2
        shown = [t for s in slides for t in _paragraphs(s)]
        assert all(line in shown for line in LONG.split("\n") if line.strip())
        for slide in slides:
            _all_on_slide(prs, slide)
            _lines_fit_their_box(slide)

    @pytest.mark.parametrize("theme", _theme_ids())
    def test_short_text_is_still_one_slide(self, theme):
        prs = _deck(_brief(theme=theme, commanders_intent="PURPOSE\nWin.\n\nEND STATE\nHome."))
        assert len(_of_section(prs, "situation")) == 1
        assert len(_of_section(prs, "intent")) == 1

    @pytest.mark.parametrize("theme", _theme_ids())
    def test_the_first_slide_is_numbered_when_more_follow(self, theme):
        slides = _of_section(_deck(_brief(theme=theme, scenario=LONG)), "situation")
        n = len(slides)
        first = " ".join(_paragraphs(slides[0])).replace("·", " ")
        assert f"1 / {n}" in first or f"(1/{n})" in first
        # Two themes open every header with a lead-in: "> SITUATION (2/8)".
        heads = [_slide_section_header(s) for s in slides[1:]]
        assert all(h.endswith(f"SITUATION ({i}/{n})") for i, h in enumerate(heads, start=2)), heads

    def test_the_two_column_theme_keeps_even_columns_when_the_text_fits(self):
        body = "PURPOSE\nDeny the bridge.\n\nMETHOD\nTwo waves.\n\nEND STATE\nBridge down."
        slide = _of_section(_deck(_brief(theme="editorial", commanders_intent=body)), "intent")[0]
        cols = [sh for sh in slide.shapes if sh.has_text_frame and "PURPOSE" in sh.text_frame.text
                or sh.has_text_frame and "END STATE" in sh.text_frame.text]
        assert len(cols) == 2 and cols[0].left < cols[1].left
        assert "METHOD" in cols[0].text_frame.text and "END STATE" in cols[1].text_frame.text

    def test_swiss_spells_commanders_intent_properly(self):
        slide = _of_section(_deck(_brief(theme="swiss", commanders_intent="Win.")), "intent")[0]
        assert _slide_section_header(slide) == "01 / Commander's Intent"
