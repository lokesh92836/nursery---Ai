import pytest

from app.core.config import get_settings
from app.core.errors import AppError
from app.modules.files.schemas import UploadIntentRequest
from app.modules.files.service import _storage_call, safe_file_name, validate_upload
from storage3.exceptions import StorageException


def make_upload(**overrides) -> UploadIntentRequest:
    values = {
        "bucket": "seedling-images",
        "file_name": "plant photo.jpg",
        "content_type": "image/jpeg",
        "size_bytes": 1024,
    }
    values.update(overrides)
    return UploadIntentRequest(**values)


def test_valid_upload_is_accepted() -> None:
    validate_upload(make_upload())


@pytest.mark.parametrize(
    ("overrides", "expected_status"),
    [
        ({"bucket": "arbitrary-bucket"}, 422),
        ({"content_type": "application/x-executable"}, 415),
        ({"bucket": "nursery-images", "content_type": "application/pdf"}, 415),
        ({"size_bytes": 20 * 1024 * 1024}, 413),
    ],
)
def test_upload_rejects_unsupported_inputs(
    overrides: dict,
    expected_status: int,
) -> None:
    with pytest.raises(AppError) as error:
        validate_upload(make_upload(**overrides))

    assert error.value.status_code == expected_status


def test_file_name_cannot_escape_its_user_object_directory() -> None:
    assert safe_file_name(r"..\..\private folder\plant photo.jpg") == "plant_photo.jpg"


def test_file_name_rejects_empty_or_dot_only_names() -> None:
    with pytest.raises(AppError):
        safe_file_name("...")


def test_storage_failure_returns_clear_error_without_provider_details() -> None:
    def fail():
        raise StorageException("sensitive provider detail")

    with pytest.raises(AppError) as error:
        _storage_call(fail)
    assert error.value.status_code == 503
    assert error.value.code == "storage_unavailable"
    assert "sensitive provider detail" not in error.value.message


@pytest.mark.parametrize("info", [
    {"size": 1024, "content_type": "image/jpeg", "metadata": {}},
    {"metadata": {"size": 1024, "mimetype": "image/jpeg"}},
])
def test_complete_upload_accepts_supabase_info_formats(monkeypatch, info) -> None:
    from app.modules.files import service as module

    session = {"bucket": "profile-images", "object_path": "u/photo.jpg", "content_type": "image/jpeg", "size_bytes": 1024, "owner_uid": "u", "status": "pending", "created_at": "2026-01-01"}
    saved = {}
    class Repository:
        def get_upload_session(self, session_id): return session
        def complete_upload(self, session_id, data): saved.update(data)
    class Bucket:
        def info(self, path): return info
    class Storage:
        def from_(self, name): return Bucket()
    monkeypatch.setattr(module, "FileRepository", Repository)
    monkeypatch.setattr(module, "get_supabase_client", lambda: type("Client", (), {"storage": Storage()})())
    result = module.FileService().complete_upload("session", "u")
    assert result.size_bytes == 1024
    assert saved["status"] == "available"


def test_complete_upload_rejects_mismatched_real_size(monkeypatch) -> None:
    from app.modules.files import service as module
    class Repository:
        def get_upload_session(self, session_id): return {"bucket": "profile-images", "object_path": "u/photo.jpg", "content_type": "image/jpeg", "size_bytes": 1024, "owner_uid": "u", "status": "pending"}
    class Bucket:
        def info(self, path): return {"size": 2048, "content_type": "image/jpeg"}
    class Storage:
        def from_(self, name): return Bucket()
    monkeypatch.setattr(module, "FileRepository", Repository)
    monkeypatch.setattr(module, "get_supabase_client", lambda: type("Client", (), {"storage": Storage()})())
    with pytest.raises(AppError) as error:
        module.FileService().complete_upload("session", "u")
    assert error.value.code == "uploaded_file_mismatch"
