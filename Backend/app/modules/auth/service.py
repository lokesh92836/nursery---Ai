import logging
from typing import Any

import httpx
from firebase_admin import auth
from firebase_admin.exceptions import FirebaseError

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import Principal
from app.core.firebase import get_firebase_app
from app.core.local_firebase import (
    get_local_auth_store,
    is_local_refresh_token,
    is_local_token,
    local_firebase_fallback_allowed,
    should_use_local_firebase,
)
from app.core.roles import normalize_role
from app.modules.auth.schemas import LoginRequest, PasswordResetRequest, RefreshRequest, RegisterRequest
from app.modules.users.schemas import UserProfileInput
from app.modules.users.service import UserService
from app.modules.users.repository import UserRepository

logger = logging.getLogger(__name__)
IDENTITY_TOOLKIT_URL = "https://identitytoolkit.googleapis.com/v1"


class FirebaseAuthService:
    async def register(self, payload: RegisterRequest) -> dict[str, Any]:
        auth_payload = {
            "email": payload.email,
            "password": payload.password.get_secret_value(),
            "returnSecureToken": True,
        }
        if payload.display_name is not None:
            auth_payload["displayName"] = payload.display_name
        data = await self._post(
            "accounts:signUp",
            auth_payload,
        )
        self._create_profile(data, payload.display_name, payload.role, payload.nursery_details)
        if payload.role == "nursery":
            try:
                settings = get_settings()
                if is_local_token(data["idToken"]) and local_firebase_fallback_allowed(settings):
                    get_local_auth_store(settings).set_custom_user_claims(data["localId"], {"role": "nursery"})
                else:
                    auth.set_custom_user_claims(data["localId"], {"role": "nursery"}, app=get_firebase_app())
                refreshed = await self.refresh(RefreshRequest(refresh_token=data["refreshToken"]))
            except (FirebaseError, AppError) as exc:
                logger.warning("Nursery account role setup failed")
                raise AppError(503, "nursery_role_setup_pending", "Your account was created, but nursery access could not be completed. Contact support before trying to register again.") from exc
            return {"uid": refreshed["uid"], "email": data["email"], "id_token": refreshed["id_token"], "refresh_token": refreshed["refresh_token"], "expires_in": refreshed["expires_in"]}
        return self._tokens(data)

    async def login(self, payload: LoginRequest) -> dict[str, Any]:
        data = await self._post(
            "accounts:signInWithPassword",
            {
                "email": payload.email,
                "password": payload.password.get_secret_value(),
                "returnSecureToken": True,
            },
        )
        profile = UserRepository().get_profile(data["localId"])
        if profile is not None:
            if profile.get("status", "active") != "active":
                raise AppError(403, "account_disabled", "This account is not active.")
            return self._tokens(data)
        # Recover missing profiles using the verified account role.
        settings = get_settings()
        if is_local_token(data["idToken"]) and local_firebase_fallback_allowed(settings):
            claims = get_local_auth_store(settings).verify_id_token(
                data["idToken"],
                project_id=settings.firebase_project_id or "krishinest-ai",
                check_revoked=True,
            )
        else:
            try:
                claims = auth.verify_id_token(data["idToken"], app=get_firebase_app(), check_revoked=True)
            except (auth.InvalidIdTokenError, auth.ExpiredIdTokenError, auth.RevokedIdTokenError, auth.UserDisabledError) as exc:
                raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.") from exc
            except FirebaseError as exc:
                raise AppError(503, "authentication_unavailable", "Firebase authentication is unavailable.") from exc
        if claims.get("uid") != data["localId"]:
            raise AppError(401, "invalid_token", "The Firebase ID token does not match this account.")
        self._create_profile(data, None, normalize_role(claims.get("role", "farmer")))
        return self._tokens(data)

    async def send_password_reset(self, payload: PasswordResetRequest) -> None:
        try:
            await self._post(
                "accounts:sendOobCode",
                {
                    "requestType": "PASSWORD_RESET",
                    "email": payload.email,
                },
            )
        except AppError as exc:
            if exc.code != "invalid_credentials":
                raise

    async def reauthenticate(self, principal: Principal, current_password: str) -> str:
        if not principal.email:
            raise AppError(400, "email_required", "This account does not have an email address for password sign-in.")
        data = await self._post("accounts:signInWithPassword", {"email": principal.email, "password": current_password, "returnSecureToken": True})
        if data.get("localId") != principal.uid:
            raise AppError(401, "invalid_credentials", "Could not verify this account.")
        return data["idToken"]

    async def request_email_change(self, principal: Principal, password: str, new_email: str) -> None:
        token = await self.reauthenticate(principal, password)
        await self._post("accounts:sendOobCode", {"requestType": "VERIFY_AND_CHANGE_EMAIL", "idToken": token, "newEmail": new_email})

    async def change_password(self, principal: Principal, current_password: str, new_password: str) -> None:
        token = await self.reauthenticate(principal, current_password)
        await self._post("accounts:update", {"idToken": token, "password": new_password, "returnSecureToken": True})

    async def refresh(self, payload: RefreshRequest) -> dict[str, Any]:
        settings = get_settings()
        raw_refresh = payload.refresh_token.get_secret_value()
        project_id = settings.firebase_project_id or "krishinest-ai"
        if (
            (is_local_refresh_token(raw_refresh) and local_firebase_fallback_allowed(settings))
            or (settings.local_firebase_fallback is True and local_firebase_fallback_allowed(settings))
            or (should_use_local_firebase(settings) and not settings.firebase_auth_emulator_host)
        ):
            return get_local_auth_store(settings).refresh(
                refresh_token=raw_refresh,
                project_id=project_id,
            )
        api_key = settings.firebase_web_api_key
        if not api_key:
            if should_use_local_firebase(settings):
                return get_local_auth_store(settings).refresh(
                    refresh_token=raw_refresh,
                    project_id=project_id,
                )
            raise AppError(503, "firebase_web_api_key_missing", "Firebase Authentication API key is not configured.")
        host = settings.firebase_auth_emulator_host
        base_url = f"http://{host}/securetoken.googleapis.com/v1" if host else "https://securetoken.googleapis.com/v1"
        timeout = httpx.Timeout(10.0, connect=0.25) if host else 10.0
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                response = await client.post(
                    f"{base_url}/token", params={"key": api_key},
                    data={"grant_type": "refresh_token", "refresh_token": raw_refresh},
                )
        except httpx.RequestError as exc:
            if should_use_local_firebase(settings):
                return get_local_auth_store(settings).refresh(
                    refresh_token=raw_refresh,
                    project_id=project_id,
                )
            raise AppError(503, "authentication_unavailable", "Firebase Authentication is unavailable.") from exc
        if not response.is_success:
            self._raise_identity_error(response)
        data = response.json()
        return {"uid": data["user_id"], "id_token": data["id_token"],
                "refresh_token": data["refresh_token"], "expires_in": int(data["expires_in"])}

    async def _post(self, endpoint: str, payload: dict[str, Any]) -> dict[str, Any]:
        settings = get_settings()
        project_id = settings.firebase_project_id or "krishinest-ai"
        if (
            (settings.local_firebase_fallback is True and local_firebase_fallback_allowed(settings))
            or (should_use_local_firebase(settings) and not settings.firebase_auth_emulator_host)
        ):
            return get_local_auth_store(settings).handle_post(endpoint, payload, project_id)
        api_key = settings.firebase_web_api_key
        if not api_key:
            if should_use_local_firebase(settings):
                return get_local_auth_store(settings).handle_post(endpoint, payload, project_id)
            raise AppError(
                503,
                "firebase_web_api_key_missing",
                "Firebase Authentication API key is not configured.",
            )
        host = settings.firebase_auth_emulator_host
        timeout = httpx.Timeout(10.0, connect=0.25) if host else 10.0
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                response = await client.post(
                    f"{'http://' + host + '/identitytoolkit.googleapis.com/v1' if host else IDENTITY_TOOLKIT_URL}/{endpoint}",
                    params={"key": api_key},
                    json=payload,
                )
        except httpx.RequestError as exc:
            if should_use_local_firebase(settings):
                logger.info("Firebase Auth emulator unreachable; using local development auth store")
                return get_local_auth_store(settings).handle_post(endpoint, payload, project_id)
            logger.warning("Firebase Authentication request failed")
            raise AppError(
                503,
                "authentication_unavailable",
                "Firebase Authentication is unavailable.",
            ) from exc

        if response.is_success:
            return response.json()
        self._raise_identity_error(response)

    @staticmethod
    def _raise_identity_error(response: httpx.Response) -> None:
        try:
            error = response.json().get("error", {}).get("message", "")
        except (ValueError, AttributeError):
            error = ""

        if error == "EMAIL_EXISTS":
            raise AppError(409, "email_already_registered", "An account already uses this email.")
        if error in {"INVALID_EMAIL", "WEAK_PASSWORD"}:
            raise AppError(422, "invalid_auth_input", "The email or password does not meet requirements.")
        if error in {
            "EMAIL_NOT_FOUND",
            "INVALID_PASSWORD",
            "INVALID_LOGIN_CREDENTIALS",
            "USER_DISABLED",
            "INVALID_REFRESH_TOKEN",
            "TOKEN_EXPIRED",
            "USER_NOT_FOUND",
        }:
            raise AppError(401, "invalid_credentials", "The email or password is incorrect.")
        if error == "TOO_MANY_ATTEMPTS_TRY_LATER":
            raise AppError(429, "too_many_attempts", "Too many attempts. Try again later.")
        if error == "OPERATION_NOT_ALLOWED":
            raise AppError(
                503,
                "email_password_auth_disabled",
                "Enable email and password sign-in in Firebase Authentication.",
            )
        logger.warning("Firebase Authentication returned an unhandled error response")
        raise AppError(
            502,
            "authentication_request_failed",
            "Firebase Authentication rejected the request.",
        )

    @staticmethod
    def _create_profile(data: dict[str, Any], display_name: str | None, role: str = "farmer", nursery_details=None) -> None:
        principal = Principal(
            uid=data["localId"],
            email=data.get("email"),
            role=role,
            claims={"email_verified": bool(data.get("emailVerified", False))},
        )
        try:
            UserService().create_profile(
                principal,
                UserProfileInput(display_name=display_name, nursery_details=nursery_details),
            )
        except AppError as exc:
            if exc.code == "account_disabled":
                raise
            raise AppError(
                503,
                "profile_setup_pending",
                "The account was created, but its profile could not be saved. Contact support before registering again." if role == "nursery" else "The account exists, but its profile could not be saved. Please sign in and try again.",
            ) from exc

    @staticmethod
    def _tokens(data: dict[str, Any]) -> dict[str, Any]:
        return {
            "uid": data["localId"],
            "email": data["email"],
            "id_token": data["idToken"],
            "refresh_token": data["refreshToken"],
            "expires_in": int(data["expiresIn"]),
        }
