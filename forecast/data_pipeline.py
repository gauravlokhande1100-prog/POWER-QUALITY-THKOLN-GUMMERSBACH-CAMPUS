"""Build a clean, gap-aware hourly table for all five campus meters.

Reads the `campus_day_*.zip` daily archives (one UTC day of 1-second readings
per meter) produced by the common collector, keeps only the columns needed
for load and power-quality forecasting, resamples to hourly means, flags
hours with too little coverage, and aligns every meter to the same UTC hour
range so missing data shows up as gaps rather than missing rows.
"""

from __future__ import annotations

import re
import zipfile
from pathlib import Path

import pandas as pd

METER_FILE_RE = re.compile(r"^(?P<day>campus_day_\d{4}-\d{2}-\d{2})/(?P<meter>R\d+)_1s\.csv$")

# Columns pulled from each <meter>_1s.csv. p_total_w drives the load forecast;
# the rest are the power-quality indicators from the task list (THD_i, power
# factor, voltage THD, current/voltage unbalance).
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
# trusted; otherwise every signal for that hour is set to NaN (a gap).
MIN_HOURLY_COVERAGE = 0.80


def _discover(archive_dir: Path) -> dict[str, list[tuple[str, str]]]:
    """Map each meter id to a sorted list of (zip_path, day_folder) pairs."""
    by_meter: dict[str, list[tuple[str, str]]] = {}
    for zip_path in sorted(archive_dir.glob("campus_day_*.zip")):
        with zipfile.ZipFile(zip_path) as archive:
            for name in archive.namelist():
                match = METER_FILE_RE.match(name)
                if match:
                    by_meter.setdefault(match.group("meter"), []).append(
                        (str(zip_path), match.group("day"))
                    )
    if not by_meter:
        raise FileNotFoundError(f"No campus_day_*.zip meter files found under {archive_dir}")
    for entries in by_meter.values():
        entries.sort(key=lambda item: item[1])
    return by_meter


def _read_meter_day(zip_path: str, day_folder: str, meter: str) -> pd.DataFrame:
    entry = f"{day_folder}/{meter}_1s.csv"
    with zipfile.ZipFile(zip_path) as archive:
        with archive.open(entry) as stream:
            header = pd.read_csv(stream, nrows=0).columns
        available = ["time_utc"] + [col for col in SIGNAL_COLUMNS if col in header]
        with archive.open(entry) as stream:
            frame = pd.read_csv(stream, usecols=available, parse_dates=["time_utc"])

    for missing in SIGNAL_COLUMNS:
        if missing not in frame.columns:
            frame[missing] = pd.NA

    frame["time_utc"] = frame["time_utc"].dt.tz_localize("UTC")
    frame = frame.set_index("time_utc")
    frame["thd_i_n_pct"] = frame["thd_i_n_pct"].clip(upper=THD_I_N_CLIP_PCT)
    return frame[SIGNAL_COLUMNS]


def _resample_hourly(frame: pd.DataFrame) -> pd.DataFrame:
    coverage = frame["p_total_w"].resample("1h").count() / 3600
    hourly = frame.resample("1h").mean()
    hourly["coverage"] = coverage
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
    by_meter = _discover(archive_dir)

    hourly_by_meter: dict[str, pd.DataFrame] = {}
    for meter, entries in by_meter.items():
        day_frames = [
            _resample_hourly(_read_meter_day(zip_path, day_folder, meter))
            for zip_path, day_folder in entries
        ]
        hourly_by_meter[meter] = pd.concat(day_frames).sort_index()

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
        help="Folder containing campus_day_*.zip files",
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
