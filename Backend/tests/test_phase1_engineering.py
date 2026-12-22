import json
import logging
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.core.logging_config import JsonLogFormatter, request_id_ctx
from app.core.rate_limit import build_limiter, client_address
from app.core.security import Principal, get_current_user
from app.main import create_app
import app.modules.assistant.router as assistant
import app.modules.marketplace.orders as mp_orders
import app.modules.marketplace.plant_requests as mp_requests
import app.modules.marketplace.router as mp_router
from app.modules.nursery.router import get_nursery_repository


def test_hindi_and_telugu_assistant_query_tokenization():
    for question in ("నా నీటిపారుదల ప్రణాళిక", "मेरी सिंचाई योजना", "నీటిపారుదల"):
        retrieved, truncated = assistant._retrieve_nursery_documents(
            question,
            list(assistant.NURSERY_PAGE_KNOWLEDGE),
        )
        assert any(item["source"] == "Irrigation page" for item in retrieved)
        assert not truncated


def test_request_id_header_on_success_and_error_responses():
    client = TestClient(create_app())

    live = client.get("/health/live")
    assert live.status_code == 200
    assert live.headers.get("X-Request-ID")

    propagated = client.get("/health/live", headers={"X-Request-ID": "trace-abc-123"})
    assert propagated.headers.get("X-Request-ID") == "trace-abc-123"

    unauth = client.get("/api/v1/auth/me", headers={"X-Request-ID": "bad header with spaces"})
    assert unauth.status_code == 401
    assert unauth.headers.get("X-Request-ID")
    assert unauth.headers["X-Request-ID"] != "bad header with spaces"

    invalid = client.post("/api/v1/auth/login", json={"email": "bad"})
    assert invalid.status_code == 422
    assert invalid.headers.get("X-Request-ID")


def test_json_log_formatter_includes_request_id():
    formatter = JsonLogFormatter()
    token = request_id_ctx.set("req-json-42")
    try:
        record = logging.LogRecord(
            name="krishinest.test",
            level=logging.INFO,
            pathname=__file__,
            lineno=10,
            msg="hello_structured",
            args=(),
            exc_info=None,
        )
        record.method = "GET"
        record.status_code = 200
        parsed = json.loads(formatter.format(record))
        assert parsed["message"] == "hello_structured"
        assert parsed["request_id"] == "req-json-42"
        assert parsed["method"] == "GET"
        assert parsed["status_code"] == 200
    finally:
        request_id_ctx.reset(token)


def test_trusted_proxy_headers_and_redis_fallback(monkeypatch):
    def fake_request(host: str, headers: dict[str, str]):
        return SimpleNamespace(
            client=SimpleNamespace(host=host),
            headers={k.lower(): v for k, v in headers.items()},
        )

    monkeypatch.setenv("TRUST_PROXY_HEADERS", "false")
    monkeypatch.setenv("TRUSTED_PROXY_IPS", "")
    get_settings.cache_clear()
    assert client_address(fake_request("10.0.0.2", {"X-Forwarded-For": "203.0.113.9"})) == "10.0.0.2"

    monkeypatch.setenv("TRUST_PROXY_HEADERS", "true")
    monkeypatch.setenv("TRUSTED_PROXY_IPS", "10.0.0.0/8")
    get_settings.cache_clear()
    assert client_address(fake_request("10.0.0.2", {"X-Forwarded-For": "198.51.100.7, 10.0.0.5"})) == "198.51.100.7"
    assert client_address(fake_request("192.0.2.55", {"X-Forwarded-For": "198.51.100.7"})) == "192.0.2.55"

    monkeypatch.setenv("REDIS_URL", "redis://localhost:6379/0")
    get_settings.cache_clear()
    limiter = build_limiter()
    assert limiter is not None
    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.delenv("TRUST_PROXY_HEADERS", raising=False)
    monkeypatch.delenv("TRUSTED_PROXY_IPS", raising=False)
    get_settings.cache_clear()


def test_cursor_pagination_backward_compatible_across_nursery_and_marketplace(monkeypatch):
    class Repo:
        def list_records(self, uid, name):
            return [
                {"id": "id-1", "created_at": "2026-01-01T00:00:00+00:00", "crop": "A"},
                {"id": "id-2", "created_at": "2026-01-02T00:00:00+00:00", "crop": "B"},
                {"id": "id-3", "created_at": "2026-01-03T00:00:00+00:00", "crop": "C"},
            ]

    app = create_app()
    app.dependency_overrides[get_nursery_repository] = Repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-1", role="nursery")
    client = TestClient(app)

    for path in ("/api/v1/nursery/batches", "/api/v1/nursery/seeds", "/api/v1/nursery/orders"):
        full = client.get(path)
        assert full.status_code == 200
        assert isinstance(full.json(), list)
        assert len(full.json()) == 3

        page1 = client.get(f"{path}?limit=2")
        assert page1.status_code == 200
        body1 = page1.json()
        assert len(body1["items"]) == 2
        assert body1["has_more"] is True
        assert body1["next_cursor"]
        assert page1.headers.get("X-Next-Cursor") == body1["next_cursor"]

        page2 = client.get(f"{path}?limit=2&cursor={body1['next_cursor']}")
        assert page2.status_code == 200
        body2 = page2.json()
        assert len(body2["items"]) == 1
        assert body2["has_more"] is False
        assert body2["next_cursor"] is None
        seen_ids = [item["id"] for item in body1["items"] + body2["items"]]
        assert seen_ids == ["id-3", "id-2", "id-1"]

        bad = client.get(f"{path}?cursor=not-valid-base64!")
        assert bad.status_code == 422
        assert bad.json()["error"]["code"] == "invalid_cursor"

    class Snap:
        def __init__(self, data, doc_id):
            self._data = data
            self.exists = True
            self.id = doc_id

        def to_dict(self):
            return dict(self._data)

    records = {
        ("users", "owner-1"): {"nursery_details": {"nursery_name": "Green Nursery"}},
        ("users", "owner-1", "nursery_sheds", "s1"): {"name": "House A"},
        ("users", "owner-1", "nursery_batches", "b1"): {"status": "active", "shed_id": "s1", "crop": "Tomato", "variety": "A", "plant_count": 20},
        ("users", "owner-1", "nursery_batches", "b2"): {"status": "active", "shed_id": "s1", "crop": "Chilli", "variety": "B", "plant_count": 20},
        ("marketplace_listings", "l1"): {"owner_uid": "owner-1", "batch_id": "b1", "published": True, "price_per_plant": 5, "minimum_plants": 1, "contact": "123"},
        ("marketplace_listings", "l2"): {"owner_uid": "owner-1", "batch_id": "b2", "published": True, "price_per_plant": 6, "minimum_plants": 1, "contact": "123"},
        ("marketplace_orders", "o1"): {"owner_uid": "owner-1", "farmer_uid": "f1", "created_at": "2026-01-01", "status": "requested"},
        ("marketplace_orders", "o2"): {"owner_uid": "owner-1", "farmer_uid": "f1", "created_at": "2026-01-02", "status": "confirmed"},
        ("plant_requests", "pr1"): {"nursery_uid": "owner-1", "farmer_uid": "f1", "created_at": "2026-01-01", "status": "requested", "updates": []},
        ("plant_requests", "pr2"): {"nursery_uid": "owner-1", "farmer_uid": "f1", "created_at": "2026-01-02", "status": "confirmed", "updates": []},
    }

    class FakeRef:
        def __init__(self, path=()):
            self.path = path

        def collection(self, name):
            return FakeRef((*self.path, name))

        def document(self, name):
            return FakeRef((*self.path, name))

        def get(self):
            val = records.get(self.path)
            if val is None:
                return SimpleNamespace(exists=False, to_dict=lambda: None, id=self.path[-1] if self.path else None)
            return Snap(val, self.path[-1])

        def where(self, field, op, value):
            items = [
                Snap(val, path[-1])
                for path, val in records.items()
                if len(path) == len(self.path) + 1 and path[:-1] == self.path and val.get(field) == value
            ]
            return SimpleNamespace(stream=lambda: items)

    fake_db = FakeRef()
    monkeypatch.setattr(mp_router, "get_firestore_client", lambda: fake_db)
    monkeypatch.setattr(mp_orders, "get_firestore_client", lambda: fake_db)
    monkeypatch.setattr(mp_requests, "get_firestore_client", lambda: fake_db)

    for path in (
        "/api/v1/marketplace/listings",
        "/api/v1/marketplace/my-listings",
        "/api/v1/marketplace/orders",
        "/api/v1/marketplace/plant-requests",
    ):
        unpaginated = client.get(path)
        assert unpaginated.status_code == 200
        assert isinstance(unpaginated.json(), list)
        assert len(unpaginated.json()) == 2

        paged = client.get(f"{path}?limit=1")
        assert paged.status_code == 200
        first = paged.json()
        assert len(first["items"]) == 1
        assert first["has_more"] is True
        second = client.get(f"{path}?limit=1&cursor={first['next_cursor']}").json()
        assert len(second["items"]) == 1
        assert second["has_more"] is False


def test_dockerfile_and_dockerignore_include_api_package():
    backend_dir = Path(__file__).resolve().parents[1]
    dockerfile = (backend_dir / "Dockerfile").read_text(encoding="utf-8")
    assert "COPY api ./api" in dockerfile
    assert (backend_dir / ".dockerignore").is_file()
