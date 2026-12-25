"""
Sync script for energy.db.

Polls Sciebo via WebDAV, downloads new or changed daily source files
(common_YYYY-MM-DD.db), and imports only new rows into energy.db.

Run:  python sync.py
"""

import csv
import fnmatch
import logging
import math
import sqlite3
import threading
import time
import xml.etree.ElementTree as ET

import requests

from config import (
    DOWNLOAD_DIR, FILE_PATTERN,
    POLL_SECONDS, WEBDAV_PASSWORD, WEBDAV_URL, WEBDAV_USER,
)
from schema import get_connection, initialize


logger = logging.getLogger(__name__)

# Prevents concurrent downloads from the same Sciebo account; Sciebo can reject
# multiple simultaneous connections from one user and the lock also avoids
# corrupting a file that is mid-download when the daily sync fires.
_webdav_lock = threading.Lock()

MAIN_REGISTRY      = "imported_files"
HARMONICS_REGISTRY = "imported_harmonics_files"
# SQLite GLOB that selects only harmonic columns (u_*/i_* … h01–h99 … _v/_a)
# from agg_10min; non-harmonic parameters are excluded to keep harmonics_10min lean
HARMONICS_FILTER   = "name GLOB '[ui]_*_h[0-9][0-9]_[va]'"


# --------------------------------------------------
# WebDAV — list and download
# --------------------------------------------------

def _webdav_list():
    """
    Return a list of dicts {name, size, modified} for every
    common_*.db file found on Sciebo via PROPFIND.
    """

    headers = {"Depth": "1"}

    with _webdav_lock:
        response = requests.request(
            "PROPFIND",
            WEBDAV_URL,
            auth=(WEBDAV_USER, WEBDAV_PASSWORD),
            headers=headers,
            timeout=30,
        )
    response.raise_for_status()

    ns = {
        "d": "DAV:",
    }

    root = ET.fromstring(response.content)
    files = []

    for resp in root.findall("d:response", ns):
        href = resp.findtext("d:href", namespaces=ns) or ""
        name = href.rstrip("/").split("/")[-1]

        if not fnmatch.fnmatch(name, FILE_PATTERN):
            continue

        props = resp.find("d:propstat/d:prop", ns)
        size     = int(props.findtext("d:getcontentlength", "0", ns))
        modified = props.findtext("d:getlastmodified", "", ns)

        files.append({"name": name, "size": size, "modified": modified})

    return files


def _webdav_download(filename, lock_timeout=None):
    """Download one file from Sciebo and save it to DOWNLOAD_DIR.

    lock_timeout: seconds to wait for the WebDAV lock (None = wait forever).
    Raises TimeoutError if the lock cannot be acquired in time.
    """

    url = WEBDAV_URL.rstrip("/") + "/" + filename

    acquired = _webdav_lock.acquire(timeout=lock_timeout if lock_timeout is not None else -1)
    if not acquired:
        raise TimeoutError(f"WebDAV lock busy — skipping {filename} this cycle")

    try:
        response = requests.get(
            url,
            auth=(WEBDAV_USER, WEBDAV_PASSWORD),
            timeout=(10, 120),
            stream=True,
        )
        response.raise_for_status()

        DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
        dest = DOWNLOAD_DIR / filename

        with open(dest, "wb") as f:
            for chunk in response.iter_content(chunk_size=1024 * 256):
                f.write(chunk)
    finally:
        _webdav_lock.release()

    logger.info("Downloaded: %s", filename)
    return dest

    logger.info("Downloaded: %s", filename)
    return dest


# --------------------------------------------------
# File change detection
# --------------------------------------------------

def _needs_import(filename, size, modified, registry):
    """True if the file is new or its size/modified time changed.

    Sciebo may update a daily file during the day as more data arrives, so we
    re-import whenever either the size or last-modified header differs from what
    we recorded on the last successful import.
    """

    with get_connection() as conn:
        row = conn.execute(
            f"SELECT file_size, modified_time FROM {registry} WHERE filename = ?",
            (filename,)
        ).fetchone()

    return row is None or row != (size, modified)


# --------------------------------------------------
# Import one downloaded file
# --------------------------------------------------

def _upsert_values(conn, table, rows):
    # ON CONFLICT upsert lets us safely re-import the same file after a partial failure
    conn.executemany(f"""
        INSERT INTO {table} (meter, parameter, ts, avg, min, max, n)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meter, parameter, ts) DO UPDATE SET
            avg = excluded.avg,
            min = excluded.min,
            max = excluded.max,
            n   = excluded.n
    """, rows)


def _register_file(conn, registry, filename, size, modified):
    conn.execute(f"""
        INSERT INTO {registry} (filename, file_size, modified_time)
        VALUES (?, ?, ?)
        ON CONFLICT(filename) DO UPDATE SET
            file_size     = excluded.file_size,
            modified_time = excluded.modified_time,
            imported_at   = CURRENT_TIMESTAMP
    """, (filename, size, modified))


def _read_source(file_path, read_main=True):
    """Read rows from a local copy of the source .db file."""

    source_uri = file_path.resolve().as_uri() + "?mode=ro"

    with sqlite3.connect(source_uri, uri=True, timeout=30) as src:
        rows = []

        if read_main:
            rows = src.execute("""
                SELECT meter, name, ts, avg, min, max, n
                FROM agg_1min ORDER BY ts
            """).fetchall()

        try:
            harmonic_rows = src.execute(f"""
                SELECT meter, name, ts, avg, min, max, n
                FROM agg_10min WHERE {HARMONICS_FILTER}
            """).fetchall()
        except sqlite3.OperationalError:
            harmonic_rows = []

        parameters = src.execute("""
            SELECT name, MAX(unit) FROM layouts GROUP BY name
        """).fetchall()

    if read_main and not rows:
        raise ValueError(f"No rows in {file_path.name}")

    return rows, harmonic_rows, parameters


def _import_file(file_path, filename, size, modified, import_main=True):
    logger.info("Importing %s%s", filename, "" if import_main else " (harmonics only)")

    rows, harmonic_rows, parameters = _read_source(file_path, read_main=import_main)

    with get_connection() as conn:
        _upsert_values(conn, "harmonics_10min", harmonic_rows)
        _register_file(conn, HARMONICS_REGISTRY, filename, size, modified)

        if import_main:
            _upsert_values(conn, "measurements_1min", rows)
            conn.executemany("""
                INSERT INTO measurement_parameters (parameter, unit) VALUES (?, ?)
                ON CONFLICT(parameter) DO UPDATE SET unit = excluded.unit
            """, parameters)
            _register_file(conn, MAIN_REGISTRY, filename, size, modified)

    logger.info("Done %s: %d 1-min rows, %d harmonic rows.", filename, len(rows), len(harmonic_rows))


# --------------------------------------------------
# Daily files sync pass
# --------------------------------------------------

def sync_daily():
    """Check Sciebo for new/changed common_*.db files and import them."""

    if not WEBDAV_URL or not WEBDAV_USER or not WEBDAV_PASSWORD:
        logger.error("WebDAV credentials not set in .env")
        return

    try:
        files = _webdav_list()
    except requests.RequestException:
        logger.exception("Failed to list Sciebo files")
        return

    for entry in files:
        filename = entry["name"]
        size     = entry["size"]
        modified = entry["modified"]

        if not fnmatch.fnmatch(filename, FILE_PATTERN):
            continue

        needs_main      = _needs_import(filename, size, modified, MAIN_REGISTRY)
        needs_harmonics = _needs_import(filename, size, modified, HARMONICS_REGISTRY)

        if not needs_main and not needs_harmonics:
            logger.debug("Unchanged: %s", filename)
            continue

        try:
            file_path = _webdav_download(filename)
            _import_file(file_path, filename, size, modified, import_main=needs_main)
        except (requests.RequestException, sqlite3.Error, OSError, ValueError) as e:
            logger.error("Failed %s: %s", filename, e)


# --------------------------------------------------
# Live data sync (campus_live.db — every 60s)
# --------------------------------------------------

def sync_live():
    """Download campus_live.db and update live_values, meters_online, and today's measurements.

    campus_live.db is a small rolling SQLite file refreshed every ~60 s by the campus
    metering system.  We download it, grab the latest snapshot rows, then delete the
    local copy so stale data never accumulates on disk.
    """

    try:
        file_path = _webdav_download("campus_live.db", lock_timeout=10)
    except TimeoutError as e:
        logger.warning("%s", e)
        return
    except requests.RequestException as e:
        logger.error("Failed to download campus_live.db: %s", e)
        return

    try:
        source_uri = file_path.resolve().as_uri() + "?mode=ro"

        # On first run there may be no rows yet; cap the lookback at 2 days to
        # avoid importing weeks of data that the daily sync already handles
        with get_connection() as conn:
            row = conn.execute("SELECT COALESCE(MAX(ts), 0) FROM measurements_1min").fetchone()
            since = max(row[0], int(time.time()) - 2 * 86400)

        with sqlite3.connect(source_uri, uri=True, timeout=15) as src:

            latest_rows = src.execute(
                "SELECT meter, name, ts, value FROM latest"
            ).fetchall()

            try:
                meters_rows = src.execute(
                    "SELECT meter, newest_utc, age_s, online FROM meters_now"
                ).fetchall()
            except sqlite3.OperationalError:
                meters_rows = []

            # Read 1-min aggregates for today's chart (column may be 'name' or 'signal')
            agg_rows = []
            # The column was renamed from "signal" to "name" in a campus DB schema
            # update; try both so the sync works against either version
            try:
                agg_rows = src.execute(
                    "SELECT meter, name, ts, avg, min, max, n FROM agg_1min WHERE ts > ?",
                    (since,)
                ).fetchall()
            except sqlite3.OperationalError:
                try:
                    agg_rows = src.execute(
                        "SELECT meter, signal, ts, avg, min, max, n FROM agg_1min WHERE ts > ?",
                        (since,)
                    ).fetchall()
                except sqlite3.OperationalError:
                    pass

        with get_connection() as conn:
            conn.executemany("""
                INSERT INTO live_values (meter, parameter, ts, value)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(meter, parameter) DO UPDATE SET
                    ts    = excluded.ts,
                    value = excluded.value
            """, latest_rows)

            conn.executemany("""
                INSERT INTO meters_online (meter, newest_utc, age_s, online, updated_at)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(meter) DO UPDATE SET
                    newest_utc = excluded.newest_utc,
                    age_s      = excluded.age_s,
                    online     = excluded.online,
                    updated_at = CURRENT_TIMESTAMP
            """, meters_rows)

            if agg_rows:
                conn.executemany("""
                    INSERT INTO measurements_1min (meter, parameter, ts, avg, min, max, n)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(meter, parameter, ts) DO UPDATE SET
                        avg = excluded.avg,
                        min = excluded.min,
                        max = excluded.max,
                        n   = excluded.n
                """, agg_rows)

        logger.info(
            "Live update: %d values, %d meters, %d 1-min rows",
            len(latest_rows), len(meters_rows), len(agg_rows)
        )

    except (sqlite3.Error, OSError) as e:
        logger.error("Failed to import campus_live.db: %s", e)

    finally:
        try:
            file_path.unlink()
        except OSError:
            pass


# --------------------------------------------------
# Live 1-min CSV sync (campus_live_1min.csv — every 60s)
# --------------------------------------------------

def sync_live_1min_csv():
    """Download campus_live_1min.csv and upsert the last 60 min of 1-min rows."""

    try:
        file_path = _webdav_download("campus_live_1min.csv", lock_timeout=10)
    except TimeoutError as e:
        logger.warning("%s", e)
        return
    except requests.RequestException as e:
        logger.error("Failed to download campus_live_1min.csv: %s", e)
        return

    try:
        rows = []
        skip_cols = {"meter", "ts_utc", "time_utc", "time_berlin", "read_ms"}

        with open(file_path, newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                meter = row.get("meter", "").strip()
                if not meter:
                    continue
                try:
                    ts = int(float(row["ts_utc"]))
                except (KeyError, ValueError, TypeError):
                    continue
                for param, raw in row.items():
                    if param in skip_cols:
                        continue
                    try:
                        val = float(raw)
                    except (ValueError, TypeError):
                        continue
                    if not math.isfinite(val):
                        continue
                    rows.append((meter, param, ts, val, None, None, None))

        if rows:
            with get_connection() as conn:
                conn.executemany("""
                    INSERT INTO measurements_1min (meter, parameter, ts, avg, min, max, n)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(meter, parameter, ts) DO UPDATE SET
                        avg = excluded.avg
                """, rows)

        logger.info("Live 1-min CSV: %d rows upserted", len(rows))

    except (OSError, csv.Error) as e:
        logger.error("Failed to import campus_live_1min.csv: %s", e)

    finally:
        try:
            file_path.unlink()
        except OSError:
            pass


# --------------------------------------------------
# Entry point
# --------------------------------------------------

LIVE_INTERVAL_S = 60   # sync campus_live.db + campus_live_1min.csv every 60 seconds


def _live_loop():
    """Run live sync every LIVE_INTERVAL_S seconds in its own thread."""
    while True:
        try:
            logger.info("Syncing live data...")
            sync_live()
            sync_live_1min_csv()
        except Exception:
            logger.exception("Live sync crashed — will retry in %ds", LIVE_INTERVAL_S)
        time.sleep(LIVE_INTERVAL_S)


def _daily_loop():
    """Run daily file sync every POLL_SECONDS seconds in its own thread."""
    while True:
        try:
            logger.info("Checking daily files...")
            sync_daily()
        except Exception:
            logger.exception("Daily sync crashed — will retry in %ds", POLL_SECONDS)
        logger.info("Next daily check in %ds", POLL_SECONDS)
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s | %(levelname)s | %(message)s"
    )

    initialize()

    logger.info(
        "Starting sync — daily files every %ds, live every %ds",
        POLL_SECONDS, LIVE_INTERVAL_S
    )

    # Live sync runs in a background thread so a slow daily download never blocks it
    t_live = threading.Thread(target=_live_loop, daemon=True, name="live-sync")
    t_live.start()

    # Give live sync time to complete its first run before daily sync starts
    time.sleep(30)

    # Daily sync runs in the main thread
    _daily_loop()
