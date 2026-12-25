# Backend — Phase 2

FastAPI REST API — serves measurement data from `energy.db`, handles auth, and records audit logs.
Runs locally during development; Phase 4 will containerise it alongside the frontend.

---

## Flowchart

```
                        Browser / Frontend
                               │
                    HTTP requests on port 8000
                               │
                        ┌──────▼──────┐
                        │   main.py   │
                        │  FastAPI    │
                        │  + CORS     │
                        │  + Static   │
                        └──────┬──────┘
                               │  /api/*
        ┌──────────────────────┼──────────────────────┐
        │                      │                      │
  ┌─────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐
  │   auth/    │  │    data/    │  │   alarms/   │  │  reports/  │
  └─────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────┬─────┘
        │                │                │                 │
  ┌─────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐  ┌──────▼─────┐
  │  sessions  │  │   SQLite    │  │  EN 50160   │  │ PQ / alarm │
  │  (SQLite)  │  │   queries   │  │  thresholds │  │ /audit rpt │
  └─────┬──────┘  └──────┬──────┘  └─────────────┘  └────────────┘
        │                │
  ┌─────▼──────┐  ┌──────▼──────┐
  │   audit/   │  │  energy.db  │
  │  writes to │◄─│  (Phase 1)  │
  │  audit_log │  └─────────────┘
  └────────────┘
```

---

## Files

| File | Purpose |
|------|---------|
| `main.py` | FastAPI app — registers all routers, mounts static files, serves HTML pages |
| `config.py` | Loads `.env`, resolves `DB_PATH` with fallback to energy-dashboard data |
| `requirements.txt` | Python dependencies (fastapi, uvicorn, python-dotenv) |
| `Dockerfile` | Docker image definition for Phase 4 deployment |
| `auth/service.py` | SQLite-backed session store — login, lockout, session lookup, 8-hour TTL, password reset flow |
| `auth/router.py` | Full auth API: login, logout, me, user CRUD, unlock, change/reset password, forgot-password |
| `auth/models.py` | Pydantic models for auth requests/responses |
| `audit/service.py` | Writes every user action to `audit_log`; failures are silently swallowed so they never abort requests |
| `audit/router.py` | `/api/audit` (Admin read) + `/api/audit/event` (frontend navigation events) |
| `data/service.py` | All SQLite query functions — live, meters, parameters, days, series, harmonics |
| `data/router.py` | `/api/meters`, `/api/parameters`, `/api/live`, `/api/days`, `/api/series`, `/api/harmonics`, `/api/status` |
| `alarms/service.py` | EN 50160 threshold checks on last-5-min averages; persists events with 6-min dedup |
| `alarms/router.py` | `/api/alarms`, `/api/alarms/events`, `/api/alarms/events/{id}/acknowledge` |
| `reports/service.py` | Generates EN 50160 PQ report, alarm event report, and audit report from energy.db |
| `reports/router.py` | `/api/reports/pq`, `/api/reports/alarm`, `/api/reports/audit` |
| `forecast/service.py` | Stub — planned next-day prediction (Prophet / ARIMA) |
| `forecast/router.py` | `/api/forecast/next-day` — returns 501 until implemented |
| `notifications/service.py` | Stub — planned email and PWA push notifications |
| `notifications/router.py` | `/api/notifications` — returns 501 until implemented |
| `backfill_alarms.py` | One-shot script — reconstructs `alarm_events` from historical `measurements_1min` data |

---

## API Endpoints

### Auth
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/login` | — | `{"username","password"}` → `{token, username, role}` |
| POST | `/api/logout` | Any | Clears session, records audit event |
| GET  | `/api/me` | Any | Returns `{username, role}` for the current token |
| GET  | `/api/users` | Admin | List all accounts with lock/fail-attempt counts |
| POST | `/api/users` | Admin | Create account: `{"username","password","role"}` |
| DELETE | `/api/users/{username}` | Admin | Delete account and all sessions |
| POST | `/api/users/{username}/unlock` | Admin | Reset failed attempts and unlock account |
| PATCH | `/api/me/password` | Any | Self-service password change |
| PATCH | `/api/users/{username}/password` | Admin | Admin-forced password change |
| POST | `/api/forgot-password` | — | Submit a reset request (no token needed) |
| GET  | `/api/forgot-password/requests` | Admin | List pending reset requests |
| POST | `/api/forgot-password/requests/{id}/resolve` | Admin | Resolve request and set new password |

### Audit
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/audit?limit=100` | Admin | Most recent audit log entries |
| POST | `/api/audit/event` | Any | Frontend logs `screen_open`, `button_press`, or `export` events |

### Data
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/live` | — | Latest value snapshot for all meters |
| GET | `/api/status` | — | DB sync timestamps and per-meter freshness |
| GET | `/api/meters` | — | List distinct meter IDs |
| GET | `/api/parameters?meter=X` | — | Parameters + units for a meter |
| GET | `/api/days?meter=X&parameters=P1,P2` | — | Available days for given parameters |
| GET | `/api/series?meter=X&parameters=P1,P2&day=YYYY-MM-DD` | — | 1-min time-series for one day |
| GET | `/api/series?meter=X&parameters=P1&start=…&end=…` | — | 1-min time-series for a custom date range |
| GET | `/api/harmonics/days?meter=X&kind=u` | — | Days with harmonic data (`u`=voltage, `i`=current) |
| GET | `/api/harmonics?meter=X&kind=u&day=YYYY-MM-DD` | — | Harmonic spectra for one day |
| GET | `/api/harmonics/{meter}?from_ts=…&to_ts=…` | — | Harmonic rows for a Unix timestamp range |

### Alarms
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/alarms?meter=X` | — | Active EN 50160 violations (last 5 min) |
| GET | `/api/alarms/events?acknowledged=false` | Any | Stored alarm events, unacknowledged by default |
| POST | `/api/alarms/events/{id}/acknowledge` | Any | Acknowledge an alarm event |

### Reports
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/reports/pq?meter=X&start=…&end=…` | Any | EN 50160 power-quality report (verdict table, harmonic limits, load summary) |
| GET | `/api/reports/alarm?meters=X,Y&start=…&end=…` | Any | Alarm event report with per-day counts and event list |
| GET | `/api/reports/audit?start=…&end=…` | Any | Audit log report with event breakdown by category and user |

---

## Running (Development)

```bash
# From the project root
conda activate gmpq
cd backend
uvicorn main:app --reload --port 8000
```

The backend also serves the frontend at the same port — no separate server needed in development.

---

## Check API

```bash
# Health check — confirm the server is up
curl http://localhost:8000/api/status

# List meters (requires login token)
curl -H "Authorization: Bearer <token>" http://localhost:8000/api/meters
```

Output example:
```
# /api/status
{"version": "2026-12-21T10:14:00"}

# /api/meters
["R2115", "R2239", "R3105", "R3214", "R3236"]
```

Login credentials (development):

| Username | Password | Role |
|----------|----------|------|
| admin | Admin@1234 | Admin |
| operator | Operator@1 | Operator |
| viewer | Viewer@123 | Viewer |

---

## Setup for Teammates

Each team member runs the backend on their own machine against their local `energy.db`.

**Steps:**
1. Clone the repo
2. Activate the project environment:
```bash
conda activate gmpq
```
3. Install dependencies:
```bash
pip install fastapi "uvicorn[standard]" python-dotenv
```
4. Make sure `database/energy.db` exists (Phase 1 sync must have run at least once), then start:
```bash
cd backend
uvicorn main:app --reload --port 8000
```

No `.env` needed for local development — `DB_PATH` is resolved automatically.

---

## Notes

- Sessions are stored in a SQLite `sessions` table (not in-memory) — they survive process restarts; 8-hour TTL.
- Accounts lock after 3 consecutive wrong passwords; the lockout state lives in the in-memory `USERS` dict and resets on restart.
- `DB_PATH` checks `database/energy.db` first; falls back to `energy-dashboard/data/energy.db` if not found.
- `audit_log` and `sessions` are created with `CREATE TABLE IF NOT EXISTS` at module import time — no manual migration needed.
- `reports/` module is fully implemented — PQ, alarm, and audit reports are generated from `energy.db` on demand.
- `forecast/` and `notifications/` are stubs returning HTTP 501; planned for a future phase.
- `/static` mount serves everything under `frontend/` — CSS at `/static/css/`, JS at `/static/js/`.
- Run `backfill_alarms.py` inside the container once to populate `alarm_events` for dates before the alarm engine was running.
