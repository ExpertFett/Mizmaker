"""services/magvar.py: the IGRF-12 coefficients for a mission date. The
evaluation itself is in the frontend (utils/magvar.ts) and is tested there
against published check values."""

from __future__ import annotations

import io

from services.magvar import decimal_year, model_for


class TestModelFor:
    def test_a_model_epoch_returns_that_models_coefficients(self):
        # IGRF-12, epoch 2015.0: g(1,0), g(1,1), h(1,1). decimal_year is
        # mid-month, so ask for the date directly.
        from services.magvar import _model_for_date
        m = _model_for_date(2015.0)
        assert m["nmax"] == 13 and len(m["g"]) == len(m["h"]) == 104
        assert m["g"][0] == -29442.0 and m["g"][1] == -1501.0 and m["h"][1] == 4797.1
        assert m["h"][0] == 0.0 and m["extrapolated"] is False

    def test_between_two_models_it_interpolates(self):
        from services.magvar import _model_for_date
        a, b, mid = _model_for_date(2010.0), _model_for_date(2015.0), _model_for_date(2012.5)
        assert mid["g"][0] == round((a["g"][0] + b["g"][0]) / 2, 3)

    def test_older_models_are_padded_to_the_newer_degree(self):
        from services.magvar import _model_for_date
        assert _model_for_date(1944.5)["nmax"] == 10
        m = _model_for_date(1997.0)             # 1995 is degree 10, 2000 is 13
        assert m["nmax"] == 13 and len(m["g"]) == 104 and m["g"][103] != 0.0

    def test_after_2015_the_secular_variation_carries_it_forward(self):
        from services.magvar import _model_for_date
        m = _model_for_date(2017.0)
        assert m["g"][0] == round(-29442.0 + 2 * 10.3, 3) and m["extrapolated"] is False
        assert _model_for_date(2026.0)["extrapolated"] is True

    def test_before_1900_it_uses_the_first_model_and_says_so(self):
        m = model_for(1850, 6)
        assert m["year"] == 1900.0 and m["extrapolated"] is True

    def test_dates_that_are_not_dates(self):
        assert model_for(None) is None and model_for("x") is None and model_for(0) is None
        assert decimal_year(2006, 5) == 2006 + 4.5 / 12
        assert decimal_year(2006, 0) == decimal_year(2006, 1) and decimal_year(2006, 99) == decimal_year(2006, 12)


class TestUpload:
    def test_the_parsed_mission_carries_the_model_for_its_date(self, client, simple_miz_bytes):
        up = client.post("/api/upload", data={"file": (io.BytesIO(simple_miz_bytes), "m.miz")},
                         content_type="multipart/form-data").get_json()
        m = up["magModel"]
        year = int(up["overview"]["date"][:4])
        assert m["nmax"] in (10, 13) and len(m["g"]) == m["nmax"] * (m["nmax"] + 3) // 2
        assert year <= m["year"] < year + 1 or m["extrapolated"]
