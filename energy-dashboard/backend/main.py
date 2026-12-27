"""
Backend of the energy dashboard: a FastAPI app that

- imports new source files in the background (see data_loader.py),
- serves the measurements as JSON under /api/...,
- serves the dashboard itself (frontend/) under / and /static.

Start it from the backend folder:
    python -m uvicorn main:app --port 8000
"""

import asyncio
import csv
import logging
import re
import sqlite3

from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from config import FORECAST_CSV, FRONTEND_DIR, IMPORT_INTERVAL_MINUTES, TARGET_DB, TIMEZONE
from data_loader import run_import


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s"
)

logger = logging.getLogger("dashboard")

LOCAL_TZ = ZoneInfo(TIMEZONE)


# ==========================================
# Automatic import
# ==========================================

# State of the background import, reported by /api/status
import_state = {
    "data_version": 0,        # goes up whenever an import added data
    "last_check": None,       # ISO time of the last finished check
    "last_import": None,      # ISO time of the last check that imported data
    "running": False,
    "last_error": None
}


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


async def import_loop():
    """Look for new source files at startup and then every few minutes."""

    while True:
        import_state["running"] = True

        try:
            # The import blocks, so it runs in a thread and the API stays responsive
            result = await asyncio.to_thread(run_import)

            if result["imported"] > 0:
                import_state["data_version"] += 1
                import_state["last_import"] = _now_iso()

            import_state["last_error"] = None

        except Exception as error:
            logger.exception("Automatic import failed")
            import_state["last_error"] = str(error)

        finally:
            import_state["running"] = False
            import_state["last_check"] = _now_iso()

        await asyncio.sleep(IMPORT_INTERVAL_MINUTES * 60)


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(import_loop())
    yield
    task.cancel()


app = FastAPI(
    title="Energy Management Dashboard API",
    description="API for campus energy measurements",
    version="1.0",
    lifespan=lifespan
)

# Compress JSON responses (measurement data shrinks to about a fifth)
app.add_middleware(GZipMiddleware, minimum_size=1000)


# ==========================================
# Database helpers
# ==========================================

def get_connection():
    if not TARGET_DB.exists():
        raise HTTPException(
            status_code=503,
            detail="Energy database not found. The first import may still be running."
        )

    conn = sqlite3.connect(TARGET_DB, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def _data_version():
    """Changes whenever new data was imported, here or by a manual import."""

    wal = TARGET_DB.with_name(TARGET_DB.name + "-wal")

    return (
        import_state["data_version"],
        TARGET_DB.stat().st_mtime if TARGET_DB.exists() else None,
        wal.stat().st_mtime if wal.exists() else None
    )


# Results that only change with an import, e.g. the list of days
_cache = {}


def cached(key, compute):
    """Return compute(), reusing the last result until new data is imported."""

    version = _data_version()
    entry = _cache.get(key)

    if entry is None or entry[0] != version:
        entry = (version, compute())
        _cache[key] = entry

    return entry[1]


def _distinct_values(conn, column, where="", params=()):
    """
    Distinct values of the first primary-key columns of measurements_1min.

    Jumps from one value to the next through the primary-key index instead of
    reading every row (DISTINCT would scan more than a million rows).
    """

    values = []
    last = ""

    while True:
        row = conn.execute(
            f"SELECT MIN({column}) FROM measurements_1min "
            f"WHERE {where} {column} > ?",
            (*params, last)
        ).fetchone()

        if row[0] is None:
            return values

        last = row[0]
        values.append(last)


def _split_parameters(parameters: str):
    names = [p.strip() for p in parameters.split(",") if p.strip()]

    if not names:
        raise HTTPException(status_code=400, detail="No parameters given.")

    return names


def _parse_day(value: str, name: str):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{name} must be YYYY-MM-DD.")


# Longest time range one request may ask for
MAX_RANGE_DAYS = 400


def _range_bounds(day, first, last, start=None, end=None):
    """
    Start and end (Unix seconds, end excluded) of the requested time range:
    - start and end as Unix seconds (any window, e.g. the last 3 hours), or
    - whole calendar days in local time: one day, or `first` to `last`
      (both included).
    Returns (start, end, first_day, last_day); the days are local dates.
    """

    if start is not None or end is not None:
        if start is None or end is None:
            raise HTTPException(status_code=400, detail="Give both start and end.")

        if end <= start:
            raise HTTPException(status_code=400, detail="end must be after start.")

        if end - start > MAX_RANGE_DAYS * 86400:
            raise HTTPException(
                status_code=400,
                detail=f"The time range may cover at most {MAX_RANGE_DAYS} days."
            )

        return (
            start,
            end,
            datetime.fromtimestamp(start, LOCAL_TZ).date(),
            datetime.fromtimestamp(end - 1, LOCAL_TZ).date()
        )

    if day:
        first = last = day

    if not first or not last:
        raise HTTPException(status_code=400, detail="Give day, or from and to.")

    first_day = _parse_day(first, "from")
    last_day = _parse_day(last, "to")

    if last_day < first_day:
        raise HTTPException(status_code=400, detail="to must not be before from.")

    if (last_day - first_day).days >= MAX_RANGE_DAYS:
        raise HTTPException(
            status_code=400,
            detail=f"The time range may cover at most {MAX_RANGE_DAYS} days."
        )

    start = datetime.combine(first_day, datetime.min.time(), LOCAL_TZ)
    end = datetime.combine(last_day + timedelta(days=1), datetime.min.time(), LOCAL_TZ)

    return int(start.timestamp()), int(end.timestamp()), first_day, last_day


# Averaging steps (seconds) for long ranges, finest first
STEPS = (60, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400)


def _choose_step(start, end, finest, max_points):
    """Finest step (at least `finest`) that keeps a line below max_points."""

    for step in STEPS:
        if step >= finest and (end - start) / step <= max_points:
            return step

    return STEPS[-1]


def _bucket(ts, start, step):
    """Start of the averaging step that contains ts (steps begin at start)."""

    return start + (ts - start) // step * step


def _load_days(meter, names, table):
    """
    Days (local time) on which any of the parameters has data, and the first
    and latest timestamp (for windows like "the last 3 hours").
    """

    conn = get_connection()

    try:
        hours = set()

        # Hour buckets are enough: local day boundaries fall on full hours
        for name in names:
            hours.update(
                row[0] for row in conn.execute(
                    f"SELECT DISTINCT ts / 3600 FROM {table} "
                    "WHERE meter = ? AND parameter = ?",
                    (meter, name)
                )
            )

        days = {
            datetime.fromtimestamp(hour * 3600, LOCAL_TZ).date().isoformat()
            for hour in hours
        }

        # Separate MIN and MAX queries: each is a single index lookup
        firsts, latests = [], []

        for name in names:
            where = f"FROM {table} WHERE meter = ? AND parameter = ?"
            firsts.append(conn.execute(f"SELECT MIN(ts) {where}", (meter, name)).fetchone()[0])
            latests.append(conn.execute(f"SELECT MAX(ts) {where}", (meter, name)).fetchone()[0])

        firsts = [ts for ts in firsts if ts is not None]
        latests = [ts for ts in latests if ts is not None]

        return {
            "days": sorted(days),
            "first": min(firsts) if firsts else None,
            "latest": max(latests) if latests else None
        }

    finally:
        conn.close()


# ==========================================
# API: status, meters, regular measurements
# ==========================================

@app.get("/api/status")
def get_status():
    """Lets the dashboard notice new data without downloading anything else."""

    return {
        "version": "-".join(str(part) for part in _data_version()),
        "last_check": import_state["last_check"],
        "last_import": import_state["last_import"],
        "importing": import_state["running"],
        "error": import_state["last_error"],
        "check_interval_minutes": IMPORT_INTERVAL_MINUTES
    }


@app.get("/api/meters")
def get_meters():
    """All meter IDs, e.g. {"meters": ["R2115", "R2239"]}."""

    def load():
        conn = get_connection()
        try:
            return {"meters": _distinct_values(conn, "meter")}
        finally:
            conn.close()

    return cached(("meters",), load)


@app.get("/api/parameters")
def get_parameters(meter: str):
    """Parameters measured by a meter, with units, and whether it has harmonics."""

    def load():
        conn = get_connection()

        try:
            units = {
                row["parameter"]: row["unit"] or ""
                for row in conn.execute(
                    "SELECT parameter, unit FROM measurement_parameters"
                )
            }

            names = _distinct_values(conn, "parameter", "meter = ? AND", (meter,))

            return {
                "parameters": [
                    {"name": name, "unit": units.get(name, "")}
                    for name in names
                ],
                "harmonics": {
                    kind: _has_harmonics(conn, meter, kind)
                    for kind in HARMONIC_KINDS
                }
            }

        finally:
            conn.close()

    return cached(("parameters", meter), load)


@app.get("/api/days")
def get_days(meter: str, parameters: str):
    """Days with data for any of the comma-separated parameters."""

    names = tuple(sorted(_split_parameters(parameters)))

    return cached(
        ("days", meter, names),
        lambda: _load_days(meter, names, "measurements_1min")
    )


# At most this many points per line; longer ranges are averaged
MAX_SERIES_POINTS = 3000


def _round(value, digits=4):
    return None if value is None else round(value, digits)


def _average_steps(rows, start, step):
    """[[ts, value], ...] sorted by ts -> averages per step (60 = unchanged)."""

    if step == 60:
        return [[ts, _round(value)] for ts, value in rows]

    result = []
    bucket = total = count = None

    for ts, value in rows:
        b = _bucket(ts, start, step)

        if b != bucket:
            if bucket is not None:
                result.append([bucket, _round(total / count) if count else None])
            bucket, total, count = b, 0.0, 0

        if value is not None:
            total += value
            count += 1

    if bucket is not None:
        result.append([bucket, _round(total / count) if count else None])

    return result


@app.get("/api/series")
def get_series(
    meter: str,
    parameters: str,
    day: str | None = None,
    first: str | None = Query(None, alias="from"),
    last: str | None = Query(None, alias="to"),
    start: int | None = None,
    end: int | None = None
):
    """
    Several parameters of one meter for one day (day=YYYY-MM-DD), a range
    of days (from=...&to=..., both included) or any window in Unix seconds
    (start=...&end=..., end excluded) in one response.

    Each series is a list of [timestamp, value] pairs, to keep the JSON small.
    Ranges longer than about two days are averaged: `step` gives the length of
    one point in seconds (60 = the stored 1-minute values), and each timestamp
    is the start of its step. `stats` (average, minimum, maximum, first and
    latest value, number
    of values) is always computed from the 1-minute values.
    """

    names = _split_parameters(parameters)
    start, end, first_day, last_day = _range_bounds(day, first, last, start, end)
    step = _choose_step(start, end, 60, MAX_SERIES_POINTS)

    conn = get_connection()

    try:
        placeholders = ",".join("?" * len(names))

        units = {
            row["parameter"]: row["unit"] or ""
            for row in conn.execute(
                "SELECT parameter, unit FROM measurement_parameters "
                f"WHERE parameter IN ({placeholders})",
                names
            )
        }

        series = {}

        for name in names:
            # One pass over the 1-minute values; reading them is the slow part
            rows = conn.execute(
                "SELECT ts, avg FROM measurements_1min "
                "WHERE meter = ? AND parameter = ? AND ts >= ? AND ts < ? "
                "ORDER BY ts",
                (meter, name, start, end)
            ).fetchall()

            values = [value for _, value in rows if value is not None]

            series[name] = {
                "unit": units.get(name, ""),
                "data": _average_steps(rows, start, step),
                "stats": {
                    "count": len(values),
                    "avg": _round(sum(values) / len(values)) if values else None,
                    "min": _round(min(values)) if values else None,
                    "max": _round(max(values)) if values else None,
                    "first": _round(values[0]) if values else None,
                    "latest": _round(values[-1]) if values else None
                }
            }

        return {
            "meter": meter,
            "from": first_day.isoformat(),
            "to": last_day.isoformat(),
            "start": start,
            "end": end,
            "step": step,
            "series": series
        }

    finally:
        conn.close()


# ==========================================
# API: harmonics
# ==========================================

# u: voltage harmonics (u_l1n_h05_v), i: current harmonics (i_l1_h05_a)
HARMONIC_KINDS = {
    "u": {
        "prefix": "u_",
        "pattern": re.compile(r"^u_l([123])n_h(\d+)_v$"),
        "phases": {"1": "L1", "2": "L2", "3": "L3"},
        "fundamentals": ("u_l1n_h01_v", "u_l2n_h01_v", "u_l3n_h01_v"),
        "unit": "V"
    },
    "i": {
        "prefix": "i_",
        "pattern": re.compile(r"^i_(l1|l2|l3|n)_h(\d+)_a$"),
        "phases": {"l1": "L1", "l2": "L2", "l3": "L3", "n": "N"},
        "fundamentals": ("i_l1_h01_a", "i_l2_h01_a", "i_l3_h01_a", "i_n_h01_a"),
        "unit": "A"
    }
}


def _harmonic_kind(kind):
    if kind not in HARMONIC_KINDS:
        raise HTTPException(status_code=400, detail="kind must be 'u' or 'i'.")

    return HARMONIC_KINDS[kind]


def _prefix_range(prefix):
    """'u_' -> ('u_', 'u`'): every text starting with the prefix lies in between."""

    return prefix, prefix[:-1] + chr(ord(prefix[-1]) + 1)


def _has_harmonics(conn, meter, kind):
    low, high = _prefix_range(HARMONIC_KINDS[kind]["prefix"])

    try:
        row = conn.execute(
            "SELECT 1 FROM harmonics_10min "
            "WHERE meter = ? AND parameter >= ? AND parameter < ? LIMIT 1",
            (meter, low, high)
        ).fetchone()
    except sqlite3.OperationalError:
        # Table does not exist yet (first import still running)
        return False

    return row is not None


@app.get("/api/harmonics/days")
def get_harmonic_days(meter: str, kind: str):
    """Days with harmonics data (the fundamental of each phase is enough)."""

    spec = _harmonic_kind(kind)

    return cached(
        ("harmonic_days", meter, kind),
        lambda: _load_days(meter, spec["fundamentals"], "harmonics_10min")
    )


# At most this many points per harmonic line: up to 8 days stay 10-minute values
MAX_HARMONIC_POINTS = 1200


def _summary(values, fundamentals):
    """Average and maximum of one order, absolute and in % of the fundamental."""

    absolute = [v for v in values.values() if v is not None]
    percent = [
        v / fundamentals[ts] * 100
        for ts, v in values.items()
        if v is not None and (fundamentals.get(ts) or 0) > 0
    ]

    def stats(items):
        if not items:
            return None, None
        return round(sum(items) / len(items), 5), round(max(items), 5)

    avg, maximum = stats(absolute)
    avg_pct, max_pct = stats(percent)

    return {"avg": avg, "max": maximum, "avg_pct": avg_pct, "max_pct": max_pct}


@app.get("/api/harmonics")
def get_harmonics(
    meter: str,
    kind: str,
    day: str | None = None,
    first: str | None = Query(None, alias="from"),
    last: str | None = Query(None, alias="to"),
    start: int | None = None,
    end: int | None = None
):
    """
    All harmonics of one kind for one meter, for one day (day=YYYY-MM-DD),
    a range of days (from=...&to=..., both included) or any window in Unix
    seconds (start=...&end=..., end excluded).

    phases["L1"]["5"][k] is the 5th harmonic of L1 at timestamps[k]
    (null if missing). These are the 10-minute values (step = 600) for up to
    about 8 days; longer ranges are averaged to coarser steps.

    summary["L1"]["5"] holds average and maximum over the whole range,
    absolute and in % of the fundamental, always from the 10-minute values.
    `intervals` is the number of 10-minute intervals in the range.
    """

    spec = _harmonic_kind(kind)
    start, end, first_day, last_day = _range_bounds(day, first, last, start, end)
    step = _choose_step(start, end, 600, MAX_HARMONIC_POINTS)
    low, high = _prefix_range(spec["prefix"])

    conn = get_connection()

    try:
        rows = conn.execute(
            "SELECT parameter, ts, avg FROM harmonics_10min "
            "WHERE meter = ? AND parameter >= ? AND parameter < ? "
            "AND ts >= ? AND ts < ?",
            (meter, low, high, start, end)
        ).fetchall()
    finally:
        conn.close()

    # (phase, order) -> {ts: value}; parameter names are parsed once each
    values = {}
    keys = {}
    raw_timestamps = set()

    for parameter, ts, value in rows:
        if parameter not in keys:
            match = spec["pattern"].match(parameter)
            keys[parameter] = (
                (spec["phases"][match.group(1)], str(int(match.group(2))))
                if match else None
            )

        key = keys[parameter]

        if key is None:
            continue

        raw_timestamps.add(ts)
        values.setdefault(key, {})[ts] = value

    # Points of the time line: the 10-minute values, or averages of longer steps
    if step == 600:
        timestamps = sorted(raw_timestamps)
    else:
        timestamps = sorted({_bucket(ts, start, step) for ts in raw_timestamps})

    position = {ts: k for k, ts in enumerate(timestamps)}

    phases = {}
    summary = {}

    for (phase, order), by_time in values.items():
        fundamentals = values.get((phase, "1"), {})
        summary.setdefault(phase, {})[order] = _summary(by_time, fundamentals)

        if step == 600:
            line = [None] * len(timestamps)
            for ts, value in by_time.items():
                line[position[ts]] = _round(value, 5)
        else:
            sums = [0.0] * len(timestamps)
            counts = [0] * len(timestamps)
            for ts, value in by_time.items():
                if value is not None:
                    k = position[_bucket(ts, start, step)]
                    sums[k] += value
                    counts[k] += 1
            line = [
                round(s / c, 5) if c else None
                for s, c in zip(sums, counts)
            ]

        phases.setdefault(phase, {})[order] = line

    return {
        "meter": meter,
        "kind": kind,
        "from": first_day.isoformat(),
        "to": last_day.isoformat(),
        "start": start,
        "end": end,
        "unit": spec["unit"],
        "step": step,
        "intervals": len(raw_timestamps),
        "timestamps": timestamps,
        "phases": phases,
        "summary": summary
    }


# ==========================================
# API: forecast
# ==========================================

# Targets predicted by forecast/scripts/lgbm_forecast.py, in forecast/forecast.csv
FORECAST_TARGETS = ["p_total_w", "pf_total", "thd_i_n_pct"]


def _load_forecast():
    """Rows of forecast/forecast.csv, grouped by meter and sorted by time."""

    by_meter = {}

    with open(FORECAST_CSV, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            point = {"ts": int(datetime.fromisoformat(row["time_utc"]).timestamp())}

            for target in FORECAST_TARGETS:
                value = row.get(f"{target}_pred")
                if value not in (None, ""):
                    point[target] = float(value)

            by_meter.setdefault(row["meter"], []).append(point)

    for rows in by_meter.values():
        rows.sort(key=lambda row: row["ts"])

    return by_meter


@app.get("/api/forecast")
def get_forecast(meter: str):
    """Predicted p_total_w, pf_total and thd_i_n_pct for the coming days.

    Written by forecast/scripts/lgbm_forecast.py to forecast/forecast.csv, outside
    this dashboard's own import pipeline; `generated_at` is that file's own
    modification time, not an import timestamp.
    """

    if not FORECAST_CSV.exists():
        raise HTTPException(
            status_code=503,
            detail="No forecast file yet. Run forecast/scripts/lgbm_forecast.py to create forecast/forecast.csv."
        )

    by_meter = cached(("forecast", FORECAST_CSV.stat().st_mtime), _load_forecast)

    return {
        "meter": meter,
        "generated_at": datetime.fromtimestamp(FORECAST_CSV.stat().st_mtime, timezone.utc).isoformat(),
        "targets": FORECAST_TARGETS,
        "points": by_meter.get(meter, [])
    }


# ==========================================
# Dashboard
# ==========================================

app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")


@app.get("/")
def dashboard():
    return FileResponse(FRONTEND_DIR / "index.html")
