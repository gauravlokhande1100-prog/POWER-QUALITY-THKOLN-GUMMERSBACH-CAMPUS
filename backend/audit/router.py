from fastapi import APIRouter, HTTPException, Query, Request

from auth.service import get_session
from .service import fetch_audit, log_action

router = APIRouter(tags=["audit"])

# Frontend is only allowed to log these actions; server-side events use log_action() directly
_ALLOWED_ACTIONS = {"screen_open", "button_press", "export"}


def _token(request: Request) -> str:
    auth = request.headers.get("Authorization", "")
    return auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""


@router.get("/audit")
def get_audit(request: Request, limit: int = Query(default=100, le=500)):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    entries = fetch_audit(limit)
    return {"entries": entries, "count": len(entries)}


@router.post("/audit/event")
def post_audit_event(body: dict, request: Request):
    """Frontend calls this to log screen_open / button_press events."""
    session = get_session(_token(request))
    if not session:
        raise HTTPException(status_code=401, detail="Not authenticated")
    action = str(body.get("action", "")).strip()
    if action not in _ALLOWED_ACTIONS:
        raise HTTPException(status_code=400, detail=f"Unknown action: {action}")
    detail = str(body.get("detail", ""))[:200] or None
    log_action(session["username"], action, detail,
               request.client.host if request.client else None)
    return {"ok": True}
