"""Wing brief: the Timeline's times come from the route, and the Package
Timeline's times can be read.

Two faults seen on a real mission (2026-12-18):

* The mission file carried `eta_seconds = 0` on every waypoint (it was built
  by a script; DCS works the ETAs out when it runs). The Timeline read that
  raw figure, so every flight "landed" at take-off time, and RTB, Egress, TOT
  and Push all printed the take-off time. The Package Timeline one slide on
  used the parser's route times and was right.
* On the Package Timeline the push and land times sat under each bar, where
  the next row's bar covered their lower half.
"""
import io
import re

import pytest
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE

from services import brief_builder as bb
from services import brief_themes
from services.brief_renderer import render_wing_brief, _slide_section_header

START = 21600.0   # 0600


def _flight(name, cum, eta=None, names=None):
    """A player flight whose waypoints carry the given route times."""
    eta = eta if eta is not None else [0] * len(cum)
    names = names or [""] * len(cum)
    return {
        "groupName": name, "category": "plane", "coalition": "blue", "task": "CAP",
        "units": [{"type": "FA-18C_hornet", "name": f"{name}-1", "skill": "Client"}],
        "waypoints": [
            {"waypoint_name": n, "eta_seconds": e, "cumulative_eta": c,
             "lat": 36.0 + i * 0.2, "lon": 36.0, "altitude_m": 6000, "speed_ms": 200}
            for i, (c, e, n) in enumerate(zip(cum, eta, names))
        ],
    }


def _times(rows):
    return {r["phase"]: r["time_zulu"] for r in rows}


class TestRouteSeconds:
    def test_route_time_is_preferred(self):
        assert bb._route_seconds({"cumulative_eta": 600.0, "eta_seconds": 0}) == 600.0

    def test_raw_eta_is_the_fallback(self):
        assert bb._route_seconds({"eta_seconds": 900}) == 900.0
        assert bb._route_seconds({"cumulative_eta": None, "eta_seconds": 900}) == 900.0

    def test_nothing_usable_is_none(self):
        assert bb._route_seconds({}) is None
        assert bb._route_seconds({"cumulative_eta": "soon", "eta_seconds": None}) is None

    def test_waypoint_time_counts_from_takeoff(self):
        assert bb._waypoint_time({"cumulative_eta": 1500.0}, 300.0, START) == START + 1200.0
        assert bb._waypoint_time({}, 0.0, START) is None


class TestTimelineWithoutMissionEtas:
    """eta_seconds 0 on every waypoint, route times present."""

    def _rows(self):
        groups = [_flight("Victory", [0, 900, 2400, 5400]),
                  _flight("Winder", [0, 1200, 3000, 6420])]
        return bb._build_timeline(START, groups, None)

    def test_rtb_is_the_last_landing_not_takeoff(self):
        t = _times(self._rows())
        assert t["Takeoff"] == "0600Z"
        assert t["RTB"] == "0747Z"            # 6420 s after 0600

    def test_the_phases_are_not_all_the_takeoff_time(self):
        t = _times(self._rows())
        assert t["Push"] == "0615Z"
        assert t["TOT"] == "0630Z"
        assert t["Egress Complete"] == "0650Z"
        assert len({t["Takeoff"], t["Push"], t["TOT"], t["Egress Complete"], t["RTB"]}) == 5

    def test_rows_stay_in_time_order(self):
        rows = self._rows()
        clock = [r["time_zulu"] for r in rows]
        assert clock == sorted(clock)

    def test_named_waypoints_still_set_push_and_tot(self):
        groups = [_flight("Bengal", [0, 600, 1500, 3000],
                          names=["", "IP ALPHA", "TARGET", "RTB"])]
        t = _times(bb._build_timeline(START, groups, "strike"))
        assert t["Push"] == "0610Z"
        assert t["TOT"] == "0625Z"
        assert t["RTB"] == "0650Z"


class TestTimelineWithMissionEtas:
    def test_a_mission_with_only_raw_etas_reads_as_before(self):
        """No route times on the waypoints (older callers, hand-made data)."""
        group = _flight("Bengal", [0, 0, 0, 0], eta=[0, 900, 1500, 3000],
                        names=["DEP", "IP ALPHA", "TARGET", "RTB"])
        for wp in group["waypoints"]:
            del wp["cumulative_eta"]
        t = _times(bb._build_timeline(28800.0, [group], "strike"))
        assert (t["Push"], t["TOT"], t["RTB"]) == ("0815Z", "0825Z", "0850Z")


class TestFlightBriefWithoutMissionEtas:
    def test_waypoint_etas_and_schedule_follow_the_route(self):
        mission = {
            "overview": {"start_time": START, "date": "2006-05-10", "theater": "Syria"},
            "groups": [_flight("Victory", [0, 900, 2400, 5400])],
        }
        briefs = bb.build_flight_briefs(mission_data=mission, theater="Syria", filename="x.miz")
        assert len(briefs) == 1
        etas = [w["eta_zulu"] for w in briefs[0]["waypoints"]]
        assert etas == ["0600Z", "0615Z", "0640Z", "0730Z"]
        sched = _times(briefs[0]["timeline"])
        assert sched["Takeoff"] == "0600Z" and sched["RTB"] == "0730Z"


# --------------------------------------------------------------- the slide

def _brief(rows, theme):
    return {
        "mission_name": "TEST OP", "theater": "Syria", "theme": theme,
        "date": "2006-05-10", "time_zulu": "0600Z", "coalition": "blue",
        "logo_base64": "", "cover_image_base64": "",
        "theatre_overview": "Eastern Mediterranean.", "scenario": "SITUATION\nShort.",
        "commanders_intent": "", "mission_flow": "", "notes": "",
        "timeline": [], "threats": [], "flights": [], "comms": [],
        "package_timeline": rows,
    }


def _rows(n):
    return [{"callsign": f"Victory-{i + 1}-1", "role": "CAP",
             "push_z": f"06{i:02d}Z", "tot_z": f"07{i:02d}Z", "land_z": f"08{i:02d}Z",
             "push_min": float(i), "tot_min": 60.0 + i, "land_min": 120.0 + i}
            for i in range(n)]


def _package_slides(prs):
    return [s for s in prs.slides
            if re.sub(r"\s*\(\d+/\d+\)\s*$", "", _slide_section_header(s)).endswith("PACKAGE TIMELINE")]


def _bars(slide):
    out = []
    for sh in slide.shapes:
        try:
            if sh.auto_shape_type == MSO_SHAPE.ROUNDED_RECTANGLE:
                out.append(sh)
        except (AttributeError, ValueError):
            pass
    return out


def _clock_boxes(slide):
    return [sh for sh in slide.shapes
            if sh.has_text_frame and re.fullmatch(r"\d{4}Z", sh.text_frame.text.strip())]


@pytest.mark.parametrize("theme", [t["id"] for t in brief_themes.THEMES])
class TestPackageTimelineTimesCanBeRead:
    def _slide(self, theme, n=16):
        prs = Presentation(io.BytesIO(render_wing_brief(_brief(_rows(n), theme))))
        slides = _package_slides(prs)
        assert len(slides) == 1
        return prs, slides[0]

    def test_every_push_and_land_time_is_on_the_slide(self, theme):
        _, slide = self._slide(theme)
        said = sorted(sh.text_frame.text.strip() for sh in _clock_boxes(slide))
        assert said == sorted([f"06{i:02d}Z" for i in range(16)] + [f"08{i:02d}Z" for i in range(16)])

    def test_no_time_sits_where_a_bar_can_cover_it(self, theme):
        _, slide = self._slide(theme)
        bars = _bars(slide)
        assert len(bars) == 16
        left = min(b.left for b in bars)
        right = max(b.left + b.width for b in bars)
        for box in _clock_boxes(slide):
            beside = box.left + box.width <= left or box.left >= right
            assert beside, (box.text_frame.text, box.left, box.width, left, right)

    def test_the_columns_are_on_the_slide_and_named(self, theme):
        prs, slide = self._slide(theme)
        for box in _clock_boxes(slide):
            assert box.left >= 0 and box.left + box.width <= prs.slide_width
        heads = {sh.text_frame.text.strip() for sh in slide.shapes if sh.has_text_frame}
        assert {"PUSH", "LAND"} <= heads

    def test_a_long_package_still_pages(self, theme):
        prs = Presentation(io.BytesIO(render_wing_brief(_brief(_rows(20), theme))))
        slides = _package_slides(prs)
        assert len(slides) == 2
        assert sum(len(_bars(s)) for s in slides) == 20
