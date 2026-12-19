"""Long brief text laid out over slides (services/brief_flow.py).

The rule under test is the one the wing brief broke: text that does not fit
its slide must go on to another slide, never off the bottom of this one, and
none of it may be lost on the way.
"""
import pytest

from services import brief_flow as bf

NARROW = (7.6, 5.0, 1.12)     # the Situation slide's text column
WIDE = (12.1, 5.65, 1.0)      # a full-width text slide


def _lines(pages):
    """Every non-blank line of every slide, in order."""
    return [text for page in pages for kind, text in page if kind != "blank"]


def _page_height(page, size, box):
    return sum(bf.item_height(it, size, box[2], box[0]) for it in page)


class TestHeadings:
    def test_capitals_after_a_blank_line_are_a_heading(self):
        for line in ("SITUATION", "ROE", "THE CRASH AREA", "WHO IS WHO",
                     "PHASE 1: INGRESS",
                     "OPERATION NORTHERN LIGHT - M2: FIRST LOOK",
                     "TASKS - THE MAIN PACKAGE (T+0, from INCIRLIK, cold)",
                     "THE NEIGHBOURS (same rule: only what a source shows)"):
            assert bf.is_heading(line, True), line

    def test_running_text_is_not(self):
        for line in ("Syria. 10 MAY 06 0600Z. Defensive counter-air.",
                     "SA-3 covers the approaches out to 125 NM.",
                     "Enemy fighters: 6x MiG-29, 4x MiG-21.",
                     "F10 > M2 First Look > Status: the objectives.",
                     "AWACS holds the picture.",
                     "ROE: weapons tight.",                    # a labelled sentence
                     "Purpose: destroy the bridge.",
                     " NAVY - VICTORY 2-3: STRIKE 288.000",   # indented: part of a section
                     "", "OK"):
            assert not bf.is_heading(line, True), line

    def test_capitals_in_the_middle_of_a_paragraph_are_not(self):
        assert not bf.is_heading("WEAPONS FREE", False)


class TestSections:
    TEXT = ("Theatre blurb.\n\n"
            "SITUATION\nYesterday a jet was shot down.\n - The pilot is gone.\n\n"
            "THE CRASH AREA\n"
            " Wreck (smoke)       N36 35.880 E38 44.700\n"
            " Crew (last fix)     N36 37.920 E38 40.920\n\n\n"
            "ROE\nWeapons tight.  Identify first.\n")

    def test_splits_on_headings_and_keeps_the_text_before_the_first(self):
        secs = bf.text_sections(self.TEXT)
        assert [s["head"] for s in secs] == [None, "SITUATION", "THE CRASH AREA", "ROE"]
        assert secs[0]["lines"] == ["Theatre blurb."]
        assert secs[1]["lines"] == ["Yesterday a jet was shot down.", " - The pilot is gone."]

    def test_blank_lines_round_a_section_are_dropped(self):
        secs = bf.text_sections(self.TEXT)
        assert secs[2]["lines"][-1].startswith(" Crew")

    def test_a_lined_up_section_is_mono_and_prose_is_not(self):
        secs = bf.text_sections(self.TEXT)
        assert [s["mono"] for s in secs] == [False, False, True, False]

    def test_two_spaces_after_a_full_stop_do_not_make_a_table(self):
        secs = bf.text_sections("NOTES\nOne.  Two.\nThree.  Four.\nFive.  Six.")
        assert secs[0]["mono"] is False

    def test_empty_text_is_no_sections(self):
        assert bf.text_sections("") == []
        assert bf.text_sections(None) == []
        assert bf.text_sections("\n\n  \n") == []

    def test_windows_line_ends(self):
        secs = bf.text_sections("SITUATION\r\nLine one.\r\nLine two.")
        assert secs[0]["lines"] == ["Line one.", "Line two."]


class TestWrap:
    def test_a_short_line_is_one_line(self):
        assert bf.wrap_lines("Recover the crew.", 12, 7.6) == 1

    def test_a_long_line_wraps_and_a_wider_box_wraps_less(self):
        text = "Northern Syria north of Latakia, the Turkish border, and the sea north of Cyprus. " * 3
        narrow = bf.wrap_lines(text, 12, 7.6)
        wide = bf.wrap_lines(text, 12, 12.1)
        assert narrow > wide > 1

    def test_bigger_type_wraps_more(self):
        text = "The package holds north of the line until the escort checks in and calls the lane open. " * 2
        assert bf.wrap_lines(text, 16, 7.6) > bf.wrap_lines(text, 12, 7.6)

    def test_mono_takes_more_room_than_running_text(self):
        text = "x" * 80
        assert bf.text_em(text, mono=True) > bf.text_em("i" * 80)
        assert bf.wrap_lines(text, 11, 7.6, mono=True) == 2

    def test_a_fixed_width_body_face_is_measured_as_one(self):
        assert bf.text_em("iiii", font="Share Tech Mono") == bf.text_em("iiii", mono=True)

    def test_one_word_longer_than_the_line_still_counts_its_lines(self):
        assert bf.wrap_lines("x" * 400, 12, 7.6) >= 4

    def test_a_blank_line_is_half_a_line(self):
        full = bf.item_height(("p", "text"), 12, 1.0, 7.6)
        assert bf.item_height(("blank", ""), 12, 1.0, 7.6) == full / 2


class TestPaginate:
    def _long(self, sections=12, lines=14):
        return bf.text_sections("\n\n".join(
            f"SECTION {chr(65 + i)}\n" + "\n".join(f"Section {i} line {j} of the text." for j in range(lines))
            for i in range(sections)))

    def test_short_text_is_one_slide(self):
        pages = bf.paginate(bf.text_sections("SITUATION\nOne line.\n\nROE\nAnother."), 12, NARROW, WIDE)
        assert len(pages) == 1

    def test_long_text_goes_over_several_slides_and_none_is_lost(self):
        secs = self._long()
        pages = bf.paginate(secs, 12, NARROW, WIDE)
        assert len(pages) > 2
        want = [ln for s in secs for ln in [s["head"]] + s["lines"] if ln.strip()]
        assert _lines(pages) == want

    def test_no_slide_is_over_full(self):
        pages = bf.paginate(self._long(), 12, NARROW, WIDE)
        assert _page_height(pages[0], 12, NARROW) <= NARROW[1] * 72 + 1e-6
        for page in pages[1:]:
            assert _page_height(page, 12, WIDE) <= WIDE[1] * 72 + 1e-6

    def test_no_slide_starts_or_ends_on_a_blank(self):
        for page in bf.paginate(self._long(), 12, NARROW, WIDE):
            assert page[0][0] != "blank"
            assert page[-1][0] != "blank"

    def test_a_heading_is_not_left_alone_at_the_foot_of_a_slide(self):
        for page in bf.paginate(self._long(sections=20, lines=9), 12, NARROW, WIDE):
            kinds = [k for k, _ in page]
            if "h" in kinds:
                last_head = len(kinds) - 1 - kinds[::-1].index("h")
                assert len(kinds) - 1 - last_head >= 3 or last_head == 0

    def test_a_section_that_fits_the_next_slide_moves_whole_when_little_room_is_left(self):
        # First section nearly fills the first slide; the second fits a slide.
        a = "ALPHA\n" + "\n".join(f"a{j}" for j in range(17))
        b = "BRAVO\n" + "\n".join(f"b{j}" for j in range(8))
        pages = bf.paginate(bf.text_sections(a + "\n\n" + b), 12, NARROW, WIDE)
        assert len(pages) == 2
        assert pages[1][0] == ("h", "BRAVO")

    def test_one_section_longer_than_a_slide_is_split(self):
        secs = bf.text_sections("LONG\n" + "\n".join(f"line {j}" for j in range(90)))
        pages = bf.paginate(secs, 12, WIDE, WIDE)
        assert len(pages) >= 3
        assert len(_lines(pages)) == 91

    def test_one_line_taller_than_a_slide_is_still_placed(self):
        secs = bf.text_sections("word " * 4000)
        pages = bf.paginate(secs, 12, WIDE, WIDE)
        assert len(pages) == 1 and len(_lines(pages)) == 1

    def test_same_text_same_slides(self):
        secs = self._long()
        assert bf.paginate(secs, 12, NARROW, WIDE) == bf.paginate(secs, 12, NARROW, WIDE)


class TestFit:
    def test_short_text_keeps_the_big_size(self):
        size, pages = bf.fit(bf.text_sections("A short situation."), (16, 14, 12), NARROW, WIDE)
        assert size == 16 and len(pages) == 1

    def test_middling_text_steps_down_to_fit_one_slide(self):
        body = "\n".join(f"Line {j} of a middling situation text." for j in range(19))
        size, pages = bf.fit(bf.text_sections(body), (16, 14, 12), NARROW, WIDE)
        assert size in (14, 12) and len(pages) == 1

    def test_long_text_uses_the_smallest_size_over_several_slides(self):
        body = "\n".join(f"Line {j} of a long situation text." for j in range(120))
        size, pages = bf.fit(bf.text_sections(body), (16, 14, 12), NARROW, WIDE)
        assert size == 12 and len(pages) > 1

    def test_no_text_is_one_empty_slide(self):
        assert bf.fit([], (16, 14, 12), NARROW, WIDE) == (16, [[]])


class TestRows:
    def test_chunks(self):
        assert bf.chunks(list(range(5)), 2) == [[0, 1], [2, 3], [4]]
        assert bf.chunks([], 12) == []
        assert bf.chunks([1], 0) == [[1]]

    def test_halves(self):
        assert bf.halves(list(range(15))) == (list(range(8)), list(range(8, 15)))
        assert bf.halves([1]) == ([1], [])


COL = (3.65, 4.4, 1.4)


class TestColumns:
    def _text(self, paras, lines=4):
        return "\n\n".join("\n".join(f"Para {p} line {j} of the text." for j in range(lines))
                           for p in range(paras))

    def test_flat_puts_a_gap_between_sections(self):
        secs = bf.text_sections("ALPHA\none\n\nBRAVO\ntwo")
        assert bf.flat(secs) == [("h", "ALPHA"), ("p", "one"), ("blank", ""), ("h", "BRAVO"), ("p", "two")]

    def test_height_is_the_sum_of_the_lines(self):
        items = [("p", "one"), ("blank", ""), ("p", "two")]
        assert bf.height(items, 12, WIDE) == pytest.approx(2.5 * 12 * 1.22 * WIDE[2] / 72.0)

    def test_text_that_fits_is_split_at_the_gap_nearest_the_middle(self):
        left, right = bf.two_columns(bf.text_sections(self._text(4)), 13, COL)
        assert sum(1 for k, _ in left if k == "p") == 8
        assert sum(1 for k, _ in right if k == "p") == 8
        assert left[-1][0] != "blank" and right[0][0] != "blank"

    def test_the_left_column_is_never_the_shorter(self):
        left, right = bf.two_columns(bf.text_sections(self._text(3)), 13, COL)
        assert bf.height(left, 13, COL) >= bf.height(right, 13, COL)

    def test_one_paragraph_stays_in_the_left_column(self):
        left, right = bf.two_columns(bf.text_sections("One line.\nAnother."), 13, COL)
        assert len(left) == 2 and right == []

    def test_text_too_long_for_two_columns_is_none(self):
        assert bf.two_columns(bf.text_sections(self._text(30)), 13, COL) is None

    def test_a_second_box_is_filled_before_the_rest(self):
        secs = bf.text_sections(self._text(30))
        pages = bf.paginate(secs, 13, COL, WIDE, second=COL)
        assert len(pages) > 2
        for page, box in zip(pages, [COL, COL] + [WIDE] * len(pages)):
            assert bf.height(page, 13, box) <= box[1] + 1e-6
        flat = [t for page in pages for k, t in page if k == "p"]
        assert flat == [t for k, t in bf.flat(secs) if k == "p"]

    def test_without_a_second_box_nothing_changes(self):
        secs = bf.text_sections(self._text(30))
        assert bf.paginate(secs, 12, NARROW, WIDE) == bf.paginate(secs, 12, NARROW, WIDE, second=None)


def _reflowed(text):
    return [it for sec in bf.reflow(bf.text_sections(text)) for it in bf.section_items(sec)]


class TestReflow:
    """Mission text is wrapped by hand for the DCS briefing window."""

    def test_a_wrapped_paragraph_is_one_line_again(self):
        text = ("SITUATION\n"
                "The exercise is finished and the range is closed. The wing came home to Nellis on Friday;\n"
                "today it goes back to sea. The Roosevelt sits in CVOA NORTH, the Washington in CVOA\n"
                "SOUTH - is already steaming west for San Diego, and recovers the whole wing\n"
                "on the way.\n"
                "Third Fleet wants two decks by the weekend.")
        items = _reflowed(text)
        assert [k for k, *_ in items] == ["h", "p", "p"]
        assert items[1][1].endswith("the Washington in CVOA SOUTH - is already steaming west for "
                                    "San Diego, and recovers the whole wing on the way.")
        assert items[2][1] == "Third Fleet wants two decks by the weekend."

    def test_a_story_flight_with_its_text_set_in_is_one_entry_that_hangs(self):
        text = ("STORY FLIGHTS\n"
                " WAVE 1\n"
                " VICTORY 2 (F-14B, to Roosevelt)   PROBE: two MiG-23s come up from the north and\n"
                "                                   shadow the lane at JOIN. Walk them\n"
                "                                   home. NO SHOTS.\n"
                "                                   Then the deck.\n"
                " BENGAL 2 (F/A-18C, to Washington) TRAIL: a patrol plane comes in low to look.\n"
                "                                   Stay with it until it goes.\n"
                " An empty story slot does not stop the mission.")
        items = _reflowed(text)
        assert len(items) == 5
        assert items[2][1].endswith("Walk them home. NO SHOTS. Then the deck.") and items[2][2] > 0
        assert items[3][1].endswith("comes in low to look. Stay with it until it goes.") and items[4][1].startswith(" An empty")

    def test_a_bullet_takes_its_own_lines_and_not_the_next_bullet(self):
        text = ("ROE\n"
                " - Northern border forces: WEAPONS TIGHT - fire only if fired on. A shot on a\n"
                "   border unit is an incident.\n"
                " - The smugglers: weapons free outside coastal waters.\n"
                " - NO-FLY: both neighbours.")
        items = _reflowed(text)
        assert len(items) == 4 and items[1][1].endswith("A shot on a border unit is an incident.")
        assert all(len(it) == 3 for it in items[1:])

    def test_a_row_of_a_table_keeps_its_column_and_stays_a_row(self):
        text = ("THE CRASH AREA\n"
                " Wreck (smoke)       N36 28.816 E38 24.483\n"
                " SA-6 (the shooter)  N36 39.695 E38 56.450 - outside the village: two radars, not three -\n"
                "                     your RWR calls it a 6.\n"
                " On the ground       technicals sweeping from the village for the crew\n"
                " Expect              a lift out of the compound; a recovery convoy from the\n"
                "                     river for the wreck.")
        items = _reflowed(text)
        assert [it[1].split("\t")[0].strip() for it in items[1:]] == [
            "Wreck (smoke)", "SA-6 (the shooter)", "On the ground", "Expect"]
        assert all(it[0] == "m" and it[2] == items[1][2] for it in items[1:])
        assert items[2][1].endswith("not three - your RWR calls it a 6.")
        assert items[4][1].endswith("a recovery convoy from the river for the wreck.")

    @pytest.mark.parametrize("lines", [
        # A list whose lines have no full stop, and are about as long as each other.
        ["Respond to SOS and MAYDAY calls from civilian shipping in the strait",
         "Identify and engage hostile fast boats and pirate vessels near the coast",
         "Track escaping enemy units to locate their bases or the ports they use"],
        ["Victory 1: CAP north of the line, tanker Texaco 1, recover on the Roosevelt",
         "Victory 2: CAP south of the line, tanker Texaco 1, recover on the Roosevelt"],
        ["Texaco 1 (CEDAR, south of Cyprus) 332.1 TCN 118Y and Texaco 2 (TIGRIS) 332.2",
         "Texaco 3 (CEDAR WEST) 332.3 TCN 120Y"],
        # Short lines typed one under the other: nobody wraps at 40 characters.
        ["Lead calls fence in at the western gate", "two follows five miles in trail"],
        ["YOUR PACKAGE wakes when your role is airborne, and more of you means more:",
         "HAWG - the second search party south of the survivor. Kill it."],
    ])
    def test_lines_that_stand_apart_stay_apart(self, lines):
        assert [it[1] for it in _reflowed("\n".join(lines))] == lines

    def test_a_word_cut_at_its_hyphen_is_whole_again(self):
        text = ("The wreck, with the pod and its cassette, is still burning on the hill south-\n"
                "east of him.")
        assert _reflowed(text)[0][1].endswith("on the hill south-east of him.")

    def test_an_open_bracket_says_there_is_more(self):
        text = ("On the board from about T+10: the compound (any TARPS Tomcat: within 2 NM, 7,500 m\n"
                "AGL, under 520 kt) and SEAD on the northern SA-6.")
        assert len(_reflowed(text)) == 1

    def test_no_word_is_lost_or_moved(self):
        text = ("OPENING words here.\n\nTASKS\n VICTORY 1-2  ARGO, over-water CAP: Tu-142 T+10, Tu-22M3 T+35,\n"
                "              Su-24MR low T+65.\n              Meet each before 25 NM.\n"
                " RAIDER 1     AI, T+10. Rotation and mail.\n\nEND: Magic calls everyone home. The result follows when all\n"
                "are down.\n")
        shown = " ".join(it[1] for it in _reflowed(text) if it[0] != "blank")
        assert shown.split() == text.split()

    def test_set_in_lines_are_measured_in_their_narrower_space(self):
        words = "word " * 120
        plain = bf.wrap_lines(words, 12, 7.6)
        assert bf.wrap_lines(words, 12, 7.6, hang=12) > plain
        assert bf.wrap_lines("LABEL\tshort", 12, 7.6, hang=12) == 1


class TestFitPicksTheBiggestType:
    def test_bigger_type_when_it_takes_no_more_slides(self):
        # Fills a slide and a bit at 12 pt: there is room on the second for bigger type.
        secs = bf.text_sections("\n".join(f"Line {i}." for i in range(36)))
        size, pages = bf.fit(secs, (16, 14, 12), WIDE, WIDE)
        assert len(pages) == len(bf.paginate(secs, 12, WIDE, WIDE)) == 2
        assert size > 12 and len(bf.paginate(secs, size, WIDE, WIDE)) == 2
