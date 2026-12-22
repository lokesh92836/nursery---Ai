from fastapi.testclient import TestClient
import pytest
from pydantic import ValidationError

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.users.router import get_user_service
from app.modules.users.schemas import UserProfileInput, UserProfilePatch
from app.modules.users.service import UserService


class MemoryUserRepository:
    def __init__(self) -> None:
        self.profile = None

    def get_profile(self, uid: str):
        return self.profile

    def create_profile(self, uid: str, profile: dict):
        if self.profile is not None:
            return self.profile, False
        self.profile = profile
        return profile, True

    def update_profile(self, uid: str, fields: dict):
        self.profile.update(fields)
        self.profile["updated_at"] = "2026-12-09T00:00:00+00:00"
        return self.profile


def test_profile_uses_verified_identity_and_server_owned_fields() -> None:
    repository = MemoryUserRepository()
    service = UserService(repository)
    principal = Principal(
        uid="firebase-user-1",
        email="farmer@example.test",
        claims={"email_verified": True},
    )

    profile, created = service.create_profile(
        principal,
        UserProfileInput(display_name="Farmer One"),
    )

    assert created is True
    assert profile["uid"] == "firebase-user-1"
    assert profile["email"] == "farmer@example.test"
    assert profile["email_verified"] is True
    assert profile["role"] == "farmer"
    assert profile["status"] == "active"
    assert "password" not in profile


def test_profile_input_cannot_assign_role_or_identity() -> None:
    with pytest.raises(ValidationError):
        UserProfileInput.model_validate(
            {
                "uid": "another-user",
                "role": "super_admin",
                "display_name": "Farmer",
            }
        )

    with pytest.raises(ValidationError):
        UserProfilePatch.model_validate({"role": "super_admin"})


def test_profile_patch_requires_a_field() -> None:
    with pytest.raises(ValidationError):
        UserProfilePatch.model_validate({})


def test_profile_api_bootstraps_and_updates_authenticated_user() -> None:
    application = create_app()
    repository = MemoryUserRepository()
    principal = Principal(uid="firebase-user-2", email="owner@example.test")
    application.dependency_overrides[get_current_user] = lambda: principal
    application.dependency_overrides[get_user_service] = lambda: UserService(repository)
    client = TestClient(application)

    created = client.post(
        "/api/v1/users/me",
        json={"display_name": "Nursery Owner"},
    )
    updated = client.patch(
        "/api/v1/users/me",
        json={"preferred_language": "te"},
    )

    assert created.status_code == 201
    assert created.json()["uid"] == principal.uid
    assert updated.status_code == 200
    assert updated.json()["preferred_language"] == "te"
    assert updated.json()["role"] == "farmer"


def test_nursery_details_saved_only_for_nursery() -> None:
    application = create_app()
    repository = MemoryUserRepository()
    owner = Principal(uid="owner-1", email="owner@example.test", role="nursery")
    service = UserService(repository)
    service.create_profile(owner, UserProfileInput(display_name="Owner"))
    application.dependency_overrides[get_current_user] = lambda: owner
    application.dependency_overrides[get_user_service] = lambda: service
    client = TestClient(application)
    details = {"nursery_name": "Green Nursery", "owner_name": "Test Owner", "registration_number": "LIC-123", "years_in_operation": 5, "address_line": "Main Road", "village_town": "Village", "mandal_taluk": "Mandal", "district": "District", "state": "Telangana", "pin_code": "500001", "phone_number": "9876543210", "nursery_type": "both", "categories": ["fruit", "vegetable"], "specialties": "Mango grafts", "production_capacity": 5000, "capacity_period": "season", "delivery_available": True, "delivery_radius_km": 20, "latitude": 17.38, "longitude": 78.48, "photo_file_ids": []}
    response = client.patch("/api/v1/users/me", json={"nursery_details": details})
    assert response.status_code == 200
    assert response.json()["nursery_details"]["nursery_name"] == "Green Nursery"
    assert response.json()["nursery_details"]["categories"] == ["fruit", "vegetable"]
    application.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-1", role="farmer")
    assert client.patch("/api/v1/users/me", json={"nursery_details": details}).status_code == 403
    application.dependency_overrides[get_current_user] = lambda: owner
    details["pin_code"] = "123"
    assert client.patch("/api/v1/users/me", json={"nursery_details": details}).status_code == 422


def test_nursery_photos_must_belong_to_owner(monkeypatch) -> None:
    from app.core.errors import AppError
    import app.modules.users.service as service_module

    class FakeFileRepository:
        def get_file(self, file_id):
            return {"owner_uid": "owner-1", "bucket": "nursery-images", "status": "available"} if file_id == "own-photo" else {"owner_uid": "other", "bucket": "nursery-images", "status": "available"}

    monkeypatch.setattr(service_module, "FileRepository", FakeFileRepository)
    UserService._validate_nursery_photos("owner-1", ["own-photo"])
    with pytest.raises(AppError) as error:
        UserService._validate_nursery_photos("owner-1", ["other-photo"])
    assert error.value.code == "invalid_nursery_photo"
