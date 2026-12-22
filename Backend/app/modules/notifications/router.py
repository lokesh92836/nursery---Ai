from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from google.api_core.exceptions import GoogleAPICallError

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user
from app.modules.notifications.repository import NotificationDeviceRepository
from app.modules.notifications.schemas import DeviceRegisterInput, DeviceResponse

router = APIRouter(prefix="/notifications", tags=["notifications"])


def get_device_repository() -> NotificationDeviceRepository:
    return NotificationDeviceRepository()


@router.get("/devices", response_model=list[DeviceResponse])
@limiter.limit(api_rate_limit())
def list_devices(
    request: Request,
    principal: Annotated[Principal, Depends(get_current_user)],
    repository: Annotated[NotificationDeviceRepository, Depends(get_device_repository)],
) -> list[DeviceResponse]:
    return [DeviceResponse(**item) for item in repository.list_devices(principal.uid)]


@router.post("/devices", response_model=DeviceResponse, status_code=201)
@limiter.limit(api_rate_limit())
def register_device(
    request: Request,
    payload: DeviceRegisterInput,
    principal: Annotated[Principal, Depends(get_current_user)],
    repository: Annotated[NotificationDeviceRepository, Depends(get_device_repository)],
) -> DeviceResponse:
    return DeviceResponse(**repository.register_device(principal.uid, payload.model_dump()))


@router.delete("/devices/{device_id}", status_code=204)
@limiter.limit(api_rate_limit())
def unregister_device(
    request: Request,
    device_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
    repository: Annotated[NotificationDeviceRepository, Depends(get_device_repository)],
) -> Response:
    if len(device_id) != 32 or any(c not in "0123456789abcdef" for c in device_id):
        raise AppError(404, "device_not_found", "This notification device was not found.")
    repository.delete_device(principal.uid, device_id)
    return Response(status_code=204)


@router.get("/alerts")
@limiter.limit(api_rate_limit())
def list_user_alerts(request: Request, principal: Annotated[Principal, Depends(get_current_user)]):
    try:
        col = get_firestore_client().collection("users").document(principal.uid).collection("alerts")
        if not hasattr(col, "stream"):
            return []
        items = [{**s.to_dict(), "id": s.id} for s in col.stream() if s.to_dict()]
        items.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return items
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Alerts could not be loaded.") from exc


@router.patch("/alerts/{alert_id}/read")
@limiter.limit(api_rate_limit())
def mark_user_alert_read(request: Request, alert_id: str, principal: Annotated[Principal, Depends(get_current_user)]):
    ensure_database_writes_enabled()
    try:
        ref = get_firestore_client().collection("users").document(principal.uid).collection("alerts").document(alert_id)
        snap = ref.get()
        if not snap.exists:
            raise AppError(404, "alert_not_found", "Alert not found.")
        ref.update({"read": True})
        return {**snap.to_dict(), "id": alert_id, "read": True}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Alert could not be updated.") from exc
