import logging
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from firebase_admin import messaging
from firebase_admin.exceptions import FirebaseError

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.firebase import get_firebase_app
from app.modules.notifications.repository import NotificationDeviceRepository

logger = logging.getLogger(__name__)


def write_in_app_notification(db, uid: str, *, alert_type: str, title: str, body: str, route: str) -> None:
    """Save an owner-scoped alert without failing the operation if delivery fails."""
    try:
        db.collection("users").document(uid).collection("alerts").document(uuid4().hex).set({
            "type": alert_type, "title": title, "body": body, "route": route,
            "read": False, "created_at": datetime.now(timezone.utc).isoformat(),
        })
    except Exception:
        logger.warning("Could not save in-app notification")


class PushNotificationService:
    def __init__(self, repository: NotificationDeviceRepository | None = None) -> None:
        self._repository = repository

    @property
    def repository(self) -> NotificationDeviceRepository:
        if self._repository is None:
            self._repository = NotificationDeviceRepository()
        return self._repository

    def notify_user(
        self,
        uid: str,
        *,
        category: str,
        title: str,
        body: str,
        data: dict[str, str] | None = None,
    ) -> dict[str, int]:
        """Dispatch an FCM push notification to a user's registered devices if allowed."""
        settings = get_settings()
        if not settings.firebase_configured:
            return {"sent": 0, "failed": 0, "skipped": 1}

        try:
            prefs = self.repository.get_preferences(uid)
            if prefs.get(category) is False:
                return {"sent": 0, "failed": 0, "skipped": 1}

            devices = [
                item
                for item in self.repository.list_devices(uid, include_tokens=True)
                if item.get("enabled", True) and item.get("token")
            ]
        except AppError as exc:
            logger.warning("Push notification lookup skipped: %s", exc.code)
            return {"sent": 0, "failed": 0, "skipped": 1}

        if not devices:
            return {"sent": 0, "failed": 0, "skipped": 0}

        tokens = [item["token"] for item in devices]
        payload_data = {str(k): str(v) for k, v in (data or {}).items()}
        payload_data.setdefault("category", category)

        try:
            app = get_firebase_app(settings)
            message = messaging.MulticastMessage(
                tokens=tokens,
                notification=messaging.Notification(title=title, body=body),
                data=payload_data,
            )
            batch_response = messaging.send_each_for_multicast(message, app=app)
        except (FirebaseError, AppError, Exception) as exc:
            logger.warning("FCM multicast delivery skipped: %s", exc)
            return {"sent": 0, "failed": len(tokens), "skipped": 0}

        sent = int(getattr(batch_response, "success_count", 0))
        failed = int(getattr(batch_response, "failure_count", 0))
        for device, response in zip(devices, getattr(batch_response, "responses", [])):
            if not getattr(response, "success", True):
                exc = getattr(response, "exception", None)
                code = getattr(exc, "code", "") if exc else ""
                if isinstance(exc, messaging.UnregisteredError) or code in {
                    "UNREGISTERED",
                    "INVALID_ARGUMENT",
                    "registration-token-not-registered",
                }:
                    self.repository.disable_device(uid, device["id"])
        return {"sent": sent, "failed": failed, "skipped": 0}


def dispatch_push_notification(
    uid: str,
    *,
    category: str,
    title: str,
    body: str,
    data: dict[str, str] | None = None,
) -> dict[str, int]:
    """Best-effort wrapper so push failures never abort core transactions."""
    try:
        return PushNotificationService().notify_user(
            uid,
            category=category,
            title=title,
            body=body,
            data=data,
        )
    except Exception as exc:
        logger.warning("Push notification dispatch failed safely: %s", exc)
        return {"sent": 0, "failed": 0, "skipped": 1}
