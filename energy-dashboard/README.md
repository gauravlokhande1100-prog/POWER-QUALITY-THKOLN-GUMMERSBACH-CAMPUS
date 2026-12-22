# Energy Management Dashboard

A web dashboard for the campus power-quality measurements. It imports the
daily measurement files from the Sciebo folder and shows them per meter for
the last hours, a day, a week, a month or any range of days: power, current, voltage, power-quality indicators, energy, network
parameters, and voltage and current harmonics.

## Features

- **Time ranges:** the *last 1, 3, 6 or 12 hours*, *Day*, *Week* (Monday to Sunday), *Month*, *All* or a *Custom* range with date and time (e.g. 19.12. 08:30 to 17:45, Berlin time). The arrows go to the previous or next period that has data. A click on a day button shows that day (or its week or month). The hour windows end at the newest measurement, not at the current time, because Sciebo delivers the data with some delay; the label shows the exact times. For hour windows and custom ranges the arrows move the window by its own length, and a window that shows the newest value follows new data.
- **Line charts** with L1, L2, L3, N and Total as separate lines that you can switch on and off. For ranges longer than about two days the server averages the 1-minute values (e.g. 5 minutes for a week, 15 minutes for a month), so the chart stays fast. The KPIs (average, maximum, latest value) are always computed from the 1-minute values.
- **Compare meters** (tab *Compare meters*, or the address `/#compare`): one measurement and one phase (or the total) at several measurement points in the same time range. One line per meter, each meter in a fixed colour, and a table with average, minimum, maximum, latest value and a bar to compare the averages. Meters are switched on and off with the buttons above the table. For energy the values are meter readings, so the screen shows the consumption in the period (newest reading minus first reading) instead. The time range is shared with the *Measurements* screen; the selection is remembered in the browser. Harmonics are not part of the comparison.
- **Compare periods** (tab *Compare periods*, or `/#periods`): one measurement and phase at one meter, in up to six days, weeks (Monday to Sunday), months or custom windows drawn on top of each other. The x axis is the time since the start of each period, so e.g. 08:00 of every day lines up. Quick selections: the last 2, 3 or 5 days or weeks, the last 2, 3 or 6 months, and the same weekday of the last 3 or 5 weeks. Each period can also be set with its date field (any day; it moves to the start of its week or month), added or removed. *Custom* windows have their own start and end (date and time): the newest 1–24 hours with one click, then repeated by the quick selection at the same time on the days or weeks before, or as windows directly one after the other. Windows that start at the same time of day are labelled with the clock time, others with the time since their start. The table shows average, minimum, maximum and the difference to the first period in percent; for energy the consumption in each period. A period that is still running is marked, as its average covers only part of it. Gaps in the data stay visible as gaps.
- **Harmonics** as a spectrum (in % of the fundamental or absolute). You can pick the average or the maximum over the selected range, or a single 10-minute interval (for ranges up to 8 days). Clicking a bar shows that harmonic over time.
- **EN 50160 limits** for voltage harmonics H2–H25. These are indicative only: the standard evaluates 95 % of the 10-minute values of a whole week.
- **Automatic updates:** the server looks for new files every 10 minutes, and the open dashboard reloads by itself when new data has arrived.
- **Light and dark mode:** switch with the button in the header. The browser remembers the choice; until then the dashboard follows the system setting.
- **Zoom** in every chart: drag across a range or Ctrl + mouse wheel, Shift + drag to move, pinch on touch screens; double-click or *Reset zoom* shows everything again.
- **English and German:** switch with EN | DE in the header; numbers and dates follow the language. All texts are in `frontend/js/i18n.js`, measurement names in `MEASUREMENTS` in `frontend/js/dashboard.js`.

## Setup

You need Python 3.10 or newer and the Sciebo folder with the lab data synced
to your computer.

```
python -m venv .venv
.venv\Scripts\activate            (Windows; on macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
```

Copy `.env.example` to `.env` and set `ENERGY_SOURCE_DIR` to your local
Sciebo folder that contains the `common_YYYY-MM-DD.db` files.

## Running

```
cd backend
python -m uvicorn main:app --port 8000
```

Then open <http://127.0.0.1:8000>.

The first start imports all files into `data/energy.db`, which takes a few
minutes. The header shows "Importing new data..." until it is done. After
that, only new or changed files are imported.

During development, add `--reload` so the server restarts when you change
Python code. Run only one server at a time: two servers would both import
into the same database.

To import without starting the server, run `python data_loader.py` from the
`backend` folder.

## Project structure

```
backend/
  config.py        settings (paths, time zone, import interval); reads .env
  data_loader.py   imports the daily source files into data/energy.db
  main.py          FastAPI app: background import, JSON API, serves the frontend
frontend/
  index.html       page layout
  css/style.css    styles
  js/dashboard.js  selection, day navigation, line charts, KPIs, loading, auto-refresh
  js/harmonics.js  harmonics spectrum and trend view
  js/compare.js    compare-meters screen (several meters), switching between screens
  js/periods.js    compare-periods screen (several days, weeks or months of one meter)
data/energy.db     dashboard database (created by the import, not shared)
benchmark.py,      separate tool: compares Sciebo access via WebDAV and the
dashboard.py       sync client (Streamlit app); dashboard for the result of benchmark.py 
```

## Data

Each source file `common_YYYY-MM-DD.db` holds one day (UTC) for all meters.
The import reads two of its tables:

| Source table | Content | Stored in |
|---|---|---|
| `agg_1min` | 1-minute values of the regular channels, e.g. `p_l1_w`, `u_l1n_v`, `thd_i_l1_pct` | `measurements_1min` |
| `agg_10min` | 10-minute values; only the harmonics are taken: `u_l1n_h01_v` … `u_l3n_h64_v`, `i_l1_h01_a` … `i_n_h25_a` | `harmonics_10min` |

- **Voltage harmonics** cover all orders 1–64.
- **Current harmonics** cover the odd orders 1–25 only.
- **Older files:** the files of 27–30 Nov 2026 use an older naming scheme for the harmonics, so those days don't appear in the harmonics view.
- **Days and times** in the dashboard are in Berlin time.
- **Storage:** `measurements_1min` is a `WITHOUT ROWID` table, so the values of one channel lie next to each other in the file and long ranges load quickly. Databases created before this change are converted once, automatically, at the next import (a few minutes; the log shows "Converting measurements_1min...").

## API

All endpoints return JSON. Days are `YYYY-MM-DD`; timestamps are Unix seconds.

| Endpoint | Returns |
|---|---|
| `GET /api/status` | state of the background import and a data version that changes after each import |
| `GET /api/meters` | all meter IDs |
| `GET /api/parameters?meter=R2115` | parameters of a meter with units, and whether it has harmonics |
| `GET /api/days?meter=…&parameters=p_l1_w,p_total_w` | days with data, and the first and latest timestamp |
| `GET /api/series?meter=…&parameters=…&from=…&to=…` | values of several parameters for a range of days (`from` and `to` included; `day=…` for one day; or `start=…&end=…` in Unix seconds, end excluded, for any window). Up to about two days these are the 1-minute values, longer ranges are averaged (`step` in seconds). `stats` holds count, average, minimum, maximum, first and latest value from the 1-minute values |
| `GET /api/harmonics/days?meter=…&kind=u` | days with harmonics (`kind`: `u` voltage, `i` current) |
| `GET /api/harmonics?meter=…&kind=u&from=…&to=…` | all harmonics of a range of days (or `day=…`, or `start=…&end=…`): 10-minute values for up to 8 days, averaged beyond that; `summary` holds average and maximum of every order over the range |

A range may cover at most 400 days.

Interactive API documentation is at <http://127.0.0.1:8000/docs>.

## Troubleshooting

| Problem | Cause and fix |
|---|---|
| Dashboard shows "Error loading measurements" | The server is still running old code. Restart it. |
| Page looks wrong after an update | The browser is using cached files. Press Ctrl + F5. |
| "Import failed" in the header | See the server log. A file that Sciebo was still syncing is retried at the next check. |
| No data at all | Check `ENERGY_SOURCE_DIR` in `.env`. The server log shows the folder it looked in. |
