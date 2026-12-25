from fastapi import APIRouter, HTTPException

router = APIRouter(tags=["notifications"])


@router.get("/notifications")
def get_notifications():
    # TODO: return list of recent notifications for logged-in user
    raise HTTPException(status_code=501, detail="Not implemented yet")


@router.post("/notifications/subscribe")
def subscribe(subscription: dict):
    # TODO: save PWA push subscription to DB
    raise HTTPException(status_code=501, detail="Not implemented yet")
