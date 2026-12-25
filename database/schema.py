"""
Creates all tables in pq_monitor.db.

Tables:
  Measurement data  : measurements_1min, harmonics_10min, measurement_parameters
  File tracking     : imported_files, imported_harmonics_files
  User management   : roles, users
  System            : audit_log, alarms
"""

import sqlite3
from contextlib import closing, contextmanager

from config import DB_PATH


@contextmanager
def get_connection():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)

    with closing(sqlite3.connect(DB_PATH, timeout=60)) as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")

        with conn:
            yield conn


def initialize():
    with get_connection() as conn:

        # --------------------------------------------------
        # Measurement data (populated by sync.py)
        # --------------------------------------------------

        conn.execute("""
            CREATE TABLE IF NOT EXISTS measurements_1min (
                meter       TEXT    NOT NULL,
                parameter   TEXT    NOT NULL,
                ts          INTEGER NOT NULL,
                avg         REAL,
                min         REAL,
                max         REAL,
                n           INTEGER,
                PRIMARY KEY (meter, parameter, ts)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS harmonics_10min (
                meter       TEXT    NOT NULL,
                parameter   TEXT    NOT NULL,
                ts          INTEGER NOT NULL,
                avg         REAL,
                min         REAL,
                max         REAL,
                n           INTEGER,
                PRIMARY KEY (meter, parameter, ts)
            ) WITHOUT ROWID
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS measurement_parameters (
                parameter   TEXT PRIMARY KEY,
                unit        TEXT,
                description TEXT
            )
        """)

        # --------------------------------------------------
        # File import tracking (prevents double imports)
        # --------------------------------------------------

        for registry in ("imported_files", "imported_harmonics_files"):
            conn.execute(f"""
                CREATE TABLE IF NOT EXISTS {registry} (
                    filename      TEXT PRIMARY KEY,
                    file_size     INTEGER,
                    modified_time REAL,
                    imported_at   TEXT DEFAULT CURRENT_TIMESTAMP
                )
            """)

        # --------------------------------------------------
        # User management
        # --------------------------------------------------

        conn.execute("""
            CREATE TABLE IF NOT EXISTS roles (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                name        TEXT NOT NULL UNIQUE,
                description TEXT
            )
        """)

        # Seed the three fixed roles if not already present
        conn.executemany("""
            INSERT OR IGNORE INTO roles (name, description) VALUES (?, ?)
        """, [
            ("Admin",    "Full access: manage users, alarms, view all data"),
            ("Operator", "Can acknowledge alarms and view all data"),
            ("Viewer",   "Read-only access to measurements and reports"),
        ])

        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                username      TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role_id       INTEGER NOT NULL REFERENCES roles(id),
                is_active     INTEGER NOT NULL DEFAULT 1,
                created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                last_login    TEXT
            )
        """)

        # --------------------------------------------------
        # Audit log — every user action is recorded here
        # --------------------------------------------------

        conn.execute("""
            CREATE TABLE IF NOT EXISTS audit_log (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id    INTEGER REFERENCES users(id),
                username   TEXT,
                action     TEXT NOT NULL,
                detail     TEXT,
                ip_address TEXT,
                ts         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # --------------------------------------------------
        # Alarms
        # --------------------------------------------------

        conn.execute("""
            CREATE TABLE IF NOT EXISTS alarms (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                meter        TEXT NOT NULL,
                parameter    TEXT NOT NULL,
                condition    TEXT NOT NULL CHECK(condition IN ('>', '<', '>=', '<=')),
                threshold    REAL NOT NULL,
                severity     TEXT NOT NULL DEFAULT 'warning'
                                 CHECK(severity IN ('info', 'warning', 'critical')),
                message      TEXT,
                is_active    INTEGER NOT NULL DEFAULT 1,
                created_by   INTEGER REFERENCES users(id),
                created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS alarm_events (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                alarm_id     INTEGER NOT NULL REFERENCES alarms(id),
                meter        TEXT NOT NULL,
                parameter    TEXT NOT NULL,
                value        REAL NOT NULL,
                ts           TEXT NOT NULL,
                acknowledged INTEGER NOT NULL DEFAULT 0,
                ack_by       INTEGER REFERENCES users(id),
                ack_at       TEXT
            )
        """)

        # --------------------------------------------------
        # Live data (from campus_live.db, updated every 60s)
        # --------------------------------------------------

        # Latest value of every parameter per meter
        conn.execute("""
            CREATE TABLE IF NOT EXISTS live_values (
                meter      TEXT    NOT NULL,
                parameter  TEXT    NOT NULL,
                ts         INTEGER NOT NULL,
                value      REAL,
                PRIMARY KEY (meter, parameter)
            )
        """)

        # Online status of each meter
        conn.execute("""
            CREATE TABLE IF NOT EXISTS meters_online (
                meter       TEXT    PRIMARY KEY,
                newest_utc  INTEGER,
                age_s       REAL,
                online      INTEGER NOT NULL DEFAULT 0,
                updated_at  TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)


if __name__ == "__main__":
    initialize()
    print(f"Database ready at: {DB_PATH}")
