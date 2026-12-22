import os
from pathlib import Path
from threading import Lock

import firebase_admin
from firebase_admin import firestore
from google.auth.credentials import AnonymousCredentials

from app.core.config import Settings, get_settings
from app.core.errors import AppError

_app: firebase_admin.App | None = None
_app_lock = Lock()


def get_firebase_app(settings: Settings | None = None) -> firebase_admin.App:
    global _app
    settings = settings or get_settings()
    if not settings.firebase_configured:
        raise AppError(503, "firebase_not_configured", "Firebase is not configured.")

    with _app_lock:
        if _app is not None:
            return _app

        if settings.firestore_emulator_host:
            os.environ.setdefault("FIRESTORE_EMULATOR_HOST", settings.firestore_emulator_host)
        if settings.firebase_auth_emulator_host:
            os.environ.setdefault(
                "FIREBASE_AUTH_EMULATOR_HOST",
                settings.firebase_auth_emulator_host,
            )

        options = {}
        if settings.firebase_project_id:
            options["projectId"] = settings.firebase_project_id

        if settings.google_application_credentials:
            credential_path = Path(settings.google_application_credentials).expanduser()
            if not credential_path.is_file():
                raise AppError(
                    503,
                    "firebase_credentials_unavailable",
                    "The configured Firebase service-account file could not be found.",
                )
            try:
                credential = firebase_admin.credentials.Certificate(str(credential_path))
            except (OSError, ValueError) as exc:
                raise AppError(
                    503,
                    "firebase_credentials_invalid",
                    "The configured Firebase service-account file could not be loaded.",
                ) from exc
            project_id = settings.firebase_project_id or credential.project_id
            if project_id:
                options["projectId"] = project_id
            if not project_id:
                raise AppError(
                    503,
                    "firebase_project_id_missing",
                    "Firebase project ID is missing from configuration and credentials.",
                )
            _app = firebase_admin.initialize_app(credential, options, name="krishinest")
        elif settings.firestore_emulator_host:
            if not settings.firebase_project_id:
                raise AppError(
                    503,
                    "firebase_project_id_missing",
                    "Set FIREBASE_PROJECT_ID when using the Firebase emulators.",
                )
            _app = firebase_admin.initialize_app(
                AnonymousCredentials(),
                options,
                name="krishinest",
            )
        else:
            _app = firebase_admin.initialize_app(options=options, name="krishinest")

    return _app


def get_firestore_client():
    settings = get_settings()
    from app.core.local_firebase import get_local_firestore_client, should_use_local_firebase

    if should_use_local_firebase(settings):
        return get_local_firestore_client(settings)
    if settings.firestore_emulator_host:
        os.environ.setdefault("FIRESTORE_EMULATOR_HOST", settings.firestore_emulator_host)
    return firestore.client(app=get_firebase_app(settings))


def ensure_database_writes_enabled() -> None:
    settings = get_settings()
    from app.core.local_firebase import should_use_local_firebase

    if settings.firestore_emulator_host or settings.allow_production_writes or should_use_local_firebase(settings):
        return
    raise AppError(
        503,
        "database_writes_disabled",
        "Cloud database writes are disabled. Configure the Firestore emulator or explicitly enable writes.",
    )
