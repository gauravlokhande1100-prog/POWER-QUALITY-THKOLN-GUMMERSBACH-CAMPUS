# Frontend — Phase 3

Static HTML/CSS/JS dashboard served by the Phase 2 backend at `http://localhost:8000`.
No build step, no framework — plain HTML, shared CSS, and vanilla JavaScript only.

---

## Flowchart

```
              Browser (http://localhost:8000)
                            │
         ┌──────────────────┼──────────────────┐
         │                  │                  │
     HTML pages        /static/css        /static/js
     (9 pages)          style.css          auth.js
     served by                              api.js
     backend                               charts.js
         │
         ▼
┌─────────────────────────────────────┐
│              auth.js                │
│  checkAuth()  — redirect if no token│
│  initNav()    — fill username/role  │
│  logout()     — POST /api/logout    │
└───────────────┬─────────────────────┘
                │
┌───────────────▼─────────────────────┐
│               api.js                │
│  api.meters()   api.series()        │
│  api.live()     api.harmonics()     │
│  api.alarms()   api.days()          │
└───────────────┬─────────────────────┘
                │  fetch /api/*
┌───────────────▼─────────────────────┐
│             charts.js               │
│  renderLineChart()                  │
│  renderHarmonicsChart()             │
│  calcKpis()   fmt()                 │
└─────────────────────────────────────┘
```

---

## Files

| File | Purpose |
|------|---------|
| `css/style.css` | All styles — nav, KPI cards, chart containers, tables, login form, responsive |
| `js/auth.js` | Session management — token storage, `checkAuth`, `initNav`, `logout` |
| `js/api.js` | All API calls — wraps fetch with auth headers, handles 401 redirect |
| `js/charts.js` | Chart.js helpers — time-series line charts, harmonics bar charts, KPI calculator |
| `pages/login.html` | Login form — standalone page, redirects to dashboard on success |
| `pages/dashboard.html` | Home — 4 KPI cards + 5 meter cards with live values, 60 s auto-refresh |
| `pages/history.html` | Time-series browser — meter/parameter selector, day navigation, line chart |
| `pages/harmonics.html` | Harmonic spectra — voltage/current, day navigation, bar chart with EN 50160 limit |
| `pages/alarms.html` | Active EN 50160 violations + stored alarm events table with acknowledge button, 30 s auto-refresh |
| `pages/reports.html` | PQ report (EN 50160 verdict), alarm report, and audit report — date picker, renders in-page |
| `pages/audit.html` | Full audit log table — visible to Admin role only |
| `pages/forecast.html` | Next-day forecast placeholder (not yet implemented) |
| `pages/admin.html` | Full user management — create/delete/unlock accounts, change passwords, resolve reset requests |
| `Dockerfile` | nginx:alpine image — serves frontend on port 3000 for Phase 4 |

---

## Pages

| URL | Page | Role needed | Description |
|-----|------|-------------|-------------|
| `/login` | Login | — | Username + password, redirects to dashboard |
| `/` | Dashboard | Any | Live KPIs, all meter cards, alarm panel, power chart |
| `/history` | History | Any | Time-series line charts per meter / parameter |
| `/harmonics` | Harmonics | Any | Voltage / current harmonic bar charts, H02–H25 with EN 50160 limit |
| `/alarms` | Alarms | Any | Active EN 50160 violations + stored events table with acknowledge button |
| `/reports` | Reports | Any | PQ report (EN 50160 verdict), alarm report, audit report — all with date pickers |
| `/audit` | Audit log | Admin | Full audit log table with category, user, IP, and detail |
| `/forecast` | Forecast | Any | Planned next-day forecast (not yet implemented) |
| `/admin` | Admin | Admin | User management — create/delete/unlock, change/reset passwords |

---

## Data Sources — What feeds each page

Each section of the UI reads from a specific table in `energy.db`, via a specific API endpoint.
Understanding this avoids confusion when data looks stale or missing.

| Page / Section | DB Table(s) | API Endpoint | Synced by | Refresh | Coverage |
|---|---|---|---|---|---|
| Dashboard — KPI bar, Meter table, Voltage Quality | `live_values` + `meters_online` | `/api/live` | `sync_live()` | 60 s | Real-time snapshot (latest value per meter/param) |
| Dashboard — Power chart | `measurements_1min` | `/api/series` | `sync_daily()` | On load | Completed days only — most recent available day |
| Dashboard — Alarms panel | `alarm_events` | `/api/alarms` | `sync_daily()` | 60 s | All active / unacked alarms |
| History | `measurements_1min` | `/api/series` | `sync_daily()` | On date select | Any imported day — date picker |
| Harmonics | `harmonics_10min` | `/api/harmonics` | `sync_daily()` | On date select | Any imported day — date picker |
| Alarms page | `alarm_events` | `/api/alarms` | `sync_daily()` | 30 s | All active / unacked alarms |

### Why today's data is never in the chart

`sync_daily()` imports `common_YYYY-MM-DD.db` files from Sciebo.
These files are produced only for **completed days** — today's file does not exist until after midnight.
Live real-time values (KPI bar, meter table) come from `sync_live()` via `campus_live.db` and are always current.

### Online status logic

A meter is shown as **ONLINE** only when:
1. `meters_online.online = 1` (set by `sync_live()` from the collector's status), **AND**
2. The most recent value in `live_values` for that meter is **less than 5 minutes old**

If either condition fails the meter shows **OFFLINE (Xm ago)**.
This prevents the dashboard from showing stale "online" status when the live sync has been interrupted.

---

## Running

The frontend is served by the backend — no separate server needed in development:

```bash
# From the project root
conda activate gmpq
cd backend
uvicorn main:app --reload --port 8000
```

Then open: http://localhost:8000/login

---

## Running with Docker

```bash
# From project root
docker-compose up -d

# Check logs
docker-compose logs -f api
```

The backend (`api` container) serves both the frontend static files and the `/api/*` endpoints on port 8000.
No separate nginx container is needed — `main.py` mounts `frontend/` as a static directory.

---

## Setup for Teammates

No install needed — these are static files served by the backend.

**Steps:**
1. Clone the repo
2. Start the backend (see `backend/README.md`)
3. Open http://localhost:8000/login in the browser
4. Log in with any of the development credentials:

| Username | Password | Role |
|----------|----------|------|
| admin | Admin@1234 | Admin |
| operator | Operator@1 | Operator |
| viewer | Viewer@123 | Viewer |

---

## Notes

- All pages call `checkAuth()` on load — unauthenticated users are redirected to `/login`.
- `initNav()` marks the active nav link, fills the username/role badge, hides Admin/Audit links for non-Admin users, fires the audit `screen_open` event, and starts the 60-second alarm badge poll.
- Token and user info are stored in `sessionStorage` (keys: `pq_token`, `pq_user`) — cleared on tab close.
- Chart.js 4 and the date-fns adapter are loaded from CDN — internet required on first load.
- EN 50160 voltage harmonic limits (orders 2–25) are hardcoded in `charts.js` for the limit line overlay.
