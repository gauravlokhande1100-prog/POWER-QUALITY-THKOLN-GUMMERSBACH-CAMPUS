# PQ Monitor — Power Quality Dashboard
### TH Köln · Campus Gummersbach

*Continuous EN 50160 power-quality monitoring for the campus energy meters — live values, historical trends, harmonic analysis, automated alarms, and PDF-ready reports.*

---

## Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Quick start — Docker](#quick-start--docker)
- [Development setup](#development-setup)
- [Configuration (.env)](#configuration-env)
- [User accounts and roles](#user-accounts-and-roles)
- [API reference](#api-reference)
- [Database tables](#database-tables)
- [Frontend pages](#frontend-pages)
- [Data flow and sync](#data-flow-and-sync)
- [Standards](#standards)
- [Team](#team)

---

## Overview

Five Janitza energy meters are installed across Buildings R2 and R3 on campus.
PQ Monitor pulls their readings from the university's Sciebo file share, stores them
in a local SQLite database, and serves a browser dashboard — no proprietary SCADA
software required.

| What you get | Detail |
|---|---|
| **Live dashboard** | Latest voltage, current, frequency, power factor, THD per meter — refreshed every 60 s |
| **Historical charts** | 1-minute resolution time-series for any parameter and date going back to 27 Nov 2026 |
| **Harmonic spectra** | 10-minute harmonic bar charts (orders H02–H25) with EN 50160 limit overlay |
| **Automated alarms** | EN 50160 threshold violations detected automatically, persisted to DB, acknowledgeable |
| **Reports** | Power-quality report (EN 50160 verdict), alarm report, and audit report for any date range |
| **Audit trail** | Every login, logout, password change, and alarm acknowledgement is recorded |
| **User management** | Admin can create/delete accounts and unlock locked users; self-service password change |

---

## Architecture

```
  ┌───────────────────────────────────────────────────────┐
  │  Sciebo (WebDAV)                                      │
  │  common_YYYY-MM-DD.db  — daily 1-min + 10-min data   │
  │  campus_live.db        — live snapshot (every ~60 s)  │
  └───────────────────┬───────────────────────────────────┘
                      │  HTTPS / WebDAV
                      ▼
  ┌─────────────────────────────────┐
  │  database/sync.py               │  Docker container "sync"
  │  ├─ sync_live()   every 60 s    │  Runs continuously
  │  └─ sync_daily()  every 60 s    │  Writes to energy.db (WAL)
  └────────────────┬────────────────┘
                   │  Named Docker volume (Linux ext4)
                   ▼
  ┌────────────────────────────────────────────────────────┐
  │  energy.db  (SQLite + WAL mode)                        │
  │  measurements_1min  · harmonics_10min · live_values    │
  │  alarm_events · audit_log · sessions · …               │
  └────────────────┬───────────────────────────────────────┘
                   │  Shared Docker volume (read/write)
                   ▼
  ┌────────────────────────────────────────────────────────┐
  │  backend/main.py  (FastAPI)              port 8000     │  Docker container "api"
  │  ├─ /api/live  /api/series  /api/harmonics             │
  │  ├─ /api/alarms  /api/reports/pq  /api/reports/alarm   │
  │  ├─ /api/login  /api/logout  /api/users  /api/audit    │
  │  └─ /static/*  (serves the frontend/ folder)           │
  └────────────────┬───────────────────────────────────────┘
                   │  HTTP + Bearer token
                   ▼
  ┌────────────────────────────────────────────────────────┐
  │  Browser                                               │
  │  frontend/pages/*.html + js/api.js + js/charts.js      │
  └────────────────────────────────────────────────────────┘
```

---

## Project structure

```
ITS_PM/
├── docker-compose.yml          Two services: sync (database) + api (backend+frontend)
├── .env                        Secrets — not committed (see Configuration below)
├── PQ_MONITOR_README.md        This file
│
├── database/                   Phase 1 — data acquisition
│   ├── config.py               WebDAV credentials, paths, poll interval
│   ├── schema.py               CREATE TABLE statements; called at startup
│   ├── sync.py                 Main sync loop — WebDAV → SQLite
│   ├── status.py               CLI health check  (python status.py)
│   ├── check_webdav.py         One-shot WebDAV connectivity test
│   ├── Dockerfile
│   └── energy.db               The database (auto-created; not in Git)
│
├── backend/                    Phase 2 — REST API
│   ├── main.py                 FastAPI app — registers routers, serves frontend
│   ├── config.py               DB_PATH, SECRET_KEY, JWT_EXPIRE from .env
│   ├── auth/                   Login, session tokens, user CRUD, password reset
│   ├── data/                   Live values, 1-min series, 10-min harmonics
│   ├── alarms/                 EN 50160 threshold evaluation + alarm_events
│   ├── reports/                PQ report, alarm report, audit report
│   ├── audit/                  Audit log write + read
│   ├── forecast/               Stub — planned next-day forecast
│   ├── notifications/          Stub — planned email/push alerts
│   └── Dockerfile
│
└── frontend/                   Phase 3 — browser dashboard
    ├── pages/                  HTML pages (login, dashboard, history, …)
    ├── js/
    │   ├── api.js              All /api/* calls; handles 401 auto-redirect
    │   ├── auth.js             Token storage, checkAuth(), initNav(), logout()
    │   └── charts.js           Chart.js wrappers — line chart, harmonics bar chart
    └── css/style.css
```

---

## Quick start — Docker

**Prerequisites:** Docker Desktop with WSL 2 (Windows) or Docker Engine (Linux/Mac), Git.

```bash
# 1. Clone the repo
git clone <repo-url>
cd ITS_PM

# 2. Create the .env file
cp .env.example .env
# Edit .env — fill in WEBDAV_USER and WEBDAV_PASSWORD

# 3. Start both containers
docker-compose up -d

# 4. Watch the sync container download historical data (~24 days, a few minutes)
docker-compose logs -f sync

# 5. Open the dashboard
#    http://localhost:8000/login
```

The first run downloads all historical `.db` files from Sciebo.
Subsequent starts are fast — only new or changed files are fetched.

**Useful commands:**

```bash
docker-compose down           # stop (data is preserved)
docker-compose down -v        # stop AND delete energy.db volume (full reset)
docker-compose restart api    # restart only the backend after a code change
docker-compose logs -f        # tail all logs
```

---

## Development setup

Run the backend directly on your machine — no Docker needed during development:

```bash
# 1. Create the conda environment
conda create -n gmpq python=3.12 -y
conda activate gmpq

# 2. Install backend dependencies
pip install -r backend/requirements.txt

# 3. Ensure energy.db exists (run sync at least once, or use Docker just for sync)
docker-compose up -d sync

# 4. Start the backend (also serves the frontend at the same port)
cd backend
uvicorn main:app --reload --port 8000
```

Then open: **http://localhost:8000/login**

No `.env` needed for local development — `DB_PATH` resolves automatically to `database/energy.db`.

---

## Configuration (.env)

Create a `.env` file in the project root (never commit this file):

```dotenv
# Sciebo WebDAV — get credentials from the team
WEBDAV_URL=https://th-koeln.sciebo.de/remote.php/webdav/Power%20Quality%20-group%203-2026_27%20winter/Lab%20Data%20for%20power%20quality/
WEBDAV_USER=your@th-koeln.de
WEBDAV_PASSWORD=yourapppassword

# How often the daily file sync checks Sciebo (seconds)
POLL_SECONDS=60

# JWT signing key — change this in production
SECRET_KEY=change-me-in-production

# Session TTL in minutes (default 480 = 8 hours)
JWT_EXPIRE_MINUTES=480
```

The `.env.example` file in the repo lists all variables with safe defaults.

---

## User accounts and roles

Three built-in accounts exist for development:

| Username | Password | Role | Permissions |
|---|---|---|---|
| `admin` | `Admin@1234` | Admin | Full access — user management, audit log, all data |
| `operator` | `Operator@1` | Operator | Acknowledge alarms, view all data and reports |
| `viewer` | `Viewer@123` | Viewer | Read-only access to measurements, harmonics, reports |

**Account security rules:**
- Accounts lock after **3 consecutive wrong passwords** — an Admin must unlock them via `/admin`.
- Passwords must be ≥ 8 characters with uppercase, lowercase, number, and special character.
- Sessions expire after **8 hours** and are stored in SQLite (survive process restarts).
- Users can submit a "forgot password" request; an Admin resolves it and sets a new password.

---

## API reference

All endpoints are under `/api`. Protected endpoints require `Authorization: Bearer <token>`.

### Authentication

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/login` | — | `{"username","password"}` → `{token, username, role}` |
| `POST` | `/api/logout` | Any | Invalidates the token, records audit event |
| `GET` | `/api/me` | Any | Returns `{username, role}` for the current token |
| `GET` | `/api/users` | Admin | List all accounts with lock/fail-attempt status |
| `POST` | `/api/users` | Admin | Create account: `{"username","password","role"}` |
| `DELETE` | `/api/users/{username}` | Admin | Delete account and all sessions |
| `POST` | `/api/users/{username}/unlock` | Admin | Reset failed attempts and unlock account |
| `PATCH` | `/api/me/password` | Any | Self-service password change |
| `PATCH` | `/api/users/{username}/password` | Admin | Admin-forced password change |
| `POST` | `/api/forgot-password` | — | Submit a reset request (no token needed) |
| `GET` | `/api/forgot-password/requests` | Admin | List pending reset requests |
| `POST` | `/api/forgot-password/requests/{id}/resolve` | Admin | Resolve request and set new password |

### Measurement data

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/live` | — | Latest value snapshot for all meters |
| `GET` | `/api/status` | — | DB sync timestamps and per-meter freshness |
| `GET` | `/api/meters` | — | List distinct meter IDs |
| `GET` | `/api/parameters?meter=X` | — | Parameters + units for a meter |
| `GET` | `/api/days?meter=X&parameters=P1,P2` | — | Dates that have data for the given parameters |
| `GET` | `/api/series?meter=X&parameters=P1,P2&day=YYYY-MM-DD` | — | 1-min time-series for one day |
| `GET` | `/api/series?meter=X&parameters=P1&start=…&end=…` | — | 1-min time-series for a custom range |
| `GET` | `/api/harmonics/days?meter=X&kind=u` | — | Dates with harmonic data (`u`=voltage, `i`=current) |
| `GET` | `/api/harmonics?meter=X&kind=u&day=YYYY-MM-DD` | — | 10-min harmonic spectra for one day |
| `GET` | `/api/harmonics/{meter}?from_ts=…&to_ts=…` | — | Harmonic rows for a Unix timestamp range |

### Alarms

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/alarms?meter=X` | — | Active EN 50160 violations (last 5 min) |
| `GET` | `/api/alarms/events?acknowledged=false` | Any | Stored alarm events, unacknowledged by default |
| `POST` | `/api/alarms/events/{id}/acknowledge` | Any | Acknowledge an alarm event |

### Reports

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/reports/pq?meter=X&start=…&end=…` | Any | EN 50160 power-quality report for a date range |
| `GET` | `/api/reports/alarm?meters=X,Y&start=…&end=…` | Any | Alarm event report with per-day counts |
| `GET` | `/api/reports/audit?start=…&end=…` | Any | Audit log report with event breakdown |

### Audit

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/audit?limit=100` | Admin | Most recent audit log entries |
| `POST` | `/api/audit/event` | Any | Frontend navigation/button events (`screen_open`, `button_press`, `export`) |

---

## Database tables

All data lives in `database/energy.db` (SQLite, WAL mode — safe for concurrent reads).

### Measurement tables

| Table | Resolution | Populated by | Description |
|---|---|---|---|
| `measurements_1min` | 1 minute | `sync_daily()` | avg / min / max / n per meter + parameter |
| `harmonics_10min` | 10 minutes | `sync_daily()` | Harmonic channels only (u_* and i_* h01–h25) |
| `measurement_parameters` | — | `sync_daily()` | Parameter name → unit mapping |
| `live_values` | Rolling snapshot | `sync_live()` | Latest value per meter/parameter (one row per pair, overwritten every 60 s) |
| `meters_online` | Rolling snapshot | `sync_live()` | Online status and last-seen age for each meter |

### System tables

| Table | Description |
|---|---|
| `sessions` | Active login tokens with expiry timestamp (8-hour TTL) |
| `audit_log` | Every user action: username, action, detail, IP address, UTC timestamp |
| `alarms` | Alarm rules: meter, parameter, condition, threshold, severity |
| `alarm_events` | Triggered alarm instances with acknowledgement status |
| `imported_files` | Registry of imported daily files — prevents double imports |
| `imported_harmonics_files` | Same, for harmonic-only imports |
| `roles` | Pre-seeded: Admin / Operator / Viewer |
| `users` | User accounts (used by backend for alarm acknowledgement foreign key) |
| `reset_requests` | Pending password-reset requests submitted via the login page |

---

## Frontend pages

All pages call `checkAuth()` on load — unauthenticated users are redirected to `/login`.
The nav bar shows the active page, the username/role badge, and an alarm count badge.

| URL | Page | Minimum role | Description |
|---|---|---|---|
| `/login` | Login | — | Username + password form |
| `/` or `/dashboard` | Dashboard | Any | Live KPI bar, 5 meter cards, alarm panel, power chart |
| `/history` | History | Any | Meter/parameter selector, day navigation, 1-min line chart |
| `/harmonics` | Harmonics | Any | Voltage/current harmonic bar charts; H02–H25 with EN 50160 limit line |
| `/alarms` | Alarms | Any | Active violations + stored alarm events table with acknowledge button |
| `/reports` | Reports | Any | PQ report, alarm report, and audit report with date pickers |
| `/audit` | Audit log | Admin | Full audit log table |
| `/admin` | Admin | Admin | User list, create/delete/unlock, password management, reset requests |
| `/forecast` | Forecast | Any | Planned next-day forecast (not yet implemented) |

---

## Data flow and sync

### Live data (every 60 s)

```
Sciebo → download campus_live.db
       → read `latest` table  (newest value per meter/parameter)
       → read `meters_now` table  (online status + age)
       → upsert live_values     (overwrites previous snapshot)
       → upsert meters_online   (overwrites previous status)
       → upsert today's 1-min rows into measurements_1min
       → delete local copy of campus_live.db
```

### Daily data (every 60 s check)

```
Sciebo PROPFIND → list common_YYYY-MM-DD.db files
               → compare size + modified against imported_files registry
               → if changed: download file
                             → read agg_1min  → upsert measurements_1min
                             → read agg_10min (harmonic columns only)
                                             → upsert harmonics_10min
                             → update imported_files / imported_harmonics_files
               → if unchanged: skip (no download)
```

**Why today is never in the history chart:**
Daily files are written by the campus collector for *completed* days only.
Today's file does not appear on Sciebo until after midnight.
Real-time values come from `campus_live.db` and are always shown on the live dashboard.

### Alarm engine

On every `/api/alarms` call the backend evaluates the **last 5 minutes** of
`measurements_1min` for each meter against nine EN 50160 thresholds.
When a violation is detected it is persisted to `alarm_events` with a
**6-minute de-duplication window** so a prolonged event produces at most one row
per 6 minutes rather than one row per minute.

### Alarm backfill

If the alarm engine was not running for a past period, `backend/backfill_alarms.py`
can reconstruct `alarm_events` from the historical `measurements_1min` data:

```bash
# Inside the api container
python /app/backfill_alarms.py
```

---

## Standards

| Standard | Applied to |
|---|---|
| **EN 50160** | Voltage band 207–253 V (Un ±10 %), frequency 49.5–50.5 Hz, THD ≤ 8 %, voltage unbalance ≤ 2 %, per-harmonic limits H02–H25; 95th-percentile weekly assessment |
| **IEC 61000-4-30** | 10-min aggregation windows and 95th-percentile evaluation method |
| **OWASP Top 10** | Bearer token auth, account lockout, audit trail, no secrets in source |

---

## Meters

| Meter ID | Building | Floor |
|---|---|---|
| R2115 | Building R | Floor 2 |
| R2239 | Building R | Floor 2 |
| R3105 | Building R | Floor 3 |
| R3214 | Building R | Floor 3 |
| R3236 | Building R | Floor 3 |

---

## Team

| Name | Contribution |
|---|---|
| Gaurav Lokhande | Backend (FastAPI, auth, data, alarms, reports), database sync, Docker |
| Krishnapriya Nair | Reports module, forecast/notifications stubs |
| Hanna Pohl | Frontend pages, dashboard, harmonics page |

**Supervisors:** Prof. Dr. Michael Freiburg · Prof. Dr. Felix Hackelöer  
**Partner:** TH Köln facility management
