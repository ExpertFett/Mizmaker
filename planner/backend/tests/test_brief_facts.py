"""The brief must state the same facts as the kneeboards.

Each test here pins a number or a name that the wing brief used to get wrong
or print differently from the lean kneeboard pages built from the same
mission: wind direction, cloud cover, a carrier flight's home plate, flight
and airframe names, tanker choices, joker / bingo.
"""
from services import brief_builder as bb


def _wx(**over):
    wx = {
        "wind": {"atGround": {"speed": 4.1, "dir": 280}},
        "visibility_m": 80000,
        "clouds_base_m": 4500,
        "clouds_density": 0,
        "clouds_preset": "",
        "temperature_c": 22,
        "qnh_inhg": 29.92,
    }
    wx.update(over)
    return wx


def _overview(**wx_over):
    return {"weather": _wx(**wx_over), "start_time": 6 * 3600, "date": "2006-05-10"}


def _unit(uid, name, ac_type, skill="Client", **over):
    return {"unitId": uid, "name": name, "type": ac_type, "skill": skill, **over}


def _group(name, units, *, category="plane", task="CAP", coalition="blue",
           wps=None, **over):
    return {
        "groupName": name, "coalition": coalition, "category": category, "task": task,
        "frequency": 251.0, "units": units,
        "waypoints": wps if wps is not None else [{"lat": 36.0, "lon": 35.0}],
        **over,
    }


def _tiles(overview):
    return {c["label"]: c["value"] for c in bb._build_weather_stats(overview)}


# --------------------------------------------------------------------- wind

class TestWind:
    def test_tile_gives_where_the_wind_comes_from(self):
        # DCS stores the direction the wind blows toward: 280 stored is a
        # 100 wind, which is what the kneeboard and the app header print.
        assert _tiles(_overview())["WIND"] == "100° / 8 kt"

    def test_metar_gives_where_the_wind_comes_from(self):
        assert " 10008KT " in bb._build_metar(_overview(), "M2", "Syria")

    def test_a_north_wind_reads_360(self):
        ov = _overview(wind={"atGround": {"speed": 5.2, "dir": 180}})
        assert _tiles(ov)["WIND"] == "360° / 10 kt"
        assert " 36010KT " in bb._build_metar(ov, "M2", "Syria")

    def test_calm_stays_calm(self):
        ov = _overview(wind={"atGround": {"speed": 0, "dir": 90}})
        assert _tiles(ov)["WIND"] == "CALM"
        assert " 00000KT " in bb._build_metar(ov, "M2", "Syria")


# ------------------------------------------------------------------- clouds

class TestClouds:
    def test_a_cloud_base_alone_is_not_cloud(self):
        # No preset, density 0: clear, whatever the base field holds.
        assert bb._narrate_weather(_wx(), None).startswith("Clear.")
        assert _tiles(_overview())["CLOUD"] == "CLEAR"
        assert " SKC " in bb._build_metar(_overview(), "M2", "Syria")

    def test_the_preset_decides_coverage_not_the_density_field(self):
        ov = _overview(clouds_preset="Preset7", clouds_density=0)
        assert _tiles(ov)["CLOUD"] == "SCT 14,800 ft"
        assert " SCT148 " in bb._build_metar(ov, "M2", "Syria")
        assert bb._narrate_weather(ov["weather"], None).startswith(
            "Scattered around 14,800 ft")

    def test_a_high_broken_layer_is_not_called_overcast(self):
        text = bb._narrate_weather(_wx(clouds_preset="Preset12"), None)
        assert text.startswith("Broken around 14,800 ft")
        assert "instrument recovery" not in text

    def test_a_low_broken_layer_is_an_instrument_day(self):
        text = bb._narrate_weather(_wx(clouds_preset="Preset12", clouds_base_m=600), None)
        assert text.startswith("Broken around 2,000 ft.")
        assert "instrument recovery" in text

    def test_rain_and_storm_presets(self):
        rain = bb._narrate_weather(_wx(clouds_preset="RainyPreset1", clouds_base_m=900), None)
        assert rain.startswith("Overcast around 3,000 ft with rain.")
        storm = bb._narrate_weather(_wx(clouds_preset="Preset27", clouds_base_m=900), None)
        assert storm.startswith("Thunderstorms with a ceiling near 3,000 ft.")

    def test_legacy_density_still_works_without_a_preset(self):
        assert bb._resolve_clouds(_wx(clouds_density=3))[0] == "SCT"
        assert bb._resolve_clouds(_wx(clouds_density=9))[0] == "OVC"
        assert bb._resolve_clouds(_wx(clouds_density=6, clouds_precipitation=1)) == ("BKN", True, False)


# ------------------------------------------------------------- flight facts

class TestFlightRows:
    CARRIER = _group("Washington", [_unit(900, "Washington", "CVN_73", skill="Average")],
                     category="ship", task="")
    AIRBASES = [{"name": "Akrotiri", "lat": 34.59, "lon": 32.99},
                {"name": "Incirlik", "lat": 37.0, "lon": 35.43}]

    def _rows(self, *groups):
        return {r["callsign"]: r for r in bb._build_flights(list(groups), self.AIRBASES)}

    def test_a_deck_launched_flight_is_based_on_its_ship(self):
        winder = _group("Winder-1", [_unit(1, "Winder-1-1", "FA-18C_hornet")],
                        wps=[{"lat": 34.6, "lon": 33.0, "link_unit": 900}])
        rows = self._rows(winder, self.CARRIER)
        # Akrotiri is the nearest airfield to the boat, and was what printed.
        assert rows["Winder-1"]["home_plate"] == "Washington"

    def test_a_land_flight_keeps_its_nearest_field(self):
        bengal = _group("Bengal-1", [_unit(2, "Bengal-1-1", "FA-18C_hornet")],
                        wps=[{"lat": 37.0, "lon": 35.4}])
        assert self._rows(bengal, self.CARRIER)["Bengal-1"]["home_plate"] == "Incirlik"

    def test_a_link_to_something_that_is_not_a_ship_falls_back_to_the_field(self):
        dustoff = _group("Dustoff-1", [_unit(3, "Dustoff-1-1", "UH-1H")], category="helicopter",
                         wps=[{"lat": 37.0, "lon": 35.4, "link_unit": 4242}])
        assert self._rows(dustoff, self.CARRIER)["Dustoff-1"]["home_plate"] == "Incirlik"

    def test_flights_and_airframes_are_named_as_on_the_kneeboards(self):
        victory = _group("Victory-1", [_unit(4, "Victory-1-1", "F-14B")])
        winder = _group("Winder-1", [_unit(1, "Winder-1-1", "FA-18C_hornet")])
        rows = self._rows(victory, winder)
        assert set(rows) == {"Victory-1", "Winder-1"}
        assert rows["Winder-1"]["aircraft"] == "F/A-18C"
        assert rows["Victory-1"]["aircraft"] == "F-14B"

    def test_airframe_names(self):
        assert bb._airframe_name("FA-18C_hornet") == "F/A-18C"
        assert bb._airframe_name("A-10C_2") == "A-10C II"
        assert bb._airframe_name("F-16C_50") == "F-16C"
        assert bb._airframe_name("Some_Mod_Jet") == "Some Mod Jet"


# -------------------------------------------------------------------- comms

class TestCommsNames:
    def test_support_assets_carry_their_flight_name_not_a_unit_name(self):
        tanker = _group("Texaco-1", [_unit(10, "Texaco 1 Pilot #1", "KC135MPRS", skill="High")],
                        task="Refueling", frequency=332.1, tacan={"channel": 118, "band": "Y"})
        awacs = _group("Magic-1", [_unit(11, "Magic 1 Pilot #1", "E-3A", skill="High")],
                       task="AWACS", frequency=262.0)
        labels = [c["label"] for c in bb._build_comms([tanker, awacs])]
        assert "TANKER — Texaco-1" in labels
        assert "AWACS — Magic-1" in labels
        assert not any("Pilot #1" in label for label in labels)


# ------------------------------------------------------------------ tankers

def _tanker(name, ac_type, lat, lon, alt_m=5181.6):
    return _group(name, [_unit(hash(name) % 1000 + 100, name, ac_type, skill="High")],
                  task="Refueling", frequency=332.1,
                  wps=[{"lat": lat, "lon": lon, "altitude_m": alt_m}])


class TestParkedSupport:
    """Aircraft set out on a ramp as scenery carry the tanker or AWACS task and
    a frequency. Four missions out of Incirlik sent every flight to a KC-135
    that never leaves its parking spot: it was the nearest one."""

    @staticmethod
    def _wp(kind, lat=37.0, lon=35.4):
        return {"lat": lat, "lon": lon, "altitude_m": 55.0, "waypoint_type": kind}

    def _support(self, name, ac_type, task, *wps):
        return _group(name, [_unit(hash(name) % 1000 + 100, name, ac_type, skill="High")],
                      task=task, frequency=349.0, wps=list(wps))

    def _mission(self):
        hornet = _group("Bengal-1", [_unit(1, "Bengal-1-1", "FA-18C_hornet")],
                        wps=[{"lat": 37.0, "lon": 35.4}])
        return [hornet,
                self._support("RAMP-KC135MPRS-1", "KC135MPRS", "Refueling", self._wp("TakeOffParking")),
                self._support("RAMP-E-3A-1", "E-3A", "AWACS", self._wp("TakeOffParking")),
                self._support("Texaco-1", "KC135MPRS", "Refueling",
                              self._wp("TakeOffParkingHot"), self._wp("Turning Point", 36.0, 38.0)),
                self._support("Magic-1", "E-3A", "AWACS", self._wp("Turning Point", 36.5, 36.0))]

    def test_a_flight_is_sent_to_the_tanker_that_flies(self):
        rows = bb._build_tanker_assignments(self._mission())
        assert [(r["flight"], r["tanker"]) for r in rows] == [("Bengal-1", "Texaco-1")]

    def test_parked_aircraft_are_on_no_list(self):
        groups = self._mission()
        assert [t["callsign"] for t in bb._collect_tankers(groups)] == ["Texaco-1"]
        labels = [c["label"] for c in bb._build_comms(groups)]
        assert "TANKER — Texaco-1" in labels and "AWACS — Magic-1" in labels
        assert not any("RAMP" in label for label in labels)
        for text in (bb._narrate_friendly(groups), bb._build_mission_flow([], groups)):
            assert "RAMP" not in text

    def test_only_parked_support_is_no_support(self):
        groups = self._mission()[:3]
        assert bb._build_tanker_assignments(groups) == []
        assert "Support" not in bb._build_mission_flow([], groups)

    def test_what_counts_as_parked(self):
        parked = lambda *wps: bb._is_parked({"waypoints": list(wps)})
        assert parked(self._wp("TakeOffParking")) and parked(self._wp("TakeOffGround"))
        # A cold start with a route flies; so does a tanker that starts in the
        # air on one orbit point, and a runway start a script spawns from.
        assert not parked(self._wp("TakeOffParking"), self._wp("Turning Point"))
        assert not parked(self._wp("Turning Point")) and not parked(self._wp("TakeOff"))
        assert not parked()
        # A tanker somebody flies, whose slot has no route drawn.
        assert not bb._is_parked(_group("Hoover-1", [_unit(9, "Hoover-1-1", "S-3B Tanker")],
                                        task="Refueling", wps=[self._wp("TakeOffParking")]))


class TestTankerAssignments:
    BOOM_NEAR = _tanker("Shell-1", "KC-135", 36.0, 35.1)
    DROGUE_FAR = _tanker("Texaco-1", "KC135MPRS", 36.0, 38.0)

    def _assign(self, *flights):
        rows = bb._build_tanker_assignments([*flights, self.BOOM_NEAR, self.DROGUE_FAR])
        return {r["flight"]: r["tanker"] for r in rows}

    def test_a_hornet_is_not_sent_to_a_boom_tanker_because_it_is_nearer(self):
        hornet = _group("Bengal-1", [_unit(1, "Bengal-1-1", "FA-18C_hornet")])
        assert self._assign(hornet) == {"Bengal-1": "Texaco-1"}

    def test_a_viper_takes_the_boom(self):
        viper = _group("Viper-1", [_unit(2, "Viper-1-1", "F-16C_50")])
        assert self._assign(viper) == {"Viper-1": "Shell-1"}

    def test_aircraft_that_cannot_refuel_get_no_row(self):
        huey = _group("Dustoff-1", [_unit(3, "Dustoff-1-1", "UH-1H")], category="helicopter")
        herc = _group("Raider-1", [_unit(4, "Raider-1-1", "C-130J-30")])
        hornet = _group("Bengal-1", [_unit(1, "Bengal-1-1", "FA-18C_hornet")])
        assert self._assign(huey, herc, hornet) == {"Bengal-1": "Texaco-1"}

    def test_an_unknown_airframe_still_gets_the_nearest_track(self):
        mod = _group("Ghost-1", [_unit(5, "Ghost-1-1", "SomeModJet")])
        assert self._assign(mod) == {"Ghost-1": "Shell-1"}

    def test_track_altitude_is_a_round_number(self):
        rows = bb._build_control_measures({}, [self.BOOM_NEAR], None, "Syria")
        # 5,181.6 m is 17,000 ft; it used to print 16,998 or 17,000 by luck.
        assert rows[0]["elevation"] == "17,000 FT MSL"
        lower = _tanker("Arco-1", "S-3B Tanker", 35.0, 33.0, alt_m=2133.0)
        assert bb._build_control_measures({}, [lower], None, "Syria")[0]["elevation"] == "7,000 FT MSL"


# --------------------------------------------------------------- joker/bingo

class TestJokerBingo:
    """Same pairs the Flight kneeboard page printed for Sand Castle M2."""

    def test_matches_the_kneeboard_rule(self):
        assert bb._joker_bingo(10803) == (5000, 4000)     # F/A-18C, floor applies
        assert bb._joker_bingo(16200) == (5670, 4000)     # F-14B
        assert bb._joker_bingo(43413) == (15195, 8683)    # C-130J-30, percentages
        assert bb._joker_bingo(1391) == (487, 278)        # UH-1H, floor does not fit
        assert bb._joker_bingo(0) == (5000, 4000)         # no fuel on record

    def test_flight_deck_uses_it(self):
        huey = _group("Dustoff-1", [_unit(3, "Dustoff-1-1", "UH-1H", fuel_kg=631)],
                      category="helicopter")
        data = {"overview": {"start_time": 21600}, "groups": [huey], "airbases": []}
        deck = bb.build_flight_briefs(mission_data=data, theater="Syria", filename="x")[0]
        assert deck["callsign"] == "Dustoff-1"
        assert (deck["fuel_start_lbs"], deck["fuel_joker_lbs"], deck["fuel_bingo_lbs"]) == (1391, 487, 278)


# ------------------------------------------------------- through the route

class TestThroughTheRoute:
    """The same facts, asked for the way the Brief tab asks for them."""

    def test_build_wing_names_the_carrier_and_the_jet(self, client, uploaded_session):
        resp = client.post("/api/brief/build-wing", json={"sessionId": uploaded_session["sessionId"]})
        assert resp.status_code == 200, resp.data
        brief = resp.get_json()
        flights = {f["callsign"]: f for f in brief["flights"]}
        # The fixture's Hornets sit on the boat; their kneeboards say Naval-1.
        assert flights["Squadron A"]["home_plate"] == "Naval-1"
        assert flights["Squadron A"]["aircraft"] == "F/A-18C"
        # Stored wind direction 123 (blowing toward) is a 303 wind, as on the
        # kneeboard's weather block for the same mission.
        tiles = {c["label"]: c["value"] for c in brief["weather_stats"]}
        assert tiles["WIND"].startswith("303°")
        assert " 303" in brief["metar"]
