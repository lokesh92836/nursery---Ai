import re
from typing import Any
from google.api_core.exceptions import GoogleAPICallError

from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.errors import AppError

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,120}$")


def _database_call(operation):
    try:
        return operation()
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "File records are unavailable. Please try again later.") from exc


class FileRepository:
    def __init__(self) -> None:
        self.db = get_firestore_client()

    def create_upload_session(self, session_id: str, data: dict[str, Any]) -> None:
        ensure_database_writes_enabled()
        _database_call(lambda: self.db.collection("upload_sessions").document(session_id).set(data))

    def get_upload_session(self, session_id: str) -> dict[str, Any] | None:
        if not session_id or not _SAFE_ID_RE.fullmatch(session_id):
            return None
        snapshot = _database_call(lambda: self.db.collection("upload_sessions").document(session_id).get())
        return snapshot.to_dict() if snapshot.exists else None

    def complete_upload(self, session_id: str, data: dict[str, Any]) -> None:
        ensure_database_writes_enabled()
        batch = self.db.batch()
        batch.set(self.db.collection("files").document(session_id), data)
        batch.update(
            self.db.collection("upload_sessions").document(session_id),
            {"status": "completed"},
        )
        _database_call(batch.commit)

    def get_file(self, file_id: str) -> dict[str, Any] | None:
        if not file_id or not _SAFE_ID_RE.fullmatch(file_id):
            return None
        snapshot = _database_call(lambda: self.db.collection("files").document(file_id).get())
        return snapshot.to_dict() if snapshot.exists else None

    def delete_file(self, file_id: str) -> None:
        ensure_database_writes_enabled()
        if not file_id or not _SAFE_ID_RE.fullmatch(file_id):
            return
        _database_call(lambda: self.db.collection("files").document(file_id).delete())
