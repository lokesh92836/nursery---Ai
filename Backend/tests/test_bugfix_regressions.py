from datetime import datetime, timezone
import hashlib
import hmac
import importlib
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.core.rate_limit import client_address
from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.auth.schemas import LoginRequest, RegisterRequest
from app.modules.files.repository import FileRepository
from app.modules.nursery.prediction import estimate_germination_and_survival
from app.modules.users.schemas import UserProfilePatch

admin_router = importlib.import_module("app.modules.admin.router")
chat_module = importlib.import_module("app.modules.marketplace.chat")
plant_requests_module = importlib.import_module("app.modules.marketplace.plant_requests")
payments_module = importlib.import_module("app.modules.marketplace.payments")
payments_demo_module = importlib.import_module("app.modules.marketplace.payments_demo")
orders_module = importlib.import_module("app.modules.marketplace.orders")


class _DocSnap:
    def __init__(self, doc_id: str, data: dict | None):
        self.id = doc_id
        self._data = data
        self.exists = data is not None

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class _Collection:
    def __init__(self, records: dict[str, dict], prefix: str):
        self.records = records
        self.prefix = prefix

    def document(self, doc_id: str):
        if "/" in doc_id:
            raise ValueError(f"Invalid document path: {doc_id}")
        return _DocRef(self.records, f"{self.prefix}/{doc_id}", doc_id)

    def stream(self, transaction=None):
        pfx = f"{self.prefix}/"
        return [
            _DocSnap(k[len(pfx) :], v)
            for k, v in list(self.records.items())
            if k.startswith(pfx) and "/" not in k[len(pfx) :]
        ]

    def where(self, field: str, op: str, value):
        pfx = f"{self.prefix}/"
        matched = [
            _DocSnap(k[len(pfx) :], v)
            for k, v in list(self.records.items())
            if k.startswith(pfx) and "/" not in k[len(pfx) :] and v.get(field) == value
        ]

        class _Query:
            def stream(self_q, transaction=None):
                return list(matched)

        return _Query()


class _DocRef:
    def __init__(self, records: dict[str, dict], path: str, doc_id: str):
        self.records = records
        self.path = path
        self.id = doc_id

    def collection(self, name: str):
        return _Collection(self.records, f"{self.path}/{name}")

    def get(self, transaction=None):
        return _DocSnap(self.id, self.records.get(self.path))

    def set(self, data: dict):
        self.records[self.path] = dict(data)

    def update(self, updates: dict):
        cur = self.records.setdefault(self.path, {})
        cur.update(updates)

    def delete(self):
        self.records.pop(self.path, None)


class _Transaction:
    def set(self, ref, data: dict):
        ref.set(data)

    def update(self, ref, updates: dict):
        ref.update(updates)

    def delete(self, ref):
        ref.delete()


class _FakeDB:
    def __init__(self):
        self.records: dict[str, dict] = {}

    def collection(self, name: str):
        return _Collection(self.records, name)

    def transaction(self):
        return _Transaction()


def test_admin_document_url_passes_owner_uid_and_blocks_bad_id(monkeypatch):
    db = _FakeDB()
    db.records["users/owner99"] = {
        "role": "nursery",
        "status": "active",
        "nursery_details": {
            "nursery_name": "Sun Nursery",
            "document_file_ids": ["doc_123"],
        },
    }
    monkeypatch.setattr(admin_router, "get_firestore_client", lambda: db)
    seen_calls = []

    class _FakeFS:
        def create_download_url(self, file_id: str, owner_uid: str) -> str:
            seen_calls.append((file_id, owner_uid))
            return f"https://storage.local/{owner_uid}/{file_id}"

    monkeypatch.setattr(admin_router, "FileService", _FakeFS)

    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="admin1", role="super_admin")
    client = TestClient(app)

    pub_id = hashlib.sha256(b"owner99").hexdigest()
    ok = client.get(f"/api/v1/admin/nurseries/{pub_id}/documents/doc_123")
    assert ok.status_code == 200
    assert ok.json() == {"file_id": "doc_123", "signed_url": "https://storage.local/owner99/doc_123"}
    assert seen_calls == [("doc_123", "owner99")]

    bad = client.get(f"/api/v1/admin/nurseries/{pub_id}/documents/bad%2Fpath")
    assert bad.status_code == 404


def test_chat_photo_uses_sender_uid_and_shared_download(monkeypatch):
    db = _FakeDB()
    order_id = "c" * 32
    db.records[f"marketplace_orders/{order_id}"] = {
        "owner_uid": "nursery-a",
        "farmer_uid": "farmer-b",
        "crop": "Tomato",
    }
    db.records[f"marketplace_orders/{order_id}/messages/m1"] = {
        "sender_uid": "farmer-b",
        "sender_role": "farmer",
        "body": "Checking leaf health",
        "photo_file_ids": ["leaf-photo-1"],
        "created_at": "2026-12-17T00:00:00+00:00",
    }
    monkeypatch.setattr(chat_module, "get_firestore_client", lambda: db)
    shared_calls = []

    class _FakeFS:
        def create_shared_download_url(self, file_id: str, owner_uid: str) -> str:
            shared_calls.append((file_id, owner_uid))
            return f"https://shared.local/{owner_uid}/{file_id}"

    monkeypatch.setattr(chat_module, "FileService", _FakeFS)

    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-a", role="nursery")
    client = TestClient(app)

    res = client.get(f"/api/v1/marketplace/orders/{order_id}/messages/photos/leaf-photo-1")
    assert res.status_code == 200
    assert res.json() == {"signed_url": "https://shared.local/farmer-b/leaf-photo-1", "expires_in_seconds": 300}
    assert shared_calls == [("leaf-photo-1", "farmer-b")]

    bad_get = client.get(f"/api/v1/marketplace/orders/{order_id}/messages/photos/not_a_valid..slash")
    assert bad_get.status_code == 404

    bad_post = client.post(
        f"/api/v1/marketplace/orders/{order_id}/messages",
        json={"body": "hi", "photo_file_ids": ["bad/slash"]},
    )
    assert bad_post.status_code == 422


def test_plant_request_idempotency_ignores_unread_counters(monkeypatch):
    db = _FakeDB()
    req_id = "d" * 32
    nursery_uid = "nursery-1"
    nursery_hash = hashlib.sha256(nursery_uid.encode()).hexdigest()
    db.records[f"users/{nursery_uid}"] = {
        "role": "nursery",
        "status": "active",
        "nursery_details": {"nursery_name": "Green Nursery"},
    }
    monkeypatch.setattr(plant_requests_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(plant_requests_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(plant_requests_module.firestore, "transactional", lambda fn: fn)
    monkeypatch.setattr(plant_requests_module, "dispatch_push_notification", lambda *a, **kw: None)
    monkeypatch.setattr(plant_requests_module, "write_in_app_notification", lambda *a, **kw: None)

    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer-1", role="farmer")
    client = TestClient(app)

    payload = {
        "request_id": req_id,
        "nursery_id": nursery_hash,
        "crop": "Chilli",
        "variety": "Teja",
        "quantity": 500,
        "needed_within_days": 20,
        "farmer_name": "Ramesh",
        "notes": "Need healthy seedlings",
    }
    first = client.post("/api/v1/marketplace/plant-requests", json=payload)
    assert first.status_code == 201

    # Simulate enquiry chat incrementing unread counters on the request document
    db.records[f"plant_requests/{req_id}"]["nursery_unread"] = 2
    db.records[f"plant_requests/{req_id}"]["farmer_unread"] = 1

    retry = client.post("/api/v1/marketplace/plant-requests", json=payload)
    assert retry.status_code == 201
    assert retry.json()["id"] == req_id


def test_demo_payment_expired_lock_clears_field_and_blocks_failed_retry(monkeypatch):
    db = _FakeDB()
    order_id = "e" * 32
    attempt_id = "f" * 32
    db.records[f"marketplace_orders/{order_id}"] = {
        "owner_uid": "n1",
        "farmer_uid": "f1",
        "status": "confirmed",
        "payment_status": "processing",
        "payment_option": "online",
        "subtotal": 200.0,
        "crop": "Papaya",
    }
    db.records[f"marketplace_orders/{order_id}/payment_attempts/{attempt_id}"] = {
        "attempt_id": attempt_id,
        "method": "upi",
        "status": "locked",
        "auth_step": "mpin",
        "failed_attempts": 3,
        "locked_until": "2020-01-01T00:00:00+00:00",
        "masked_instrument": "r***@okaxis",
    }
    monkeypatch.setattr(payments_demo_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(payments_demo_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(payments_demo_module.firestore, "transactional", lambda fn: fn)
    monkeypatch.setattr(payments_demo_module, "dispatch_push_notification", lambda *a, **kw: None)
    monkeypatch.setattr(
        payments_demo_module,
        "get_settings",
        lambda: Settings(
            app_env="development",
            payment_mode="demo",
            demo_payments_enabled=True,
            demo_upi_mpin="1234",
            demo_bank_password="demo123",
            demo_otp="1234",
        ),
    )

    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="f1", role="farmer")
    client = TestClient(app)

    bad_pin = client.post(
        f"/api/v1/marketplace/orders/{order_id}/payments/{attempt_id}/authorize",
        json={"step": "mpin", "value": "9999"},
    )
    assert bad_pin.status_code == 422
    assert db.records[f"marketplace_orders/{order_id}/payment_attempts/{attempt_id}"]["locked_until"] is None
    assert db.records[f"marketplace_orders/{order_id}/payment_attempts/{attempt_id}"]["failed_attempts"] == 1

    # Hard-failed attempt cannot be re-authorized
    db.records[f"marketplace_orders/{order_id}/payment_attempts/{attempt_id}"]["status"] = "failed"
    db.records[f"marketplace_orders/{order_id}/payment_attempts/{attempt_id}"]["failure_reason"] = "Card declined"
    blocked = client.post(
        f"/api/v1/marketplace/orders/{order_id}/payments/{attempt_id}/authorize",
        json={"step": "otp", "value": "1234"},
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "payment_failed"


def test_razorpay_verify_blocks_double_pay_and_rate_limit_fails_closed(monkeypatch):
    db = _FakeDB()
    order_id = "1" * 32
    secret = "rzp_test_secret_123456"
    db.records[f"marketplace_orders/{order_id}"] = {
        "owner_uid": "n1",
        "farmer_uid": "f1",
        "status": "confirmed",
        "payment_status": "paid",
        "razorpay_order_id": "order_RZP1",
        "razorpay_payment_id": "pay_ORIG",
        "subtotal": 100.0,
    }
    monkeypatch.setenv("PAYMENT_MODE", "razorpay")
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_key")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", secret)
    get_settings.cache_clear()
    monkeypatch.setattr(payments_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(payments_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(payments_module.firestore, "transactional", lambda fn: fn)

    sig = hmac.new(secret.encode(), b"order_RZP1|pay_SECOND", hashlib.sha256).hexdigest()
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="f1", role="farmer")
    client = TestClient(app)

    res = client.post(
        f"/api/v1/marketplace/orders/{order_id}/payment-verify",
        json={"razorpay_order_id": "order_RZP1", "razorpay_payment_id": "pay_SECOND", "razorpay_signature": sig},
    )
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "already_paid"

    # Proxy header spoofing must fail closed when TRUSTED_PROXY_IPS is empty
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "true")
    monkeypatch.setenv("TRUSTED_PROXY_IPS", "")
    get_settings.cache_clear()
    req = SimpleNamespace(client=SimpleNamespace(host="198.51.100.2"), headers={"x-forwarded-for": "127.0.0.1"})
    assert client_address(req) == "198.51.100.2"
    monkeypatch.delenv("PAYMENT_MODE", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    monkeypatch.delenv("TRUST_PROXY_HEADERS", raising=False)
    monkeypatch.delenv("TRUSTED_PROXY_IPS", raising=False)
    get_settings.cache_clear()


def test_prediction_handles_datetime_and_sold_out_batches_and_safe_file_id():
    past = [
        {
            "crop": "Tomato",
            "status": "closed",
            "growth_stage": "ready",
            "germinated_count": 900,
            "plant_count": 0,  # sold out batch must not drag survival down to 0%
            "seed_quantity": 1000,
            "sowing_date": datetime(2026, 8, 1, tzinfo=timezone.utc),
        },
        {
            "crop": "Tomato",
            "status": "active",
            "growth_stage": "ready",
            "germinated_count": 900,
            "plant_count": 810,
            "seed_quantity": 1000,
            "sowing_date": datetime(2026, 9, 1, tzinfo=timezone.utc),
        },
    ]
    estimate = estimate_germination_and_survival(
        crop="Tomato",
        variety="Arka",
        seed_lot=None,
        sowing_date=None,
        seasonal_suitability="",
        seed_quantity=100,
        peer_batches=past,
    )
    assert estimate["expected_survival_pct"] == 90.0

    repo = FileRepository.__new__(FileRepository)
    repo.db = _FakeDB()
    assert repo.get_file("unsafe/path/id") is None

    # Auth stripping and profile patch validation
    reg = RegisterRequest(email="  user@example.com  ", password="Password123!", display_name="  Rajesh  ")
    assert reg.email == "user@example.com"
    assert reg.display_name == "Rajesh"
    assert LoginRequest(email="  user@example.com ", password="x").email == "user@example.com"
    assert UserProfilePatch(preferred_language="fr").preferred_language == "fr"
