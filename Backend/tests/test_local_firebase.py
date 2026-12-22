from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings, get_settings
from app.core.local_firebase import (
    _auth_stores,
    _firestore_clients,
    local_firebase_fallback_allowed,
    should_use_local_firebase,
)
from app.core.rate_limit import limiter
from app.main import create_app


@pytest.fixture
def local_backend_env(tmp_path, monkeypatch):
    data_dir = tmp_path / "local_data"
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "krishinest-ai")
    monkeypatch.setenv("FIREBASE_WEB_API_KEY", "test-api-key")
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "")
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:59991")
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:59992")
    monkeypatch.setenv("LOCAL_DATA_DIR", str(data_dir))
    monkeypatch.delenv("LOCAL_FIREBASE_FALLBACK", raising=False)
    get_settings.cache_clear()
    _firestore_clients.clear()
    _auth_stores.clear()
    limiter.reset()
    yield data_dir
    limiter.reset()
    get_settings.cache_clear()
    _firestore_clients.clear()
    _auth_stores.clear()


def test_local_fallback_is_never_allowed_in_production_or_with_service_account(tmp_path):
    cred = tmp_path / "sa.json"
    cred.write_text("{}", encoding="utf-8")

    prod = Settings(app_env="production", firebase_project_id="proj", local_firebase_fallback=True)
    assert not local_firebase_fallback_allowed(prod)
    assert not should_use_local_firebase(prod)

    with_cred = Settings(
        app_env="development",
        firebase_project_id="proj",
        google_application_credentials=str(cred),
    )
    assert not local_firebase_fallback_allowed(with_cred)
    assert not should_use_local_firebase(with_cred)


def test_farmer_and_nursery_registration_login_and_persistence(local_backend_env: Path):
    client = TestClient(create_app())

    farmer_reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "farmer.local@example.test",
            "password": "StrongPassword123!",
            "display_name": "Chandru Farmer",
            "role": "farmer",
        },
    )
    assert farmer_reg.status_code == 201, farmer_reg.text
    farmer_tokens = farmer_reg.json()
    farmer_headers = {"Authorization": f"Bearer {farmer_tokens['id_token']}"}

    dup = client.post(
        "/api/v1/auth/register",
        json={
            "email": "farmer.local@example.test",
            "password": "StrongPassword123!",
            "display_name": "Duplicate",
            "role": "farmer",
        },
    )
    assert dup.status_code == 409

    me = client.get("/api/v1/auth/me", headers=farmer_headers)
    assert me.status_code == 200
    assert me.json()["role"] == "farmer"
    assert me.json()["email"] == "farmer.local@example.test"

    profile = client.get("/api/v1/users/me", headers=farmer_headers)
    assert profile.status_code == 200
    assert profile.json()["display_name"] == "Chandru Farmer"

    nursery_reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "nursery.local@example.test",
            "password": "StrongPassword123!",
            "display_name": "Green Nursery Owner",
            "role": "nursery",
            "nursery_details": {
                "nursery_name": "Green Valley Nursery",
                "owner_name": "Green Nursery Owner",
                "registration_number": "LIC-LOCAL-01",
                "years_in_operation": 4,
                "address_line": "Main Road",
                "village_town": "Shamirpet",
                "mandal_taluk": "Medchal",
                "district": "Medchal",
                "state": "Telangana",
                "pin_code": "500078",
                "phone_number": "9876543210",
                "nursery_type": "both",
                "categories": ["vegetable"],
                "specialties": "Tomato seedlings",
                "production_capacity": 10000,
                "capacity_period": "month",
                "delivery_available": True,
                "delivery_radius_km": 25,
            },
        },
    )
    assert nursery_reg.status_code == 201, nursery_reg.text
    nursery_headers = {"Authorization": f"Bearer {nursery_reg.json()['id_token']}"}
    assert client.get("/api/v1/auth/me", headers=nursery_headers).json()["role"] == "nursery"

    # Simulate backend restart by clearing in-memory caches while keeping disk files
    _firestore_clients.clear()
    _auth_stores.clear()
    restarted_client = TestClient(create_app())

    bad_login = restarted_client.post(
        "/api/v1/auth/login",
        json={"email": "nursery.local@example.test", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401

    good_login = restarted_client.post(
        "/api/v1/auth/login",
        json={"email": "nursery.local@example.test", "password": "StrongPassword123!"},
    )
    assert good_login.status_code == 200, good_login.text
    reloaded_headers = {"Authorization": f"Bearer {good_login.json()['id_token']}"}
    assert restarted_client.get("/api/v1/auth/me", headers=reloaded_headers).json()["role"] == "nursery"

    # Verify transactional shed + batch + marketplace listing + farmer order workflow
    shed = restarted_client.post(
        "/api/v1/nursery/sheds",
        headers=reloaded_headers,
        json={"name": "Polyhouse 1", "capacity": 500, "structure_type": "polyhouse", "sections": ["A"]},
    )
    assert shed.status_code == 201, shed.text
    shed_id = shed.json()["id"]

    batch = restarted_client.post(
        "/api/v1/nursery/batches",
        headers=reloaded_headers,
        json={
            "crop": "Tomato",
            "variety": "Arka",
            "sowing_date": "2026-12-01",
            "seed_quantity": 200,
            "germinated_count": 190,
            "plant_count": 180,
            "tray_count": 2,
            "plants_per_tray": 90,
            "growth_stage": "ready",
            "shed_id": shed_id,
            "section": "A",
            "status": "active",
        },
    )
    assert batch.status_code == 201, batch.text
    batch_id = batch.json()["id"]

    listing = restarted_client.put(
        "/api/v1/marketplace/my-listings",
        headers=reloaded_headers,
        json={
            "batch_id": batch_id,
            "price_per_plant": 5.0,
            "price_per_tray": 450.0,
            "minimum_plants": 10,
            "contact": "9876543210",
            "published": True,
        },
    )
    assert listing.status_code == 200, listing.text

    order = restarted_client.post(
        "/api/v1/marketplace/orders",
        headers=farmer_headers,
        json={
            "request_id": uuid4().hex,
            "listing_id": listing.json()["id"],
            "quantity": 20,
            "unit": "plant",
            "expected_unit_price": 5.0,
            "farmer_name": "Chandru Farmer",
            "phone": "9876543211",
            "fulfilment": "pickup",
        },
    )
    assert order.status_code == 201, order.text

    # Changing password must invalidate old token
    pw_change = restarted_client.post(
        "/api/v1/auth/change-password",
        headers=farmer_headers,
        json={"current_password": "StrongPassword123!", "new_password": "NewStrongPassword123!"},
    )
    assert pw_change.status_code == 200, pw_change.text
    assert restarted_client.get("/api/v1/auth/me", headers=farmer_headers).status_code == 401
