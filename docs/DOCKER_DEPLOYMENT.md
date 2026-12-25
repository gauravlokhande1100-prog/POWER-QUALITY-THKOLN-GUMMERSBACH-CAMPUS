# Docker Deployment — ITS Power Quality Monitor

This document explains how the system runs in Docker, what broke, and how it was fixed.

---

## Architecture

Two containers run permanently:

| Container | Built from | What it does |
|-----------|-----------|--------------|
| `sync` | `./database` | Downloads data from Sciebo every 60 s, writes to `energy.db` |
| `api` | `./backend` | FastAPI server — serves `/api/*` and all dashboard pages on port 8000 |

```
Phone / Browser
      │
      ▼ http://<host-ip>:8000
┌─────────────┐          ┌─────────────┐
│     api     │◄────────►│    sync     │
│  (FastAPI)  │          │  (sync.py)  │
└──────┬──────┘          └──────┬──────┘
       │                        │
       └──────────┬─────────────┘
                  ▼
           db_data volume
           (energy.db)
```

---

## Why Docker Was Crashing (Root Cause)

The `sync` container was stuck in a restart loop from the very first line of code:

```
sync-1 | sqlite3.OperationalError: disk I/O error
sync-1 exited with code 1 (restarting)
```

**Step-by-step what happened:**

1. `sync.py` starts and calls `initialize()` to set up `energy.db`.
2. `initialize()` calls `get_connection()`, which immediately runs `PRAGMA journal_mode=WAL`.
3. WAL (Write-Ahead Logging) mode requires SQLite to create two extra files alongside the database:
   - `energy.db-wal` — the write-ahead log (pending changes before they're committed)
   - `energy.db-shm` — shared memory file (coordinates multiple readers)
4. `energy.db` was stored in `./database/` on the Windows host, mounted into the container as a **bind mount** (a direct window into the Windows NTFS filesystem).
5. NTFS does not support the low-level file locking (`fcntl` / `flock`) that SQLite uses to coordinate access to these WAL files.
6. SQLite tried to create `energy.db-wal`, the kernel returned an I/O error, and the entire process crashed.
7. Docker's `restart: always` policy immediately restarted the container — which crashed again at exactly the same point, forever.

**Why switching to `journal_mode=DELETE` did not help:**

The first attempt at a fix was to change WAL mode to DELETE mode (the classic rollback journal). DELETE mode does not need `-wal` or `-shm` files — but it still needs to create a temporary `energy.db-journal` file during each write transaction. That file also lives in the same NTFS-mounted directory, and NTFS gave the same I/O error. The container kept crashing.

**The actual fix:** moved `energy.db` out of the Windows filesystem entirely — see the section below.

---

## Why `energy.db` Is in a Named Volume

**The fix:** SQLite needs to create temporary files (`energy.db-wal`, `energy.db-shm`, `energy.db-journal`) in the same directory as the database. On Windows, Docker Desktop uses NTFS bind mounts, which do not support the file-locking primitives that SQLite requires. Any SQLite write — including even changing a PRAGMA — fails with:

```
sqlite3.OperationalError: disk I/O error
```

This happened regardless of the journal mode (WAL or DELETE).

**The fix:** `energy.db` is stored in a **Docker named volume** (`db_data`). Named volumes are managed by Docker inside WSL2 on a Linux ext4 filesystem, where SQLite WAL mode works correctly. The Python source code (`.py` files) and the `downloads/` temp folder remain as a bind mount from the host so they can be edited without rebuilding.

```yaml
# docker-compose.yml — key idea
sync:
  volumes:
    - ./database:/app     # source code — bind mount (editable from host)
    - db_data:/data        # energy.db — named volume (Linux filesystem)
  environment:
    - PQ_MONITOR_DB=/data/energy.db

api:
  volumes:
    - db_data:/data        # same energy.db, shared between containers
    - ./frontend:/frontend # backend serves these static files
  environment:
    - PQ_MONITOR_DB=/data/energy.db

volumes:
  db_data:                 # Docker creates and manages this
```

---

## Starting and Stopping

```bash
# From the project root (C:\Users\Gaurav\Projects\ITS_PM)

# First run or after any code change:
docker-compose up -d --build

# Normal start (no rebuild needed):
docker-compose up -d

# Stop everything:
docker-compose down

# Watch logs live:
docker-compose logs -f

# Watch one container only:
docker-compose logs -f sync
docker-compose logs -f api
```

---

## Accessing the Dashboard

| Device | URL |
|--------|-----|
| PC (same machine) | http://localhost:8000/login |
| Phone / other device on same Wi-Fi | http://\<PC-IP\>:8000/login |

Find your PC's IP: open PowerShell and run `ipconfig`, look for the **Wi-Fi IPv4 address** (e.g. `192.168.x.x`).

Default login credentials:

| Username | Password | Role |
|----------|----------|------|
| admin | admin | Admin |
| operator | operator | Operator |
| viewer | viewer | Viewer |

---

## Inspecting `energy.db`

Since `energy.db` is inside a named volume (not a file on the host), use `docker exec` to query it:

```bash
# List tables
docker exec its_pm-sync-1 sqlite3 /data/energy.db ".tables"

# Count rows in measurements
docker exec its_pm-sync-1 sqlite3 /data/energy.db "SELECT COUNT(*) FROM measurements_1min;"

# Check last import
docker exec its_pm-sync-1 sqlite3 /data/energy.db "SELECT filename, imported_at FROM imported_files ORDER BY imported_at DESC LIMIT 5;"
```

---

## First Run — Re-import of Historical Data

Because `energy.db` starts empty in a fresh named volume, `sync_daily()` will re-import **all** `common_*.db` files from Sciebo on the first run. This may take several minutes if there are many historical files. Normal sync resumes once all files are imported.

---

## Data Flow

| What syncs | Source file | Interval | Table(s) written |
|------------|-------------|----------|-----------------|
| Live readings + meter online status | `campus_live.db` | 60 s | `live_values`, `meters_online` |
| Today's 1-min data (last 15 min) | `campus_live.db` | 60 s | `measurements_1min` |
| Historical daily files | `common_YYYY-MM-DD.db` | 60 s poll | `measurements_1min`, `harmonics_10min` |

Today's `common_*.db` is updated every hour on Sciebo, so the history chart fills in hourly during the day. The live readings update every 60 seconds.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| `sync` crash-loops with `disk I/O error` | `energy.db` is on a bind mount (NTFS) | Ensure `PQ_MONITOR_DB=/data/energy.db` and `db_data` volume is configured |
| `api` returns 500 on all endpoints | DB not yet initialised (race with sync) | Wait 10–15 s, the api restarts automatically |
| Meters all show OFFLINE | Sync not running, or `campus_live.db` not reachable | Check `docker-compose logs sync` |
| Dashboard shows yesterday's chart | Today's `common_*.db` not yet on Sciebo | Normal — hourly file updates fill in during the day; live 1-min rows come from `campus_live.db` every 60 s |
| Can't reach from phone | Firewall blocking port 8000 | Allow port 8000 in Windows Defender Firewall for private networks |
