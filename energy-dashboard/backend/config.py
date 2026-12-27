"""
Settings of the dashboard backend.

Machine-specific values (like the path to the Sciebo folder) are read from
the .env file in the project root, see .env.example.
"""

import os
from pathlib import Path

from dotenv import load_dotenv


# Project root (the folder that contains backend/ and frontend/)
BASE_DIR = Path(__file__).resolve().parent.parent

load_dotenv(BASE_DIR / ".env")


# Folder with the daily source databases (synced by the Sciebo client)
_source_dir = os.getenv("ENERGY_SOURCE_DIR", "").strip()
SOURCE_DIR = Path(_source_dir) if _source_dir else None

# Daily source databases to import
FILE_PATTERN = "common_*.db"

# Database the dashboard reads from; created by the first import
TARGET_DB = Path(os.getenv("ENERGY_DB", BASE_DIR / "data" / "energy.db"))

# Static files of the dashboard
FRONTEND_DIR = BASE_DIR / "frontend"

# CSV written by forecast/scripts/lgbm_forecast.py: predicted p_total_w, pf_total
# and thd_i_n_pct for the coming days, per meter
FORECAST_CSV = BASE_DIR.parent / "forecast" / "forecast.csv"

# Calendar days in the dashboard are days in this time zone
TIMEZONE = "Europe/Berlin"

# How often the server looks for new or changed source files. Unchanged
# files are skipped, so a check is cheap; new data therefore shows up at
# most this many minutes after Sciebo has synced it.
IMPORT_INTERVAL_MINUTES = int(os.getenv("IMPORT_INTERVAL_MINUTES", "10"))
