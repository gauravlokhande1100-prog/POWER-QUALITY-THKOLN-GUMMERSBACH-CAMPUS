"""Build a clean, gap-aware hourly table for all five campus meters.

Reads the `common_YYYY-MM-DD.db` daily SQLite databases produced by the
common collector (the same files the energy dashboard imports), keeps only
the signals needed for load and power-quality forecasting, resamples their
1-minute aggregates to hourly means, flags hours with too little coverage,
and aligns every meter to the same UTC hour range so missing data shows up
as gaps rather than missing rows.
"""

from __future__ import annotations

import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

import pandas as pd

# Signals pulled from each day's agg_1min table. p_total_w drives the load
# forecast; the rest are the power-quality indicators from the task list
# (THD_i, power factor, voltage THD, current/voltage unbalance).
SIGNAL_COLUMNS = [
    "p_total_w",
    "pf_total",
    "thd_i_n_pct",
    "thd_u_l1_pct",
    "i_unbalance_pct",
    "u_unbalance_pct",
    "f_hz",
]

# thd_i_n_pct is a ratio against the neutral current, which is often near
# zero; when i_n_a collapses to noise the ratio spikes to non-physical
# values. Clip rather than drop so the row's other signals are kept.
THD_I_N_CLIP_PCT = 300.0

# An hour needs at least this fraction of its 3600 one-second samples to be
# trusted; otherwise every signal for that hour is set to NaN (a gap). Each
# minute's `n` (0-60) is how many of its one-second samples agg_1min saw, so
# summed over an hour it is directly comparable to 3600.
MIN_HOURLY_COVERAGE = 0.80


def _read_db_day(db_path: Path) -> pd.DataFrame:
    """Read one day's agg_1min rows for the signals we need, all meters.

    Copies the file to a temp folder first: the Sciebo/Nextcloud client may
    still be syncing it (today's file is written to throughout the day), and
    SQLite should never open a file mid-sync.
    """
    with tempfile.TemporaryDirectory(prefix="forecast_import_") as temp_dir:
        local_copy = Path(temp_dir) / db_path.name
        shutil.copy2(db_path, local_copy)
        with closing(sqlite3.connect(local_copy)) as conn:
            placeholders = ",".join("?" * len(SIGNAL_COLUMNS))
            frame = pd.read_sql_query(
                f"""
                SELECT meter, name, ts, avg, n
                FROM agg_1min
                WHERE name IN ({placeholders})
                """,
                conn,
                params=SIGNAL_COLUMNS,
            )
    return frame


def _wide_minutes(long_frame: pd.DataFrame, meter: str) -> pd.DataFrame:
    """Pivot one meter's long (name, ts, avg, n) rows into a minute-indexed wide table."""
    rows = long_frame[long_frame["meter"] == meter]
    wide = rows.pivot(index="ts", columns="name", values="avg")
    for missing in SIGNAL_COLUMNS:
        if missing not in wide.columns:
            wide[missing] = pd.NA
    wide = wide[SIGNAL_COLUMNS]
    wide["n"] = rows.groupby("ts")["n"].min()
    wide.index = pd.to_datetime(wide.index, unit="s", utc=True)
    wide.index.name = "time_utc"
    wide["thd_i_n_pct"] = wide["thd_i_n_pct"].clip(upper=THD_I_N_CLIP_PCT)
    return wide


def _resample_hourly(frame: pd.DataFrame) -> pd.DataFrame:
    samples = frame["n"].resample("1h").sum()
    hourly = frame[SIGNAL_COLUMNS].resample("1h").mean()
    hourly["coverage"] = samples / 3600
    low_coverage = hourly["coverage"] < MIN_HOURLY_COVERAGE
    hourly.loc[low_coverage, SIGNAL_COLUMNS] = pd.NA
    return hourly


def build_hourly_dataset(archive_dir: str | Path, cache_path: str | Path | None = None) -> pd.DataFrame:
    """Return a tidy long table: one row per (meter, hour), UTC-aligned.

    Columns: meter, time_utc, time_berlin, p_total_w, pf_total, thd_i_n_pct,
    thd_u_l1_pct, i_unbalance_pct, u_unbalance_pct, f_hz, coverage.
    `coverage` is the fraction of expected 1-second samples seen in that
    hour; rows below `MIN_HOURLY_COVERAGE` have NaN signals (a flagged gap).
    """
    archive_dir = Path(archive_dir)
    db_paths = sorted(archive_dir.glob("common_*.db"))
    if not db_paths:
        raise FileNotFoundError(f"No common_*.db files found under {archive_dir}")

    minutes_by_meter: dict[str, list[pd.DataFrame]] = {}
    for db_path in db_paths:
        long_frame = _read_db_day(db_path)
        for meter in sorted(long_frame["meter"].unique()):
            minutes_by_meter.setdefault(meter, []).append(_wide_minutes(long_frame, meter))

    hourly_by_meter = {
        meter: _resample_hourly(pd.concat(minutes).sort_index())
        for meter, minutes in minutes_by_meter.items()
    }

    full_start = min(frame.index.min() for frame in hourly_by_meter.values())
    full_end = max(frame.index.max() for frame in hourly_by_meter.values())
    full_index = pd.date_range(full_start, full_end, freq="1h", tz="UTC")

    aligned = []
    for meter, frame in hourly_by_meter.items():
        frame = frame.reindex(full_index)
        frame.index.name = "time_utc"
        frame["meter"] = meter
        aligned.append(frame.reset_index())

    dataset = pd.concat(aligned, ignore_index=True)
    dataset["time_berlin"] = dataset["time_utc"].dt.tz_convert("Europe/Berlin")
    dataset = dataset[
        ["meter", "time_utc", "time_berlin", *SIGNAL_COLUMNS, "coverage"]
    ].sort_values(["meter", "time_utc"]).reset_index(drop=True)

    if cache_path is not None:
        dataset.to_parquet(cache_path, index=False)
    return dataset


def gap_report(dataset: pd.DataFrame) -> pd.DataFrame:
    """One row per meter: expected vs. clean hours, and the worst gaps."""
    rows = []
    for meter, group in dataset.groupby("meter"):
        total = len(group)
        clean = int(group["p_total_w"].notna().sum())
        rows.append(
            {
                "meter": meter,
                "expected_hours": total,
                "clean_hours": clean,
                "missing_hours": total - clean,
                "coverage_pct": round(100 * clean / total, 2) if total else float("nan"),
                "first_hour_utc": group["time_utc"].min(),
                "last_hour_utc": group["time_utc"].max(),
            }
        )
    return pd.DataFrame(rows).sort_values("meter").reset_index(drop=True)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "archive_dir",
        nargs="?",
        default=(
            r"C:\Users\KRISHNAPRIYA\Nextcloud\Power Quality -group 3-2026_27 winter"
            r"\Lab Data for power quality"
        ),
        help="Folder containing common_*.db files",
    )
    parser.add_argument(
        "--cache",
        default="hourly_dataset.parquet",
        help="Where to write the cleaned hourly table (parquet)",
    )
    args = parser.parse_args()

    data = build_hourly_dataset(args.archive_dir, cache_path=args.cache)
    print(f"Wrote {len(data):,} rows to {args.cache}")
    print(gap_report(data).to_string(index=False))
