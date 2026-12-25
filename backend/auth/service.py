import re
import secrets
import sqlite3
import time

from config import DB_PATH

# In-memory user store — not persisted to the DB; restarting the process resets
# passwords and clears any locks.  Newly created users via create_user() also live
# here only for the lifetime of the process.
USERS = {
    "admin":    {"password": "Admin@1234",    "role": "Admin",    "failed_attempts": 0, "is_locked": False},
    "operator": {"password": "Operator@1",    "role": "Operator", "failed_attempts": 0, "is_locked": False},
    "viewer":   {"password": "Viewer@123",    "role": "Viewer",   "failed_attempts": 0, "is_locked": False},
}

# Password complexity rules — evaluated in order; first failure wins
_PW_RULES = [
    (r'.{8,}',          "at least 8 characters"),
    (r'[A-Z]',          "at least one uppercase letter"),
    (r'[a-z]',          "at least one lowercase letter"),
    (r'\d',             "at least one number"),
    (r'[!@#$%^&*()_+\-=\[\]{}|;:,.<>?/~`]', "at least one special character"),
]


def _validate_password(password: str) -> str | None:
    """Returns an error string if the password fails any complexity rule, else None."""
    for pattern, description in _PW_RULES:
        if not re.search(pattern, password):
            return f"Password must contain {description}"
    return None

# 8-hour TTL matches a typical shift length; sessions survive process restarts
# because they are stored in SQLite (see _init_db).
SESSION_TTL        = 8 * 3600
VALID_ROLES        = {"Admin", "Operator", "Viewer"}
# Account is locked after this many consecutive wrong passwords; admin must unlock
MAX_FAILED_ATTEMPTS = 10


class AccountLockedError(Exception):
    pass


# Called at module import so both tables exist before the first HTTP request arrives
def _init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token    TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                role     TEXT NOT NULL,
                expires  REAL NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS reset_requests (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                username     TEXT NOT NULL,
                ip_address   TEXT,
                requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resolved     INTEGER NOT NULL DEFAULT 0,
                resolved_by  TEXT,
                resolved_at  TEXT
            )
        """)


_init_db()


def _ensure_reset_table():
    with _db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS reset_requests (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                username     TEXT NOT NULL,
                ip_address   TEXT,
                requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resolved     INTEGER NOT NULL DEFAULT 0,
                resolved_by  TEXT,
                resolved_at  TEXT
            )
        """)


def create_reset_request(username: str, ip: str = None):
    _ensure_reset_table()
    with _db() as conn:
        conn.execute(
            "INSERT INTO reset_requests (username, ip_address) VALUES (?, ?)",
            (username, ip),
        )


def get_pending_requests() -> list:
    _ensure_reset_table()
    with _db() as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """SELECT id, username, ip_address, requested_at
               FROM reset_requests WHERE resolved = 0 ORDER BY id DESC"""
        ).fetchall()
        return [dict(r) for r in rows]


def resolve_reset_request(request_id: int, resolved_by: str):
    """Mark request resolved. Returns (username, None) or (None, error_str)."""
    with _db() as conn:
        row = conn.execute(
            "SELECT username FROM reset_requests WHERE id = ? AND resolved = 0",
            (request_id,),
        ).fetchone()
        if not row:
            return None, "Request not found or already resolved"
        conn.execute(
            """UPDATE reset_requests
               SET resolved = 1, resolved_by = ?, resolved_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (resolved_by, request_id),
        )
        return row[0], None


def _db():
    return sqlite3.connect(DB_PATH)


def _prune():
    # Remove expired rows on every login to keep the sessions table small
    with _db() as conn:
        conn.execute("DELETE FROM sessions WHERE expires < ?", (time.time(),))


def login(username: str, password: str) -> dict | None:
    """Authenticate a user and create a session token.

    Returns the session dict on success, None on bad credentials.
    Raises AccountLockedError if the account is already locked.
    Increments failed_attempts on each wrong password; locks after MAX_FAILED_ATTEMPTS.
    """
    user = USERS.get(username)
    if not user:
        return None
    if user.get("is_locked"):
        raise AccountLockedError("Account locked after too many failed attempts")
    if user["password"] != password:
        user["failed_attempts"] = user.get("failed_attempts", 0) + 1
        if user["failed_attempts"] >= MAX_FAILED_ATTEMPTS:
            user["is_locked"] = True
        return None
    # Successful login — reset failure counter
    user["failed_attempts"] = 0
    _prune()
    token   = secrets.token_hex(32)
    expires = time.time() + SESSION_TTL
    with _db() as conn:
        conn.execute(
            "INSERT INTO sessions (token, username, role, expires) VALUES (?, ?, ?, ?)",
            (token, username, user["role"], expires),
        )
    return {"token": token, "username": username, "role": user["role"]}


def logout(token: str):
    with _db() as conn:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))


def get_session(token: str) -> dict | None:
    """Look up an active session by token.

    Returns the session dict or None.  Expired sessions are deleted on first check
    rather than relying solely on the _prune() sweep, so responses are always fresh.
    """
    if not token:
        return None
    with _db() as conn:
        row = conn.execute(
            "SELECT username, role, expires FROM sessions WHERE token = ?", (token,)
        ).fetchone()
    if not row:
        return None
    username, role, expires = row
    if expires < time.time():
        # Token found but past its TTL — invalidate immediately
        logout(token)
        return None
    return {"username": username, "role": role, "expires": expires}


def create_user(username: str, password: str, role: str) -> str | None:
    """Returns error string on failure, None on success."""
    if not username or not password:
        return "Username and password are required"
    if role not in VALID_ROLES:
        return f"Role must be one of {sorted(VALID_ROLES)}"
    if username in USERS:
        return "Username already exists"
    err = _validate_password(password)
    if err:
        return err
    USERS[username] = {"password": password, "role": role, "failed_attempts": 0, "is_locked": False}
    return None


def unlock_user(username: str) -> str | None:
    """Reset failed attempts and unlock account. Returns error string or None on success."""
    if username not in USERS:
        return "User not found"
    USERS[username]["is_locked"]       = False
    USERS[username]["failed_attempts"] = 0
    return None


def delete_user(username: str) -> str | None:
    """Returns error string on failure, None on success."""
    if username not in USERS:
        return "User not found"
    del USERS[username]
    with _db() as conn:
        conn.execute("DELETE FROM sessions WHERE username = ?", (username,))
    return None


def change_password(username: str, new_password: str) -> str | None:
    if username not in USERS:
        return "User not found"
    if not new_password:
        return "Password cannot be empty"
    err = _validate_password(new_password)
    if err:
        return err
    USERS[username]["password"] = new_password
    return None


def get_user_id(username: str) -> int | None:
    """Return the DB user id for username, or None if not in the users table."""
    try:
        with _db() as conn:
            row = conn.execute(
                "SELECT id FROM users WHERE username=?", (username,)
            ).fetchone()
        return row[0] if row else None
    except Exception:
        return None
