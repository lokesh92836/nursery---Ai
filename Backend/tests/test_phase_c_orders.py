import hashlib
from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import orders as orders_module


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


def test_farmer_buying_flow_validations_tracking_and_invoice_number(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(orders_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(orders_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(orders_module.firestore, "transactional", lambda fn: fn)
    monkeypatch.setattr(orders_module, "dispatch_push_notification", lambda *a, **kw: None)

    lid = hashlib.sha256(b"owner1:batch1").hexdigest()
    oid = "2" * 32
    db.records["users/owner1"] = {"role": "nursery", "status": "active", "nursery_details": {"nursery_name": "Kaveri Nursery"}}
    db.records["users/owner1/nursery_sheds/shed1"] = {"name": "House 1", "capacity": 500, "occupied": 100}
    db.records["users/owner1/nursery_batches/batch1"] = {"crop": "Papaya", "variety": "Red Lady", "shed_id": "shed1", "status": "active", "is_sample": False, "plant_count": 100, "plants_per_tray": 25}
    db.records[f"marketplace_listings/{lid}"] = {"owner_uid": "owner1", "batch_id": "batch1", "published": True, "price_per_plant": 12.5, "price_per_tray": 300.0, "minimum_plants": 10, "contact": "9876543210"}

    app = create_app()
    principal = Principal(uid="owner1", role="nursery")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # Nursery role cannot place a farmer order
    base_payload = {"request_id": oid, "listing_id": lid, "quantity": 1, "unit": "tray", "expected_unit_price": 300.0, "farmer_name": "Rao", "phone": "9876543210", "fulfilment": "pickup"}
    assert client.post("/api/v1/marketplace/orders", json=base_payload).status_code == 403

    principal.uid = "farmer1"
    principal.role = "farmer"
    # Invalid short phone digits rejected
    assert client.post("/api/v1/marketplace/orders", json={**base_payload, "phone": "12abc"}).status_code == 422
    # Below minimum_plants rejected
    assert client.post("/api/v1/marketplace/orders", json={**base_payload, "quantity": 5, "unit": "plant", "expected_unit_price": 12.5}).status_code == 422
    # Price mismatch rejected
    assert client.post("/api/v1/marketplace/orders", json={**base_payload, "expected_unit_price": 299.0}).status_code == 409

    # Valid order creation + idempotent retry
    created = client.post("/api/v1/marketplace/orders", json=base_payload)
    assert created.status_code == 201
    assert created.json()["subtotal"] == 300.0
    assert created.json()["plants"] == 25
    assert client.post("/api/v1/marketplace/orders", json=base_payload).status_code == 201

    # Nursery confirms (generates invoice_number), tracks packed -> dispatched -> ready -> delivered
    principal.uid = "owner1"
    principal.role = "nursery"
    conf = client.patch(f"/api/v1/marketplace/orders/{oid}", json={"status": "confirmed"})
    assert conf.status_code == 200
    assert conf.json()["invoice_number"].startswith("KN-")
    assert client.patch(f"/api/v1/marketplace/orders/{oid}/tracking", json={"stage": "packed"}).status_code == 200
    assert client.patch(f"/api/v1/marketplace/orders/{oid}/tracking", json={"stage": "dispatched"}).status_code == 200
    ready = client.patch(f"/api/v1/marketplace/orders/{oid}/tracking", json={"stage": "ready"})
    assert ready.status_code == 200 and ready.json()["status"] == "ready"
    deliv = client.patch(f"/api/v1/marketplace/orders/{oid}", json={"status": "delivered"})
    assert deliv.status_code == 200
    assert db.records["users/owner1/nursery_batches/batch1"]["plant_count"] == 75
    assert db.records["users/owner1/nursery_sheds/shed1"]["occupied"] == 75

    # Nursery reject with reason test
    oid2 = "3" * 32
    principal.uid = "farmer1"; principal.role = "farmer"
    assert client.post("/api/v1/marketplace/orders", json={**base_payload, "request_id": oid2}).status_code == 201
    principal.uid = "owner1"; principal.role = "nursery"
    rej = client.patch(f"/api/v1/marketplace/orders/{oid2}", json={"status": "rejected", "reason": "Insufficient graded saplings"})
    assert rej.status_code == 200
    assert rej.json()["rejection_reason"] == "Insufficient graded saplings"
