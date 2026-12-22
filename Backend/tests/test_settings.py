import asyncio
import pytest

from app.core.errors import AppError
from app.core.security import Principal
from app.modules.auth.service import FirebaseAuthService
from app.modules.users.schemas import UserProfilePatch
from app.modules.users.service import UserService
from app.modules.users import service as users_service


def test_sensitive_changes_require_reauthentication_and_matching_account():
    service = FirebaseAuthService()
    calls = []
    async def post(endpoint, payload):
        calls.append((endpoint, payload))
        if endpoint == "accounts:signInWithPassword": return {"localId": "user1", "idToken": "fresh-token"}
        return {}
    service._post = post
    principal = Principal(uid="user1", email="old@example.com")
    asyncio.run(service.request_email_change(principal, "current", "new@example.com"))
    assert [c[0] for c in calls] == ["accounts:signInWithPassword", "accounts:sendOobCode"]
    assert calls[1][1] == {"requestType": "VERIFY_AND_CHANGE_EMAIL", "idToken": "fresh-token", "newEmail": "new@example.com"}
    calls.clear()
    asyncio.run(service.change_password(principal, "current", "new-password"))
    assert [c[0] for c in calls] == ["accounts:signInWithPassword", "accounts:update"]
    calls.clear()
    with pytest.raises(AppError): asyncio.run(service.change_password(Principal(uid="someone-else", email="old@example.com"), "current", "new-password"))
    assert len(calls) == 1


def test_profile_photo_must_be_owned_and_correct_bucket(monkeypatch):
    class Files:
        def get_file(self, _): return {"owner_uid": "other", "bucket": "profile-images", "status": "available", "content_type": "image/png"}
    monkeypatch.setattr(users_service, "FileRepository", Files)
    with pytest.raises(AppError): UserService._validate_profile_photo("user1", "file1")


def test_preferences_and_clearing_phone_are_explicit():
    patch = UserProfilePatch(phone_number=None, photo_file_id=None, notification_preferences={"orders": False})
    assert patch.model_dump(exclude_unset=True)["phone_number"] is None
    assert patch.notification_preferences.orders is False
    assert patch.notification_preferences.seeds is True
