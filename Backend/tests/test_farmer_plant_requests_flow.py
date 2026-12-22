import hashlib
import re
import zlib
from uuid import uuid4

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import invoice as invoice_module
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

    def document(self, doc_id=None):
        return DocRef(self.db, f"{self.path}/{doc_id or uuid4().hex}")

    def stream(self, transaction=None):
        prefix = self.path + "/"
        return [
            Snap(v, k[len(prefix):])
            for k, v in self.db.records.items()
            if k.startswith(prefix) and "/" not in k[len(prefix):]
        ]

    def where(self, field, op, value):
        assert op == "=="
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


def _setup(monkeypatch):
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
        payment_mode="demo",
        demo_payments_enabled=True,
        demo_upi_mpin="1234",
        demo_bank_password="demo123",
        demo_otp="1234",
    )
    monkeypatch.setattr(demo_module, "get_settings", lambda: cfg)
    monkeypatch.setattr(payments_module, "get_settings", lambda: cfg)
    return db, pushes


def _seed_listing(db):
    lid = hashlib.sha256(b"owner1:batch1").hexdigest()
    db.records["users/owner1"] = {
        "role": "nursery",
        "status": "active",
        "nursery_details": {"nursery_name": "Kaveri Seedling Nursery", "registration_number": "TS-505", "phone_number": "9988776655"},
    }
    db.records["users/owner1/nursery_sheds/shed1"] = {"name": "Shed 1", "capacity": 500, "occupied": 200}
    db.records["users/owner1/nursery_batches/batch1"] = {
        "crop": "Chilli",
        "variety": "Teja F1",
        "shed_id": "shed1",
        "status": "active",
        "is_sample": False,
        "plant_count": 200,
        "plants_per_tray": 50,
    }
    db.records[f"marketplace_listings/{lid}"] = {
        "owner_uid": "owner1",
        "batch_id": "batch1",
        "published": True,
        "price_per_plant": 3.5,
        "price_per_tray": 175.0,
        "minimum_plants": 20,
        "contact": "9988776655",
    }
    return lid


def _extract_pdf_ascii(raw_pdf: bytes) -> str:
    blocks = []
    for chunk in re.findall(rb"stream\r?\n(.*?)\r?\nendstream", raw_pdf, flags=re.S):
        try:
            blocks.append(zlib.decompress(chunk).decode("latin-1", "ignore"))
        except Exception:
            blocks.append(chunk.decode("latin-1", "ignore"))
    return "\n".join(blocks)


def test_pay_at_nursery_req_id_alerts_deliver_cash_collected_and_receipt(monkeypatch):
    db, pushes = _setup(monkeypatch)
    monkeypatch.setattr(invoice_module, "_configure_font", lambda _pdf: ("Helvetica", False))
    lid = _seed_listing(db)

    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    req_uuid = "a" * 32
    payload = {
        "request_id": req_uuid,
        "listing_id": lid,
        "quantity": 1,
        "unit": "tray",
        "expected_unit_price": 175.0,
        "farmer_name": "Srinivas",
        "phone": "9876543210",
        "fulfilment": "pickup",
        "payment_option": "pay_at_nursery",
    }
    res = client.post("/api/v1/marketplace/orders", json=payload)
    assert res.status_code == 201
    created = res.json()
    assert re.match(r"^KN-REQ-\d{8}-[A-F0-9]{6}$", created["req_id"])
    assert created["payment_method"] == "pay_at_nursery"
    assert created["payment_status"] == "pay_at_nursery"
    assert created["subtotal"] == 175.0

    # Idempotent retry returns same ReqId; conflicting payment_option rejected 409
    assert client.post("/api/v1/marketplace/orders", json=payload).json()["req_id"] == created["req_id"]
    assert client.post("/api/v1/marketplace/orders", json={**payload, "payment_option": "online"}).status_code == 409

    # Immediate receipt download allowed while requested, contains ReqId and DEMO PAYMENT
    rec_res = client.get(f"/api/v1/marketplace/orders/{req_uuid}/receipt")
    assert rec_res.status_code == 200
    assert rec_res.headers["content-type"] == "application/pdf"
    assert f'filename="receipt-{created["req_id"]}.pdf"' in rec_res.headers["content-disposition"]
    rec_text = _extract_pdf_ascii(rec_res.content)
    assert created["req_id"] in rec_text
    assert "DEMO PAYMENT" in rec_text
    assert "PAY AT NURSERY" in rec_text

    # Unrelated user cannot view receipt (404); super_admin gets 403
    principal.uid = "farmer2"
    assert client.get(f"/api/v1/marketplace/orders/{req_uuid}/receipt").status_code == 404
    principal.role = "super_admin"
    assert client.get(f"/api/v1/marketplace/orders/{req_uuid}/receipt").status_code == 403

    # Nursery sees ReqId, payment_method, payment_status, receives in-app alert + push, and marks delivered with cash_collected=True
    principal.uid = "owner1"
    principal.role = "nursery"
    nursery_orders = client.get("/api/v1/marketplace/orders").json()
    assert nursery_orders[0]["req_id"] == created["req_id"]
    assert nursery_orders[0]["payment_method"] == "pay_at_nursery"
    assert nursery_orders[0]["payment_status"] == "pay_at_nursery"
    assert any(k.startswith("users/owner1/alerts/") and v.get("type") == "order_requested" for k, v in db.records.items())
    assert any(uid == "owner1" and created["req_id"] in kw.get("title", "") for uid, kw in pushes)

    assert client.patch(f"/api/v1/marketplace/orders/{req_uuid}", json={"status": "confirmed"}).status_code == 200
    assert client.patch(f"/api/v1/marketplace/orders/{req_uuid}", json={"status": "ready"}).status_code == 200
    deliv = client.patch(f"/api/v1/marketplace/orders/{req_uuid}", json={"status": "delivered", "cash_collected": True})
    assert deliv.status_code == 200
    assert deliv.json()["payment_status"] == "paid"
    assert deliv.json()["payment_reference"].startswith("CASH-")


def test_online_request_immediate_upi_switch_to_nursery_and_server_amount(monkeypatch):
    db, _ = _setup(monkeypatch)
    lid = _seed_listing(db)

    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # 1. Online payment right after request creation (status="requested")
    id_online = "b" * 32
    r_online = client.post("/api/v1/marketplace/orders", json={
        "request_id": id_online,
        "listing_id": lid,
        "quantity": 2,
        "unit": "tray",
        "expected_unit_price": 175.0,
        "farmer_name": "Lakshmi",
        "phone": "9876500001",
        "fulfilment": "delivery",
        "address": "Plot 9, Siddipet",
        "payment_option": "online",
    })
    assert r_online.status_code == 201
    req1 = r_online.json()["req_id"]
    assert r_online.json()["payment_status"] == "unpaid"

    # Invalid instruments must not echo sensitive values in the API response.
    invalid_card = client.post(f"/api/v1/marketplace/orders/{id_online}/payments/start", json={
        "method": "card",
        "instrument": {"card_number": "4111111111111111", "cvv": "123", "expiry": "invalid", "name": "Lakshmi"},
    })
    assert invalid_card.status_code == 422
    assert "4111111111111111" not in invalid_card.text
    assert "123" not in invalid_card.text

    # Server ignores client amount tampering: starts attempt with server order subtotal 350.0
    st = client.post(f"/api/v1/marketplace/orders/{id_online}/payments/start", json={
        "method": "upi",
        "instrument": {"upi_id": "lakshmi@okhdfcbank", "app": "GPay"},
    })
    assert st.status_code == 200
    assert st.json()["amount"] == 350.0
    aid = st.json()["attempt_id"]

    # Wrong 4-digit MPIN 3 times locks attempt for 60s
    assert client.post(f"/api/v1/marketplace/orders/{id_online}/payments/{aid}/authorize", json={"step": "mpin", "value": "9999"}).status_code == 422
    assert client.post(f"/api/v1/marketplace/orders/{id_online}/payments/{aid}/authorize", json={"step": "mpin", "value": "8888"}).status_code == 422
    assert client.post(f"/api/v1/marketplace/orders/{id_online}/payments/{aid}/authorize", json={"step": "mpin", "value": "7777"}).status_code == 423

    # Fresh QR attempt succeeds with 4-digit MPIN 1234
    st2 = client.post(f"/api/v1/marketplace/orders/{id_online}/payments/start", json={"method": "upi", "instrument": {"qr": True}})
    aid2 = st2.json()["attempt_id"]
    paid = client.post(f"/api/v1/marketplace/orders/{id_online}/payments/{aid2}/authorize", json={"step": "mpin", "value": "1234"})
    assert paid.status_code == 200
    assert paid.json()["payment_status"] == "paid"
    assert paid.json()["amount_paid"] == 350.0
    # Cannot switch-to-nursery or double-pay once paid
    assert client.post(f"/api/v1/marketplace/orders/{id_online}/payments/switch-to-nursery").status_code == 409
    assert client.post(f"/api/v1/marketplace/orders/{id_online}/payments/start", json={"method": "upi", "instrument": {"qr": True}}).status_code == 409

    # Cancelling paid online request triggers auto-refund
    canc = client.patch(f"/api/v1/marketplace/orders/{id_online}", json={"status": "cancelled", "reason": "Changed date"})
    assert canc.status_code == 200
    assert canc.json()["payment_status"] == "refunded"
    assert canc.json()["refund_reference"].startswith("RFND-")
    # Payment blocked on cancelled requests
    assert client.post(f"/api/v1/marketplace/orders/{id_online}/payments/start", json={"method": "upi", "instrument": {"qr": True}}).status_code == 409

    # 2. Switch-to-nursery from failed/unpaid online request while requested
    id_switch = "c" * 32
    r_sw = client.post("/api/v1/marketplace/orders", json={
        "request_id": id_switch,
        "listing_id": lid,
        "quantity": 25,
        "unit": "plant",
        "expected_unit_price": 3.5,
        "farmer_name": "Lakshmi",
        "phone": "9876500001",
        "fulfilment": "pickup",
        "payment_option": "online",
    })
    assert r_sw.status_code == 201
    assert r_sw.json()["req_id"] != req1
    sw_res = client.post(f"/api/v1/marketplace/orders/{id_switch}/payments/switch-to-nursery")
    assert sw_res.status_code == 200
    assert sw_res.json()["payment_status"] == "pay_at_nursery"
    assert sw_res.json()["payment_method"] == "pay_at_nursery"


def test_offline_request_can_be_paid_online_without_breaking_creation_retry(monkeypatch):
    db, _ = _setup(monkeypatch)
    lid = _seed_listing(db)
    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)
    order_id = "d" * 32
    payload = {
        "request_id": order_id, "listing_id": lid, "quantity": 25, "unit": "plant",
        "expected_unit_price": 3.5, "farmer_name": "Lakshmi", "phone": "9876500001",
        "fulfilment": "pickup", "payment_option": "pay_at_nursery",
    }
    assert client.post("/api/v1/marketplace/orders", json=payload).status_code == 201
    started = client.post(f"/api/v1/marketplace/orders/{order_id}/payments/start", json={"method": "upi", "instrument": {"qr": True}})
    assert started.status_code == 200
    assert db.records[f"marketplace_orders/{order_id}"]["payment_option"] == "online"
    # Retrying the original request remains idempotent after the payment choice changes.
    assert client.post("/api/v1/marketplace/orders", json=payload).status_code == 201
    attempt_id = started.json()["attempt_id"]
    paid = client.post(f"/api/v1/marketplace/orders/{order_id}/payments/{attempt_id}/authorize", json={"step": "mpin", "value": "1234"})
    assert paid.status_code == 200
    listed = client.get("/api/v1/marketplace/orders").json()[0]
    assert (listed["payment_option"], listed["payment_method"], listed["payment_status"]) == ("online", "upi", "paid")
    principal.uid = "owner1"
    principal.role = "nursery"
    nursery_order = client.get("/api/v1/marketplace/orders").json()[0]
    assert nursery_order["payment_status"] == "paid"
    assert nursery_order["payment_method"] == "upi"
    assert nursery_order["payment_reference"] == paid.json()["payment_reference"]
    assert nursery_order["amount_paid"] == 87.5
    assert any(k.startswith("users/owner1/alerts/") and v.get("type") == "payment_received" for k, v in db.records.items())
