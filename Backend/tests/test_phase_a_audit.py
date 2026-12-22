import hashlib
import hmac
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.errors import AppError
from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import orders as orders_module
from app.modules.marketplace import payments as payments_module
from app.modules.marketplace import reviews as reviews_module
from app.modules.marketplace import router as marketplace_module
from app.modules.nursery import repository as nursery_repository_module
from app.modules.nursery import router as nursery_router_module
from app.modules.nursery.repository import NurseryRepository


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

    def create(self, data):
        self.db.records[self.path] = dict(data)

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

    def delete(self, ref):
        self.db.records.pop(ref.path, None)


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)

    def transaction(self):
        return FakeTx(self)


def _patch_env(monkeypatch, db):
    for mod in (marketplace_module, orders_module, payments_module, reviews_module, nursery_repository_module, nursery_router_module):
        if hasattr(mod, "get_firestore_client"):
            monkeypatch.setattr(mod, "get_firestore_client", lambda: db)
        if hasattr(mod, "ensure_database_writes_enabled"):
            monkeypatch.setattr(mod, "ensure_database_writes_enabled", lambda: None)
        if hasattr(mod, "firestore"):
            monkeypatch.setattr(mod.firestore, "transactional", lambda fn: fn)


def test_listing_eligibility_closing_and_batch_deletion_cleanup(monkeypatch):
    db = FakeDB()
    _patch_env(monkeypatch, db)
    repo = NurseryRepository()

    app = create_app()
    principal = Principal(uid="owner1", role="nursery")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    db.records["users/owner1"] = {
        "role": "nursery",
        "status": "active",
        "nursery_details": {"nursery_name": "Green Roots Nursery"},
    }
    shed = repo.create_shed("owner1", {"name": "House A", "capacity": 500, "sections": ["Bay 1"], "structure_type": "polyhouse", "photo_file_ids": []})
    zero_batch = repo.save_batch(
        "owner1",
        None,
        {
            "crop": "Tomato", "variety": "Arka", "sowing_date": "2026-10-01",
            "seed_quantity": 100, "germinated_count": 0, "plant_count": 0,
            "growth_stage": "sown", "shed_id": shed["id"], "section": "Bay 1",
            "status": "active", "photo_file_ids": [], "notes": "",
        },
        creating=True,
    )
    # 0-stock listing creation rejected
    res_zero = client.put("/api/v1/marketplace/my-listings", json={
        "batch_id": zero_batch["id"], "price_per_plant": 4.0, "minimum_plants": 1, "contact": "9999999999", "published": True,
    })
    assert res_zero.status_code == 422
    assert res_zero.json()["error"]["code"] == "out_of_stock"

    live_batch = repo.save_batch(
        "owner1",
        None,
        {
            "crop": "Chilli", "variety": "Teja", "sowing_date": "2026-10-01",
            "seed_quantity": 100, "germinated_count": 90, "plant_count": 50,
            "growth_stage": "ready", "shed_id": shed["id"], "section": "Bay 1",
            "status": "active", "photo_file_ids": [], "notes": "",
        },
        creating=True,
    )
    # >2 decimals rejected
    bad_price = client.put("/api/v1/marketplace/my-listings", json={
        "batch_id": live_batch["id"], "price_per_plant": 4.123, "minimum_plants": 5, "contact": "9999999999", "published": True,
    })
    assert bad_price.status_code == 422

    # minimum_plants > plant_count rejected
    bad_min = client.put("/api/v1/marketplace/my-listings", json={
        "batch_id": live_batch["id"], "price_per_plant": 4.5, "minimum_plants": 100, "contact": "9999999999", "published": True,
    })
    assert bad_min.status_code == 422
    assert bad_min.json()["error"]["code"] == "invalid_minimum"

    # Valid publish works & appears in catalog
    ok_pub = client.put("/api/v1/marketplace/my-listings", json={
        "batch_id": live_batch["id"], "price_per_plant": 4.5, "minimum_plants": 10, "contact": "9999999999", "published": True,
    })
    assert ok_pub.status_code == 200
    assert len(client.get("/api/v1/marketplace/listings").json()) == 1

    # Open marketplace order blocks batch deletion
    order_id = "e" * 32
    db.records[f"marketplace_orders/{order_id}"] = {
        "owner_uid": "owner1", "farmer_uid": "farmer1", "batch_id": live_batch["id"], "status": "confirmed",
    }
    del_blocked = client.delete(f"/api/v1/nursery/batches/{live_batch['id']}")
    assert del_blocked.status_code == 409
    assert del_blocked.json()["error"]["code"] == "batch_has_orders"

    # Closing batch automatically unpublishes its listing
    db.records[f"marketplace_orders/{order_id}"]["status"] = "cancelled"
    close_res = client.put(f"/api/v1/nursery/batches/{live_batch['id']}", json={
        "crop": "Chilli", "variety": "Teja", "sowing_date": "2026-10-01",
        "seed_quantity": 100, "germinated_count": 90, "plant_count": 50,
        "growth_stage": "ready", "shed_id": shed["id"], "section": "Bay 1",
        "status": "closed", "revision": live_batch["revision"],
    })
    assert close_res.status_code == 200
    lid = ok_pub.json()["id"]
    assert db.records[f"marketplace_listings/{lid}"]["published"] is False

    # Deleting batch cleans up orphan listing
    del_ok = client.delete(f"/api/v1/nursery/batches/{live_batch['id']}")
    assert del_ok.status_code == 200
    assert f"marketplace_listings/{lid}" not in db.records


def test_order_stage_monotonicity_refund_webhook_idempotency_and_review_flag(monkeypatch):
    db = FakeDB()
    _patch_env(monkeypatch, db)
    pushes = []
    monkeypatch.setattr(orders_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))
    monkeypatch.setattr(payments_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))

    settings = SimpleNamespace(
        razorpay_key_id="rzp_test_1",
        razorpay_key_secret="rzp_sec_1",
        razorpay_webhook_secret="wh_sec_1",
        cors_origin_list=[],
        openrouter_api_key=None,
    )
    monkeypatch.setattr(payments_module, "get_settings", lambda: settings)

    lid = hashlib.sha256(b"owner1:batch1").hexdigest()
    oid = "f" * 32
    db.records["users/owner1"] = {"role": "nursery", "status": "active", "nursery_details": {"nursery_name": "Sun Nursery"}}
    db.records["users/owner1/nursery_sheds/shed1"] = {"name": "Shed 1", "capacity": 200, "occupied": 50}
    db.records["users/owner1/nursery_batches/batch1"] = {"crop": "Tomato", "variety": "Local", "shed_id": "shed1", "status": "active", "is_sample": False, "plant_count": 50, "plants_per_tray": 10}
    db.records[f"marketplace_listings/{lid}"] = {"owner_uid": "owner1", "batch_id": "batch1", "published": True, "price_per_plant": 4.10, "minimum_plants": 5, "contact": "9876543210"}

    app = create_app()
    principal = Principal(uid="farmer1", role="farmer")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # Order with Decimal parity works
    req = client.post("/api/v1/marketplace/orders", json={
        "request_id": oid, "listing_id": lid, "quantity": 10, "unit": "plant",
        "expected_unit_price": 4.1, "farmer_name": "Farmer One", "phone": "9988776655", "fulfilment": "pickup",
    })
    assert req.status_code == 201

    # Online payment blocked before nursery confirmation
    assert client.post(f"/api/v1/marketplace/orders/{oid}/payment-order").status_code == 409

    # Owner confirms and advances tracking to dispatched, then marks ready (advances monotonically without regressing to packed)
    principal.uid = "owner1"
    principal.role = "nursery"
    assert client.patch(f"/api/v1/marketplace/orders/{oid}", json={"status": "confirmed"}).status_code == 200
    assert client.patch(f"/api/v1/marketplace/orders/{oid}/tracking", json={"stage": "dispatched", "note": "Van #2"}).status_code == 200
    ready_res = client.patch(f"/api/v1/marketplace/orders/{oid}", json={"status": "ready"})
    assert ready_res.status_code == 200
    assert ready_res.json()["fulfilment_stage"] == "ready"
    assert client.patch(f"/api/v1/marketplace/orders/{oid}/tracking", json={"stage": "packed"}).status_code == 409

    # Webhook captures payment once (replay does not emit duplicate push notifications)
    db.records[f"marketplace_orders/{oid}"]["razorpay_order_id"] = "rp_ord_1"
    wh_body = json.dumps({
        "event": "payment.captured",
        "payload": {"payment": {"entity": {"id": "rp_pay_1", "order_id": "rp_ord_1", "notes": {"order_id": oid}}}},
    }).encode("utf-8")
    wh_sig = hmac.new(b"wh_sec_1", wh_body, hashlib.sha256).hexdigest()
    w1 = client.post("/api/v1/marketplace/payments/webhook", content=wh_body, headers={"X-Razorpay-Signature": wh_sig})
    assert w1.status_code == 200
    assert w1.json()["payment_status"] == "paid"
    pushes_after_first = len(pushes)
    w2 = client.post("/api/v1/marketplace/payments/webhook", content=wh_body, headers={"X-Razorpay-Signature": wh_sig})
    assert w2.status_code == 200
    assert w2.json()["idempotent"] is True
    assert len(pushes) == pushes_after_first

    # Cancelling a paid order triggers demo/order refund status automatically
    cancel_res = client.patch(f"/api/v1/marketplace/orders/{oid}", json={"status": "cancelled", "reason": "Crop damaged"})
    assert cancel_res.status_code == 200
    assert cancel_res.json()["payment_status"] == "refunded"
    assert cancel_res.json()["refund_reason"] == "Crop damaged"

    # Out-of-order payment.captured webhook cannot revert refunded back to paid
    w3 = client.post("/api/v1/marketplace/payments/webhook", content=wh_body, headers={"X-Razorpay-Signature": wh_sig})
    assert w3.json()["payment_status"] == "refunded"

    # Review sets reviewed=True on the order doc itself
    oid2 = "1" * 32
    db.records[f"marketplace_orders/{oid2}"] = {
        "owner_uid": "owner1", "farmer_uid": "farmer1", "listing_id": lid,
        "batch_id": "batch1", "crop": "Tomato", "farmer_name": "Farmer One",
        "status": "delivered", "created_at": "2026-10-02T00:00:00Z",
    }
    principal.uid = "farmer1"
    principal.role = "farmer"
    rev = client.post(f"/api/v1/marketplace/orders/{oid2}/review", json={"rating": 5, "comment": "Great"})
    assert rev.status_code == 201
    assert db.records[f"marketplace_orders/{oid2}"]["reviewed"] is True
