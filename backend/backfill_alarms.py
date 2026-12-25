#!/usr/bin/env python3
"""
Backfill alarm_events from measurements_1min.

Scans all meters from START_DATE to now, applies the same thresholds as the
live alarm engine, and inserts one alarm_event row per 6-minute violation
window — exactly what the live system would have written.

Run inside the api container:
    python /app/backfill_alarms.py
"""

import os
import sqlite3
from datetime import datetime, timezone

DB_PATH = os.getenv("PQ_MONITOR_DB", "/data/energy.db")

START_DATE = datetime(2026, 11, 27, tzinfo=timezone.utc)
START_TS   = int(START_DATE.timestamp())
# Must match the 6-minute dedup window in alarms/service.py so the backfill
# produces the same event density as the live alarm engine would have
DEDUP_S    = 360

THRESHOLDS = [
    {"param": "u_l1n_v",         "label": "Voltage L1-N",      "unit": "V",  "low": 207.0, "high": 253.0, "severity": "critical"},
    {"param": "u_l2n_v",         "label": "Voltage L2-N",      "unit": "V",  "low": 207.0, "high": 253.0, "severity": "critical"},
    {"param": "u_l3n_v",         "label": "Voltage L3-N",      "unit": "V",  "low": 207.0, "high": 253.0, "severity": "critical"},
    {"param": "f_hz",            "label": "Frequency",          "unit": "Hz", "low": 49.5,  "high": 50.5,  "severity": "critical"},
    {"param": "thd_u_l1_pct",    "label": "Voltage THD L1",    "unit": "%",  "low": None,  "high": 8.0,   "severity": "warning"},
    {"param": "thd_u_l2_pct",    "label": "Voltage THD L2",    "unit": "%",  "low": None,  "high": 8.0,   "severity": "warning"},
    {"param": "thd_u_l3_pct",    "label": "Voltage THD L3",    "unit": "%",  "low": None,  "high": 8.0,   "severity": "warning"},
    {"param": "u_unbalance_pct", "label": "Voltage unbalance", "unit": "%",  "low": None,  "high": 2.0,   "severity": "warning"},
    {"param": "pf_total",        "label": "Low power factor",  "unit": "",   "low": 0.90,  "high": None,  "severity": "warning"},
]


def _ensure_rule(conn, meter, t):
    cond      = ">" if t["high"] is not None else "<"
    threshold = t["high"] if t["high"] is not None else t["low"]
    row = conn.execute(
        "SELECT id FROM alarms WHERE meter=? AND parameter=? AND condition=? AND threshold=?",
        (meter, t["param"], cond, threshold),
    ).fetchone()
    if row:
        return row[0]
    cur = conn.execute(
        "INSERT INTO alarms (meter, parameter, condition, threshold, severity, message, is_active) "
        "VALUES (?,?,?,?,?,?,1)",
        (meter, t["param"], cond, threshold, t["severity"], t["label"]),
    )
    conn.commit()
    return cur.lastrowid


def backfill():
    print(f"DB: {DB_PATH}")
    print(f"Backfilling from {START_DATE.strftime('%d.%m.%Y')} UTC ...\n")

    conn = sqlite3.connect(DB_PATH, timeout=30)

    meters = [r[0] for r in conn.execute(
        "SELECT DISTINCT meter FROM measurements_1min ORDER BY meter"
    )]
    if not meters:
        print("No meters found in measurements_1min — is the DB populated?")
        conn.close()
        return

    print(f"Meters: {meters}\n")
    end_ts = int(datetime.now(timezone.utc).timestamp())
    total  = 0

    for meter in meters:
        for t in THRESHOLDS:
            rows = conn.execute(
                "SELECT ts, avg FROM measurements_1min "
                "WHERE meter=? AND parameter=? AND ts>=? AND ts<=? AND avg IS NOT NULL ORDER BY ts",
                (meter, t["param"], START_TS, end_ts),
            ).fetchall()

            if not rows:
                continue

            alarm_id       = None
            last_insert_ts = START_TS - DEDUP_S - 1
            inserted       = 0

            for ts, val in rows:
                violated = (
                    (t["low"]  is not None and val < t["low"]) or
                    (t["high"] is not None and val > t["high"])
                )
                if not violated:
                    continue
                if ts - last_insert_ts < DEDUP_S:
                    continue

                if alarm_id is None:
                    alarm_id = _ensure_rule(conn, meter, t)

                ts_str = datetime.utcfromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")
                conn.execute(
                    "INSERT INTO alarm_events (alarm_id, meter, parameter, value, ts) "
                    "VALUES (?,?,?,?,?)",
                    (alarm_id, meter, t["param"], round(val, 3), ts_str),
                )
                last_insert_ts = ts
                inserted += 1

            if inserted:
                conn.commit()
                print(f"  {meter:12s}  {t['param']:20s}  → {inserted:4d} events")
                total += inserted

    conn.close()
    print(f"\n✓ Done — {total} alarm events inserted into alarm_events.")


if __name__ == "__main__":
    backfill()
