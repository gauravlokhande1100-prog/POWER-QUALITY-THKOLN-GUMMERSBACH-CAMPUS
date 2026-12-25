# Database — Phase 1

SQLite database (`energy.db`) populated continuously from Sciebo via WebDAV.
Runs as a Docker container — no terminal needed, auto-restarts on crash or reboot.

---

## Flowchart

```
┌──────────────────────────────────────────────────────────────────────┐
│                           sync.py startup                            │
│  initialize() → create tables if absent                             │
│  _live_loop()  starts in background thread (daemon)                 │
│  _daily_loop() runs in main thread                                  │
└──────────┬──────────────────────────────────────────────────────────┘
           │
  ┌────────┴────────────────────────────────────┐
  │  _live_loop  (background thread, every 60 s) │
  └──────────────┬──────────────────────────────┘
                 │
     ┌───────────┴────────────────┐
     ▼                            ▼
sync_live()               sync_live_1min_csv()
Download campus_live.db   Download campus_live_1min.csv
from Sciebo               from Sciebo
     │                            │
     ▼                            ▼
Read `latest` table        Parse CSV rows
Read `meters_now` table    (meter, ts, parameter, value)
     │                            │
     ▼                            ▼
Upsert into:               Upsert into:
• live_values              • measurements_1min
• meters_online              (last 60 min of live 1-min data)
     │
Delete local copy


  ┌──────────────────────────────────────────────┐
  │  _daily_loop  (main thread, every POLL_SECONDS)│
  └────────────────┬─────────────────────────────┘
                   │
                   ▼
            sync_daily()
            PROPFIND Sciebo → list common_*.db files
                   │
                   ▼
             For each file:
             size/modified changed?
              YES │          NO │
                  ▼             ▼
           Download file       Skip
                  │
                  ▼
     Read agg_1min  (1-min resolution)
     Read agg_10min (harmonics, 10-min)
                  │
                  ▼
           Upsert into:
           • measurements_1min
           • harmonics_10min
           • measurement_parameters
           • imported_files (registry)
```

---

## Sciebo Files

All source data lives in one shared Sciebo folder:

```
Power Quality -group 3- 2026_27 winter/
└── Lab Data for power quality/
    ├── common_YYYY-MM-DD.db    ← one file per day (historical)
    ├── campus_live.db          ← live meter snapshot
    └── campus_live_1min.csv    ← live 1-min data
```

| File | What it contains | Updated by campus |
|------|-----------------|-------------------|
| `common_YYYY-MM-DD.db` | Full day of 1-min aggregates (`agg_1min`) + 10-min harmonic data (`agg_10min`) for all meters | Once per day |
| `campus_live.db` | Latest meter snapshots (`latest` table) + online status (`meters_now` table) | Every 60s |
| `campus_live_1min.csv` | Last ~60 min of 1-min live data for all meters | Every 60s |

`sync.py` downloads each file into `downloads/` temporarily, imports it into `energy.db`, then deletes it immediately.

---

## Files

| File | Purpose |
|------|---------|
| `config.py` | Loads `.env`, defines all paths and settings |
| `schema.py` | Creates all tables in `energy.db` on first run |
| `sync.py` | Main sync loop — polls Sciebo, writes to energy.db |
| `status.py` | CLI health check — sync status, data freshness, meter online state |
| `Dockerfile` | Docker image definition for the sync container |
| `.dockerignore` | Excludes `energy.db`, `downloads/`, cache from Docker build |
| `requirements.txt` | Python dependencies (`requests`, `python-dotenv`) |
| `energy.db` | The SQLite database (auto-created on first run, stays on host) |
| `downloads/` | Temporary folder for downloaded `.db` files (auto-cleaned) |

---

## Database Tables

### Measurement Data
| Table | Resolution | Source | Rows / day |
|-------|-----------|--------|------------|
| `measurements_1min` | 1 minute | `agg_1min` from `common_YYYY-MM-DD.db` | ~475,000 |
| `harmonics_10min` | 10 minutes | `agg_10min` (harmonic channels only) | ~173,000 |
| `measurement_parameters` | — | `layouts` table — parameter name + unit | ~100 params |

> Raw 1-second samples exist in the source files but are stored as binary blobs — not decoded.
> If NILM is needed in future, the blob format must be reverse-engineered from the data reference PDF.

### Live Data (updated every 60 s)
| Table | Source | Content |
|-------|--------|---------|
| `live_values` | `latest` table from `campus_live.db` | Latest value per meter/parameter (one row per pair, overwritten each cycle) |
| `meters_online` | `meters_now` table from `campus_live.db` | Online status and last-seen age for each meter |
| `measurements_1min` | `agg_1min` from `campus_live.db` + `campus_live_1min.csv` | 1-min aggregates from the last ~60 min added in real time alongside historical data |

### System Tables
| Table | Purpose |
|-------|---------|
| `imported_files` | Tracks imported daily files — prevents double imports |
| `imported_harmonics_files` | Same, for harmonic imports |
| `roles` | Pre-seeded: Admin / Operator / Viewer |
| `users` | User accounts with hashed passwords |
| `audit_log` | Every user action recorded |
| `alarms` | Alarm rules (meter, parameter, threshold, severity) |
| `alarm_events` | Triggered alarm instances with ack status |

---

## Running with Docker (recommended)

```bash
# Start (from project root)
docker-compose up -d

# Check logs
docker-compose logs -f sync

# Stop
docker-compose down
```

`energy.db` is stored on your local machine (not inside the container) via the volume mount.
Docker restarts the container automatically on crash or system reboot.

---

## Check Status

```bash
cd database
python status.py
```

Output example:
```
=======================================================
  PQ Monitor — Database Status     2026-12-20 11:15:51
=======================================================

  SYNC STATUS
  Live sync (60s)    : RUNNING  ✓      last 35s ago
  Daily file sync    : RUNNING  ✓      last 42m ago

  DATA FRESHNESS
  Latest measurement : 2026-12-20 10:32:00  (44m ago)
  Latest harmonic    : 2026-12-20 10:20:00

  DAILY FILES
  Total imported     : 24 files
  Last file          : common_2026-12-20.db

  DATABASE SIZE
  measurements_1min  : 9,606,290 rows
  harmonics_10min    : 3,195,660 rows
  live_values        : 1,535 rows

  Meter      Online   Last seen
  R2115      YES      2026-12-20 10:14:13
  ...
```

---

## Setup for Teammates

Each team member runs the full stack identically — `energy.db` is built from the same Sciebo source on every machine, giving redundancy: if one machine is off, others still serve the dashboard.

**Steps:**
1. Clone the repo
2. Create `.env` in the project root (get credentials from the team):
```
WEBDAV_URL=https://th-koeln.sciebo.de/remote.php/webdav/Power%20Quality%20-group%203-2026_27%20winter/Lab%20Data%20for%20power%20quality/
WEBDAV_USER=your@th-koeln.de
WEBDAV_PASSWORD=yourpassword
POLL_SECONDS=60
```
3. Start Docker:
```bash
docker-compose up -d
```

First run downloads all historical files from Sciebo (~24 days). Subsequent runs only fetch new or changed files.

---

## Meters

| Meter ID | Location |
|----------|---------|
| R2115 | Building R, Floor 2 |
| R2239 | Building R, Floor 2 |
| R3105 | Building R, Floor 3 |
| R3214 | Building R, Floor 3 |
| R3236 | Building R, Floor 3 |

---

## Notes

- `energy.db` uses WAL mode — safe for concurrent reads (backend) while sync writes.
- Harmonic filter: `name GLOB '[ui]_*_h[0-9][0-9]_[va]'` — selects only voltage/current harmonic channels from `agg_10min`.
- `live_values` stores only the **latest** snapshot per meter/parameter, not a history.
- Daily file sync shows `STOPPED` between Sciebo updates — this is normal. It turns `RUNNING` again when the collector uploads a new version of today's file.
- Live sync runs in a **background thread** so a slow daily download (large historical file) never delays the 60-second live update.
- Both `campus_live.db` and `campus_live_1min.csv` are deleted from disk immediately after import to avoid stale data accumulating.
- Run `check_webdav.py` to verify credentials and confirm the Sciebo folder is reachable before starting Docker.
