import os
import time
from datetime import date, datetime, timedelta
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query

from config import DB_PATH
from .service import (
    fetch_days, fetch_harmonic_days, fetch_harmonics, fetch_harmonics_detail,
    fetch_history, fetch_live, fetch_meters, fetch_parameters, fetch_series,
    fetch_sync_status,
)

_LOCAL_TZ = ZoneInfo("Europe/Berlin")


def _resolve_range(day: Optional[str], start: Optional[str], end: Optional[str]):
    """Return (start_ts, end_ts) from either a day string or start/end ISO strings.

    Callers supply either ?day=YYYY-MM-DD (whole day) or ?start=…&end=… (custom range).
    Naive datetimes are assumed to be Europe/Berlin local time.
    """
    if start and end:
        s = datetime.fromisoformat(start)
        e = datetime.fromisoformat(end)
        if s.tzinfo is None:
            s = s.replace(tzinfo=_LOCAL_TZ)
        if e.tzinfo is None:
            e = e.replace(tzinfo=_LOCAL_TZ)
        return int(s.timestamp()), int(e.timestamp())
    if day:
        d = date.fromisoformat(day)
        s = datetime(d.year, d.month, d.day, tzinfo=_LOCAL_TZ)
        e = datetime.combine(d + timedelta(days=1), datetime.min.time(), _LOCAL_TZ)
        return int(s.timestamp()), int(e.timestamp())
    raise HTTPException(status_code=400, detail="Provide 'day' or both 'start' and 'end'")

router = APIRouter(tags=["data"])


# ── existing endpoints ─────────────────────────────────────────────────────────

@router.get("/live")
def live():
    return fetch_live()


@router.get("/meters")
def meters():
    return fetch_meters()


@router.get("/parameters")
def parameters(meter: str = Query(default=None)):
    return fetch_parameters(meter)


@router.get("/data/{meter}/{parameter}")
def history(
    meter: str,
    parameter: str,
    from_ts: int = Query(default=None),
    to_ts: int   = Query(default=None),
):
    now = int(time.time())
    return fetch_history(meter, parameter, from_ts or now - 86400, to_ts or now)


# ── day-based endpoints (used by frontend charts) ─────────────────────────────
# IMPORTANT: specific paths (/harmonics/days, /harmonics) must come before
# the path-param route (/harmonics/{meter}) so FastAPI doesn't swallow them.

@router.get("/days")
def days(meter: str, parameters: str):
    names = [p.strip() for p in parameters.split(",") if p.strip()]
    if not names:
        raise HTTPException(status_code=400, detail="No parameters given")
    return {"days": fetch_days(meter, names)}


@router.get("/series")
def series(
    meter: str,
    parameters: str,
    day:   Optional[str] = Query(default=None),
    start: Optional[str] = Query(default=None),
    end:   Optional[str] = Query(default=None),
):
    names = [p.strip() for p in parameters.split(",") if p.strip()]
    if not names:
        raise HTTPException(status_code=400, detail="No parameters given")
    start_ts, end_ts = _resolve_range(day, start, end)
    return fetch_series(meter, names, start_ts, end_ts)


@router.get("/harmonics/days")
def harmonic_days(meter: str, kind: str):
    return {"days": fetch_harmonic_days(meter, kind)}


@router.get("/harmonics")
def harmonics_detail(meter: str, kind: str, day: str):
    return fetch_harmonics_detail(meter, kind, day)


@router.get("/harmonics/{meter}")
def harmonics_range(
    meter: str,
    from_ts: int = Query(default=None),
    to_ts: int   = Query(default=None),
):
    now = int(time.time())
    return fetch_harmonics(meter, from_ts or now - 86400, to_ts or now)


@router.get("/status")
def status():
    return fetch_sync_status()
