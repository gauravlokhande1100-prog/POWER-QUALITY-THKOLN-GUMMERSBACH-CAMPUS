import re
import sqlite3
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from config import DB_PATH

LOCAL_TZ = ZoneInfo("Europe/Berlin")

# Supported harmonic kinds: "u" = voltage harmonics, "i" = current harmonics.
# Each entry describes how to find columns in harmonics_10min and which phase labels to use.
HARMONIC_KINDS = {
    "u": {
        "prefix":       "u_",
        "pattern":      re.compile(r"^u_l([123])n_h(\d+)_v$"),
        "phases":       {"1": "L1", "2": "L2", "3": "L3"},
        "fundamentals": ("u_l1n_h01_v", "u_l2n_h01_v", "u_l3n_h01_v"),
        "unit":         "V",
    },
    "i": {
        "prefix":       "i_",
        "pattern":      re.compile(r"^i_(l1|l2|l3|n)_h(\d+)_a$"),
        "phases":       {"l1": "L1", "l2": "L2", "l3": "L3", "n": "N"},
        "fundamentals": ("i_l1_h01_a", "i_l2_h01_a", "i_l3_h01_a", "i_n_h01_a"),
        "unit":         "A",
    },
}


def get_conn():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def _day_bounds(day: str):
    d = date.fromisoformat(day)
    start = datetime(d.year, d.month, d.day, tzinfo=LOCAL_TZ)
    end   = datetime.combine(d + timedelta(days=1), datetime.min.time(), LOCAL_TZ)
    return int(start.timestamp()), int(end.timestamp())


def _prefix_range(prefix: str):
    # Returns (low, high) suitable for a SQLite "parameter >= low AND parameter < high"
    # range scan, exploiting ASCII ordering of column names (e.g. "u_" → ("u_", "u`")).
    return prefix, prefix[:-1] + chr(ord(prefix[-1]) + 1)


# ── existing endpoints ─────────────────────────────────────────────────────────

def fetch_live():
    with get_conn() as conn:
        try:
            values = conn.execute(
                "SELECT meter, parameter, ts, value FROM live_values"
            ).fetchall()
            meters = conn.execute(
                "SELECT meter, online, newest_utc, age_s FROM meters_online"
            ).fetchall()
            row = conn.execute(
                "SELECT MAX(ts) FROM live_values"
            ).fetchone()
            live_db_ts = row[0] if row else None
            return {
                "values":     [dict(r) for r in values],
                "meters":     [dict(r) for r in meters],
                "latest_ts":  live_db_ts,
            }
        except Exception:
            return {"values": [], "meters": [], "latest_ts": None}


def fetch_sync_status():
    TZ = ZoneInfo("Europe/Berlin")

    def fmt(ts):
        if ts is None:
            return None
        from datetime import datetime
        return datetime.fromtimestamp(ts, tz=TZ).strftime("%Y-%m-%d %H:%M:%S %Z")

    with get_conn() as conn:
        # Latest live values timestamp
        row = conn.execute("SELECT MAX(ts) FROM live_values").fetchone()
        live_values_ts = row[0] if row else None

        # Latest measurements_1min timestamp
        row = conn.execute("SELECT MAX(ts) FROM measurements_1min").fetchone()
        measurements_ts = row[0] if row else None

        # Per-meter status from meters_online
        meters = conn.execute(
            "SELECT meter, newest_utc, age_s, online, updated_at FROM meters_online ORDER BY meter"
        ).fetchall()

    import time
    now = int(time.time())

    return {
        "now":                      fmt(now),
        "live_values_last_ts":      fmt(live_values_ts),
        "live_values_age_s":        (now - live_values_ts) if live_values_ts else None,
        "measurements_last_ts":     fmt(measurements_ts),
        "measurements_age_s":       (now - measurements_ts) if measurements_ts else None,
        "meters": [
            {
                "meter":      r["meter"],
                "newest_utc": fmt(r["newest_utc"]),
                "age_s":      r["age_s"],
                "online":     bool(r["online"]),
                "updated_at": r["updated_at"],
            }
            for r in meters
        ],
    }


def fetch_history(meter: str, parameter: str, from_ts: int, to_ts: int):
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT ts, avg, min, max FROM measurements_1min
            WHERE meter = ? AND parameter = ? AND ts BETWEEN ? AND ?
            ORDER BY ts
        """, (meter, parameter, from_ts, to_ts)).fetchall()
    return [dict(r) for r in rows]


def fetch_harmonics(meter: str, from_ts: int, to_ts: int):
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT parameter, ts, avg FROM harmonics_10min
            WHERE meter = ? AND ts BETWEEN ? AND ?
            ORDER BY ts, parameter
        """, (meter, from_ts, to_ts)).fetchall()
    return [dict(r) for r in rows]


def fetch_meters():
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT DISTINCT meter FROM measurements_1min ORDER BY meter"
        ).fetchall()
    return [r["meter"] for r in rows]


def fetch_parameters(meter: str = None):
    with get_conn() as conn:
        if meter:
            names = {r[0] for r in conn.execute(
                "SELECT DISTINCT parameter FROM measurements_1min WHERE meter = ?", (meter,)
            )}
            rows = [r for r in conn.execute(
                "SELECT parameter, unit FROM measurement_parameters ORDER BY parameter"
            ) if r["parameter"] in names]
        else:
            rows = conn.execute(
                "SELECT parameter, unit FROM measurement_parameters ORDER BY parameter"
            ).fetchall()
    return [dict(r) for r in rows]


# ── Hanna-compatible endpoints ─────────────────────────────────────────────────

def fetch_days(meter: str, parameters: list) -> list:
    with get_conn() as conn:
        hours = set()
        for name in parameters:
            for row in conn.execute(
                "SELECT DISTINCT ts / 3600 FROM measurements_1min "
                "WHERE meter = ? AND parameter = ?",
                (meter, name)
            ):
                hours.add(row[0])
    days = {
        datetime.fromtimestamp(h * 3600, LOCAL_TZ).date().isoformat()
        for h in hours
    }
    return sorted(days)


def fetch_series(meter: str, parameters: list, start_ts: int, end_ts: int) -> dict:
    with get_conn() as conn:
        units = {
            r["parameter"]: r["unit"] or ""
            for r in conn.execute("SELECT parameter, unit FROM measurement_parameters")
        }
        series = {}
        for name in parameters:
            rows = conn.execute(
                "SELECT ts, avg FROM measurements_1min "
                "WHERE meter = ? AND parameter = ? AND ts >= ? AND ts < ? "
                "ORDER BY ts",
                (meter, name, start_ts, end_ts)
            ).fetchall()
            series[name] = {
                "unit": units.get(name, ""),
                "data": [[r["ts"], None if r["avg"] is None else round(r["avg"], 4)]
                         for r in rows],
            }
    return {"meter": meter, "series": series}


def fetch_harmonic_days(meter: str, kind: str) -> list:
    spec = HARMONIC_KINDS.get(kind)
    if not spec:
        return []
    with get_conn() as conn:
        hours = set()
        for name in spec["fundamentals"]:
            for row in conn.execute(
                "SELECT DISTINCT ts / 3600 FROM harmonics_10min "
                "WHERE meter = ? AND parameter = ?",
                (meter, name)
            ):
                hours.add(row[0])
    days = {
        datetime.fromtimestamp(h * 3600, LOCAL_TZ).date().isoformat()
        for h in hours
    }
    return sorted(days)


def fetch_harmonics_detail(meter: str, kind: str, day: str) -> dict:
    spec = HARMONIC_KINDS.get(kind)
    if not spec:
        return {}
    start, end = _day_bounds(day)
    low, high = _prefix_range(spec["prefix"])

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT parameter, ts, avg FROM harmonics_10min "
            "WHERE meter = ? AND parameter >= ? AND parameter < ? "
            "AND ts >= ? AND ts < ?",
            (meter, low, high, start, end)
        ).fetchall()

    timestamps = sorted({r["ts"] for r in rows})
    # Map each timestamp to its column index so values land in the right slot
    position   = {ts: k for k, ts in enumerate(timestamps)}
    phases: dict = {}

    for r in rows:
        match = spec["pattern"].match(r["parameter"])
        if not match:
            continue
        phase  = spec["phases"][match.group(1)]
        order  = str(int(match.group(2)))
        bucket = phases.setdefault(phase, {}).setdefault(order, [None] * len(timestamps))
        v = r["avg"]
        bucket[position[r["ts"]]] = None if v is None else round(v, 5)

    return {
        "meter":      meter,
        "kind":       kind,
        "day":        day,
        "unit":       spec["unit"],
        "timestamps": timestamps,
        "phases":     phases,
    }
