"""LightGBM multi-day-ahead forecast for power (p_total_w) and power quality
(pf_total, thd_i_n_pct), trained on the cleaned hourly table from
data_pipeline.py.

Task 5: build the feature table, train on the first weeks, test on the
last week, compare against the same-hour/same-day-type baseline (task 4),
and report a peak forecast.

Usage (from the forecast/ folder, so forecast.csv lands next to scripts/):
    python scripts\lgbm_forecast.py [hourly_dataset.parquet] [--test-days 7] [--horizon-days 7]
"""

from __future__ import annotations

import argparse
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from baseline import DEFAULT_TARGETS, fit_baseline_table, predict_baseline, score_baseline

TARGETS = DEFAULT_TARGETS  # ["p_total_w", "pf_total", "thd_i_n_pct"]

# Same-hour lags (in hourly steps) and the backward-looking rolling windows
# built on top of them. All are computed per meter via shift(), so a feature
# for hour h never uses information from hour h or later — safe for a
# day-ahead forecast.
LAG_HOURS = [24, 48, 72, 168]  # yesterday, 2 days ago, 3 days ago, 1 week ago
SAME_HOUR_WEEK_LAGS = [24, 48, 72, 96, 120, 144, 168]  # up to 7 days back, same hour

CATEGORICAL_FEATURES = ["meter", "day_type"]


def build_feature_table(dataset: pd.DataFrame, targets: list[str] = TARGETS) -> tuple[pd.DataFrame, list[str]]:
    """Add calendar + lag/rolling features per meter. Returns (table, feature_columns)."""
    df = dataset.sort_values(["meter", "time_utc"]).reset_index(drop=True).copy()

    df["hour_local"] = df["time_berlin"].dt.hour
    df["dayofweek_local"] = df["time_berlin"].dt.dayofweek
    df["is_weekend"] = (df["dayofweek_local"] >= 5).astype(int)
    df["day_type"] = np.where(df["is_weekend"] == 1, "weekend", "weekday")
    df["month"] = df["time_berlin"].dt.month
    df["day_of_month"] = df["time_berlin"].dt.day

    feature_cols = ["hour_local", "dayofweek_local", "is_weekend", "month", "day_of_month", "meter", "day_type"]

    all_lags = sorted(set(LAG_HOURS) | set(SAME_HOUR_WEEK_LAGS))
    grouped = df.groupby("meter", group_keys=False)
    for target in targets:
        for lag in all_lags:
            col = f"{target}_lag{lag}h"
            df[col] = grouped[target].shift(lag)
            if lag in LAG_HOURS:
                feature_cols.append(col)

        same_hour_cols = [f"{target}_lag{lag}h" for lag in SAME_HOUR_WEEK_LAGS]
        df[f"{target}_sameHour_7d_mean"] = df[same_hour_cols].mean(axis=1, skipna=True)
        df[f"{target}_sameHour_7d_std"] = df[same_hour_cols].std(axis=1, skipna=True)
        feature_cols += [f"{target}_sameHour_7d_mean", f"{target}_sameHour_7d_std"]

        # Yesterday's whole-day average: a smoothed level feature, computed
        # on a series already shifted 24h so it never looks past hour h-24.
        df[f"{target}_prevDay_mean"] = grouped[target].transform(
            lambda s: s.shift(24).rolling(24, min_periods=12).mean()
        )
        feature_cols.append(f"{target}_prevDay_mean")

    for col in CATEGORICAL_FEATURES:
        df[col] = df[col].astype("category")

    return df, feature_cols


def chronological_split(df: pd.DataFrame, test_days: int = 7) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Train on everything before the last `test_days` local calendar days; test on those days."""
    local_dates = df["time_berlin"].dt.date
    cutoff = sorted(local_dates.unique())[-test_days]
    train = df[local_dates < cutoff].copy()
    test = df[local_dates >= cutoff].copy()
    return train, test


def train_models(
    train: pd.DataFrame, feature_cols: list[str], targets: list[str] = TARGETS
) -> dict[str, lgb.Booster]:
    """One LightGBM regressor per target, pooling all meters (meter is a categorical feature)."""
    models: dict[str, lgb.Booster] = {}
    for target in targets:
        rows = train.dropna(subset=[target])
        if len(rows) < 50:
            print(f"Skipping {target}: only {len(rows)} labeled training rows.")
            continue

        local_dates = rows["time_berlin"].dt.date
        val_cutoff = sorted(local_dates.unique())[-4]  # last 4 train days as validation
        fit_rows, val_rows = rows[local_dates < val_cutoff], rows[local_dates >= val_cutoff]
        if len(val_rows) < 10:
            fit_rows, val_rows = rows, rows

        fit_set = lgb.Dataset(
            fit_rows[feature_cols], label=fit_rows[target], categorical_feature=CATEGORICAL_FEATURES
        )
        val_set = lgb.Dataset(
            val_rows[feature_cols], label=val_rows[target], categorical_feature=CATEGORICAL_FEATURES,
            reference=fit_set,
        )
        params = {
            "objective": "regression",
            "metric": "mae",
            "num_leaves": 15,
            "max_depth": 5,
            "min_data_in_leaf": 10,
            "learning_rate": 0.05,
            "feature_fraction": 0.8,
            "verbose": -1,
        }
        models[target] = lgb.train(
            params,
            fit_set,
            num_boost_round=500,
            valid_sets=[val_set],
            callbacks=[lgb.early_stopping(30, verbose=False), lgb.log_evaluation(0)],
        )
    return models


def predict(models: dict[str, lgb.Booster], frame: pd.DataFrame, feature_cols: list[str]) -> pd.DataFrame:
    out = frame.copy()
    for target, model in models.items():
        out[f"{target}_pred"] = model.predict(out[feature_cols], num_iteration=model.best_iteration)
    return out


def score_lgbm(test_pred: pd.DataFrame, targets: list[str] = TARGETS) -> pd.DataFrame:
    rows = []
    for meter, group in test_pred.groupby("meter", observed=True):
        row = {"meter": meter, "test_hours": len(group)}
        for target in targets:
            pred_col = f"{target}_pred"
            if pred_col not in group:
                continue
            actual, predicted = group[target], group[pred_col]
            mask = actual.notna() & predicted.notna()
            row[f"{target}_mae"] = (
                float((actual[mask] - predicted[mask]).abs().mean()) if mask.any() else float("nan")
            )
        rows.append(row)
    return pd.DataFrame(rows).sort_values("meter").reset_index(drop=True)


def daily_peak_comparison(test_pred: pd.DataFrame) -> pd.DataFrame:
    """Actual vs. predicted daily peak p_total_w, per meter per local day."""
    df = test_pred.copy()
    df["local_date"] = df["time_berlin"].dt.date
    rows = []
    for (meter, day), group in df.groupby(["meter", "local_date"], observed=True):
        if group["p_total_w"].notna().sum() == 0 or "p_total_w_pred" not in group:
            continue
        actual_peak = group["p_total_w"].max()
        predicted_peak = group["p_total_w_pred"].max()
        rows.append(
            {
                "meter": meter,
                "local_date": day,
                "actual_peak_kw": actual_peak / 1000,
                "predicted_peak_kw": predicted_peak / 1000,
                "error_kw": (predicted_peak - actual_peak) / 1000,
            }
        )
    return pd.DataFrame(rows).sort_values(["meter", "local_date"]).reset_index(drop=True)


def forecast_horizon(
    dataset: pd.DataFrame, models: dict[str, lgb.Booster], targets: list[str] = TARGETS, horizon_days: int = 7
) -> pd.DataFrame:
    """Forecast `horizon_days` days ahead, one day at a time, for every meter.

    The archive is UTC-aligned, so its last UTC hour (23:00) falls on 00:00
    of the *next* Berlin calendar day. That date has only one hour of real
    data, so a naive max() would treat it as "today" and forecast one day
    too far ahead. Use the last local day with a near-complete set of hours
    as the anchor instead.

    A day-ahead model's lag features (24h/48h/72h) are all real history for
    the first forecast day, same as a single day-ahead forecast. From the
    second day on, those lags would reach into hours that don't exist yet,
    so each day's predictions are folded back into the series as if they
    were real before the next day's features are built. lag168 (one week
    back) always reaches a real day within a 7-day horizon, so only the
    shorter lags ever see predicted values.
    """
    one_meter = dataset[dataset["meter"] == dataset["meter"].iloc[0]]
    hours_per_local_date = one_meter.groupby(one_meter["time_berlin"].dt.date).size()
    complete_dates = hours_per_local_date[hours_per_local_date >= 20].index
    last_local_date = max(complete_dates)

    meters = dataset["meter"].unique()
    base_cols = ["meter", "time_utc", "time_berlin", *targets, "coverage"]
    combined = dataset[base_cols].copy()
    predictions = []

    for day_offset in range(1, horizon_days + 1):
        forecast_date = last_local_date + pd.Timedelta(days=day_offset)
        hours = pd.date_range(pd.Timestamp(forecast_date, tz="Europe/Berlin"), periods=24, freq="1h")

        future_rows = pd.DataFrame(
            [{"meter": meter, "time_berlin": hour} for meter in meters for hour in hours]
        )
        future_rows["time_berlin"] = pd.to_datetime(future_rows["time_berlin"])
        future_rows["time_utc"] = future_rows["time_berlin"].dt.tz_convert("UTC")
        for target in targets:
            future_rows[target] = np.nan
        future_rows["coverage"] = np.nan

        # dataset may already contain a real (non-NaN) row for the first
        # forecast day's first hour, since a UTC-aligned archive's last
        # hour (23:00 UTC) falls on 00:00 of the next Berlin day. Keep that
        # real row over the NaN placeholder so each (meter, hour) appears
        # exactly once.
        combined = pd.concat([combined, future_rows], ignore_index=True)
        combined = combined.drop_duplicates(subset=["meter", "time_utc"], keep="first")

        featured, feature_cols = build_feature_table(combined, targets)
        day_rows = featured[(featured["time_berlin"] >= hours[0]) & (featured["time_berlin"] <= hours[-1])]

        predicted = predict(models, day_rows, feature_cols)
        pred_cols = [f"{t}_pred" for t in targets if f"{t}_pred" in predicted]
        predictions.append(predicted[["meter", "time_utc", "time_berlin"] + pred_cols].copy())

        updates = predicted.set_index(["meter", "time_utc"])[pred_cols].rename(
            columns=lambda c: c.removesuffix("_pred")
        )
        combined = combined.set_index(["meter", "time_utc"])
        combined.update(updates)
        combined = combined.reset_index()[base_cols]

    result = pd.concat(predictions, ignore_index=True)
    return result.sort_values(["meter", "time_utc"]).reset_index(drop=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", nargs="?", default="hourly_dataset.parquet")
    parser.add_argument("--test-days", type=int, default=7)
    parser.add_argument("--horizon-days", type=int, default=7)
    args = parser.parse_args()

    dataset = pd.read_parquet(args.dataset)
    table, feature_cols = build_feature_table(dataset)
    train, test = chronological_split(table, test_days=args.test_days)

    print(f"Train: {train['time_berlin'].dt.date.min()} .. {train['time_berlin'].dt.date.max()} ({len(train)} rows)")
    print(f"Test:  {test['time_berlin'].dt.date.min()} .. {test['time_berlin'].dt.date.max()} ({len(test)} rows)")

    baseline_table = fit_baseline_table(train)
    baseline_scores = score_baseline(test, baseline_table)

    models = train_models(train, feature_cols)
    test_pred = predict(models, test, feature_cols)
    lgbm_scores = score_lgbm(test_pred)

    print("\n=== Baseline (same hour, same day type) MAE on held-out week ===")
    print(baseline_scores.to_string(index=False))

    print("\n=== LightGBM MAE on held-out week ===")
    print(lgbm_scores.to_string(index=False))

    comparison = baseline_scores.merge(lgbm_scores, on=["meter", "test_hours"], suffixes=("_baseline", "_lgbm"))
    for target in TARGETS:
        base_col, lgbm_col = f"{target}_mae_baseline", f"{target}_mae_lgbm"
        if base_col in comparison and lgbm_col in comparison:
            comparison[f"{target}_improvement_pct"] = (
                100 * (comparison[base_col] - comparison[lgbm_col]) / comparison[base_col]
            )
    print("\n=== LightGBM vs. baseline (positive = LightGBM better) ===")
    print(comparison.to_string(index=False))

    peaks = daily_peak_comparison(test_pred)
    print("\n=== Daily peak check (held-out week) ===")
    print(peaks.to_string(index=False))

    forecast = forecast_horizon(dataset, models, targets=TARGETS, horizon_days=args.horizon_days)
    forecast_path = Path("forecast.csv")
    forecast.to_csv(forecast_path, index=False)
    print(f"\nWrote {args.horizon_days}-day forecast ({len(forecast)} rows) to {forecast_path}")


if __name__ == "__main__":
    main()
