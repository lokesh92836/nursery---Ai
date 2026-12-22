import logging
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from google.api_core.exceptions import AlreadyExists, GoogleAPICallError, NotFound

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.roles import normalize_role

logger = logging.getLogger(__name__)


class UserRepository:
    def __init__(self) -> None:
        self.db = get_firestore_client()

    def get_profile(self, uid: str) -> dict[str, Any] | None:
        try:
            snapshot = self.db.collection("users").document(uid).get()
        except GoogleAPICallError as exc:
            logger.exception("Firestore user profile read failed")
            raise AppError(
                503,
                "database_unavailable",
                "The user profile database is unavailable.",
            ) from exc
        profile = snapshot.to_dict() if snapshot.exists else None
        if profile and "role" in profile:
            profile["role"] = normalize_role(profile["role"])
        return profile

    def get_account_status(self, uid: str) -> str | None:
        profile = self.get_profile(uid)
        return profile.get("status") if profile else None

    def create_profile(
        self,
        uid: str,
        profile: dict[str, Any],
    ) -> tuple[dict[str, Any], bool]:
        existing = self.get_profile(uid)
        if existing is not None:
            if existing.get("status", "active") != "active":
                raise AppError(403, "account_disabled", "This account is not active.")
            return existing, False

        ensure_database_writes_enabled()
        user_ref = self.db.collection("users").document(uid)
        audit_ref = self.db.collection("audit_logs").document(str(uuid4()))
        batch = self.db.batch()
        batch.create(user_ref, profile)
        batch.create(
            audit_ref,
            {
                "actor_uid": uid,
                "target_uid": uid,
                "action": "user.profile.created",
                "created_at": profile["created_at"],
            },
        )
        try:
            batch.commit()
        except AlreadyExists:
            existing = self.get_profile(uid)
            if existing is not None:
                return existing, False
            raise AppError(409, "profile_conflict", "The user profile could not be created.")
        except GoogleAPICallError as exc:
            logger.exception("Firestore user profile creation failed")
            raise AppError(
                503,
                "database_unavailable",
                "The user profile could not be created.",
            ) from exc
        return profile, True

    def update_profile(self, uid: str, fields: dict[str, Any]) -> dict[str, Any]:
        ensure_database_writes_enabled()
        now = datetime.now(timezone.utc).isoformat()
        user_ref = self.db.collection("users").document(uid)
        audit_ref = self.db.collection("audit_logs").document(str(uuid4()))
        batch = self.db.batch()
        batch.update(user_ref, {**fields, "updated_at": now})
        batch.create(
            audit_ref,
            {
                "actor_uid": uid,
                "target_uid": uid,
                "action": "user.profile.updated",
                "created_at": now,
            },
        )
        try:
            batch.commit()
        except NotFound as exc:
            raise AppError(404, "profile_not_found", "Create your profile before editing it.") from exc
        except GoogleAPICallError as exc:
            logger.exception("Firestore user profile update failed")
            raise AppError(
                503,
                "database_unavailable",
                "The user profile could not be updated.",
            ) from exc
        profile = self.get_profile(uid)
        if profile is None:
            raise AppError(503, "database_unavailable", "The updated profile could not be read.")
        return profile
