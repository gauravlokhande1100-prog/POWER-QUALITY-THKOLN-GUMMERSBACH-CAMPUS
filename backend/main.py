"""FastAPI application entry point for PQ Monitor.

Assembles all module routers under /api and serves the static frontend
from ../frontend/. All HTML pages are reachable by name (e.g. /alarms).
"""

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from auth.router import router as auth_router
from data.router import router as data_router
from alarms.router import router as alarms_router
from audit.router import router as audit_router
from reports.router import router as reports_router
from forecast.router import router as forecast_router
from notifications.router import router as notifications_router

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

app = FastAPI(title="PQ Monitor API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router,          prefix="/api")
app.include_router(data_router,          prefix="/api")
app.include_router(alarms_router,        prefix="/api")
app.include_router(audit_router,         prefix="/api")
app.include_router(reports_router,       prefix="/api")
app.include_router(forecast_router,      prefix="/api")
app.include_router(notifications_router, prefix="/api")

if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/login")
def login_page():
    return FileResponse(FRONTEND_DIR / "pages" / "login.html")


@app.get("/")
def root():
    if FRONTEND_DIR.exists():
        return FileResponse(FRONTEND_DIR / "pages" / "dashboard.html")
    return {"status": "PQ Monitor API running"}


@app.get("/{page_name}")
def serve_page(page_name: str):
    page_file = FRONTEND_DIR / "pages" / f"{page_name}.html"
    if page_file.exists():
        return FileResponse(page_file)
    raise HTTPException(status_code=404, detail=f"Page '{page_name}' not found")
