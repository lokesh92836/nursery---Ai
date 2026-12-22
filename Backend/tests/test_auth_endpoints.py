import asyncio

from fastapi.testclient import TestClient

from app.main import create_app
from app.modules.auth.router import get_auth_service
from app.modules.auth.schemas import AuthTokens
from app.core.config import Settings
from app.modules.auth.schemas import LoginRequest, RefreshRequest, RegisterRequest
from app.modules.auth.service import FirebaseAuthService
import httpx


class FakeAuthService:
    async def register(self, payload):
        return AuthTokens(
            uid="firebase-user-3",
            email=payload.email,
            id_token="test-id-token",
            refresh_token="test-refresh-token",
            expires_in=3600,
        )

    async def login(self, payload):
        return await self.register(payload)

    async def send_password_reset(self, payload):
        return None

    async def refresh(self, payload):
        return {"uid": "firebase-user-3", "id_token": "new-id-token", "refresh_token": "new-refresh-token", "expires_in": 3600}


def test_register_route_returns_firebase_tokens() -> None:
    application = create_app()
    application.dependency_overrides[get_auth_service] = FakeAuthService
    client = TestClient(application)

    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "new-user@example.test",
            "password": "strong-password-123",
            "display_name": "New User",
        },
    )

    assert response.status_code == 201
    assert response.json()["uid"] == "firebase-user-3"
    assert response.json()["id_token"] == "test-id-token"


def test_invalid_password_is_not_reflected_in_validation_errors() -> None:
    client = TestClient(create_app())
    submitted_password = "tiny"

    response = client.post(
        "/api/v1/auth/register",
        json={"email": "new-user@example.test", "password": submitted_password},
    )

    assert response.status_code == 422
    assert submitted_password not in response.text


def test_password_reset_route_uses_generic_response() -> None:
    application = create_app()
    application.dependency_overrides[get_auth_service] = FakeAuthService
    client = TestClient(application)

    response = client.post(
        "/api/v1/auth/password-reset",
        json={"email": "farmer@example.test"},
    )

    assert response.status_code == 200
    assert "If that account exists" in response.json()["message"]


def test_refresh_route_returns_new_tokens_without_exposing_input() -> None:
    application = create_app()
    application.dependency_overrides[get_auth_service] = FakeAuthService
    response = TestClient(application).post("/api/v1/auth/refresh", json={"refresh_token": "old-secret"})
    assert response.status_code == 200
    assert response.json()["id_token"] == "new-id-token"
    assert "old-secret" not in response.text


def test_refresh_uses_emulator_and_exchanges_refresh_token(monkeypatch) -> None:
    import app.modules.auth.service as service_module
    captured = {}

    class FakeClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            captured.update(url=url, **kwargs)
            return httpx.Response(200, json={"user_id": "u1", "id_token": "id2", "refresh_token": "refresh2", "expires_in": "3600"})

    monkeypatch.setattr(service_module, "get_settings", lambda: Settings(firebase_web_api_key="test-key", firebase_auth_emulator_host="127.0.0.1:9099"))
    monkeypatch.setattr(service_module.httpx, "AsyncClient", FakeClient)
    result = asyncio.run(FirebaseAuthService().refresh(RefreshRequest(refresh_token="refresh1")))
    assert captured["url"] == "http://127.0.0.1:9099/securetoken.googleapis.com/v1/token"
    assert captured["data"] == {"grant_type": "refresh_token", "refresh_token": "refresh1"}
    assert result == {"uid": "u1", "id_token": "id2", "refresh_token": "refresh2", "expires_in": 3600}


def test_development_cors_allows_localhost_on_frontend_port(monkeypatch) -> None:
    import app.main as main_module
    monkeypatch.setattr(main_module, "get_settings", lambda: Settings(app_env="development", cors_origins=""))
    response = TestClient(main_module.create_app()).options("/api/v1/auth/login", headers={"Origin": "http://localhost:3001", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:3001"


def test_invalid_refresh_token_returns_unauthorized(monkeypatch) -> None:
    import app.modules.auth.service as service_module

    class FakeClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            return httpx.Response(400, json={"error": {"message": "INVALID_REFRESH_TOKEN"}})

    monkeypatch.setattr(service_module, "get_settings", lambda: Settings(firebase_web_api_key="test-key"))
    monkeypatch.setattr(service_module.httpx, "AsyncClient", FakeClient)
    response = TestClient(create_app()).post("/api/v1/auth/refresh", json={"refresh_token": "bad-token"})
    assert response.status_code == 401
    assert "bad-token" not in response.text


def test_nursery_registration_creates_role_and_returns_refreshed_token(monkeypatch) -> None:
    import app.modules.auth.service as service_module
    details = {"nursery_name": "Green Nursery", "owner_name": "Test Owner", "registration_number": "LIC-123", "years_in_operation": 5, "address_line": "Main Road", "village_town": "Village", "mandal_taluk": "Mandal", "district": "District", "state": "Telangana", "pin_code": "500001", "phone_number": "9876543210", "nursery_type": "both", "categories": ["fruit"], "specialties": "Mango grafts", "production_capacity": 5000, "capacity_period": "season"}
    calls = {}
    service = FirebaseAuthService()

    async def signup(endpoint, payload):
        calls["signup"] = (endpoint, payload)
        return {"localId": "owner-1", "email": "owner@example.test", "idToken": "old-id", "refreshToken": "old-refresh", "expiresIn": "3600"}

    async def refresh(payload):
        calls["refresh"] = payload.refresh_token.get_secret_value()
        return {"uid": "owner-1", "id_token": "new-id", "refresh_token": "new-refresh", "expires_in": 3600}

    monkeypatch.setattr(service, "_post", signup)
    monkeypatch.setattr(service, "refresh", refresh)
    monkeypatch.setattr(service, "_create_profile", lambda data, name, role, nursery: calls.update(profile=(name, role, nursery.nursery_name)))
    monkeypatch.setattr(service_module, "get_firebase_app", lambda: "app")
    monkeypatch.setattr(service_module.auth, "set_custom_user_claims", lambda uid, claims, app: calls.update(claims=(uid, claims, app)))
    request = RegisterRequest(email="owner@example.test", password="password123", display_name="Owner", role="nursery", nursery_details=details)
    result = asyncio.run(service.register(request))
    assert calls["profile"] == ("Owner", "nursery", "Green Nursery")
    assert calls["claims"] == ("owner-1", {"role": "nursery"}, "app")
    assert calls["refresh"] == "old-refresh"
    assert result["id_token"] == "new-id"


def test_registration_rejects_unapproved_roles_and_missing_nursery_details() -> None:
    client = TestClient(create_app())
    base = {"email": "new@example.test", "password": "password123"}
    assert client.post("/api/v1/auth/register", json={**base, "role": "super_admin"}).status_code == 422
    assert client.post("/api/v1/auth/register", json={**base, "role": "nursery"}).status_code == 422


def test_login_profile_setup_uses_verified_account_role(monkeypatch) -> None:
    import app.modules.auth.service as service_module
    service = FirebaseAuthService()
    captured = []

    async def signin(endpoint, payload):
        return {"localId": "u1", "email": "user@example.test", "idToken": "verified-token", "refreshToken": "refresh", "expiresIn": "3600"}

    monkeypatch.setattr(service, "_post", signin)
    monkeypatch.setattr(service, "_create_profile", lambda data, name, role: captured.append(role))
    monkeypatch.setattr(service_module, "UserRepository", lambda: type("Repo", (), {"get_profile": lambda self, uid: None})())
    monkeypatch.setattr(service_module, "get_firebase_app", lambda: "app")
    for role in ("farmer", "nursery"):
        monkeypatch.setattr(service_module.auth, "verify_id_token", lambda token, app, check_revoked: {"uid": "u1", "role": role})
        result = asyncio.run(service.login(LoginRequest(email="user@example.test", password="password123")))
        assert result["uid"] == "u1"
    assert captured == ["farmer", "nursery"]


def test_login_existing_profile_does_not_repeat_token_verification(monkeypatch) -> None:
    import app.modules.auth.service as service_module
    service = FirebaseAuthService()

    async def signin(endpoint, payload):
        return {"localId": "u1", "email": "user@example.test", "idToken": "id", "refreshToken": "refresh", "expiresIn": "3600"}

    monkeypatch.setattr(service, "_post", signin)
    monkeypatch.setattr(service_module, "UserRepository", lambda: type("Repo", (), {"get_profile": lambda self, uid: {"status": "active", "role": "nursery"}})())
    monkeypatch.setattr(service_module.auth, "verify_id_token", lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("unexpected verification")))
    assert asyncio.run(service.login(LoginRequest(email="user@example.test", password="password123")))["uid"] == "u1"
