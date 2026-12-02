"""Magnetic variation the way DCS computes it (v1.19.177).

DCS does not carry a number per map. Its `magvar` module evaluates the
IGRF-12 geomagnetic model (Data/MagVar/COF_IGRF/IGRF12.COF in the install)
for the mission's month and year: `magvar.init(Month, Year)`, then
`magvar.get_mag_decl(lat, lon)`. So variation changes across a map and with
the mission date: Syria is about 4.5 degrees east in 2006 and 5.5 in 2016.

This module supplies the model's coefficients for one date. The client does
the evaluation at each point (frontend/src/utils/magvar.ts), because a route
needs the variation at every leg, not one figure for the map.

  model_for(year, month)  -> {"year", "nmax", "g", "h", "extrapolated"}

`g` and `h` are the Gauss coefficients in nT, flattened in (n, m) order:
n = 1..nmax, m = 0..n. Between two five-year models the coefficients are
interpolated linearly; after the last model (2015) they are carried forward
with its secular variation, which the model itself states only to 2020.
`extrapolated` is true outside 1900..2020.
"""

from __future__ import annotations

import json
import os
from functools import lru_cache

_DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "igrf12.json")
VALID_FROM, VALID_TO = 1900.0, 2020.0


@lru_cache(maxsize=1)
def _models() -> list[dict]:
    with open(_DATA, encoding="utf-8") as f:
        return json.load(f)["models"]


def _padded(values: list[float], count: int) -> list[float]:
    return values + [0.0] * (count - len(values))


def decimal_year(year: int, month: int) -> float:
    """Mid-month. DCS passes only month and year to its model."""
    month = min(12, max(1, int(month or 1)))
    return int(year) + (month - 0.5) / 12.0


@lru_cache(maxsize=64)
def _model_for_date(date: float) -> dict:
    models = _models()
    date_used = max(date, models[0]["epoch"])
    i = max(k for k, m in enumerate(models) if m["epoch"] <= date_used)
    a = models[i]
    if i + 1 < len(models):
        b = models[i + 1]
        nmax = max(a["nmax"], b["nmax"])
        count = nmax * (nmax + 3) // 2
        f = (date_used - a["epoch"]) / (b["epoch"] - a["epoch"])
        g = [x + f * (y - x) for x, y in zip(_padded(a["g"], count), _padded(b["g"], count))]
        h = [x + f * (y - x) for x, y in zip(_padded(a["h"], count), _padded(b["h"], count))]
    else:
        nmax = a["nmax"]
        dt = date_used - a["epoch"]
        g = [x + dt * d for x, d in zip(a["g"], a.get("dg") or [0.0] * len(a["g"]))]
        h = [x + dt * d for x, d in zip(a["h"], a.get("dh") or [0.0] * len(a["h"]))]
    return {
        "year": round(date_used, 3),
        "nmax": nmax,
        "g": [round(x, 3) for x in g],
        "h": [round(x, 3) for x in h],
        "extrapolated": not (VALID_FROM <= date <= VALID_TO),
    }


def model_for(year, month=1) -> dict | None:
    """The IGRF-12 coefficients for a mission date, or None if the date is unusable."""
    try:
        y = int(year)
    except (TypeError, ValueError):
        return None
    if not 1000 <= y <= 3000:
        return None
    return dict(_model_for_date(round(decimal_year(y, month), 4)))
