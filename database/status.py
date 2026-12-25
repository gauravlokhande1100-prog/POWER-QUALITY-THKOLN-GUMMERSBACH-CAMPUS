"""CLI utility that prints a human-readable health snapshot of energy.db.

Shows sync freshness, latest measurement timestamps, imported file count,
table row counts, and per-meter online status.  Run directly:
    python status.py
"""

import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from config import DB_PATH


def ts_to_local(ts):
    if ts is None:
        return "—"
    try:
        return datetime.fromtimestamp(int(ts), tz=timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")
    except (ValueError, TypeError):
        return str(ts).replace("T", " ")[:19]


def ago(dt_str):
    """Return seconds since a datetime string (UTC), or None."""
    if not dt_str:
        return None
    try:
        dt = datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int((datetime.now(timezone.utc) - dt).total_seconds())
    except Exception:
        return None


def sync_status(seconds, threshold=90):
    """Return a status label based on how long ago the last update was.

    threshold is the expected update interval in seconds.  Live sync fires every
    60 s (threshold=90), daily sync every POLL_SECONDS ≈ 60 s (threshold=5400).
    """
    if seconds is None:
        return "UNKNOWN"
    if seconds < threshold:
        return "RUNNING  ✓"
    if seconds < threshold * 2:
        return "SLOW     ?"
    return "STOPPED  ✗"


def fmt_ago(seconds):
    if seconds is None:
        return "—"
    if seconds < 60:
        return f"{seconds}s ago"
    if seconds < 3600:
        return f"{seconds // 60}m {seconds % 60}s ago"
    return f"{seconds // 3600}h {(seconds % 3600) // 60}m ago"


def main():
    if not DB_PATH.exists():
        print("energy.db not found. Run sync.py first.")
        return

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print("=" * 55)
    print(f"  PQ Monitor — Database Status     {now_str}")
    print("=" * 55)

    with sqlite3.connect(DB_PATH) as conn:

        # ── Sync health ────────────────────────────────────
        live_updated = conn.execute(
            "SELECT MAX(updated_at) FROM meters_online"
        ).fetchone()[0]

        file_imported = conn.execute(
            "SELECT imported_at FROM imported_files ORDER BY imported_at DESC LIMIT 1"
        ).fetchone()
        file_imported = file_imported[0] if file_imported else None

        live_age  = ago(live_updated)
        daily_age = ago(file_imported)

        print()
        print("  SYNC STATUS")
        print(f"  Live sync (60s)    : {sync_status(live_age, threshold=90):<14}  last {fmt_ago(live_age)}")
        print(f"  Daily file sync    : {sync_status(daily_age, threshold=5400):<14}  last {fmt_ago(daily_age)}")

        # ── Data freshness ─────────────────────────────────
        latest_1min = conn.execute("SELECT MAX(ts) FROM measurements_1min").fetchone()[0]
        latest_harm = conn.execute("SELECT MAX(ts) FROM harmonics_10min").fetchone()[0]

        import time
        meas_age = int(time.time() - latest_1min) if latest_1min else None

        print()
        print("  DATA FRESHNESS")
        print(f"  Latest measurement : {ts_to_local(latest_1min)}  ({fmt_ago(meas_age)})")
        print(f"  Latest harmonic    : {ts_to_local(latest_harm)}")

        # ── Last imported file ─────────────────────────────
        row = conn.execute(
            "SELECT filename, imported_at FROM imported_files ORDER BY imported_at DESC LIMIT 1"
        ).fetchone()
        total_files = conn.execute("SELECT COUNT(*) FROM imported_files").fetchone()[0]
        print()
        print("  DAILY FILES")
        print(f"  Total imported     : {total_files} files")
        if row:
            print(f"  Last file          : {row[0]}")
            print(f"  Imported at        : {row[1]}")

        # ── Row counts ─────────────────────────────────────
        m_count = conn.execute("SELECT COUNT(*) FROM measurements_1min").fetchone()[0]
        h_count = conn.execute("SELECT COUNT(*) FROM harmonics_10min").fetchone()[0]
        l_count = conn.execute("SELECT COUNT(*) FROM live_values").fetchone()[0]

        print()
        print("  DATABASE SIZE")
        print(f"  measurements_1min  : {m_count:,} rows")
        print(f"  harmonics_10min    : {h_count:,} rows")
        print(f"  live_values        : {l_count:,} rows")

        # ── Meter online status ────────────────────────────
        print()
        print(f"  {'Meter':<10} {'Online':<8} {'Last seen':<22} {'Age (s)'}")
        print("  " + "-" * 51)
        rows = conn.execute(
            "SELECT meter, online, newest_utc, age_s FROM meters_online ORDER BY meter"
        ).fetchall()
        for meter, online, newest_utc, age_s in rows:
            status = "YES" if online else "NO"
            print(f"  {meter:<10} {status:<8} {ts_to_local(newest_utc):<22} {age_s or '—'}")

    print()
    print("=" * 55)


if __name__ == "__main__":
    main()
