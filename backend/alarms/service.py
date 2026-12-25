import sqlite3
from datetime import datetime, timezone
from config import DB_PATH

# Alarm thresholds derived from EN 50160 power quality standard.
# Voltage band 207–253 V = Un ±10% (Un = 230 V).  Frequency band 49.5–50.5 Hz.
# THD and unbalance limits are the 95th-percentile weekly constraints from EN 50160.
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

# Fast lookup by param name
_THRESHOLD_META = {t["param"]: t for t in THRESHOLDS}


def get_conn():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def _ensure_alarm_rule(conn, meter: str, t: dict) -> int:
    """Get or create the alarm rule row for meter+threshold. Returns alarm id."""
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


def _last_event_age_s(conn, alarm_id: int, meter: str) -> float:
    """Seconds since the last alarm_event for this alarm+meter, or inf.

    Used to enforce a 6-minute de-duplication window so a prolonged violation
    generates at most one database row per 6 minutes instead of one per poll.
    """
    row = conn.execute(
        "SELECT ts FROM alarm_events WHERE alarm_id=? AND meter=? ORDER BY ts DESC LIMIT 1",
        (alarm_id, meter),
    ).fetchone()
    if not row:
        return float("inf")
    try:
        last_dt = datetime.fromisoformat(row[0].replace(" ", "T")).replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - last_dt).total_seconds()
    except Exception:
        return float("inf")


def fetch_alarms(meter: str = None) -> list:
    try:
        conn = get_conn()
    except Exception:
        return []

    try:
        meters = [meter] if meter else [
            r[0] for r in conn.execute(
                "SELECT DISTINCT meter FROM measurements_1min ORDER BY meter"
            )
        ]

        active = []
        now_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")

        for m in meters:
            row = conn.execute(
                "SELECT MAX(ts) FROM measurements_1min WHERE meter=?", (m,)
            ).fetchone()
            if not row or not row[0]:
                continue
            # Evaluate the most recent 5 minutes of 1-min averages to decide if
            # the threshold is currently violated (live-alarm view, not historical)
            since = row[0] - 300

            for t in THRESHOLDS:
                r = conn.execute(
                    "SELECT AVG(avg) FROM measurements_1min "
                    "WHERE meter=? AND parameter=? AND ts>=?",
                    (m, t["param"], since),
                ).fetchone()
                if not r or r[0] is None:
                    continue
                v = round(r[0], 3)
                violated = (
                    (t["low"]  is not None and v < t["low"]) or
                    (t["high"] is not None and v > t["high"])
                )
                if violated:
                    active.append({
                        "meter":     m,
                        "parameter": t["param"],
                        "label":     t["label"],
                        "value":     v,
                        "unit":      t["unit"],
                        "low":       t["low"],
                        "high":      t["high"],
                        "severity":  t["severity"],
                    })
                    # Persist — at most once per 6 minutes per alarm+meter
                    try:
                        alarm_id = _ensure_alarm_rule(conn, m, t)
                        if _last_event_age_s(conn, alarm_id, m) > 360:
                            conn.execute(
                                "INSERT INTO alarm_events (alarm_id, meter, parameter, value, ts) "
                                "VALUES (?,?,?,?,?)",
                                (alarm_id, m, t["param"], v, now_utc),
                            )
                            conn.commit()
                    except Exception:
                        pass

        return active
    except Exception:
        return []
    finally:
        conn.close()


def fetch_alarm_events(acknowledged: bool = False) -> list:
    try:
        conn = get_conn()
        where = "" if acknowledged else "WHERE ae.acknowledged = 0"
        rows = conn.execute(f"""
            SELECT ae.id, ae.meter, ae.parameter, ae.value, ae.ts,
                   ae.acknowledged, ae.ack_at,
                   u.username  AS ack_by_name,
                   a.message   AS label,
                   a.severity, a.condition, a.threshold
            FROM alarm_events ae
            JOIN alarms a ON ae.alarm_id = a.id
            LEFT JOIN users u ON ae.ack_by = u.id
            {where}
            ORDER BY ae.ts DESC
            LIMIT 500
        """).fetchall()
        conn.close()
        result = []
        for r in rows:
            d = dict(r)
            meta = _THRESHOLD_META.get(d["parameter"], {})
            d["unit"]  = meta.get("unit", "")
            d["label"] = d["label"] or d["parameter"]
            result.append(d)
        return result
    except Exception:
        return []


def acknowledge_event(event_id: int, user_id: int):
    try:
        conn = get_conn()
        now_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        conn.execute(
            "UPDATE alarm_events SET acknowledged=1, ack_by=?, ack_at=? WHERE id=?",
            (user_id, now_utc, event_id),
        )
        conn.commit()
        conn.close()
    except Exception:
        pass
