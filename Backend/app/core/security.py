from collections.abc import Callable
from typing import Annotated, Any

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth
from firebase_admin.exceptions import FirebaseError
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.firebase import get_firebase_app
from app.core.local_firebase import (
    get_local_auth_store,
    is_local_token,
    local_firebase_fallback_allowed,
    should_use_local_firebase,
)
from app.core.roles import normalize_role
from app.modules.users.repository import UserRepository

bearer_scheme = HTTPBearer(auto_error=False)


class Principal(BaseModel):
    uid: str
    email: str | None = None
    role: str = "farmer"
    claims: dict[str, Any] = Field(default_factory=dict)


def get_current_user(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None,
        Depends(bearer_scheme),
    ],
) -> Principal:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AppError(401, "authentication_required", "A Firebase bearer token is required.")

    settings = get_settings()
    if is_local_token(credentials.credentials) and local_firebase_fallback_allowed(settings):
        claims = get_local_auth_store(settings).verify_id_token(
            credentials.credentials,
            project_id=settings.firebase_project_id or "krishinest-ai",
            check_revoked=True,
        )
    else:
        try:
            claims = auth.verify_id_token(
                credentials.credentials,
                app=get_firebase_app(),
                check_revoked=True,
            )
        except (
            auth.InvalidIdTokenError,
            auth.ExpiredIdTokenError,
            auth.RevokedIdTokenError,
            auth.UserDisabledError,
        ) as exc:
            raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.") from exc
        except FirebaseError as exc:
            if should_use_local_firebase(settings):
                raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.") from exc
            raise AppError(503, "authentication_unavailable", "Firebase authentication is unavailable.") from exc

    principal = Principal(
        uid=claims["uid"],
        email=claims.get("email"),
        role=normalize_role(claims.get("role", "farmer")),
        claims=claims,
    )
    account_status = UserRepository().get_account_status(principal.uid)
    if account_status is not None and account_status != "active":
        raise AppError(403, "account_disabled", "This account is not active.")
    return principal


def require_roles(*allowed_roles: str) -> Callable[..., Principal]:
    def dependency(
        principal: Annotated[Principal, Depends(get_current_user)],
    ) -> Principal:
        if principal.role not in allowed_roles:
            raise AppError(403, "permission_denied", "Your role cannot perform this action.")
        return principal

    return dependency
