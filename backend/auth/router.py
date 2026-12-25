from fastapi import APIRouter, HTTPException, Request

from .service import (login, logout, get_session, USERS,
                       create_user, delete_user, change_password, unlock_user,
                       AccountLockedError, _validate_password,
                       create_reset_request, get_pending_requests, resolve_reset_request)
from audit.service import log_action

router = APIRouter(tags=["auth"])


def _token(request: Request) -> str:
    # Extract the raw token from the Authorization: Bearer <token> header
    auth = request.headers.get("Authorization", "")
    return auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""


@router.post("/login")
def api_login(body: dict, request: Request):
    username = str(body.get("username", "")).strip()
    password = str(body.get("password", ""))
    try:
        result = login(username, password)
    except AccountLockedError:
        log_action(username, "login_failed", "Account locked", request.client.host if request.client else None)
        raise HTTPException(status_code=403, detail="Account locked — contact your administrator")
    if not result:
        log_action(username, "login_failed", "Invalid password", request.client.host if request.client else None)
        raise HTTPException(status_code=401, detail="Invalid username or password")
    log_action(username, "login", None, request.client.host if request.client else None)
    return result


@router.post("/logout")
def api_logout(request: Request):
    session = get_session(_token(request))
    if session:
        log_action(session["username"], "logout", None, request.client.host if request.client else None)
    logout(_token(request))
    return {"ok": True}


@router.get("/me")
def api_me(request: Request):
    session = get_session(_token(request))
    if not session:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return {"username": session["username"], "role": session["role"]}


@router.get("/users")
def api_users(request: Request):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    return [
        {
            "username":        k,
            "role":            v["role"],
            "is_locked":       v.get("is_locked", False),
            "failed_attempts": v.get("failed_attempts", 0),
        }
        for k, v in USERS.items()
    ]


@router.post("/users")
def api_create_user(body: dict, request: Request):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    username = str(body.get("username", "")).strip()
    password = str(body.get("password", ""))
    role     = str(body.get("role", "Viewer"))
    err = create_user(username, password, role)
    if err:
        raise HTTPException(status_code=400, detail=err)
    log_action(session["username"], "create_user", f"created {username} role={role}", request.client.host if request.client else None)
    return {"ok": True, "username": username, "role": role}


@router.delete("/users/{username}")
def api_delete_user(username: str, request: Request):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    if session["username"] == username:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    err = delete_user(username)
    if err:
        raise HTTPException(status_code=404, detail=err)
    log_action(session["username"], "delete_user", f"deleted {username}", request.client.host if request.client else None)
    return {"ok": True}


@router.post("/users/{username}/unlock")
def api_unlock_user(username: str, request: Request):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    err = unlock_user(username)
    if err:
        raise HTTPException(status_code=404, detail=err)
    log_action(session["username"], "unlock_user", f"unlocked {username}", request.client.host if request.client else None)
    return {"ok": True}


@router.post("/forgot-password")
def api_forgot_password(body: dict, request: Request):
    """Unauthenticated — logs a reset request to the audit trail and stores it for admin processing."""
    username = str(body.get("username", "")).strip()
    if not username:
        raise HTTPException(status_code=400, detail="Username is required")
    ip = request.client.host if request.client else None
    create_reset_request(username, ip)
    log_action(username, "forgot_password", "Password reset requested via login page", ip)
    return {"ok": True}


@router.get("/forgot-password/requests")
def api_get_reset_requests(request: Request):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    return get_pending_requests()


@router.post("/forgot-password/requests/{request_id}/resolve")
def api_resolve_reset_request(request_id: int, body: dict, request: Request):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    new_password = str(body.get("password", ""))
    username, err = resolve_reset_request(request_id, session["username"])
    if err:
        raise HTTPException(status_code=404, detail=err)
    pw_err = change_password(username, new_password)
    if pw_err:
        raise HTTPException(status_code=400, detail=pw_err)
    log_action(session["username"], "change_password", f"reset password for {username} via reset request", request.client.host if request.client else None)
    return {"ok": True, "username": username}


@router.patch("/me/password")
def api_change_my_password(body: dict, request: Request):
    """Self-service: any logged-in user can change their own password."""
    session = get_session(_token(request))
    if not session:
        raise HTTPException(status_code=401, detail="Not authenticated")
    current_pw = str(body.get("current_password", ""))
    new_pw     = str(body.get("new_password", ""))
    user = USERS.get(session["username"])
    if not user or user["password"] != current_pw:
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    err = change_password(session["username"], new_pw)
    if err:
        raise HTTPException(status_code=400, detail=err)
    log_action(session["username"], "change_password", "changed own password", request.client.host if request.client else None)
    return {"ok": True}


@router.patch("/users/{username}/password")
def api_change_password(username: str, body: dict, request: Request):
    session = get_session(_token(request))
    if not session or session["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Admin only")
    new_password = str(body.get("password", ""))
    err = change_password(username, new_password)
    if err:
        raise HTTPException(status_code=400, detail=err)
    log_action(session["username"], "change_password", f"changed password for {username}", request.client.host if request.client else None)
    return {"ok": True}
