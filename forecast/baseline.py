"""Same-hour / same-type-of-day baseline (task 4) — the score the LightGBM model must beat.

For each meter, averages a target over every training hour that shares the
same local hour-of-day and the same day type (weekday vs. weekend). This is
the "redo the baseline with same hour on the same type of day" step, now
possible with enough calendar days collected.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

DEFAULT_TARGETS = ["p_total_w", "pf_total", "thd_i_n_pct"]


def day_type(time_berlin: pd.Series) -> pd.Series:
    return pd.Series(
        np.where(time_berlin.dt.dayofweek >= 5, "weekend", "weekday"),
        index=time_berlin.index,
    )


def _with_keys(frame: pd.DataFrame) -> pd.DataFrame:
    frame = frame.copy()
    frame["day_type"] = day_type(frame["time_berlin"])
    frame["hour_local"] = frame["time_berlin"].dt.hour
    return frame


def fit_baseline_table(train: pd.DataFrame, targets: list[str] = DEFAULT_TARGETS) -> pd.DataFrame:
    """Mean of each target by (meter, day_type, hour_local) over the training rows."""
    keyed = _with_keys(train)
    return (
        keyed.groupby(["meter", "day_type", "hour_local"])[targets]
        .mean()
        .reset_index()
    )


def predict_baseline(
    frame: pd.DataFrame, baseline_table: pd.DataFrame, targets: list[str] = DEFAULT_TARGETS
) -> pd.DataFrame:
    """Attach `<target>_baseline` columns to `frame` by (meter, day_type, hour_local) lookup."""
    keyed = _with_keys(frame)
    return keyed.merge(
        baseline_table.rename(columns={t: f"{t}_baseline" for t in targets}),
        on=["meter", "day_type", "hour_local"],
        how="left",
    )


def score_baseline(
    test: pd.DataFrame, baseline_table: pd.DataFrame, targets: list[str] = DEFAULT_TARGETS
) -> pd.DataFrame:
    """Per-meter, per-target mean absolute error of the baseline on `test`."""
    merged = predict_baseline(test, baseline_table, targets)
    rows = []
    for meter, group in merged.groupby("meter"):
        row = {"meter": meter, "test_hours": len(group)}
        for target in targets:
            actual, predicted = group[target], group[f"{target}_baseline"]
            mask = actual.notna() & predicted.notna()
            row[f"{target}_mae"] = (
                float((actual[mask] - predicted[mask]).abs().mean()) if mask.any() else float("nan")
            )
        rows.append(row)
    return pd.DataFrame(rows).sort_values("meter").reset_index(drop=True)
