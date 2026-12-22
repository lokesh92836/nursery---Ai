from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.core.security import Principal, get_current_user, require_roles
from app.core.errors import AppError
from app.main import create_app


def test_health_endpoints_work_without_cloud_credentials(monkeypatch) -> None:
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "")
    monkeypatch.setenv("FIREBASE_WEB_API_KEY", "")
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "")
    monkeypatch.setenv("SUPABASE_URL", "")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "")
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "false")
    get_settings.cache_clear()

    client = TestClient(create_app())

    assert client.get("/health/live").json() == {"status": "alive"}
    ready = client.get("/health/ready")
    assert ready.status_code == 200
    assert ready.json()["integrations"] == {
        "firebase": "not_configured",
        "supabase_storage": "not_configured",
    }
    get_settings.cache_clear()


def test_protected_routes_require_a_bearer_token() -> None:
    client = TestClient(create_app())

    response = client.get("/api/v1/auth/me")

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "authentication_required"


def test_development_cors_accepts_local_frontend_ports_only(monkeypatch) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("CORS_ORIGINS", "")
    get_settings.cache_clear()
    client = TestClient(create_app())
    for origin in ("http://localhost:3000", "http://localhost:3001", "http://127.0.0.1:3001"):
        response = client.options("/api/v1/auth/login", headers={"Origin": origin, "Access-Control-Request-Method": "POST"})
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
    response = client.options("/api/v1/auth/login", headers={"Origin": "http://localhost.evil.example:3001", "Access-Control-Request-Method": "POST"})
    assert response.status_code == 400
    get_settings.cache_clear()


def test_upload_endpoint_rejects_anonymous_requests() -> None:
    client = TestClient(create_app())

    response = client.post(
        "/api/v1/files/upload-sessions",
        json={
            "bucket": "unknown",
            "file_name": "photo.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 100,
        },
    )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "authentication_required"


def test_upload_input_errors_are_returned_before_cloud_dependencies() -> None:
    application = create_app()
    application.dependency_overrides[get_current_user] = lambda: Principal(
        uid="test-user",
        role="farmer",
    )
    client = TestClient(application)

    response = client.post(
        "/api/v1/files/upload-sessions",
        json={
            "bucket": "unknown",
            "file_name": "photo.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 100,
        },
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "unsupported_bucket"


def test_role_guard_rejects_unprivileged_principals() -> None:
    guard = require_roles("super_admin")

    try:
        guard(Principal(uid="farmer-1", role="farmer"))
    except AppError as error:
        assert error.status_code == 403
    else:
        raise AssertionError("Expected the role guard to reject a farmer.")


def test_openapi_is_versioned_and_exposes_api_routes() -> None:
    client = TestClient(create_app())

    paths = client.get("/openapi.json").json()["paths"]

    assert "/api/v1/auth/me" in paths
    assert "/api/v1/auth/register" in paths
    assert "/api/v1/auth/login" in paths
    assert "/api/v1/files/upload-sessions" in paths
    assert "/api/v1/users/me" in paths


def test_firebase_credential_path_must_exist(tmp_path) -> None:
    credential_path = tmp_path / "firebase.json"
    settings = Settings(
        firebase_project_id=None,
        google_application_credentials=str(credential_path),
    )

    assert not settings.firebase_configured
    credential_path.write_text("{}", encoding="utf-8")
    assert settings.firebase_configured
