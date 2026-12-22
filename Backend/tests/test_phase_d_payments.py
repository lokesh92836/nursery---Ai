import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import orders as orders_module
from app.modules.marketplace import payments as payments_module
from app.modules.marketplace import payments_demo as demo_module


class Snap:
    def __init__(self, data, doc_id=None):
        self._data = dict(data) if data is not None else None
        self.exists = data is not None
        self.id = doc_id

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class DocRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    def collection(self, name):
        return ColRef(self.db, f"{self.path}/{name}")

    def get(self, transaction=None):
        return Snap(self.db.records.get(self.path), self.id)

    def set(self, data):
        self.db.records[self.path] = dict(data)

    def update(self, data):
        self.db.records[self.path].update(data)


class ColRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path

    def document(self, doc_id):
        return DocRef(self.db, f"{self.path}/{doc_id}")

    def stream(self, transaction=None):
        prefix = self.path + "/"
        return [Snap(v, k[len(prefix):]) for k, v in self.db.records.items() if k.startswith(prefix) and "/" not in k[len(prefix):]]

    def where(self, field, op, value):
        return type("Q", (), {"stream": lambda self_: [s for s in self.stream() if s.to_dict().get(field) == value]})()


class FakeTx:
    def __init__(self, db):
        self.db = db

    def set(self, ref, data):
        self.db.records[ref.path] = dict(data)

    def update(self, ref, data):
        self.db.records[ref.path].update(data)


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)

    def transaction(self):
        return FakeTx(self)


def _setup(monkeypatch, *, payment_mode="demo", demo_enabled=True):
    db = FakeDB()
    for mod in (orders_module, payments_module, demo_module):
        if hasattr(mod, "get_firestore_client"):
            monkeypatch.setattr(mod, "get_firestore_client", lambda: db)
        if hasattr(mod, "ensure_database_writes_enabled"):
            monkeypatch.setattr(mod, "ensure_database_writes_enabled", lambda: None)
        if hasattr(mod, "firestore"):
            monkeypatch.setattr(mod.firestore, "transactional", lambda fn: fn)
    pushes = []
    monkeypatch.setattr(orders_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))
    monkeypatch.setattr(demo_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))
    cfg = Settings(
        app_env="development",
        payment_mode=payment_mode,
        demo_payments_enabled=demo_enabled,
        razorpay_key_id="rzp_k" if payment_mode == "razorpay" else None,
        razorpay_key_secret="rzp_s" if payment_mode == "razorpay" else None,
    )
    monkeypatch.setattr(demo_module, "get_settings", lambda: cfg)
    monkeypatch.setattr(payments_module, "get_settings", lambda: cfg)
    return db, pushes


def _seed_order(db, order_id, *, status="confirmed", payment_status="unpaid"):
    db.records["users/owner1"] = {"role": "nursery", "status": "active", "nursery_details": {"nursery_name": "Sunrise Nursery"}}
    db.records["users/owner1/nursery_sheds/shed1"] = {"name": "Shed 1", "capacity": 200, "occupied": 50}
    db.records["users/owner1/nursery_batches/batch1"] = {"crop": "Tomato", "variety": "Local", "shed_id": "shed1", "status": "active", "is_sample": False, "plant_count": 50}
    db.records[f"marketplace_orders/{order_id}"] = {
        "owner_uid": "owner1", "farmer_uid": "farmer1", "listing_id": "l" * 64, "batch_id": "batch1",
        "nursery_name": "Sunrise Nursery", "crop": "Tomato", "variety": "Local", "quantity": 10, "unit": "plant",
        "plants": 10, "unit_price": 15.0, "subtotal": 150.0, "farmer_name": "Ramesh", "phone": "9999999999",
        "fulfilment": "pickup", "status": status, "payment_status": payment_status,
        "fulfilment_stage": status, "fulfilment_timestamps": {status: "2026-10-01T10:00:00Z"},
        "created_at": "2026-10-01T09:00:00Z", "updated_at": "2026-10-01T10:00:00Z",
    }


def test_production_payment_mode_validation():
    with pytest.raises(ValueError, match="PAYMENT_MODE"):
        Settings(app_env="production", payment_mode=None).validate_payment_config()
    with pytest.raises(ValueError, match="DEMO_PAYMENTS_ENABLED"):
        Settings(app_env="production", payment_mode="demo", demo_payments_enabled=False).validate_payment_config()
    with pytest.raises(ValueError, match="DEMO_PAYMENTS_ENABLED"):
        Settings(app_env="production", payment_mode="demo", demo_payments_enabled=None).validate_payment_config()
    Settings(app_env="production", payment_mode="demo", demo_payments_enabled=True).validate_payment_config()
    Settings(app_env="production", payment_mode="razorpay").validate_payment_config()


def test_upi_mpin_attempts_lockout_and_success_with_no_secrets_stored(monkeypatch):
    db, pushes = _setup(monkeypatch)
    oid = "a" * 32
    _seed_order(db, oid)
    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    cfg = client.get("/api/v1/marketplace/payments/config").json()
    assert cfg["payment_mode"] == "demo"
    assert cfg["demo_payments_enabled"] is True

    # Invalid UPI rejected
    assert client.post(f"/api/v1/marketplace/orders/{oid}/payments/start", json={"method": "upi", "instrument": {"upi_id": "invalid"}}).status_code == 422

    # Start UPI attempt -> wrong MPIN 3 times locks for 60s
    s1 = client.post(f"/api/v1/marketplace/orders/{oid}/payments/start", json={"request_id": "1" * 32, "method": "upi", "instrument": {"upi_id": "ramesh@okaxis", "app": "GPay"}})
    assert s1.status_code == 200
    a1 = s1.json()["attempt_id"]
    # Idempotent replay on start
    assert client.post(f"/api/v1/marketplace/orders/{oid}/payments/start", json={"request_id": "1" * 32, "method": "upi", "instrument": {"upi_id": "ramesh@okaxis", "app": "GPay"}}).json()["attempt_id"] == a1

    r1 = client.post(f"/api/v1/marketplace/orders/{oid}/payments/{a1}/authorize", json={"step": "mpin", "value": "5678"})
    assert r1.status_code == 422 and "2 attempts left" in r1.json()["error"]["message"]
    r2 = client.post(f"/api/v1/marketplace/orders/{oid}/payments/{a1}/authorize", json={"step": "mpin", "value": "8765"})
    assert r2.status_code == 422 and "1 attempt left" in r2.json()["error"]["message"]
    r3 = client.post(f"/api/v1/marketplace/orders/{oid}/payments/{a1}/authorize", json={"step": "mpin", "value": "4321"})
    assert r3.status_code == 423 and "locked" in r3.json()["error"]["message"].lower()
    # Further attempt during lock blocked
    r4 = client.post(f"/api/v1/marketplace/orders/{oid}/payments/{a1}/authorize", json={"step": "mpin", "value": "1234"})
    assert r4.status_code == 423

    # Start fresh QR scan attempt -> 1234 succeeds -> double pay blocked
    s2 = client.post(f"/api/v1/marketplace/orders/{oid}/payments/start", json={"method": "upi", "instrument": {"qr": True}})
    assert s2.status_code == 200
    a2 = s2.json()["attempt_id"]
    ok = client.post(f"/api/v1/marketplace/orders/{oid}/payments/{a2}/authorize", json={"step": "mpin", "value": "1234"})
    assert ok.status_code == 200
    assert ok.json()["payment_status"] == "paid"
    assert ok.json()["payment_reference"].startswith("DEMO-")
    assert ok.json()["amount_paid"] == 150.0
    assert any(uid == "owner1" for uid, _ in pushes)
    assert any("payment.demo.success" in str(v) for v in db.records.values())
    assert client.post(f"/api/v1/marketplace/orders/{oid}/payments/start", json={"method": "upi", "instrument": {"qr": True}}).status_code == 409

    # Verify zero secrets persisted & participant-scoped GET
    assert not any(
        key in str(v)
        for v in db.records.values()
        for key in ("cvv", "card_number", "demo_upi_mpin", "5678", "8765", "4321")
    )
    assert "ramesh@okaxis" not in str(db.records)
    assert "ra***@okaxis" in str(db.records)
    assert len(client.get(f"/api/v1/marketplace/orders/{oid}/payments").json()["attempts"]) == 2
    principal.uid = "farmer2"
    assert client.get(f"/api/v1/marketplace/orders/{oid}/payments").status_code == 404


def test_netbanking_card_decline_cod_and_refund_flows(monkeypatch):
    db, pushes = _setup(monkeypatch)
    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # Cannot pay a cancelled or rejected request
    o_req = "b" * 32
    _seed_order(db, o_req, status="cancelled")
    assert client.post(f"/api/v1/marketplace/orders/{o_req}/payments/start", json={"method": "netbanking", "instrument": {"bank_name": "SBI"}}).status_code == 409

    # Can pay immediately on a newly requested online plant request
    o_req_ok = "9" * 32
    _seed_order(db, o_req_ok, status="requested")
    assert client.post(f"/api/v1/marketplace/orders/{o_req_ok}/payments/start", json={"method": "upi", "instrument": {"qr": True}}).status_code == 200

    # Card Luhn & decline check + success check + no secret storage
    o_card = "c" * 32
    _seed_order(db, o_card)
    assert client.post(f"/api/v1/marketplace/orders/{o_card}/payments/start", json={
        "method": "card", "instrument": {"card_number": "4111111111111112", "card_holder": "Ramesh", "expiry": "12/29", "cvv": "123"},
    }).status_code == 422
    assert client.post(f"/api/v1/marketplace/orders/{o_card}/payments/start", json={
        "method": "card", "instrument": {"card_number": "4111111111111111", "card_holder": "Ramesh", "expiry": "01/20", "cvv": "123"},
    }).status_code == 422

    dec_start = client.post(f"/api/v1/marketplace/orders/{o_card}/payments/start", json={
        "method": "card", "instrument": {"card_number": "4000000000000002", "card_holder": "Ramesh", "expiry": "12/29", "cvv": "987"},
    })
    assert dec_start.status_code == 200
    dec_auth = client.post(f"/api/v1/marketplace/orders/{o_card}/payments/{dec_start.json()['attempt_id']}/authorize", json={"step": "otp", "value": "1234"})
    assert dec_auth.status_code == 422 and dec_auth.json()["error"]["message"] == "Card declined"
    assert "4000000000000002" not in str(db.records)
    assert "987" not in str(db.records)

    # Net banking login -> OTP -> paid -> cancelled refund
    nb_start = client.post(f"/api/v1/marketplace/orders/{o_card}/payments/start", json={"method": "netbanking", "instrument": {"bank_name": "HDFC"}})
    assert nb_start.json()["next_step"] == "bank_login"
    nb_aid = nb_start.json()["attempt_id"]
    assert client.post(f"/api/v1/marketplace/orders/{o_card}/payments/{nb_aid}/authorize", json={"step": "bank_login", "user_id": "user1", "password": "wrong"}).status_code == 422
    step2 = client.post(f"/api/v1/marketplace/orders/{o_card}/payments/{nb_aid}/authorize", json={"step": "bank_login", "user_id": "user1", "password": "demo123"})
    assert step2.status_code == 200 and step2.json()["next_step"] == "otp"
    paid = client.post(f"/api/v1/marketplace/orders/{o_card}/payments/{nb_aid}/authorize", json={"step": "otp", "value": "1234"})
    assert paid.status_code == 200 and paid.json()["payment_status"] == "paid"
    assert "demo123" not in str(db.records)

    principal.uid = "owner1"; principal.role = "nursery"
    refund = client.patch(f"/api/v1/marketplace/orders/{o_card}", json={"status": "cancelled", "reason": "Farmer requested refund"})
    assert refund.status_code == 200
    assert refund.json()["payment_status"] == "refunded"
    assert refund.json()["refund_reference"].startswith("RFND-")
    assert any(uid == "farmer1" and "Refund" in kw.get("title", "") for uid, kw in pushes)

    # COD -> delivered with cod_collected=true -> paid
    o_cod = "d" * 32
    _seed_order(db, o_cod, status="ready")
    principal.uid = "farmer1"; principal.role = "farmer"
    cod_res = client.post(f"/api/v1/marketplace/orders/{o_cod}/payments/cod")
    assert cod_res.status_code == 200 and cod_res.json()["payment_status"] == "pending_cod"
    principal.uid = "owner1"; principal.role = "nursery"
    deliv = client.patch(f"/api/v1/marketplace/orders/{o_cod}", json={"status": "delivered", "cod_collected": True})
    assert deliv.status_code == 200 and deliv.json()["payment_status"] == "paid" and deliv.json()["payment_method"] == "cod"


def test_razorpay_mode_hides_demo_endpoints(monkeypatch):
    db, _ = _setup(monkeypatch, payment_mode="razorpay", demo_enabled=False)
    o = "e" * 32
    _seed_order(db, o)
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer1", role="farmer")
    client = TestClient(app)
    assert client.get("/api/v1/marketplace/payments/config").json()["payment_mode"] == "razorpay"
    assert client.post(f"/api/v1/marketplace/orders/{o}/payments/start", json={"method": "upi", "instrument": {"qr": True}}).status_code == 409
