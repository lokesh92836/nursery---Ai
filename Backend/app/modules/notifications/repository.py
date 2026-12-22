from datetime import datetime, timezone
from hashlib import sha256
import logging
from typing import Any

from google.api_core.exceptions import GoogleAPICallError

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client

logger = logging.getLogger(__name__)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def device_id_for_token(token: str) -> str:
    return sha256(token.encode("utf-8")).hexdigest()[:32]


class NotificationDeviceRepository:
    def __init__(self) -> None:
        self.db = get_firestore_client()

    def _devices(self, uid: str):
        return self.db.collection("users").document(uid).collection("devices")

    def register_device(self, uid: str, payload: dict[str, Any]) -> dict[str, Any]:
        ensure_database_writes_enabled()
        device_id = device_id_for_token(payload["token"])
        ref = self._devices(uid).document(device_id)
        timestamp = _now()
        try:
            existing = ref.get()
            previous = existing.to_dict() if existing.exists else None
            record = {
                "token": payload["token"],
                "platform": payload["platform"],
                "device_name": payload.get("device_name", ""),
                "user_agent": payload.get("user_agent", ""),
                "enabled": True,
                "created_at": previous["created_at"] if previous else timestamp,
                "updated_at": timestamp,
                "last_seen_at": timestamp,
            }
            ref.set(record)
            return {k: v for k, v in {**record, "id": device_id}.items() if k != "token"}
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Could not register this device for notifications.") from exc

    def list_devices(self, uid: str, include_tokens: bool = False) -> list[dict[str, Any]]:
        try:
            items = []
            for snapshot in self._devices(uid).stream():
                data = snapshot.to_dict() or {}
                item = {**data, "id": snapshot.id}
                if not include_tokens:
                    item.pop("token", None)
                items.append(item)
            return items
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Could not load notification devices.") from exc

    def delete_device(self, uid: str, device_id: str) -> None:
        ensure_database_writes_enabled()
        ref = self._devices(uid).document(device_id)
        try:
            snapshot = ref.get()
            if not snapshot.exists:
                raise AppError(404, "device_not_found", "This notification device was not found.")
            ref.delete()
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Could not remove this notification device.") from exc

    def disable_device(self, uid: str, device_id: str) -> None:
        try:
            self._devices(uid).document(device_id).delete()
        except GoogleAPICallError:
            logger.warning("Could not prune stale device token %s", device_id)

    def get_preferences(self, uid: str) -> dict[str, bool]:
        try:
            snapshot = self.db.collection("users").document(uid).get()
            data = snapshot.to_dict() if snapshot.exists else None
            prefs = (data or {}).get("notification_preferences")
            return dict(prefs) if isinstance(prefs, dict) else {}
        except GoogleAPICallError:
            return {}
