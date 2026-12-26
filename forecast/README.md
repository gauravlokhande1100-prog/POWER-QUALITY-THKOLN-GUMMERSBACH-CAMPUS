# Power & Power Quality Forecast

Builds a clean hourly table from the campus collector's daily archives, a
same-hour/same-day-type baseline, and a LightGBM day-ahead forecast for
power (`p_total_w`) and power-quality indicators (`pf_total`,
`thd_i_n_pct`) — one model per target, pooling all five meters.

## Run on Windows

```powershell
python -m pip install -r requirements.txt
python data_pipeline.py "C:\path\to\Lab Data for power quality" --cache hourly_dataset.parquet
python lgbm_forecast.py hourly_dataset.parquet --test-days 7
```

`data_pipeline.py` takes the folder containing the `campus_day_*.zip` daily
archives and writes a cleaned hourly `.parquet` cache. `lgbm_forecast.py`
trains and evaluates against that cache and writes `next_day_forecast.csv`.

## data_pipeline.py

Reads each `<meter>_1s.csv` inside the daily ZIPs, keeps `p_total_w`,
`pf_total`, `thd_i_n_pct`, `thd_u_l1_pct`, `i_unbalance_pct`,
`u_unbalance_pct`, and `f_hz`, clips the non-physical `thd_i_n_pct` spikes
that occur when the neutral current is near zero, and resamples to hourly
means. An hour is only kept if at least 80% of its 3,600 one-second samples
are present; otherwise it's marked as a gap. All five meters are aligned to
the same UTC hour range and converted to Europe/Berlin local time, so
missing data and weekday/weekend boundaries line up across meters. The
collector's CSV schema changed partway through the archive (early days have
38 columns, later days 69); the loader detects this per file and fills
columns that don't exist yet with NaN rather than failing.

## baseline.py

The "same hour, same type of day" baseline: for each meter, averages a
target over every training hour sharing the same local hour-of-day and
weekday/weekend type. This is the score the LightGBM model has to beat.

## lgbm_forecast.py

Builds a feature table (hour-of-day, weekday, weekend flag, month; lag
features at 24h/48h/72h/168h; a trailing 7-day same-hour mean/std;
yesterday's daily average), splits the data chronologically (earlier weeks
train, last 7 local days test by default), trains one LightGBM regressor
per target (meter is a categorical feature), and reports MAE for both the
baseline and LightGBM side by side, plus a daily-peak check. It then
forecasts the next full local day for every meter and writes
`next_day_forecast.csv` (columns: `meter`, `time_utc`, `time_berlin`,
`p_total_w_pred`, `pf_total_pred`, `thd_i_n_pct_pred`) — the file a UI
should read to display predictions.

**Current result with ~3.5 weeks of data:** the baseline usually matches or
beats LightGBM on `p_total_w` and is mixed on `thd_i_n_pct`, but LightGBM
tends to win on `pf_total`. This is expected with this little history — the
baseline already captures the strong daily/weekly pattern directly, while a
tree model needs more weeks of lag history to learn anything beyond that.
Re-run the comparison as more `campus_day_*.zip` archives accumulate; once
LightGBM consistently beats the baseline's MAE, prefer it in the UI, with
the baseline kept as a sanity check.
