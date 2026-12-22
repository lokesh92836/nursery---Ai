from hashlib import sha256
from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import router as marketplace_module
from app.modules.nursery import repository as nursery_repo_module
from app.modules.nursery.router import get_nursery_repository
from app.modules.passports import repository as passport_repo_module
from app.modules.passports.router import get_passport_repository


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


class ColRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path

    def document(self, doc_id):
        return DocRef(self.db, f"{self.path}/{doc_id}")

    def stream(self, transaction=None):
        prefix = self.path + "/"
        return [
            Snap(value, key[len(prefix):])
            for key, value in self.db.records.items()
            if key.startswith(prefix) and "/" not in key[len(prefix):]
        ]

    def where(self, field, op, value):
        assert op == "=="
        return Query([snap for snap in self.stream() if snap.to_dict().get(field) == value])

    def order_by(self, field, direction=None):
        desc = str(direction).upper().endswith("DESCENDING")
        items = sorted(self.stream(), key=lambda s: str(s.to_dict().get(field) or ""), reverse=desc)
        return Query(items)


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


def _wire_fake_db(monkeypatch, db):
    monkeypatch.setattr(nursery_repo_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(nursery_repo_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(nursery_repo_module.firestore, "transactional", lambda fn: fn)
    monkeypatch.setattr(passport_repo_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(passport_repo_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(passport_repo_module.firestore, "transactional", lambda fn: fn)
    monkeypatch.setattr(marketplace_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(marketplace_module, "ensure_database_writes_enabled", lambda: None)


def test_seed_lot_validation_and_passport_tamper_chain(monkeypatch):
    db = FakeDB()
    _wire_fake_db(monkeypatch, db)
    db.records["users/owner1"] = {
        "role": "nursery",
        "status": "active",
        "verified": True,
        "nursery_details": {
            "nursery_name": "Sunbeam Nurseries",
            "village_town": "Guntur",
            "district": "Guntur",
            "state": "Andhra Pradesh",
            "categories": ["Vegetables"],
            "delivery_available": True,
        },
    }

    app = create_app()
    principal = Principal(uid="owner1", role="nursery")
    app.dependency_overrides[get_current_user] = lambda: principal
    app.dependency_overrides[get_nursery_repository] = lambda: nursery_repo_module.NurseryRepository()
    app.dependency_overrides[get_passport_repository] = lambda: passport_repo_module.PassportRepository(db)
    client = TestClient(app)

    shed_res = client.post("/api/v1/nursery/sheds", json={
        "name": "Polyhouse 1",
        "capacity": 1000,
        "structure_type": "polyhouse",
        "sections": ["Bench A"],
        "photo_file_ids": [],
    })
    assert shed_res.status_code == 201
    shed_id = shed_res.json()["id"]

    lot_res = client.post("/api/v1/nursery/seeds", json={
        "crop": "Tomato",
        "variety": "Arka Rakshak",
        "category": "vegetable",
        "supplier": "IIHR Seeds",
        "lot_number": "LOT-2026-88",
        "quantity": 500,
        "unit": "seeds",
        "germination_rate": 92,
        "grade": "A",
        "grade_checked_on": "2026-01-10",
        "grade_notes": "Certified clean seed lot",
    })
    assert lot_res.status_code == 201
    lot_id = lot_res.json()["id"]

    # Soft-deleted seed lot must be rejected on batch creation
    db.records["users/owner1/nursery_seed_lots/deletedlot1"] = {
        "crop": "Chilli", "variety": "Teja", "unit": "seeds", "deleted_at": "2026-02-01T00:00:00Z", "revision": 2
    }
    bad_batch = client.post("/api/v1/nursery/batches", json={
        "crop": "Tomato", "variety": "Arka Rakshak", "sowing_date": "2026-03-01",
        "seed_quantity": 200, "germinated_count": 180, "plant_count": 170,
        "growth_stage": "germination", "shed_id": shed_id, "section": "Bench A",
        "seed_lot_id": "deletedlot1",
    })
    assert bad_batch.status_code == 422
    assert bad_batch.json()["error"]["code"] == "invalid_seed_lot"

    # Valid batch with linked seed_lot_id does NOT deduct seed stock
    batch_res = client.post("/api/v1/nursery/batches", json={
        "crop": "Tomato", "variety": "Arka Rakshak", "sowing_date": "2026-03-01",
        "seed_quantity": 200, "germinated_count": 180, "plant_count": 170,
        "growth_stage": "germination", "shed_id": shed_id, "section": "Bench A",
        "seed_lot_id": lot_id,
    })
    assert batch_res.status_code == 201
    batch = batch_res.json()
    assert batch["seed_lot_id"] == lot_id
    assert db.records[f"users/owner1/nursery_seed_lots/{lot_id}"]["quantity"] == 500

    # Update batch to create 2nd history entry and verify hash chaining
    upd_res = client.put(f"/api/v1/nursery/batches/{batch['id']}", json={
        "crop": "Tomato", "variety": "Arka Rakshak", "sowing_date": "2026-03-01",
        "seed_quantity": 200, "germinated_count": 185, "plant_count": 175,
        "growth_stage": "seedling", "shed_id": shed_id, "section": "Bench A",
        "seed_lot_id": lot_id, "revision": batch["revision"],
    })
    assert upd_res.status_code == 200

    # Issue passport
    issue_res = client.post(f"/api/v1/nursery/batches/{batch['id']}/passport", json={"grade": "Grade A"})
    assert issue_res.status_code == 201
    passport = issue_res.json()
    token1 = passport["token"]
    assert "owner_uid" not in passport
    assert passport["seed_lot"]["lot_number"] == "LOT-2026-88"
    assert passport["seed_lot"]["supplier"] == "IIHR Seeds"
    assert passport["seed_lot"]["grade"] == "A"
    assert len(passport["timeline"]) == 2

    # Public fetch & verify without authentication
    app.dependency_overrides.clear()
    pub_client = TestClient(app)
    pub_res = pub_client.get(f"/api/v1/passports/{token1}")
    assert pub_res.status_code == 200
    assert "owner_uid" not in pub_res.json()
    assert pub_res.json()["nursery_verified"] is True

    ver_res = pub_client.get(f"/api/v1/passports/{token1}/verify")
    assert ver_res.status_code == 200
    assert ver_res.json()["valid"] is True
    assert ver_res.json()["status"] == "valid"
    assert ver_res.json()["history_entries_verified"] == 2

    # Rotate passport -> revokes token1 and creates token2 linked via previous_hash
    app.dependency_overrides[get_current_user] = lambda: principal
    rot_res = client.post(f"/api/v1/nursery/batches/{batch['id']}/passport")
    assert rot_res.status_code == 201
    token2 = rot_res.json()["token"]
    assert token2 != token1
    assert rot_res.json()["previous_hash"] == passport["content_hash"]
    assert client.get(f"/api/v1/passports/{token1}/verify").json()["status"] == "revoked"
    assert client.get(f"/api/v1/passports/{token2}/verify").json()["valid"] is True

    # Tamper with history entry -> verification must detect tampering and return invalid
    hist_keys = [k for k in db.records if k.startswith(f"users/owner1/nursery_batches/{batch['id']}/history/")]
    db.records[hist_keys[0]]["current"]["plant_count"] = 999999
    tampered = client.get(f"/api/v1/passports/{token2}/verify").json()
    assert tampered["valid"] is False
    assert tampered["status"] == "invalid"

    # Owner revoke by token
    rev_res = client.delete(f"/api/v1/passports/{token2}")
    assert rev_res.status_code == 200
    assert rev_res.json()["revoked"] is True

    # Public nursery profile endpoint
    public_id = sha256(b"owner1").hexdigest()
    listing_res = client.put("/api/v1/marketplace/my-listings", json={
        "batch_id": batch["id"], "price_per_plant": 5.0, "minimum_plants": 10, "contact": "9876543210", "published": True
    })
    assert listing_res.status_code == 200
    profile_res = pub_client.get(f"/api/v1/marketplace/nurseries/{public_id}")
    assert profile_res.status_code == 200
    profile = profile_res.json()
    assert profile["name"] == "Sunbeam Nurseries"
    assert profile["verified"] is True
    assert len(profile["listings"]) == 1
    assert "owner1" not in str(profile)
