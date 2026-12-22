import hashlib
import hmac
import json
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import chat as chat_module
from app.modules.marketplace import orders as orders_module
from app.modules.marketplace import payments as payments_module
from app.modules.marketplace import reviews as reviews_module
from app.modules.marketplace import router as marketplace_module
from app.modules.marketplace import wishlist as wishlist_module


class Snap:
    def __init__(self, data, doc_id=None):
        self._data = dict(data) if data is not None else None
        self.exists = data is not None
        self.id = doc_id

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class Query:
    def __init__(self, items):
        self._items = items

    def stream(self, transaction=None):
        return list(self._items)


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

    def delete(self):
        self.db.records.pop(self.path, None)


class ColRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path

    def document(self, doc_id):
        return DocRef(self.db, f"{self.path}/{doc_id}")

    def stream(self, transaction=None):
        prefix = self.path + "/"
        return [
            Snap(v, k[len(prefix):])
            for k, v in self.db.records.items()
            if k.startswith(prefix) and "/" not in k[len(prefix):]
        ]

    def where(self, field, op, value):
        assert op == "=="
        return Query([s for s in self.stream() if s.to_dict().get(field) == value])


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


def _patch_all(monkeypatch, db):
    for mod in (orders_module, payments_module, reviews_module, chat_module, marketplace_module, wishlist_module):
        monkeypatch.setattr(mod, "get_firestore_client", lambda: db)
        if hasattr(mod, "ensure_database_writes_enabled"):
            monkeypatch.setattr(mod, "ensure_database_writes_enabled", lambda: None)
        if hasattr(mod, "firestore"):
            monkeypatch.setattr(mod.firestore, "transactional", lambda fn: fn)


def test_razorpay_payments_webhook_pdf_and_tracking(monkeypatch):
    db = FakeDB()
    _patch_all(monkeypatch, db)
    pushes = []
    monkeypatch.setattr(payments_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))
    monkeypatch.setattr(orders_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))

    settings = SimpleNamespace(
        razorpay_key_id="rzp_test_123",
        razorpay_key_secret="rzp_secret_xyz",
        razorpay_webhook_secret="wh_secret_999",
        cors_origin_list=[],
        openrouter_api_key=None,
    )
    monkeypatch.setattr(payments_module, "get_settings", lambda: settings)

    class FakeResp:
        status_code = 200

        def json(self):
            return {"id": "order_rp_001", "amount": 7000, "currency": "INR"}

    class FakeClient:
        def __init__(self, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, url, **kw):
            return FakeResp()

    monkeypatch.setattr(payments_module.httpx, "AsyncClient", FakeClient)

    order_id = "c" * 32
    listing_id = "a" * 64
    db.records[f"marketplace_orders/{order_id}"] = {
        "owner_uid": "owner1", "farmer_uid": "farmer1", "listing_id": listing_id,
        "batch_id": "b1", "nursery_name": "Green Sprouts", "nursery_contact": "9876543210",
        "crop": "Tomato", "variety": "Arka", "quantity": 2, "unit": "tray", "plants": 20,
        "unit_price": 35.0, "subtotal": 70.0, "farmer_name": "Ramesh", "phone": "9999999999",
        "fulfilment": "delivery", "address": "Guntur AP", "notes": "", "status": "confirmed",
        "payment_status": "unpaid", "fulfilment_stage": "confirmed",
        "fulfilment_timestamps": {"confirmed": "2026-04-01T10:00:00Z"},
        "created_at": "2026-04-01T09:00:00Z", "updated_at": "2026-04-01T10:00:00Z",
    }

    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # Create Razorpay payment order
    po = client.post(f"/api/v1/marketplace/orders/{order_id}/payment-order")
    assert po.status_code == 200
    assert po.json()["razorpay_order_id"] == "order_rp_001"
    assert po.json()["amount"] == 7000

    # Verify checkout HMAC signature
    sig = hmac.new(b"rzp_secret_xyz", b"order_rp_001|pay_rp_001", hashlib.sha256).hexdigest()
    ver = client.post(f"/api/v1/marketplace/orders/{order_id}/payment-verify", json={
        "razorpay_order_id": "order_rp_001",
        "razorpay_payment_id": "pay_rp_001",
        "razorpay_signature": sig,
    })
    assert ver.status_code == 200
    assert ver.json()["payment_status"] == "paid"

    # Webhook refund event with signature verification
    wh_payload = json.dumps({
        "event": "refund.processed",
        "payload": {"payment": {"entity": {"id": "pay_rp_001", "order_id": "order_rp_001", "notes": {"order_id": order_id}}}},
    }).encode("utf-8")
    wh_sig = hmac.new(b"wh_secret_999", wh_payload, hashlib.sha256).hexdigest()
    assert client.post("/api/v1/marketplace/payments/webhook", content=wh_payload, headers={"X-Razorpay-Signature": "bad"}).status_code == 401
    wh_res = client.post("/api/v1/marketplace/payments/webhook", content=wh_payload, headers={"X-Razorpay-Signature": wh_sig})
    assert wh_res.status_code == 200
    assert wh_res.json()["payment_status"] == "refunded"

    # Download PDF invoice
    inv = client.get(f"/api/v1/marketplace/orders/{order_id}/invoice")
    assert inv.status_code == 200
    assert inv.headers["content-type"] == "application/pdf"
    assert inv.content.startswith(b"%PDF")

    # Fulfilment tracking stages (nursery only, forward progression)
    principal.uid = "owner1"
    principal.role = "nursery"
    p1 = client.patch(f"/api/v1/marketplace/orders/{order_id}/tracking", json={"stage": "packed"})
    assert p1.status_code == 200
    assert p1.json()["fulfilment_stage"] == "packed"
    p2 = client.patch(f"/api/v1/marketplace/orders/{order_id}/tracking", json={"stage": "dispatched", "note": "Van #4"})
    assert p2.status_code == 200
    assert p2.json()["fulfilment_stage"] == "dispatched"
    assert p2.json()["fulfilment_timestamps"]["dispatched"]
    # Backward stage transition blocked
    assert client.patch(f"/api/v1/marketplace/orders/{order_id}/tracking", json={"stage": "packed"}).status_code == 409


def test_reviews_chat_and_wishlist_alerts(monkeypatch):
    db = FakeDB()
    _patch_all(monkeypatch, db)
    pushes = []
    monkeypatch.setattr(chat_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))
    monkeypatch.setattr(wishlist_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))

    order_id = "d" * 32
    listing_id = hashlib.sha256(b"owner1:batch1").hexdigest()
    public_id = hashlib.sha256(b"owner1").hexdigest()
    db.records["users/owner1"] = {"role": "nursery", "status": "active", "verified": True, "nursery_details": {"nursery_name": "Sunrise Nursery"}}
    db.records["users/owner1/nursery_sheds/shed1"] = {"name": "Polyhouse 1", "capacity": 500, "occupied": 100}
    db.records["users/owner1/nursery_batches/batch1"] = {"crop": "Tomato", "variety": "Hybrid", "shed_id": "shed1", "section": "A", "status": "active", "is_sample": False, "plant_count": 100, "plants_per_tray": 50}
    db.records[f"marketplace_listings/{listing_id}"] = {"owner_uid": "owner1", "batch_id": "batch1", "published": True, "price_per_plant": 4.0, "minimum_plants": 10, "contact": "123456"}
    db.records[f"marketplace_orders/{order_id}"] = {
        "owner_uid": "owner1", "farmer_uid": "farmer1", "listing_id": listing_id,
        "batch_id": "batch1", "crop": "Tomato", "farmer_name": "Sita",
        "status": "delivered", "farmer_unread": 0, "nursery_unread": 0,
    }

    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # Review once per delivered order
    r1 = client.post(f"/api/v1/marketplace/orders/{order_id}/review", json={"rating": 5, "comment": "Strong healthy plugs!"})
    assert r1.status_code == 201
    assert client.post(f"/api/v1/marketplace/orders/{order_id}/review", json={"rating": 4, "comment": "dup"}).status_code == 409

    # Nursery replies once
    principal.uid = "owner1"
    principal.role = "nursery"
    rep = client.post(f"/api/v1/marketplace/reviews/{order_id}/reply", json={"reply": "Thank you for visiting Sunrise Nursery!"})
    assert rep.status_code == 200
    assert rep.json()["reply"] == "Thank you for visiting Sunrise Nursery!"
    assert client.post(f"/api/v1/marketplace/reviews/{order_id}/reply", json={"reply": "second"}).status_code == 409

    # Public listings & reviews reflect aggregate rating without UIDs
    rev_list = client.get(f"/api/v1/marketplace/nurseries/{public_id}/reviews").json()
    assert rev_list["average_rating"] == 5.0
    assert rev_list["review_count"] == 1
    listings = client.get("/api/v1/marketplace/listings").json()
    assert listings[0]["average_rating"] == 5.0
    assert listings[0]["review_count"] == 1

    # Order enquiry chat updates unread counts and resets on read
    principal.uid = "farmer1"
    principal.role = "farmer"
    m1 = client.post(f"/api/v1/marketplace/orders/{order_id}/messages", json={"body": "When is morning pickup open?"})
    assert m1.status_code == 201
    assert db.records[f"marketplace_orders/{order_id}"]["nursery_unread"] == 1

    principal.uid = "owner1"
    principal.role = "nursery"
    msgs = client.get(f"/api/v1/marketplace/orders/{order_id}/messages")
    assert msgs.status_code == 200
    assert len(msgs.json()) == 1
    assert db.records[f"marketplace_orders/{order_id}"]["nursery_unread"] == 0

    # Wishlist & restock/publish alert
    principal.uid = "farmer1"
    principal.role = "farmer"
    w = client.post("/api/v1/marketplace/wishlist", json={"crop": "Tomato", "variety": "Hybrid"})
    assert w.status_code == 201

    principal.uid = "owner1"
    principal.role = "nursery"
    pub = client.put("/api/v1/marketplace/my-listings", json={
        "batch_id": "batch1", "price_per_plant": 4.5, "minimum_plants": 10, "contact": "9876543210", "published": True,
    })
    assert pub.status_code == 200

    principal.uid = "farmer1"
    principal.role = "farmer"
    alerts = client.get("/api/v1/marketplace/alerts").json()
    assert len(alerts) == 1
    assert "Tomato" in alerts[0]["title"]
    assert any(uid == "farmer1" for uid, _ in pushes)
