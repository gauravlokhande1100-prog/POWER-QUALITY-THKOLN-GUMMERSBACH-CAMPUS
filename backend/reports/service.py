import sqlite3
from collections import Counter
from datetime import datetime, date, timedelta, timezone
from zoneinfo import ZoneInfo

from config import DB_PATH

TZ = ZoneInfo("Europe/Berlin")

# ── Alarm thresholds (shared with alarms service) ─────────────────────────────
THRESHOLDS = [
    {"param": "u_l1n_v",         "label": "Voltage L1 high",       "unit": "V",  "low": 207.0, "high": 253.0, "severity": "High"},
    {"param": "u_l2n_v",         "label": "Voltage L2 high",       "unit": "V",  "low": 207.0, "high": 253.0, "severity": "High"},
    {"param": "u_l3n_v",         "label": "Voltage L3 high",       "unit": "V",  "low": 207.0, "high": 253.0, "severity": "High"},
    {"param": "f_hz",            "label": "Frequency deviation",   "unit": "Hz", "low": 49.5,  "high": 50.5,  "severity": "High"},
    {"param": "thd_u_l1_pct",    "label": "Voltage THD L1 high",  "unit": "%",  "low": None,  "high": 8.0,   "severity": "Medium"},
    {"param": "thd_u_l2_pct",    "label": "Voltage THD L2 high",  "unit": "%",  "low": None,  "high": 8.0,   "severity": "Medium"},
    {"param": "thd_u_l3_pct",    "label": "Voltage THD L3 high",  "unit": "%",  "low": None,  "high": 8.0,   "severity": "Medium"},
    {"param": "u_unbalance_pct", "label": "Voltage unbalance high","unit": "%",  "low": None,  "high": 2.0,   "severity": "Medium"},
    {"param": "pf_total",        "label": "Low power factor",      "unit": "",   "low": 0.90,  "high": None,  "severity": "Low"},
]

EN50160_HARMONIC_LIMITS = {
    2: 2.0, 3: 5.0, 4: 1.0, 5: 6.0, 6: 0.5, 7: 5.0, 8: 0.5, 9: 1.5,
    10: 0.5, 11: 3.5, 12: 0.5, 13: 3.0, 14: 0.5, 15: 0.5, 16: 0.5,
    17: 2.0, 18: 0.5, 19: 1.5, 20: 0.5, 21: 0.5, 22: 0.5, 23: 1.5,
    24: 0.5, 25: 1.5,
}

HARMONIC_GROUP = {
    2: "Even", 3: "Odd, ×3", 4: "Even", 5: "Odd, not ×3", 6: "Even",
    7: "Odd, not ×3", 8: "Even", 9: "Odd, ×3", 10: "Even", 11: "Odd, not ×3",
    12: "Even", 13: "Odd, not ×3", 14: "Even", 15: "Odd, ×3", 16: "Even",
    17: "Odd, not ×3", 18: "Even", 19: "Odd, not ×3", 20: "Even", 21: "Odd, ×3",
    22: "Even", 23: "Odd, not ×3", 24: "Even", 25: "Odd, not ×3",
}

AUDIT_CATEGORY = {
    "login":           "Session",
    "login_failed":    "Session",
    "logout":          "Session",
    "session_timeout": "Session",
    "create_user":     "User management",
    "delete_user":     "User management",
    "change_password": "User management",
    "change_role":     "User management",
    "alarm_ack":       "Alarm handling",
    "alarm_settings":  "Settings",
    "export":            "Data and reports",
    "report_generated":  "Data and reports",
    "screen_open":       "Buttons and navigation",
    "button_press":      "Buttons and navigation",
}

AUDIT_EVENT_NAME = {
    "login":           "Login",
    "login_failed":    "Failed login",
    "logout":          "Logout",
    "session_timeout": "Session timeout",
    "create_user":     "User created",
    "delete_user":     "User deleted",
    "change_password": "Password changed",
    "change_role":     "Role changed",
    "alarm_ack":        "Alarm acknowledged",
    "export":           "Report exported",
    "report_generated": "Report generated",
    "screen_open":      "Page opened",
    "button_press":     "Button pressed",
    "change_password":  "Password changed",
}


# ── Helpers ───────────────────────────────────────────────────────────────────

def _get_conn():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def _fmt_ts(ts):
    if ts is None:
        return "NA"
    return datetime.fromtimestamp(ts, tz=TZ).strftime("%d.%m.%Y %H:%M:%S")


def _fmt_period(start_ts, end_ts):
    s = datetime.fromtimestamp(start_ts, tz=TZ).strftime("%d.%m.%Y %H:%M:%S")
    e = datetime.fromtimestamp(end_ts, tz=TZ).strftime("%d.%m.%Y %H:%M:%S")
    return f"{s} – {e}"


def _perc95(values):
    """95th percentile of a list, ignoring None.

    EN 50160 judges most parameters on the 95th percentile of 10-min means over
    a week, not on absolute peaks.  This function implements that criterion.
    """
    sv = sorted(v for v in values if v is not None)
    if not sv:
        return None
    idx = min(int(len(sv) * 0.95), len(sv) - 1)
    return sv[idx]


def _fetch_vals(conn, meter, param, start_ts, end_ts):
    rows = conn.execute(
        "SELECT avg FROM measurements_1min "
        "WHERE meter=? AND parameter=? AND ts>=? AND ts<? AND avg IS NOT NULL ORDER BY ts",
        (meter, param, start_ts, end_ts),
    ).fetchall()
    return [r[0] for r in rows]


def _fmt_duration(seconds):
    if seconds is None:
        return "NA"
    h = int(seconds) // 3600
    m = (int(seconds) % 3600) // 60
    s = int(seconds) % 60
    return f"{h:02d}:{m:02d}:{s:02d}"


# ── Power Quality Report ───────────────────────────────────────────────────────

def generate_pq_report(meter: str, start_ts: int, end_ts: int) -> dict:
    with _get_conn() as conn:

        # ── EN 50160 Verdict ─────────────────────────────────────────────────
        verdict = []

        # Power frequency
        f_vals = _fetch_vals(conn, meter, "f_hz", start_ts, end_ts)
        if f_vals:
            in_lim = sum(1 for v in f_vals if 49.5 <= v <= 50.5)
            pct = round(in_lim / len(f_vals) * 100, 2)
            result = "Pass" if pct >= 99.5 else "Fail"
            measured = f"{pct:.2f} % in limit"
        else:
            result, measured = "NA", "NA"
        verdict.append({
            "parameter": "Power frequency",
            "value_judged": "10-s mean",
            "limit": "49.5–50.5 Hz (±1 %); always 47–52 Hz",
            "must_hold": "99.5 % (of a year)",
            "measured": measured, "result": result,
        })

        # Supply voltage per phase
        for phase, param in [("L1", "u_l1n_v"), ("L2", "u_l2n_v"), ("L3", "u_l3n_v")]:
            vals = _fetch_vals(conn, meter, param, start_ts, end_ts)
            if vals:
                in_lim = sum(1 for v in vals if 207 <= v <= 253)
                pct = round(in_lim / len(vals) * 100, 1)
                result = "Pass" if pct >= 95.0 else "Fail"
                measured = f"{pct:.1f} % in limit"
            else:
                result, measured = "NA", "NA"
            verdict.append({
                "parameter": f"Supply voltage {phase}",
                "value_judged": "10-min mean",
                "limit": "207–253 V (Un ±10 %); never outside 195.5–253 V",
                "must_hold": "95 % of the week",
                "measured": measured, "result": result,
            })

        # Voltage THD (worst phase 95th percentile)
        thd_p95s = []
        for param in ["thd_u_l1_pct", "thd_u_l2_pct", "thd_u_l3_pct"]:
            vals = _fetch_vals(conn, meter, param, start_ts, end_ts)
            p = _perc95(vals)
            if p is not None:
                thd_p95s.append(p)
        if thd_p95s:
            worst = max(thd_p95s)
            result = "Pass" if worst <= 8.0 else "Fail"
            measured = f"95 % value {round(worst, 1)} %"
        else:
            result, measured = "NA", "NA"
        verdict.append({
            "parameter": "Voltage THD, per phase",
            "value_judged": "10-min mean",
            "limit": "≤ 8 %",
            "must_hold": "95 % of the week",
            "measured": measured, "result": result,
        })

        # Individual harmonics — h5 as representative
        h5_pcts = []
        for col in ["l1", "l2", "l3"]:
            h5_rows = conn.execute(
                "SELECT avg FROM harmonics_10min WHERE meter=? AND parameter=? AND ts>=? AND ts<? AND avg IS NOT NULL",
                (meter, f"u_{col}n_h05_v", start_ts, end_ts),
            ).fetchall()
            fund_rows = conn.execute(
                "SELECT avg FROM harmonics_10min WHERE meter=? AND parameter=? AND ts>=? AND ts<? AND avg IS NOT NULL",
                (meter, f"u_{col}n_h01_v", start_ts, end_ts),
            ).fetchall()
            if h5_rows and fund_rows:
                fund_avg = sum(r[0] for r in fund_rows) / len(fund_rows)
                if fund_avg > 0:
                    h5_pcts.extend(r[0] / fund_avg * 100 for r in h5_rows)
        h5_p95 = _perc95(h5_pcts)
        if h5_p95 is not None:
            result = "Pass" if h5_p95 <= 6.0 else "Fail"
            measured = f"h5: {round(h5_p95, 1)} % of 6.0 %"
        else:
            result, measured = "NA", "NA"
        verdict.append({
            "parameter": "Individual harmonics h2–h25",
            "value_judged": "10-min mean",
            "limit": "Harmonic limits table",
            "must_hold": "95 % of the week",
            "measured": measured, "result": result,
        })

        # Voltage unbalance
        ub_vals = _fetch_vals(conn, meter, "u_unbalance_pct", start_ts, end_ts)
        ub_p95 = _perc95(ub_vals)
        if ub_p95 is not None:
            result = "Pass" if ub_p95 <= 2.0 else "Fail"
            measured = f"95 % value {round(ub_p95, 1)} %"
        else:
            result, measured = "NA", "NA"
        verdict.append({
            "parameter": "Voltage unbalance",
            "value_judged": "10-min mean",
            "limit": "≤ 2 %",
            "must_hold": "95 % of the week",
            "measured": measured, "result": result,
        })

        # Flicker and dips — always NA for 1-min polling
        verdict.append({
            "parameter": "Flicker",
            "value_judged": "Plt (2-h value)",
            "limit": "≤ 1",
            "must_hold": "95 % of the week",
            "measured": "NA", "result": "NA",
        })
        verdict.append({
            "parameter": "Dips, swells, interruptions",
            "value_judged": "events",
            "limit": "no limit; counted and classified",
            "must_hold": "—",
            "measured": "NA", "result": "NA",
        })

        assessed = [r["result"] for r in verdict if r["result"] not in ("NA", "—")]
        passes = sum(1 for r in assessed if r == "Pass")
        na_count = sum(1 for r in verdict if r["result"] == "NA")
        overall = "Pass" if assessed and all(r == "Pass" for r in assessed) else ("Fail" if assessed else "NA")

        # ── Harmonic limits table (h2–h25) ───────────────────────────────────
        harm_rows = []
        for order in range(2, 26):
            limit = EN50160_HARMONIC_LIMITS.get(order, 0.5)
            group = HARMONIC_GROUP.get(order, "")
            phase_p95 = {}
            for phase, col in [("L1", "l1"), ("L2", "l2"), ("L3", "l3")]:
                h_rows = conn.execute(
                    "SELECT avg FROM harmonics_10min WHERE meter=? AND parameter=? AND ts>=? AND ts<? AND avg IS NOT NULL",
                    (meter, f"u_{col}n_h{order:02d}_v", start_ts, end_ts),
                ).fetchall()
                fund_rows = conn.execute(
                    "SELECT avg FROM harmonics_10min WHERE meter=? AND parameter=? AND ts>=? AND ts<? AND avg IS NOT NULL",
                    (meter, f"u_{col}n_h01_v", start_ts, end_ts),
                ).fetchall()
                if h_rows and fund_rows:
                    fund_avg = sum(r[0] for r in fund_rows) / len(fund_rows)
                    pct_vals = [r[0] / fund_avg * 100 for r in h_rows if fund_avg > 0]
                    phase_p95[phase] = round(_perc95(pct_vals), 2) if pct_vals else None
                else:
                    phase_p95[phase] = None

            all_vals = [v for v in phase_p95.values() if v is not None]
            worst = max(all_vals) if all_vals else None
            if worst is not None:
                res = "Pass" if worst <= limit else "Fail"
            else:
                res = "NA"
            harm_rows.append({
                "order": f"h{order}",
                "group": group,
                "limit": limit,
                "l1_95": phase_p95.get("L1"),
                "l2_95": phase_p95.get("L2"),
                "l3_95": phase_p95.get("L3"),
                "result": res,
            })

        # ── Load summary ──────────────────────────────────────────────────────
        p_rows = conn.execute(
            "SELECT ts, avg FROM measurements_1min "
            "WHERE meter=? AND parameter='p_total_w' AND ts>=? AND ts<? AND avg IS NOT NULL ORDER BY ts",
            (meter, start_ts, end_ts),
        ).fetchall()
        p_vals = [r[1] for r in p_rows]

        active_kwh = round(sum(p_vals) / 60 / 1000, 0) if p_vals else None
        peak_p_w = max(p_vals) if p_vals else None
        peak_ts = next((r[0] for r in p_rows if r[1] == peak_p_w), None) if peak_p_w else None

        q_vals = _fetch_vals(conn, meter, "q_total_var", start_ts, end_ts)
        reactive_kvarh = round(sum(q_vals) / 60 / 1000, 0) if q_vals else None

        pf_vals = _fetch_vals(conn, meter, "pf_total", start_ts, end_ts)
        mean_pf = round(sum(pf_vals) / len(pf_vals), 2) if pf_vals else None

        i_max = {}
        for phase, param in [("L1", "i_l1_a"), ("L2", "i_l2_a"), ("L3", "i_l3_a")]:
            vals = _fetch_vals(conn, meter, param, start_ts, end_ts)
            i_max[phase] = round(max(vals), 0) if vals else None

        i_thd_vals = _fetch_vals(conn, meter, "thd_i_l1_pct", start_ts, end_ts)
        i_thd_p95 = round(_perc95(i_thd_vals), 1) if i_thd_vals else None

        # Base load: average power during off-peak hours (nights + weekends) as a
        # proxy for the site's minimum / standby consumption
        base_p = [r[1] for r in p_rows
                  if (datetime.fromtimestamp(r[0], tz=TZ).hour >= 22
                      or datetime.fromtimestamp(r[0], tz=TZ).hour < 7
                      or datetime.fromtimestamp(r[0], tz=TZ).weekday() >= 5)]
        base_load_kw = round(sum(base_p) / len(base_p) / 1000, 1) if base_p else None

        load_summary = {
            "active_energy_kwh":   active_kwh,
            "reactive_energy_kvarh": reactive_kvarh,
            "peak_power_kw":       round(peak_p_w / 1000, 1) if peak_p_w else None,
            "peak_power_ts":       _fmt_ts(peak_ts),
            "mean_pf":             mean_pf,
            "max_i_l1":            i_max.get("L1"),
            "max_i_l2":            i_max.get("L2"),
            "max_i_l3":            i_max.get("L3"),
            "current_thd_p95":     i_thd_p95,
            "base_load_kw":        base_load_kw,
        }

        # ── Data availability ─────────────────────────────────────────────────
        counts = conn.execute(
            "SELECT COUNT(*), SUM(CASE WHEN avg IS NULL THEN 1 ELSE 0 END) "
            "FROM measurements_1min WHERE meter=? AND ts>=? AND ts<?",
            (meter, start_ts, end_ts),
        ).fetchone()
        total_rows = counts[0] or 0
        null_rows  = counts[1] or 0
        valid_rows = total_rows - null_rows

        expected_s = end_ts - start_ts
        valid_s    = valid_rows * 60
        na_s       = null_rows * 60

        harm_count = conn.execute(
            "SELECT COUNT(DISTINCT ts) FROM harmonics_10min WHERE meter=? AND ts>=? AND ts<?",
            (meter, start_ts, end_ts),
        ).fetchone()[0]
        expected_10min = (end_ts - start_ts) // 600

        data_avail = {
            "expected_s":    expected_s,
            "valid_s":       valid_s,
            "na_s":          na_s,
            "valid_10min":   f"{min(harm_count, expected_10min)} / {expected_10min}",
        }

    return {
        "meter":           meter,
        "start_ts":        start_ts,
        "end_ts":          end_ts,
        "period":          _fmt_period(start_ts, end_ts),
        "verdict":         verdict,
        "overall":         overall,
        "pass_count":      passes,
        "na_count":        na_count,
        "harmonic_limits": harm_rows,
        "load_summary":    load_summary,
        "data_avail":      data_avail,
    }


# ── Alarm Report ───────────────────────────────────────────────────────────────

_THRESHOLD_META = {t["param"]: t for t in THRESHOLDS}
_SEV_MAP = {"critical": "High", "warning": "Medium", "info": "Low"}


def _events_from_db(conn, meters, start_ts, end_ts):
    """Read stored alarm_events for the period and return one entry per raw event."""
    start_utc = datetime.utcfromtimestamp(start_ts).strftime("%Y-%m-%d %H:%M:%S")
    end_utc   = datetime.utcfromtimestamp(end_ts).strftime("%Y-%m-%d %H:%M:%S")

    placeholders = ",".join("?" * len(meters))
    rows = conn.execute(f"""
        SELECT ae.alarm_id, ae.meter, ae.parameter, ae.value, ae.ts,
               ae.acknowledged, ae.ack_at, ae.ack_by,
               a.message AS label, a.severity, a.condition, a.threshold
        FROM alarm_events ae
        JOIN alarms a ON ae.alarm_id = a.id
        WHERE ae.meter IN ({placeholders}) AND ae.ts >= ? AND ae.ts <= ?
        ORDER BY ae.meter, ae.parameter, ae.ts
    """, (*meters, start_utc, end_utc)).fetchall()

    if not rows:
        return []

    result = []
    for row in rows:
        r = dict(row)
        try:
            ep = int(datetime.fromisoformat(r["ts"].replace(" ", "T")).replace(tzinfo=timezone.utc).timestamp())
        except Exception:
            ep = 0
        meta = _THRESHOLD_META.get(r["parameter"], {})
        unit = meta.get("unit", "")
        cond = r.get("condition", ">")
        thresh = r.get("threshold", "")
        limit_str = f"{cond} {thresh} {unit}".strip()
        result.append({
            "in_ts":       ep,
            "out_ts":      ep,
            "in_fmt":      _fmt_ts(ep),
            "out_fmt":     _fmt_ts(ep),
            "duration":    "–",
            "duration_s":  None,
            "meter":       r["meter"],
            "message":     r.get("label") or r["parameter"],
            "value_limit": f"{round(r['value'], 2)} {unit} / {limit_str}",
            "severity":    _SEV_MAP.get(r.get("severity", "warning"), "Medium"),
            "ack_time":    r.get("ack_at") or "NA",
            "ack_by":      str(r.get("ack_by") or "NA"),
            "active":      False,
        })

    return result


def _finalize_episode(cur):
    r     = cur["_row"]
    unit  = cur["_unit"]
    in_ts = cur["_first_ts"]
    out_ts = cur["_last_ts"]
    dur_s = out_ts - in_ts if out_ts != in_ts else None
    cond  = r.get("condition", ">")
    thresh = r.get("threshold", "")
    limit_str = f"{cond} {thresh} {unit}".strip()
    return {
        "in_ts":       in_ts,
        "out_ts":      out_ts,
        "in_fmt":      _fmt_ts(in_ts),
        "out_fmt":     _fmt_ts(out_ts),
        "duration":    _fmt_duration(dur_s),
        "duration_s":  dur_s,
        "meter":       r["meter"],
        "message":     r.get("label") or r["parameter"],
        "value_limit": f"{round(cur['_peak'], 2)} {unit} / {limit_str}",
        "severity":    _SEV_MAP.get(r.get("severity", "warning"), "Medium"),
        "ack_time":    r.get("ack_at") or "NA",
        "ack_by":      str(r.get("ack_by") or "NA"),
        "active":      False,
    }


def _detect_events(conn, meter, start_ts, end_ts):
    """On-the-fly alarm detection from measurements_1min (fallback)."""
    events = []
    for t in THRESHOLDS:
        rows = conn.execute(
            "SELECT ts, avg FROM measurements_1min "
            "WHERE meter=? AND parameter=? AND ts>=? AND ts<? ORDER BY ts",
            (meter, t["param"], start_ts, end_ts),
        ).fetchall()
        if not rows:
            continue

        in_alarm = False
        alarm_start = alarm_peak = None

        for ts, val in rows:
            if val is None:
                continue
            violated = (
                (t["low"]  is not None and val < t["low"]) or
                (t["high"] is not None and val > t["high"])
            )
            if violated and not in_alarm:
                in_alarm, alarm_start, alarm_peak = True, ts, val
            elif violated:
                if t["high"] and val > alarm_peak:
                    alarm_peak = val
                elif t["low"] and val < alarm_peak:
                    alarm_peak = val
            elif not violated and in_alarm:
                in_alarm = False
                events.append(_mk_event(meter, t, alarm_start, ts, alarm_peak, active=False))

        if in_alarm:
            events.append(_mk_event(meter, t, alarm_start, None, alarm_peak, active=True))

    events.sort(key=lambda e: e["in_ts"])
    return events


def _mk_event(meter, t, in_ts, out_ts, peak, active):
    dur_s = (out_ts - in_ts) if out_ts else None
    if t["high"] is not None and t["low"] is not None:
        limit_str = f"{t['low']}–{t['high']} {t['unit']}"
    elif t["high"] is not None:
        limit_str = f"{t['high']} {t['unit']}"
    else:
        limit_str = f"{t['low']} {t['unit']}"
    return {
        "in_ts":       in_ts,
        "out_ts":      out_ts,
        "in_fmt":      _fmt_ts(in_ts),
        "out_fmt":     "NA (active)" if active else _fmt_ts(out_ts),
        "duration":    _fmt_duration(dur_s),
        "duration_s":  dur_s,
        "meter":       meter,
        "message":     t["label"],
        "value_limit": f"{round(peak, 2)} {t['unit']} / {limit_str}",
        "severity":    _SEV_MAP.get(t["severity"], "Medium"),
        "ack_time":    "NA",
        "ack_by":      "NA",
        "active":      active,
    }


def generate_alarm_report(meters: list, start_ts: int, end_ts: int) -> dict:
    """Build the alarm report for the given meters and time range.

    Strategy: use pre-recorded alarm_events rows from the DB (written by the live
    alarm engine).  Fall back to on-the-fly detection from measurements_1min only
    when no stored events exist for that period (e.g. before backfill was run).
    """
    with _get_conn() as conn:
        all_events = _events_from_db(conn, meters, start_ts, end_ts)
        if not all_events:
            for m in meters:
                all_events.extend(_detect_events(conn, m, start_ts, end_ts))

    all_events.sort(key=lambda e: e["in_ts"])

    # Alarms per day — fill every day in range
    day_map: dict = {}
    for ev in all_events:
        day = datetime.fromtimestamp(ev["in_ts"], tz=TZ).strftime("%a %d.%m.")
        day_map[day] = day_map.get(day, 0) + 1

    days = []
    d = datetime.fromtimestamp(start_ts, tz=TZ).date()
    end_d = datetime.fromtimestamp(end_ts, tz=TZ).date()
    while d < end_d:
        label = d.strftime("%a %d.%m.")
        days.append({"day": label, "count": day_map.get(label, 0)})
        d += timedelta(days=1)

    total  = len(all_events)
    high   = sum(1 for e in all_events if e["severity"] == "High")
    medium = sum(1 for e in all_events if e["severity"] == "Medium")
    low    = sum(1 for e in all_events if e["severity"] == "Low")
    active = sum(1 for e in all_events if e["active"])
    not_acked = len(all_events)  # none are acknowledged since we detect from measurements

    timed = [e for e in all_events if e["duration_s"]]
    longest_str = "NA"
    if timed:
        lng = max(timed, key=lambda e: e["duration_s"])
        longest_str = f"{lng['message']} ({lng['meter']}), {lng['duration']}"

    freq = Counter(e["message"] for e in all_events)
    top5 = "; ".join(f"{msg}: {cnt}" for msg, cnt in freq.most_common(5))

    per_meter_counts = Counter(e["meter"] for e in all_events)
    per_meter = "; ".join(f"{m}: {cnt}" for m, cnt in sorted(per_meter_counts.items()))

    return {
        "meters":     meters,
        "start_ts":   start_ts,
        "end_ts":     end_ts,
        "period":     _fmt_period(start_ts, end_ts),
        "summary": {
            "total":          total,
            "high":           high,
            "medium":         medium,
            "low":            low,
            "still_active":   active,
            "not_acked":      not_acked,
            "mean_tta":       "NA",
            "longest":        longest_str,
            "most_frequent":  top5 or "–",
            "per_meter":      per_meter or "–",
        },
        "alarms_per_day": days,
        "events":         all_events,
    }


# ── Audit Report ───────────────────────────────────────────────────────────────

def generate_audit_report(start_ts: int, end_ts: int) -> dict:
    # audit_log.ts is stored as UTC text "YYYY-MM-DD HH:MM:SS"
    start_utc = datetime.utcfromtimestamp(start_ts).strftime("%Y-%m-%d %H:%M:%S")
    end_utc   = datetime.utcfromtimestamp(end_ts).strftime("%Y-%m-%d %H:%M:%S")

    try:
        import sqlite3 as _sq
        conn = _sq.connect(DB_PATH, timeout=30)
        conn.row_factory = _sq.Row
        # Ensure table exists
        conn.execute("""
            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT, action TEXT NOT NULL, detail TEXT,
                ip_address TEXT, ts TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)
        rows = conn.execute(
            "SELECT id, username, action, detail, ip_address, ts FROM audit_log "
            "WHERE ts >= ? AND ts <= ? ORDER BY id",
            (start_utc, end_utc),
        ).fetchall()
        raw = [dict(r) for r in rows]
        conn.close()
    except Exception:
        raw = []

    cat_counts: dict = {}
    user_counts: dict = {}
    logins_ok = logins_fail = logouts_manual = logouts_timeout = 0
    users_created = users_deleted = role_changes = exports = 0

    events = []
    for r in raw:
        action = r["action"]
        cat = AUDIT_CATEGORY.get(action, "System")
        cat_counts[cat]   = cat_counts.get(cat, 0) + 1
        uname = r["username"] or "system"
        user_counts[uname] = user_counts.get(uname, 0) + 1

        if action == "login":           logins_ok       += 1
        if action == "login_failed":    logins_fail     += 1
        if action == "logout":          logouts_manual  += 1
        if action == "session_timeout": logouts_timeout += 1
        if action == "create_user":     users_created   += 1
        if action == "delete_user":     users_deleted   += 1
        if action == "change_role":     role_changes    += 1
        if action in ("export", "report_generated"): exports += 1

        events.append({
            "ts":       r["ts"],
            "username": uname,
            "ip":       r["ip_address"] or "–",
            "category": cat,
            "event":    AUDIT_EVENT_NAME.get(action, action.replace("_", " ").title()),
            "detail":   r["detail"] or "–",
        })

    most_active = max(user_counts, key=user_counts.get) if user_counts else "–"
    most_active_str = f"{most_active} ({user_counts.get(most_active, 0)} events)"

    return {
        "start_ts": start_ts,
        "end_ts":   end_ts,
        "period":   _fmt_period(start_ts, end_ts),
        "summary": {
            "total_events":    len(raw),
            "logins_ok":       logins_ok,
            "logins_fail":     logins_fail,
            "logouts_manual":  logouts_manual,
            "logouts_timeout": logouts_timeout,
            "users_created":   users_created,
            "users_deleted":   users_deleted,
            "role_changes":    role_changes,
            "exports":         exports,
            "most_active":     most_active_str,
        },
        "by_category": [
            {"category": cat, "count": cnt}
            for cat, cnt in sorted(cat_counts.items(), key=lambda x: -x[1])
        ],
        "events": events,
    }
