from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Request

from auth.service import get_session
from audit.service import log_action
from .service import generate_pq_report, generate_alarm_report, generate_audit_report

_TZ = ZoneInfo("Europe/Berlin")

router = APIRouter(tags=["reports"])


def _token(request: Request) -> str:
    auth = request.headers.get("Authorization", "")
    return auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""


def _parse_range(start: str, end: str):
    """Parse ISO date/datetime strings into (start_ts, end_ts) Unix timestamps.

    When the end value is a bare date (e.g. "2026-12-07") with no time component
    the range is extended to 23:59:59 of that day so the full day is included in
    the report — matching the typical user expectation of "include that day".
    """
    try:
        s = datetime.fromisoformat(start)
        e = datetime.fromisoformat(end)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format — use ISO 8601")
    if s.tzinfo is None:
        s = s.replace(tzinfo=_TZ)
    if e.tzinfo is None:
        e = e.replace(tzinfo=_TZ)
        if e.hour == 0 and e.minute == 0 and e.second == 0:
            e = e + timedelta(hours=23, minutes=59, seconds=59)
    if e <= s:
        raise HTTPException(status_code=400, detail="end must be after start")
    return int(s.timestamp()), int(e.timestamp())


@router.get("/reports/pq")
def pq_report(
    request: Request,
    meter: str = Query(...),
    start: str = Query(..., description="ISO date, e.g. 2026-11-30"),
    end:   str = Query(..., description="ISO date, e.g. 2026-12-07"),
):
    start_ts, end_ts = _parse_range(start, end)
    result = generate_pq_report(meter, start_ts, end_ts)
    session = get_session(_token(request))
    username = session["username"] if session else "unknown"
    log_action(username, "report_generated",
               f"PQ Report — meter {meter} ({start} → {end})",
               request.client.host if request.client else None)
    return result


@router.get("/reports/alarm")
def alarm_report(
    request: Request,
    meters: str = Query(..., description="Comma-separated meter IDs"),
    start:  str = Query(...),
    end:    str = Query(...),
):
    meter_list = [m.strip() for m in meters.split(",") if m.strip()]
    if not meter_list:
        raise HTTPException(status_code=400, detail="Provide at least one meter")
    start_ts, end_ts = _parse_range(start, end)
    result = generate_alarm_report(meter_list, start_ts, end_ts)
    session = get_session(_token(request))
    username = session["username"] if session else "unknown"
    log_action(username, "report_generated",
               f"Alarm Report — meters {', '.join(meter_list)} ({start} → {end})",
               request.client.host if request.client else None)
    return result


@router.get("/reports/audit")
def audit_report(
    request: Request,
    start: str = Query(...),
    end:   str = Query(...),
):
    start_ts, end_ts = _parse_range(start, end)
    result = generate_audit_report(start_ts, end_ts)
    session = get_session(_token(request))
    username = session["username"] if session else "unknown"
    log_action(username, "report_generated",
               f"Audit Report ({start} → {end})",
               request.client.host if request.client else None)
    return result
