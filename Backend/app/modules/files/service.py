import re
import httpx
from storage3.exceptions import StorageException
from datetime import datetime, timezone
from uuid import uuid4

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled
from app.core.storage import get_supabase_client
from app.modules.files.repository import FileRepository
from app.modules.files.schemas import FileMetadata, UploadIntentRequest, UploadIntentResponse

ALLOWED_BUCKETS = {
    "profile-images",
    "nursery-images",
    "seed-images",
    "seedling-images",
    "disease-scans",
    "quality-assessments",
    "soil-reports",
    "fertilizer-images",
    "animal-detections",
    "crop-protection-videos",
    "marketplace-images",
    "digital-twin-models",
    "plant-passports",
    "agriculture-documents",
    "generated-reports",
}
ALLOWED_CONTENT_TYPES = {
    "application/json",
    "application/pdf",
    "application/zip",
    "image/jpeg",
    "image/png",
    "image/webp",
    "model/gltf-binary",
    "model/gltf+json",
    "text/csv",
    "text/plain",
    "video/mp4",
}


def _storage_call(operation):
    try:
        return operation()
    except (StorageException, httpx.HTTPError) as exc:
        raise AppError(503, "storage_unavailable", "Photo storage is unavailable. Please try again later.") from exc


def validate_upload(request: UploadIntentRequest) -> None:
    if request.bucket not in ALLOWED_BUCKETS:
        raise AppError(422, "unsupported_bucket", "The requested storage bucket is not allowed.")
    if request.content_type.lower() not in ALLOWED_CONTENT_TYPES:
        raise AppError(415, "unsupported_file_type", "This file type is not allowed.")
    if request.bucket in {"nursery-images", "profile-images"} and request.content_type.lower() not in {"image/jpeg", "image/png", "image/webp"}:
        raise AppError(415, "unsupported_file_type", "Profile and nursery photos must be JPEG, PNG, or WebP images.")
    if request.size_bytes > get_settings().max_upload_size_bytes:
        raise AppError(413, "file_too_large", "The file exceeds the configured size limit.")


def safe_file_name(file_name: str) -> str:
    base_name = file_name.replace("\\", "/").rsplit("/", 1)[-1]
    normalized = re.sub(r"[^A-Za-z0-9._-]", "_", base_name).strip("._")
    if not normalized:
        raise AppError(422, "invalid_file_name", "The file name is invalid.")
    return normalized[:120]


class FileService:
    def create_upload_intent(
        self,
        request: UploadIntentRequest,
        owner_uid: str,
    ) -> UploadIntentResponse:
        validate_upload(request)
        ensure_database_writes_enabled()
        repository = FileRepository()
        storage = get_supabase_client().storage
        session_id = str(uuid4())
        object_path = f"{owner_uid}/{session_id}/{safe_file_name(request.file_name)}"
        result = _storage_call(lambda: storage.from_(request.bucket).create_signed_upload_url(object_path))
        repository.create_upload_session(
            session_id,
            {
                "bucket": request.bucket,
                "object_path": object_path,
                "content_type": request.content_type.lower(),
                "size_bytes": request.size_bytes,
                "owner_uid": owner_uid,
                "status": "pending",
                "created_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        return UploadIntentResponse(
            upload_session_id=session_id,
            bucket=request.bucket,
            object_path=object_path,
            signed_url=result["signed_url"],
            token=result["token"],
        )

    def complete_upload(self, session_id: str, owner_uid: str) -> FileMetadata:
        repository = FileRepository()
        session = repository.get_upload_session(session_id)
        if session is None or session.get("owner_uid") != owner_uid:
            raise AppError(404, "upload_session_not_found", "The upload session was not found.")
        if session.get("status") == "completed":
            file_data = repository.get_file(session_id)
            if file_data is not None:
                return FileMetadata(**file_data)

        bucket = session["bucket"]
        object_path = session["object_path"]
        object_info = _storage_call(lambda: get_supabase_client().storage.from_(bucket).info(object_path))
        metadata = object_info.get("metadata") or {}
        if not isinstance(metadata, dict):
            metadata = {}
        actual_size = object_info.get("size")
        if actual_size is None:
            actual_size = metadata.get("size")
        try:
            actual_size = int(actual_size)
        except (TypeError, ValueError, OverflowError):
            raise AppError(503, "storage_metadata_unavailable", "Could not verify the uploaded file size. Please try again.")
        if actual_size != int(session["size_bytes"]):
            raise AppError(422, "uploaded_file_mismatch", "The uploaded file size did not match.")
        actual_content_type = object_info.get("content_type") or object_info.get("contentType") or metadata.get("mimetype") or metadata.get("contentType")
        if (
            actual_content_type
            and actual_content_type.lower() != session["content_type"]
        ):
            raise AppError(
                422,
                "uploaded_file_mismatch",
                "The uploaded file type did not match.",
            )

        file_data = {
            "file_id": session_id,
            "bucket": bucket,
            "object_path": object_path,
            "content_type": session["content_type"],
            "size_bytes": int(actual_size),
            "owner_uid": owner_uid,
            "status": "available",
            "created_at": session["created_at"],
        }
        repository.complete_upload(session_id, file_data)
        return FileMetadata(**file_data)

    def create_download_url(self, file_id: str, owner_uid: str) -> str:
        repository = FileRepository()
        file_data = self._owned_file(repository, file_id, owner_uid)
        result = _storage_call(lambda: get_supabase_client().storage.from_(file_data["bucket"]).create_signed_url(
            file_data["object_path"], 300,
        ))
        return result["signedURL"]

    def create_shared_download_url(self, file_id: str, owner_uid: str) -> str:
        file_data = FileRepository().get_file(file_id)
        if (
            file_data is None
            or file_data.get("owner_uid") != owner_uid
            or file_data.get("status") != "available"
            or file_data.get("bucket") not in {"nursery-images", "seedling-images"}
        ):
            raise AppError(404, "file_not_found", "The photo was not found.")
        result = _storage_call(lambda: get_supabase_client().storage.from_(file_data["bucket"]).create_signed_url(
            file_data["object_path"], 300,
        ))
        return result["signedURL"]

    def delete_file(self, file_id: str, owner_uid: str) -> None:
        ensure_database_writes_enabled()
        repository = FileRepository()
        file_data = self._owned_file(repository, file_id, owner_uid)
        _storage_call(lambda: get_supabase_client().storage.from_(file_data["bucket"]).remove(
            [file_data["object_path"]]
        ))
        repository.delete_file(file_id)

    def _owned_file(
        self,
        repository: FileRepository,
        file_id: str,
        owner_uid: str,
    ) -> dict:
        file_data = repository.get_file(file_id)
        if file_data is None or file_data.get("owner_uid") != owner_uid:
            raise AppError(404, "file_not_found", "The file was not found.")
        return file_data
