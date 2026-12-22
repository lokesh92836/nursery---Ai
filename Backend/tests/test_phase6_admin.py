from hashlib import sha256
from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.admin import router as admin_module
from app.modules.marketplace import router as marketplace_module
from app.modules.notifications import router as notifications_module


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

    def stream(self):
        return list(self._items)


class DocRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    def collection(self, name):
        return ColRef(self.db, f"{self.path}/{name}")

    def get(self):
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

    def stream(self):
        prefix = self.path + "/"
        return [
            Snap(v, k[len(prefix):])
            for k, v in self.db.records.items()
            if k.startswith(prefix) and "/" not in k[len(prefix):]
        ]

    def where(self, field, op, value):
        assert op == "=="
        return Query([s for s in self.stream() if s.to_dict().get(field) == value])


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)


def test_admin_nursery_verification_audit_logs_and_stats(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(admin_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(admin_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(marketplace_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(notifications_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(notifications_module, "ensure_database_writes_enabled", lambda: None)
    pushes = []
    monkeypatch.setattr(admin_module, "dispatch_push_notification", lambda uid, **kw: pushes.append((uid, kw)))

    class FakeFileService:
        def create_download_url(self, file_id, owner_uid):
            assert owner_uid == "nursery1"
            return f"https://storage.local/{owner_uid}/{file_id}"

    monkeypatch.setattr(admin_module, "FileService", FakeFileService)

    db.records["users/nursery1"] = {
        "role": "nursery",
        "status": "active",
        "verified": False,
        "verification_status": "pending",
        "nursery_details": {
            "nursery_name": "Deccan Horti Nursery",
            "owner_name": "Rao",
            "registration_number": "AP-HORT-2026-991",
            "village_town": "Vijayawada",
            "district": "NTR",
            "state": "Andhra Pradesh",
            "phone_number": "9876543210",
            "document_file_ids": ["docfile1"],
        },
        "created_at": "2026-04-01T09:00:00Z",
        "updated_at": "2026-04-02T09:00:00Z",
    }
    db.records["users/farmer1"] = {"role": "farmer", "status": "active"}
    db.records["users/nursery1/nursery_sheds/s1"] = {"name": "House 1", "capacity": 500}
    db.records["users/nursery1/nursery_batches/b1"] = {"crop": "Tomato", "variety": "Hybrid", "shed_id": "s1", "section": "A", "status": "active", "plant_count": 200, "is_sample": False}
    db.records["marketplace_listings/" + "a" * 64] = {"owner_uid": "nursery1", "batch_id": "b1", "published": True, "price_per_plant": 4, "minimum_plants": 5, "contact": "123"}
    db.records["marketplace_orders/" + "b" * 32] = {"owner_uid": "nursery1", "farmer_uid": "farmer1", "plants": 100, "subtotal": 400.0, "created_at": "2026-04-05T10:00:00Z"}
    db.records["audit_logs/old1"] = {"actor_uid": "system", "action": "user.profile.created", "target_uid": "farmer1", "created_at": "2026-03-10T08:00:00Z"}

    app = create_app()
    principal = Principal(uid="nursery1", role="nursery")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # Non-admin blocked
    assert client.get("/api/v1/admin/nurseries").status_code == 403
    assert client.get("/api/v1/admin/stats").status_code == 403

    principal.uid = "admin1"
    principal.role = "super_admin"
    principal.email = "admin@krishinest.ai"

    queue = client.get("/api/v1/admin/nurseries?status=pending")
    assert queue.status_code == 200
    assert len(queue.json()) == 1
    public_id = queue.json()[0]["public_id"]
    assert public_id == sha256(b"nursery1").hexdigest()

    doc_url = client.get(f"/api/v1/admin/nurseries/{public_id}/documents/docfile1")
    assert doc_url.status_code == 200
    assert "docfile1" in doc_url.json()["signed_url"]

    # Reject without reason -> 422
    assert client.post(f"/api/v1/admin/nurseries/{public_id}/verify", json={"decision": "reject", "reason": ""}).status_code == 422

    # Reject with reason -> sets verification_status='rejected' + notifies + writes audit log
    rej = client.post(f"/api/v1/admin/nurseries/{public_id}/verify", json={"decision": "reject", "reason": "Certificate scan blurry"})
    assert rej.status_code == 200
    assert rej.json()["verified"] is False
    assert rej.json()["verification_status"] == "rejected"

    # Approve -> sets verified=True + notifies + sets Verified badge on public listings
    app_res = client.post(f"/api/v1/admin/nurseries/{public_id}/verify", json={"decision": "approve", "reason": "Docs verified"})
    assert app_res.status_code == 200
    assert app_res.json()["verified"] is True
    assert app_res.json()["verification_status"] == "approved"

    listings = client.get("/api/v1/marketplace/listings").json()
    assert listings[0]["verified"] is True

    # Nursery user sees alert in notifications/alerts
    principal.uid = "nursery1"
    principal.role = "nursery"
    alerts = client.get("/api/v1/notifications/alerts").json()
    assert len(alerts) == 2
    assert any("Verified" in a["title"] for a in alerts)
    assert any(uid == "nursery1" for uid, _ in pushes)

    # Admin filters audit logs and reads platform stats
    principal.uid = "admin1"
    principal.role = "super_admin"
    filtered = client.get("/api/v1/admin/audit-logs?action=nursery.verification&actor=admin1&date_from=2026-04-01").json()
    assert len(filtered) >= 2
    stats = client.get("/api/v1/admin/stats").json()
    assert stats["users_total"] == 2
    assert stats["users_by_role"]["nursery"] == 1
    assert stats["users_by_role"]["farmer"] == 1
    assert stats["nurseries_verified"] == 1
    assert stats["listings_published"] == 1
    assert stats["orders_by_month"][0]["month"] == "2026-04"
    assert stats["orders_by_month"][0]["count"] == 1
