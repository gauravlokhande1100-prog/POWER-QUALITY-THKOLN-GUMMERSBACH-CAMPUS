"""
Import of the daily source databases into the dashboard database.

Each source file (common_YYYY-MM-DD.db) holds one day of measurements:
- agg_1min:  1-minute values of all regular channels (power, current, ...)
- agg_10min: 10-minute values; only the harmonics are taken from here

Files are only imported again when their size or modification time changed.
Harmonics are tracked separately, so files imported before harmonics were
supported get them added without a full re-import.

The server (main.py) calls run_import() every few minutes. For a one-off
import run:  python data_loader.py
"""

import logging
import shutil
import sqlite3
import tempfile

from contextlib import closing, contextmanager
from pathlib import Path

from config import FILE_PATTERN, SOURCE_DIR, TARGET_DB


logger = logging.getLogger(__name__)

# Registries of imported files: one for the 1-minute data, one for harmonics
MAIN_REGISTRY = "imported_files"
HARMONICS_REGISTRY = "imported_harmonics_files"

# Harmonic channels: u_l1n_h01_v ... u_l3n_h64_v and i_l1_h01_a ... i_n_h25_a
HARMONICS_FILTER = "name GLOB '[ui]_*_h[0-9][0-9]_[va]'"


# --------------------------------------------------
# Dashboard database
# --------------------------------------------------

@contextmanager
def target_connection():
    """
    Open the dashboard database, commit on success and always close it.

    WAL mode lets the dashboard keep reading while an import is writing.
    """

    with closing(sqlite3.connect(TARGET_DB, timeout=60)) as conn:
        conn.execute("PRAGMA journal_mode=WAL")

        with conn:
            yield conn


# 1-minute values of all regular channels, e.g. p_l1_w or u_l1n_v.
# WITHOUT ROWID stores the rows sorted by (meter, parameter, ts), so the
# values of one channel over a day or a month lie next to each other in the
# file and are read in one go.
MEASUREMENTS_SCHEMA = """
    CREATE TABLE IF NOT EXISTS {name} (
        meter TEXT NOT NULL,
        parameter TEXT NOT NULL,
        ts INTEGER NOT NULL,
        avg REAL,
        min REAL,
        max REAL,
        n INTEGER,
        PRIMARY KEY (meter, parameter, ts)
    ) WITHOUT ROWID
"""


def _convert_measurements_table():
    """
    One-time conversion of databases created before measurements_1min was a
    WITHOUT ROWID table. Copies the rows into the new layout and compacts the
    file; takes a few minutes for a few weeks of data. Nothing to do for new
    or already converted databases.
    """

    if not TARGET_DB.exists():
        return

    with closing(sqlite3.connect(TARGET_DB, timeout=60, isolation_level=None)) as conn:
        row = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'measurements_1min'"
        ).fetchone()

        if row is None or "WITHOUT ROWID" in row[0].upper():
            return

        logger.info(
            "Converting measurements_1min to the faster storage layout "
            "(one-time, takes a few minutes)..."
        )

        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("BEGIN IMMEDIATE")

        try:
            conn.execute("DROP TABLE IF EXISTS measurements_1min_new")
            conn.execute(MEASUREMENTS_SCHEMA.format(name="measurements_1min_new"))
            conn.execute("""
                INSERT INTO measurements_1min_new
                SELECT meter, parameter, ts, avg, min, max, n
                FROM measurements_1min
                ORDER BY meter, parameter, ts
            """)
            conn.execute("DROP TABLE measurements_1min")
            conn.execute("ALTER TABLE measurements_1min_new RENAME TO measurements_1min")
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise

        # Give the space of the old table back and write the file in order
        logger.info("Compacting the database...")
        conn.execute("VACUUM")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")

    logger.info("Conversion finished.")


def initialize_database():
    """Create the database and its tables if they do not exist yet."""

    TARGET_DB.parent.mkdir(parents=True, exist_ok=True)

    _convert_measurements_table()

    with target_connection() as conn:

        conn.execute(MEASUREMENTS_SCHEMA.format(name="measurements_1min"))

        # 10-minute values of the harmonics, e.g. u_l1n_h05_v or i_l2_h03_a
        conn.execute("""
            CREATE TABLE IF NOT EXISTS harmonics_10min (
                meter TEXT NOT NULL,
                parameter TEXT NOT NULL,
                ts INTEGER NOT NULL,
                avg REAL,
                min REAL,
                max REAL,
                n INTEGER,
                PRIMARY KEY (meter, parameter, ts)
            ) WITHOUT ROWID
        """)

        # Unit of every channel
        conn.execute("""
            CREATE TABLE IF NOT EXISTS measurement_parameters (
                parameter TEXT PRIMARY KEY,
                unit TEXT,
                description TEXT
            )
        """)

        for registry in (MAIN_REGISTRY, HARMONICS_REGISTRY):
            conn.execute(f"""
                CREATE TABLE IF NOT EXISTS {registry} (
                    filename TEXT PRIMARY KEY,
                    file_size INTEGER,
                    modified_time REAL,
                    imported_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)


def file_needs_import(file_path, registry):
    """True if the file is new or changed since it was last imported."""

    stat = file_path.stat()

    with target_connection() as conn:
        row = conn.execute(
            f"SELECT file_size, modified_time FROM {registry} WHERE filename = ?",
            (file_path.name,)
        ).fetchone()

    return row is None or row != (stat.st_size, stat.st_mtime)


def _upsert_values(conn, table, rows):
    """Insert (meter, parameter, ts, avg, min, max, n) rows, replacing duplicates."""

    conn.executemany(f"""
        INSERT INTO {table} (meter, parameter, ts, avg, min, max, n)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meter, parameter, ts) DO UPDATE SET
            avg = excluded.avg,
            min = excluded.min,
            max = excluded.max,
            n = excluded.n
    """, rows)


def _register_file(conn, registry, file_path, stat):
    conn.execute(f"""
        INSERT INTO {registry} (filename, file_size, modified_time)
        VALUES (?, ?, ?)
        ON CONFLICT(filename) DO UPDATE SET
            file_size = excluded.file_size,
            modified_time = excluded.modified_time,
            imported_at = CURRENT_TIMESTAMP
    """, (file_path.name, stat.st_size, stat.st_mtime))


# --------------------------------------------------
# Source files
# --------------------------------------------------

def _check_unchanged(file_path, stat_before, step):
    """Sciebo may update a file while we read it; then the copy is unusable."""

    stat_now = file_path.stat()

    if (stat_now.st_size, stat_now.st_mtime_ns) != (stat_before.st_size, stat_before.st_mtime_ns):
        raise ValueError(f"Source file changed during {step}: {file_path.name}")


def read_source_database(file_path, read_main=True):
    """
    Read one daily source file.

    The file is copied to a temporary folder first, so SQLite never opens the
    file the Sciebo client is syncing. Returns (rows, harmonic_rows,
    parameters, stat); rows is empty when read_main is False.
    """

    stat_before = file_path.stat()

    with tempfile.TemporaryDirectory(prefix="energy_import_") as temp_dir:
        local_copy = Path(temp_dir) / file_path.name

        shutil.copy2(file_path, local_copy)
        _check_unchanged(file_path, stat_before, "copying")

        source_uri = local_copy.resolve().as_uri() + "?mode=ro"

        # Closed explicitly: Windows cannot delete the folder of an open file
        with closing(sqlite3.connect(source_uri, uri=True, timeout=30)) as source:
            rows = []

            if read_main:
                rows = source.execute("""
                    SELECT meter, name, ts, avg, min, max, n
                    FROM agg_1min
                    ORDER BY meter, name, ts
                """).fetchall()

            try:
                harmonic_rows = source.execute(f"""
                    SELECT meter, name, ts, avg, min, max, n
                    FROM agg_10min
                    WHERE {HARMONICS_FILTER}
                """).fetchall()
            except sqlite3.OperationalError:
                # Older files have no 10-minute table
                harmonic_rows = []

            parameters = source.execute("""
                SELECT name, MAX(unit)
                FROM layouts
                GROUP BY name
            """).fetchall()

    _check_unchanged(file_path, stat_before, "reading")

    if read_main and not rows:
        raise ValueError(f"No measurement rows found in {file_path.name}")

    return rows, harmonic_rows, parameters, stat_before


def import_daily_database(file_path, import_main=True):
    """
    Import one daily file. With import_main=False only the harmonics are
    imported (for files whose 1-minute data is already up to date).
    """

    logger.info(
        "Importing %s%s",
        file_path.name,
        "" if import_main else " (harmonics only)"
    )

    rows, harmonic_rows, parameters, stat = read_source_database(
        file_path, read_main=import_main
    )

    # One transaction: either everything of this file is stored or nothing
    with target_connection() as conn:
        _upsert_values(conn, "harmonics_10min", harmonic_rows)
        _register_file(conn, HARMONICS_REGISTRY, file_path, stat)

        if import_main:
            _upsert_values(conn, "measurements_1min", rows)

            conn.executemany("""
                INSERT INTO measurement_parameters (parameter, unit)
                VALUES (?, ?)
                ON CONFLICT(parameter) DO UPDATE SET unit = excluded.unit
            """, parameters)

            _register_file(conn, MAIN_REGISTRY, file_path, stat)

    logger.info(
        "Imported %s: %s 1-minute values, %s harmonic values.",
        file_path.name,
        len(rows),
        len(harmonic_rows)
    )


# --------------------------------------------------
# Import run
# --------------------------------------------------

def scan_source_directory():
    """Import all new or changed files. Returns counts per outcome."""

    counts = {"imported": 0, "skipped": 0, "failed": 0}

    if SOURCE_DIR is None:
        logger.error("ENERGY_SOURCE_DIR is not set. Add it to the .env file.")
        return counts

    if not SOURCE_DIR.exists():
        logger.error("Source directory not found: %s", SOURCE_DIR)
        return counts

    for file_path in sorted(SOURCE_DIR.glob(FILE_PATTERN)):
        try:
            needs_main = file_needs_import(file_path, MAIN_REGISTRY)
            needs_harmonics = file_needs_import(file_path, HARMONICS_REGISTRY)

            if not needs_main and not needs_harmonics:
                counts["skipped"] += 1
                continue

            import_daily_database(file_path, import_main=needs_main)
            counts["imported"] += 1

        except (sqlite3.Error, OSError, ValueError, shutil.Error):
            counts["failed"] += 1
            logger.exception("Import failed for %s", file_path.name)

    logger.info(
        "Import check finished: %(imported)s imported, "
        "%(skipped)s unchanged, %(failed)s failed.",
        counts
    )

    return counts


def run_import():
    """Create the database if needed and import new or changed files."""

    initialize_database()
    return scan_source_directory()


if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s | %(levelname)s | %(message)s"
    )
    run_import()
