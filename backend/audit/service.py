import sqlite3
from contextlib import closing

from config import DB_PATH


def _ensure_table():
    with closing(sqlite3.connect(DB_PATH)) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS audit_log (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                username   TEXT,
                action     TEXT NOT NULL,
                detail     TEXT,
                ip_address TEXT,
                ts         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.commit()


def log_action(username: str, action: str, detail: str = None, ip: str = None):
    """Append one row to audit_log.  Silently swallows all exceptions so that
    an audit write failure (e.g. disk full, locked DB) never aborts the request
    that triggered it.
    """
    try:
        with closing(sqlite3.connect(DB_PATH)) as conn:
            conn.execute(
                "INSERT INTO audit_log (username, action, detail, ip_address) VALUES (?, ?, ?, ?)",
                (username, action, detail, ip),
            )
            conn.commit()
    except Exception:
        pass


def fetch_audit(limit: int = 100) -> list:
    try:
        _ensure_table()
        with closing(sqlite3.connect(DB_PATH)) as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(
                """SELECT id, username, action, detail, ip_address, ts
                   FROM audit_log ORDER BY id DESC LIMIT ?""",
                (limit,),
            ).fetchall()
            return [dict(r) for r in rows]
    except Exception:
        return []
