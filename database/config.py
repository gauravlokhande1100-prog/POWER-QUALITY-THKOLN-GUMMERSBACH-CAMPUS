"""
Settings for the database sync container.

Machine-specific values are read from the .env file in the project root.
"""

import os
from pathlib import Path

from dotenv import load_dotenv


BASE_DIR = Path(__file__).resolve().parent

load_dotenv(BASE_DIR.parent / ".env")

# --------------------------------------------------
# Sciebo WebDAV credentials
# --------------------------------------------------

WEBDAV_URL      = os.getenv("WEBDAV_URL", "").strip()      # e.g. https://sciebo.de/remote.php/dav/files/username/Lab Data/
WEBDAV_USER     = os.getenv("WEBDAV_USER", "").strip()
WEBDAV_PASSWORD = os.getenv("WEBDAV_PASSWORD", "").strip()

# --------------------------------------------------
# Local paths
# --------------------------------------------------

# Temp folder where downloaded .db files are kept before import
DOWNLOAD_DIR = BASE_DIR / "downloads"

# Pattern for the daily source files
FILE_PATTERN = "common_*.db"

# The database file
DB_PATH = Path(os.getenv("PQ_MONITOR_DB", BASE_DIR / "energy.db"))

# --------------------------------------------------
# Sync settings
# --------------------------------------------------

# How often to check Sciebo for new/updated files (seconds)
POLL_SECONDS = int(os.getenv("POLL_SECONDS", "60"))

# Time zone used for display and reports
TIMEZONE = "Europe/Berlin"
