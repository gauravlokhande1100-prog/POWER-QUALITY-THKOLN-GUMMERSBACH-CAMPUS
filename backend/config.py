import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR.parent / ".env")

_default_db = BASE_DIR.parent / "database" / "energy.db"
# Fall back to the legacy energy-dashboard sub-project path when running outside Docker
if not _default_db.exists():
    _fallback = BASE_DIR.parent / "energy-dashboard" / "data" / "energy.db"
    if _fallback.exists():
        _default_db = _fallback
DB_PATH     = Path(os.getenv("PQ_MONITOR_DB", _default_db))
SECRET_KEY  = os.getenv("SECRET_KEY", "change-me-in-production")
JWT_EXPIRE  = int(os.getenv("JWT_EXPIRE_MINUTES", "480"))
DEBUG       = os.getenv("DEBUG", "true").lower() == "true"
