# Power & Power Quality Forecast

Builds a clean hourly table from the campus collector's daily `common_*.db`
databases, a same-hour/same-day-type baseline, and a LightGBM multi-day-ahead
forecast for power (`p_total_w`) and power-quality indicators (`pf_total`,
`thd_i_n_pct`) — one model per target, pooling all five meters.

## Run on Windows

```powershell
python -m pip install -r requirements.txt
python data_pipeline.py "C:\path\to\Lab Data for power quality" --cache hourly_dataset.parquet
python lgbm_forecast.py hourly_dataset.parquet --test-days 7 --horizon-days 7
```

`data_pipeline.py` takes the folder containing the daily `common_*.db`
databases and writes a cleaned hourly `.parquet` cache. `lgbm_forecast.py`
trains and evaluates against that cache and writes `forecast.csv`.

`run_daily_forecast.ps1` runs both steps and is meant to be called once a
day by a Windows scheduled task (see the task's own log, `daily_forecast_log.txt`).

## data_pipeline.py

Reads each day's `agg_1min` table from `common_YYYY-MM-DD.db` (the same
files the energy dashboard imports), keeps `p_total_w`, `pf_total`,
`thd_i_n_pct`, `thd_u_l1_pct`, `i_unbalance_pct`, `u_unbalance_pct`, and
`f_hz`, clips the non-physical `thd_i_n_pct` spikes that occur when the
neutral current is near zero, and resamples the 1-minute aggregates to
hourly means. An hour is only kept if at least 80% of its 3,600 one-second
samples are present (via the database's own per-minute sample count);
otherwise it's marked as a gap. All five meters are aligned to the same UTC
hour range and converted to Europe/Berlin local time, so missing data and
weekday/weekend boundaries line up across meters. Each day's database file
is copied to a temp folder before reading, since the Sciebo/Nextcloud
client may still be syncing today's file while it's open.

## baseline.py

The "same hour, same type of day" baseline: for each meter, averages a
target over every training hour sharing the same local hour-of-day and
weekday/weekend type. This is the score the LightGBM model has to beat.

## lgbm_forecast.py

Builds a feature table (hour-of-day, weekday, weekend flag, month; lag
features at 24h/48h/72h/168h; a trailing 7-day same-hour mean/std;
yesterday's daily average), splits the data chronologically (earlier weeks
train, last `--test-days` local days test by default 7), trains one
LightGBM regressor per target (meter is a categorical feature), and reports
MAE for both the baseline and LightGBM side by side, plus a daily-peak
check.

It then forecasts `--horizon-days` full local days ahead (default 7) for
every meter and writes `forecast.csv` (columns: `meter`, `time_utc`,
`time_berlin`, `p_total_w_pred`, `pf_total_pred`, `thd_i_n_pct_pred`) — the
file the dashboard's `/api/forecast` endpoint reads. Only the first
forecast day's lag features (24h/48h/72h) come entirely from real history;
each later day's predictions are folded back into the series as if they
were real before the next day's features are built, since real future data
doesn't exist yet. The 168h (one-week) lag always reaches a real day within
a 7-day horizon, so it never depends on a prediction.

**Current result with ~4 weeks of data:** the baseline usually matches or
beats LightGBM on `p_total_w` and is mixed on `thd_i_n_pct`, but LightGBM
tends to win on `pf_total`. This is expected with this little history — the
baseline already captures the strong daily/weekly pattern directly, while a
tree model needs more weeks of lag history to learn anything beyond that.
Re-run the comparison as more days accumulate; once LightGBM consistently
beats the baseline's MAE, prefer it in the UI, with the baseline kept as a
sanity check. Accuracy also degrades the further into the horizon a day
is, since later days lean on earlier predictions instead of only real data.
