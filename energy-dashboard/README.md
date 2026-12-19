# Energy Management Dashboard

A web dashboard for the campus power-quality measurements. It imports the
daily measurement files from the Sciebo folder and shows them per meter and
day: power, current, voltage, power-quality indicators, energy, network
parameters, and voltage and current harmonics.

## Features

- **Line charts** with L1, L2, L3, N and Total as separate lines that you can switch on and off.
- **Harmonics** as a spectrum (in % of the fundamental or absolute). You can pick the daily average, the daily maximum or a single 10-minute interval. Clicking a bar shows that harmonic over the day.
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

## API

All endpoints return JSON. Days are `YYYY-MM-DD`; timestamps are Unix seconds.

| Endpoint | Returns |
|---|---|
| `GET /api/status` | state of the background import and a data version that changes after each import |
| `GET /api/meters` | all meter IDs |
| `GET /api/parameters?meter=R2115` | parameters of a meter with units, and whether it has harmonics |
| `GET /api/days?meter=…&parameters=p_l1_w,p_total_w` | days with data |
| `GET /api/series?meter=…&parameters=…&day=…` | 1-minute values of several parameters for one day |
| `GET /api/harmonics/days?meter=…&kind=u` | days with harmonics (`kind`: `u` voltage, `i` current) |
| `GET /api/harmonics?meter=…&kind=u&day=…` | all harmonics of one day (10-minute values) |

Interactive API documentation is at <http://127.0.0.1:8000/docs>.

## Troubleshooting

| Problem | Cause and fix |
|---|---|
| Dashboard shows "Error loading measurements" | The server is still running old code. Restart it. |
| Page looks wrong after an update | The browser is using cached files. Press Ctrl + F5. |
| "Import failed" in the header | See the server log. A file that Sciebo was still syncing is retried at the next check. |
| No data at all | Check `ENERGY_SOURCE_DIR` in `.env`. The server log shows the folder it looked in. |
