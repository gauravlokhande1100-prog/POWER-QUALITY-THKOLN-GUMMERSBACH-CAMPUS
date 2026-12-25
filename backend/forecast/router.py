from fastapi import APIRouter, HTTPException

router = APIRouter(tags=["forecast"])


@router.get("/forecast/next-day")
def next_day(meter: str, parameter: str):
    # TODO: call predict_next_day(), return time-series JSON
    raise HTTPException(status_code=501, detail="Not implemented yet")
