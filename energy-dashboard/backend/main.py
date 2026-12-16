"""
Backend of the energy dashboard: a FastAPI app that

- imports new source files in the background (see data_loader.py),
- serves the measurements as JSON under /api/...,
- serves the dashboard itself (frontend/) under / and /static.

Start it from the backend folder:
    python -m uvicorn main:app --port 8000
"""

import asyncio
import logging
import re
import sqlite3

from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from config import FRONTEND_DIR, IMPORT_INTERVAL_MINUTES, TARGET_DB, TIMEZONE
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


def _day_bounds(day: str):
    """Start and end (Unix seconds) of a calendar day in local time."""

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(status_code=400, detail="day must be YYYY-MM-DD.")

    start = datetime(d.year, d.month, d.day, tzinfo=LOCAL_TZ)
    end = datetime.combine(d + timedelta(days=1), datetime.min.time(), LOCAL_TZ)

    return int(start.timestamp()), int(end.timestamp())


def _load_days(meter, names, table):
    """Days (local time) on which any of the parameters has data."""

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

        return {"days": sorted(days)}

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


@app.get("/api/series")
def get_series(meter: str, parameters: str, day: str):
    """
    Several parameters of one meter for one day (YYYY-MM-DD) in one response.

    Each series is a list of [timestamp, value] pairs, to keep the JSON small.
    """

    names = _split_parameters(parameters)
    start, end = _day_bounds(day)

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
            rows = conn.execute(
                "SELECT ts, avg FROM measurements_1min "
                "WHERE meter = ? AND parameter = ? AND ts >= ? AND ts < ? "
                "ORDER BY ts",
                (meter, name, start, end)
            ).fetchall()

            series[name] = {
                "unit": units.get(name, ""),
                "data": [
                    [ts, None if value is None else round(value, 4)]
                    for ts, value in rows
                ]
            }

        return {"meter": meter, "day": day, "series": series}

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


@app.get("/api/harmonics")
def get_harmonics(meter: str, kind: str, day: str):
    """
    All harmonics of one kind for one meter and day (10-minute values).

    phases["L1"]["5"][k] is the 5th harmonic of L1 at timestamps[k]
    (null if missing).
    """

    spec = _harmonic_kind(kind)
    start, end = _day_bounds(day)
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

    timestamps = sorted({row["ts"] for row in rows})
    position = {ts: k for k, ts in enumerate(timestamps)}

    phases = {}

    for parameter, ts, value in rows:
        match = spec["pattern"].match(parameter)

        if not match:
            continue

        phase = spec["phases"][match.group(1)]
        order = str(int(match.group(2)))

        values = phases.setdefault(phase, {}).setdefault(
            order, [None] * len(timestamps)
        )
        values[position[ts]] = None if value is None else round(value, 5)

    return {
        "meter": meter,
        "kind": kind,
        "day": day,
        "unit": spec["unit"],
        "timestamps": timestamps,
        "phases": phases
    }


# ==========================================
# Dashboard
# ==========================================

app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")


@app.get("/")
def dashboard():
    return FileResponse(FRONTEND_DIR / "index.html")
