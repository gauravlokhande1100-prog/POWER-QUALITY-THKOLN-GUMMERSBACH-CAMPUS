from fastapi import APIRouter, HTTPException, Query, Request

from auth.service import get_session
from audit.service import log_action
from .service import fetch_alarms, fetch_alarm_events, acknowledge_event

router = APIRouter(tags=["alarms"])


def _token(request: Request) -> str:
    auth = request.headers.get("Authorization", "")
    return auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""


@router.get("/alarms")
def get_alarms(meter: str = Query(default=None)):
    alarms = fetch_alarms(meter)
    return {"alarms": alarms, "count": len(alarms)}


@router.get("/alarms/events")
def get_events(request: Request, acknowledged: bool = False):
    session = get_session(_token(request))
    if not session:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return {"events": fetch_alarm_events(acknowledged)}


@router.post("/alarms/events/{event_id}/acknowledge")
def ack_event(event_id: int, request: Request):
    session = get_session(_token(request))
    if not session:
        raise HTTPException(status_code=401, detail="Not authenticated")

    from auth.service import get_user_id
    user_id = get_user_id(session["username"])
    acknowledge_event(event_id, user_id)

    log_action(session["username"], "alarm_ack",
               f"acknowledged alarm event id={event_id}",
               request.client.host if request.client else None)
    return {"acknowledged": True}
