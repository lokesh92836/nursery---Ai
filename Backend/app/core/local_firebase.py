"""Persistent local Firebase Auth and Firestore fallback for development.

When running in ``APP_ENV=development`` without a service-account JSON file
and without live Firebase emulators listening on the configured ports, this
module provides an atomic, file-backed Firestore client and an HS256-signed
local auth store under ``Backend/.local-data`` (or in-memory during pytest).
"""

from __future__ import annotations

import copy
from datetime import datetime, timezone
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
import secrets
import socket
from threading import RLock
import time
from typing import Any
from uuid import uuid4

from google.api_core.exceptions import AlreadyExists, NotFound
from google.cloud import firestore
import jwt

from app.core.config import Settings, get_settings
from app.core.errors import AppError

logger = logging.getLogger(__name__)

_LOCAL_TOKEN_KID = "krishinest-local-auth"
_REACHABILITY_TTL_SECONDS = 3.0
_reachability_cache: dict[str, tuple[float, bool]] = {}
_reachability_lock = RLock()

_firestore_clients: dict[str, "LocalFirestoreClient"] = {}
_auth_stores: dict[str, "LocalAuthStore"] = {}
_instance_lock = RLock()


def _parse_host_port(host_port: str | None) -> tuple[str, int] | None:
    if not host_port:
        return None
    raw = host_port.strip()
    if "://" in raw:
        raw = raw.split("://", 1)[1]
    raw = raw.split("/", 1)[0]
    if ":" not in raw:
        return None
    host, port_str = raw.rsplit(":", 1)
    host = host.strip("[] ")
    try:
        port = int(port_str)
    except ValueError:
        return None
    if not host or port <= 0 or port > 65535:
        return None
    return host, port


def is_endpoint_reachable(host_port: str | None) -> bool:
    """Return True if a local or configured TCP host:port is accepting connections."""
    parsed = _parse_host_port(host_port)
    if parsed is None:
        return False
    key = f"{parsed[0]}:{parsed[1]}"
    now_mono = time.monotonic()
    with _reachability_lock:
        cached = _reachability_cache.get(key)
        if cached is not None and (now_mono - cached[0]) < _REACHABILITY_TTL_SECONDS:
            return cached[1]
    reachable = False
    try:
        with socket.create_connection(parsed, timeout=0.08):
            reachable = True
    except OSError:
        reachable = False
    with _reachability_lock:
        _reachability_cache[key] = (now_mono, reachable)
    return reachable


def local_firebase_fallback_allowed(settings: Settings | None = None) -> bool:
    """Return True when local development fallback is permitted by configuration."""
    settings = settings or get_settings()
    if settings.app_env != "development":
        return False
    if settings.local_firebase_fallback is False:
        return False
    if settings.google_application_credentials:
        return False
    if not settings.firebase_project_id:
        return False
    return True


def should_use_local_firebase(settings: Settings | None = None) -> bool:
    """Return True when development requests should use the local Firebase fallback."""
    settings = settings or get_settings()
    if not local_firebase_fallback_allowed(settings):
        return False
    if settings.local_firebase_fallback is True:
        return True
    if settings.firestore_emulator_host and is_endpoint_reachable(settings.firestore_emulator_host):
        return False
    if settings.firebase_auth_emulator_host and is_endpoint_reachable(settings.firebase_auth_emulator_host):
        return False
    return True


def _resolve_storage_dir(settings: Settings) -> Path | None:
    if os.environ.get("PYTEST_CURRENT_TEST") and settings.local_data_dir == ".local-data":
        return None
    base = Path(settings.local_data_dir)
    if not base.is_absolute():
        base = Path(__file__).resolve().parents[2] / base
    return base


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(f"{path.suffix}.{uuid4().hex[:8]}.tmp")
    tmp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp_path, path)


def _get_nested(data: dict[str, Any], field_path: str) -> Any:
    current: Any = data
    for part in field_path.split("."):
        if not isinstance(current, dict) or part not in current:
            return None
        current = current[part]
    return current


def _set_nested(data: dict[str, Any], field_path: str, value: Any) -> None:
    parts = field_path.split(".")
    current = data
    for part in parts[:-1]:
        nxt = current.get(part)
        if not isinstance(nxt, dict):
            nxt = {}
            current[part] = nxt
        current = nxt
    if value is firestore.DELETE_FIELD:
        current.pop(parts[-1], None)
    else:
        current[parts[-1]] = copy.deepcopy(value)


def _deep_merge(target: dict[str, Any], updates: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(target)
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _deep_merge(result[key], value)
        else:
            result[key] = copy.deepcopy(value)
    return result


def _matches_condition(doc: dict[str, Any], field_path: str, op: str, value: Any) -> bool:
    actual = _get_nested(doc, field_path)
    if op == "==":
        return actual == value
    if op == "!=":
        return actual != value
    if op == "in":
        return actual in (value or ())
    if op == "not-in":
        return actual not in (value or ())
    if op == "array_contains":
        return isinstance(actual, list) and value in actual
    if op == "array_contains_any":
        return isinstance(actual, list) and any(item in actual for item in (value or ()))
    if actual is None or value is None:
        return False
    try:
        if op == "<":
            return actual < value
        if op == "<=":
            return actual <= value
        if op == ">":
            return actual > value
        if op == ">=":
            return actual >= value
    except TypeError:
        return False
    raise ValueError(f"Unsupported Firestore filter operator: {op}")


class LocalDocumentSnapshot:
    def __init__(self, data: dict[str, Any] | None, doc_id: str, reference: "LocalDocumentReference") -> None:
        self._data = copy.deepcopy(data) if data is not None else None
        self.exists = data is not None
        self.id = doc_id
        self.reference = reference

    def to_dict(self) -> dict[str, Any] | None:
        return copy.deepcopy(self._data) if self._data is not None else None

    def get(self, field_path: str) -> Any:
        if self._data is None:
            return None
        return copy.deepcopy(_get_nested(self._data, field_path))


class LocalQuery:
    def __init__(
        self,
        db: "LocalFirestoreClient",
        collection_path: str,
        filters: list[tuple[str, str, Any]] | None = None,
        orders: list[tuple[str, bool]] | None = None,
        limit_count: int | None = None,
    ) -> None:
        self._db = db
        self._collection_path = collection_path
        self._filters = list(filters or [])
        self._orders = list(orders or [])
        self._limit_count = limit_count

    def where(
        self,
        field_path: str | None = None,
        op_string: str | None = None,
        value: Any = None,
        *,
        filter: Any = None,
    ) -> "LocalQuery":
        if filter is not None:
            field_path = getattr(filter, "field_path", field_path)
            op_string = getattr(filter, "op_string", op_string)
            value = getattr(filter, "value", value)
        if not field_path or not op_string:
            raise ValueError("where() requires field_path and op_string.")
        return LocalQuery(
            self._db,
            self._collection_path,
            [*self._filters, (field_path, op_string, value)],
            self._orders,
            self._limit_count,
        )

    def order_by(self, field_path: str, direction: Any = firestore.Query.ASCENDING) -> "LocalQuery":
        desc = str(direction).upper().endswith("DESCENDING")
        return LocalQuery(
            self._db,
            self._collection_path,
            self._filters,
            [*self._orders, (field_path, desc)],
            self._limit_count,
        )

    def limit(self, count: int) -> "LocalQuery":
        return LocalQuery(
            self._db,
            self._collection_path,
            self._filters,
            self._orders,
            count,
        )

    def stream(self, transaction: Any = None) -> list[LocalDocumentSnapshot]:
        snaps = self._db._query_snapshots(
            self._collection_path,
            self._filters,
            self._orders,
            self._limit_count,
        )
        return snaps

    def get(self, transaction: Any = None) -> list[LocalDocumentSnapshot]:
        return self.stream(transaction=transaction)


class LocalCollectionReference:
    def __init__(self, db: "LocalFirestoreClient", path: str) -> None:
        self._db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    def document(self, doc_id: str | None = None) -> "LocalDocumentReference":
        resolved = doc_id if doc_id is not None else uuid4().hex[:20]
        if "/" in resolved:
            raise ValueError(f"Invalid document ID: {resolved}")
        return LocalDocumentReference(self._db, f"{self.path}/{resolved}")

    def stream(self, transaction: Any = None) -> list[LocalDocumentSnapshot]:
        return self._db._query_snapshots(self.path, [], [], None)

    def get(self, transaction: Any = None) -> list[LocalDocumentSnapshot]:
        return self.stream(transaction=transaction)

    def where(
        self,
        field_path: str | None = None,
        op_string: str | None = None,
        value: Any = None,
        *,
        filter: Any = None,
    ) -> LocalQuery:
        return LocalQuery(self._db, self.path).where(
            field_path, op_string, value, filter=filter
        )

    def order_by(self, field_path: str, direction: Any = firestore.Query.ASCENDING) -> LocalQuery:
        return LocalQuery(self._db, self.path).order_by(field_path, direction=direction)

    def limit(self, count: int) -> LocalQuery:
        return LocalQuery(self._db, self.path).limit(count)


class LocalDocumentReference:
    def __init__(self, db: "LocalFirestoreClient", path: str) -> None:
        self._db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    def collection(self, name: str) -> LocalCollectionReference:
        return LocalCollectionReference(self._db, f"{self.path}/{name}")

    def get(self, transaction: Any = None) -> LocalDocumentSnapshot:
        return self._db._get_snapshot(self)

    def set(self, data: dict[str, Any], merge: bool = False) -> None:
        self._db._apply_ops([("set", self, data, merge)])

    def create(self, data: dict[str, Any]) -> None:
        self._db._apply_ops([("create", self, data, False)])

    def update(self, data: dict[str, Any]) -> None:
        self._db._apply_ops([("update", self, data, False)])

    def delete(self) -> None:
        self._db._apply_ops([("delete", self, None, False)])


class LocalWriteBatch:
    def __init__(self, db: "LocalFirestoreClient") -> None:
        self._db = db
        self._ops: list[tuple[str, LocalDocumentReference, dict[str, Any] | None, bool]] = []

    def set(self, ref: LocalDocumentReference, data: dict[str, Any], merge: bool = False) -> None:
        self._ops.append(("set", ref, copy.deepcopy(data), merge))

    def create(self, ref: LocalDocumentReference, data: dict[str, Any]) -> None:
        self._ops.append(("create", ref, copy.deepcopy(data), False))

    def update(self, ref: LocalDocumentReference, data: dict[str, Any]) -> None:
        self._ops.append(("update", ref, copy.deepcopy(data), False))

    def delete(self, ref: LocalDocumentReference) -> None:
        self._ops.append(("delete", ref, None, False))

    def commit(self) -> None:
        self._db._apply_ops(self._ops)
        self._ops.clear()


class LocalTransaction:
    def __init__(self, db: "LocalFirestoreClient") -> None:
        self._db = db
        self._max_attempts = 1
        self._read_only = False
        self._id = uuid4().bytes
        self._wrote = False
        self._staged: list[tuple[str, LocalDocumentReference, dict[str, Any] | None, bool]] = []
        self._lock_held = False

    def _clean_up(self) -> None:
        self._wrote = False
        self._staged.clear()
        if self._lock_held:
            self._lock_held = False
            self._db._lock.release()

    def _begin(self, retry_id: Any = None) -> None:
        if not self._lock_held:
            self._db._lock.acquire()
            self._lock_held = True
        self._wrote = False
        self._staged.clear()

    def _commit(self) -> None:
        try:
            self._db._apply_ops(self._staged)
        finally:
            self._clean_up()

    def _rollback(self) -> None:
        self._clean_up()

    def get(self, ref_or_query: Any) -> Any:
        if self._wrote:
            raise ValueError("Firestore transaction violation: read attempted after write.")
        if isinstance(ref_or_query, (LocalCollectionReference, LocalQuery)):
            return ref_or_query.stream(transaction=self)
        return ref_or_query.get(transaction=self)

    def set(self, ref: LocalDocumentReference, data: dict[str, Any], merge: bool = False) -> None:
        self._wrote = True
        self._staged.append(("set", ref, copy.deepcopy(data), merge))

    def create(self, ref: LocalDocumentReference, data: dict[str, Any]) -> None:
        self._wrote = True
        self._staged.append(("create", ref, copy.deepcopy(data), False))

    def update(self, ref: LocalDocumentReference, data: dict[str, Any]) -> None:
        self._wrote = True
        self._staged.append(("update", ref, copy.deepcopy(data), False))

    def delete(self, ref: LocalDocumentReference) -> None:
        self._wrote = True
        self._staged.append(("delete", ref, None, False))


class LocalFirestoreClient:
    """Thread-safe, transactional, JSON-persisted Firestore-compatible client."""

    def __init__(self, db_path: Path | None) -> None:
        self._db_path = db_path
        self._lock = RLock()
        self._records: dict[str, dict[str, Any]] = {}
        self._last_mtime_ns: int | None = None
        self._load_if_needed()

    def _load_if_needed(self) -> None:
        if self._db_path is None:
            return
        if not self._db_path.is_file():
            self._records = {}
            self._last_mtime_ns = None
            return
        stat = self._db_path.stat()
        if self._last_mtime_ns == stat.st_mtime_ns:
            return
        raw = json.loads(self._db_path.read_text(encoding="utf-8"))
        self._records = raw if isinstance(raw, dict) else {}
        self._last_mtime_ns = stat.st_mtime_ns

    def _save(self) -> None:
        if self._db_path is None:
            return
        _atomic_write_json(self._db_path, self._records)
        if self._db_path.is_file():
            self._last_mtime_ns = self._db_path.stat().st_mtime_ns

    def collection(self, name: str) -> LocalCollectionReference:
        return LocalCollectionReference(self, name)

    def batch(self) -> LocalWriteBatch:
        return LocalWriteBatch(self)

    def transaction(self) -> LocalTransaction:
        return LocalTransaction(self)

    def _get_snapshot(self, ref: LocalDocumentReference) -> LocalDocumentSnapshot:
        with self._lock:
            self._load_if_needed()
            data = self._records.get(ref.path)
            return LocalDocumentSnapshot(data, ref.id, ref)

    def _query_snapshots(
        self,
        collection_path: str,
        filters: list[tuple[str, str, Any]],
        orders: list[tuple[str, bool]],
        limit_count: int | None,
    ) -> list[LocalDocumentSnapshot]:
        prefix = f"{collection_path}/"
        with self._lock:
            self._load_if_needed()
            matches: list[tuple[str, dict[str, Any]]] = []
            for key, value in self._records.items():
                if not key.startswith(prefix):
                    continue
                tail = key[len(prefix) :]
                if "/" in tail:
                    continue
                if all(_matches_condition(value, field, op, expected) for field, op, expected in filters):
                    matches.append((key, copy.deepcopy(value)))

        for field_path, descending in reversed(orders):
            matches.sort(
                key=lambda item: (
                    _get_nested(item[1], field_path) is None,
                    str(_get_nested(item[1], field_path) or ""),
                ),
                reverse=descending,
            )

        if limit_count is not None:
            matches = matches[: max(0, limit_count)]

        return [
            LocalDocumentSnapshot(
                data,
                path.rsplit("/", 1)[-1],
                LocalDocumentReference(self, path),
            )
            for path, data in matches
        ]

    def _apply_ops(
        self,
        ops: list[tuple[str, LocalDocumentReference, dict[str, Any] | None, bool]],
    ) -> None:
        if not ops:
            return
        with self._lock:
            self._load_if_needed()
            working = copy.deepcopy(self._records)
            for op, ref, data, merge in ops:
                if op == "create":
                    if ref.path in working:
                        raise AlreadyExists(ref.path)
                    working[ref.path] = copy.deepcopy(data or {})
                elif op == "set":
                    if merge and ref.path in working:
                        working[ref.path] = _deep_merge(working[ref.path], data or {})
                    else:
                        working[ref.path] = copy.deepcopy(data or {})
                elif op == "update":
                    if ref.path not in working:
                        raise NotFound(ref.path)
                    current = copy.deepcopy(working[ref.path])
                    for field_path, value in (data or {}).items():
                        _set_nested(current, field_path, value)
                    working[ref.path] = current
                elif op == "delete":
                    working.pop(ref.path, None)
            self._records = working
            self._save()


def _hash_password(password: str, salt_hex: str | None = None) -> str:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    return f"scrypt${salt.hex()}${digest.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_hex, expected_hex = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        candidate = _hash_password(password, salt_hex)
        return hmac.compare_digest(candidate, stored_hash)
    except (ValueError, TypeError):
        return False


def is_local_token(token: str | None) -> bool:
    if not token or token.count(".") != 2:
        return False
    try:
        header = jwt.get_unverified_header(token)
        return header.get("kid") == _LOCAL_TOKEN_KID and header.get("alg") == "HS256"
    except jwt.PyJWTError:
        return False


def is_local_refresh_token(refresh_token: str | None) -> bool:
    return bool(refresh_token and refresh_token.startswith("local-refresh-"))


class LocalAuthStore:
    """Thread-safe, JSON-persisted Firebase Auth emulator fallback."""

    def __init__(self, storage_dir: Path | None) -> None:
        self._users_path = storage_dir / "auth_users.json" if storage_dir else None
        self._secret_path = storage_dir / "auth_secret.key" if storage_dir else None
        self._lock = RLock()
        self._users: dict[str, dict[str, Any]] = {}
        self._secret: str | None = None
        self._last_mtime_ns: int | None = None
        self._load_if_needed()

    def _ensure_secret(self) -> str:
        if self._secret_path:
            if self._secret_path.is_file():
                stored = self._secret_path.read_text(encoding="utf-8").strip()
                if len(stored) >= 32:
                    self._secret = stored
                    return self._secret
            secret = self._secret or secrets.token_hex(32)
            self._secret_path.parent.mkdir(parents=True, exist_ok=True)
            self._secret_path.write_text(secret, encoding="utf-8")
            self._secret = secret
            return self._secret
        if self._secret is None:
            self._secret = secrets.token_hex(32)
        return self._secret

    def _load_if_needed(self) -> None:
        if self._users_path is None:
            return
        if not self._users_path.is_file():
            self._users = {}
            self._last_mtime_ns = None
            return
        stat = self._users_path.stat()
        if self._last_mtime_ns == stat.st_mtime_ns:
            return
        raw = json.loads(self._users_path.read_text(encoding="utf-8"))
        self._users = raw if isinstance(raw, dict) else {}
        self._last_mtime_ns = stat.st_mtime_ns

    def _save(self) -> None:
        if self._users_path is None:
            return
        _atomic_write_json(self._users_path, self._users)
        if self._users_path.is_file():
            self._last_mtime_ns = self._users_path.stat().st_mtime_ns

    def _mint_id_token(self, user: dict[str, Any], project_id: str) -> str:
        now_ts = int(time.time())
        claims = dict(user.get("custom_claims") or {})
        role = claims.get("role") or "farmer"
        payload: dict[str, Any] = {
            **claims,
            "iss": f"https://securetoken.google.com/{project_id}",
            "aud": project_id,
            "auth_time": now_ts,
            "user_id": user["uid"],
            "uid": user["uid"],
            "sub": user["uid"],
            "iat": now_ts,
            "exp": now_ts + 3600,
            "email": user["email"],
            "email_verified": bool(user.get("email_verified", False)),
            "role": role,
            "gen": int(user.get("token_generation", 1)),
            "firebase": {
                "identities": {"email": [user["email"]]},
                "sign_in_provider": "password",
            },
        }
        return jwt.encode(
            payload,
            self._ensure_secret(),
            algorithm="HS256",
            headers={"kid": _LOCAL_TOKEN_KID},
        )

    def _find_by_email(self, email: str) -> dict[str, Any] | None:
        target = email.strip().lower()
        for user in self._users.values():
            if user.get("email_normalized") == target:
                return user
        return None

    def _find_by_refresh_token(self, refresh_token: str) -> dict[str, Any] | None:
        for user in self._users.values():
            if hmac.compare_digest(user.get("refresh_token") or "", refresh_token):
                return user
        return None

    def sign_up(
        self,
        *,
        email: str,
        password: str,
        display_name: str | None,
        project_id: str,
    ) -> dict[str, Any]:
        cleaned_email = email.strip()
        if not cleaned_email or "@" not in cleaned_email or len(password) < 6:
            raise AppError(422, "invalid_auth_input", "The email or password does not meet requirements.")
        with self._lock:
            self._load_if_needed()
            if self._find_by_email(cleaned_email) is not None:
                raise AppError(409, "email_already_registered", "An account already uses this email.")
            uid = f"local-{uuid4().hex[:20]}"
            refresh_token = f"local-refresh-{secrets.token_urlsafe(32)}"
            now_iso = datetime.now(timezone.utc).isoformat()
            user = {
                "uid": uid,
                "email": cleaned_email,
                "email_normalized": cleaned_email.lower(),
                "display_name": display_name,
                "password_hash": _hash_password(password),
                "custom_claims": {"role": "farmer"},
                "email_verified": False,
                "disabled": False,
                "refresh_token": refresh_token,
                "token_generation": 1,
                "created_at": now_iso,
                "updated_at": now_iso,
            }
            self._users[uid] = user
            self._save()
            id_token = self._mint_id_token(user, project_id)
        return {
            "localId": uid,
            "email": cleaned_email,
            "displayName": display_name or "",
            "idToken": id_token,
            "refreshToken": refresh_token,
            "expiresIn": "3600",
            "emailVerified": False,
        }

    def sign_in(self, *, email: str, password: str, project_id: str) -> dict[str, Any]:
        cleaned_email = email.strip()
        with self._lock:
            self._load_if_needed()
            user = self._find_by_email(cleaned_email)
            if user is None or user.get("disabled") or not _verify_password(password, user.get("password_hash", "")):
                raise AppError(401, "invalid_credentials", "The email or password is incorrect.")
            id_token = self._mint_id_token(user, project_id)
            return {
                "localId": user["uid"],
                "email": user["email"],
                "displayName": user.get("display_name") or "",
                "idToken": id_token,
                "refreshToken": user["refresh_token"],
                "expiresIn": "3600",
                "emailVerified": bool(user.get("email_verified", False)),
                "registered": True,
            }

    def refresh(self, *, refresh_token: str, project_id: str) -> dict[str, Any]:
        with self._lock:
            self._load_if_needed()
            user = self._find_by_refresh_token(refresh_token)
            if user is None or user.get("disabled"):
                raise AppError(401, "invalid_credentials", "The email or password is incorrect.")
            id_token = self._mint_id_token(user, project_id)
            return {
                "uid": user["uid"],
                "id_token": id_token,
                "refresh_token": user["refresh_token"],
                "expires_in": 3600,
            }

    def set_custom_user_claims(self, uid: str, claims: dict[str, Any]) -> None:
        with self._lock:
            self._load_if_needed()
            user = self._users.get(uid)
            if user is None:
                raise AppError(404, "user_not_found", "User account not found.")
            merged = dict(user.get("custom_claims") or {})
            merged.update(claims)
            user["custom_claims"] = merged
            user["updated_at"] = datetime.now(timezone.utc).isoformat()
            self._save()

    def verify_id_token(self, token: str, *, project_id: str, check_revoked: bool = True) -> dict[str, Any]:
        try:
            claims = jwt.decode(
                token,
                self._ensure_secret(),
                algorithms=["HS256"],
                audience=project_id,
                issuer=f"https://securetoken.google.com/{project_id}",
            )
        except jwt.PyJWTError as exc:
            raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.") from exc

        uid = claims.get("uid") or claims.get("sub")
        if not uid:
            raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.")
        with self._lock:
            self._load_if_needed()
            user = self._users.get(uid)
            if user is None or user.get("disabled"):
                raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.")
            if check_revoked and int(claims.get("gen", 0)) != int(user.get("token_generation", 1)):
                raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.")
        return claims

    def handle_post(self, endpoint: str, payload: dict[str, Any], project_id: str) -> dict[str, Any]:
        if endpoint == "accounts:signUp":
            return self.sign_up(
                email=payload.get("email", ""),
                password=payload.get("password", ""),
                display_name=payload.get("displayName"),
                project_id=project_id,
            )
        if endpoint == "accounts:signInWithPassword":
            return self.sign_in(
                email=payload.get("email", ""),
                password=payload.get("password", ""),
                project_id=project_id,
            )
        if endpoint == "accounts:sendOobCode":
            req_type = payload.get("requestType")
            if req_type == "PASSWORD_RESET":
                email = str(payload.get("email") or "").strip()
                with self._lock:
                    self._load_if_needed()
                    if self._find_by_email(email) is None:
                        raise AppError(401, "invalid_credentials", "The email or password is incorrect.")
                return {"email": email}
            if req_type == "VERIFY_AND_CHANGE_EMAIL":
                claims = self.verify_id_token(payload.get("idToken", ""), project_id=project_id)
                new_email = str(payload.get("newEmail") or "").strip()
                with self._lock:
                    self._load_if_needed()
                    existing = self._find_by_email(new_email)
                    if existing is not None and existing["uid"] != claims["uid"]:
                        raise AppError(409, "email_already_registered", "An account already uses this email.")
                return {"email": new_email}
            return {}
        if endpoint == "accounts:update":
            claims = self.verify_id_token(payload.get("idToken", ""), project_id=project_id)
            new_password = str(payload.get("password") or "")
            if len(new_password) < 6:
                raise AppError(422, "invalid_auth_input", "The email or password does not meet requirements.")
            with self._lock:
                self._load_if_needed()
                user = self._users.get(claims["uid"])
                if user is None:
                    raise AppError(401, "invalid_token", "The Firebase ID token is invalid or expired.")
                user["password_hash"] = _hash_password(new_password)
                user["token_generation"] = int(user.get("token_generation", 1)) + 1
                user["refresh_token"] = f"local-refresh-{secrets.token_urlsafe(32)}"
                user["updated_at"] = datetime.now(timezone.utc).isoformat()
                self._save()
                id_token = self._mint_id_token(user, project_id)
                return {
                    "localId": user["uid"],
                    "email": user["email"],
                    "idToken": id_token,
                    "refreshToken": user["refresh_token"],
                    "expiresIn": "3600",
                }
        raise AppError(502, "authentication_request_failed", "Firebase Authentication rejected the request.")


def get_local_firestore_client(settings: Settings | None = None) -> LocalFirestoreClient:
    settings = settings or get_settings()
    storage_dir = _resolve_storage_dir(settings)
    key = str(storage_dir) if storage_dir else "__memory__"
    with _instance_lock:
        client = _firestore_clients.get(key)
        if client is None:
            client = LocalFirestoreClient(storage_dir / "firestore.json" if storage_dir else None)
            _firestore_clients[key] = client
        return client


def get_local_auth_store(settings: Settings | None = None) -> LocalAuthStore:
    settings = settings or get_settings()
    storage_dir = _resolve_storage_dir(settings)
    key = str(storage_dir) if storage_dir else "__memory__"
    with _instance_lock:
        store = _auth_stores.get(key)
        if store is None:
            store = LocalAuthStore(storage_dir)
            _auth_stores[key] = store
        return store
