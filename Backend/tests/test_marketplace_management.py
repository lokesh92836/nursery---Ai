from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import router as marketplace


class Snapshot:
    def __init__(self, value, id=None):
        self.value = value
        self.exists = value is not None
        self.id = id

    def to_dict(self):
        return self.value


class Query:
    def __init__(self, collection, field, value):
        self.collection, self.field, self.value = collection, field, value

    def stream(self):
        prefix = self.collection.path
        return [
            Snapshot(value, path[-1])
            for path, value in self.collection.db.records.items()
            if path[:-1] == prefix and value.get(self.field) == self.value
        ]


class Ref:
    def __init__(self, db, path=()):
        self.db, self.path = db, path

    def collection(self, name):
        return Ref(self.db, (*self.path, name))

    def where(self, field, operator, value):
        assert operator == "=="
        return Query(self, field, value)

    def document(self, name):
        return Ref(self.db, (*self.path, name))

    def get(self):
        return Snapshot(self.db.records.get(self.path))

    def update(self, value):
        self.db.records[self.path].update(value)

    def delete(self):
        self.db.records.pop(self.path, None)


class FakeDB(Ref):
    def __init__(self):
        self.records = {}
        super().__init__(self)


def setup_client(monkeypatch, uid="owner1", role="nursery"):
    db = FakeDB()
    monkeypatch.setattr(marketplace, "get_firestore_client", lambda: db)
    monkeypatch.setattr(marketplace, "ensure_database_writes_enabled", lambda: None)
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid=uid, role=role)
    return TestClient(app), db


def test_listing_visibility_and_removal_are_owner_scoped(monkeypatch):
    client, db = setup_client(monkeypatch)
    key = ("marketplace_listings", marketplace.listing_id("owner1", "batch1"))
    other_key = ("marketplace_listings", marketplace.listing_id("owner2", "batch2"))
    db.records[key] = {"owner_uid": "owner1", "published": True}
    db.records[other_key] = {"owner_uid": "owner2", "published": True}
    db.records[("users", "owner1", "nursery_batches", "batch1")] = {"status": "closed"}
    assert client.patch("/api/v1/marketplace/my-listings/batch1", json={"published": False}).status_code == 200
    assert db.records[key]["published"] is False
    assert client.patch("/api/v1/marketplace/my-listings/batch1", json={"published": True}).status_code == 422
    assert client.delete("/api/v1/marketplace/my-listings/batch2").status_code == 404
    assert other_key in db.records
    assert client.delete("/api/v1/marketplace/my-listings/batch1").status_code == 204
    assert key not in db.records
    assert ("users", "owner1", "nursery_batches", "batch1") in db.records


def test_farmer_cannot_modify_listings(monkeypatch):
    client, _ = setup_client(monkeypatch, role="farmer")
    assert client.delete("/api/v1/marketplace/my-listings/batch1").status_code == 403
    assert client.patch("/api/v1/marketplace/my-listings/batch1", json={"published": False}).status_code == 403


def test_public_nursery_directory_uses_only_real_published_nurseries(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(marketplace, "get_firestore_client", lambda: db)
    batch_id = "batch1"
    key = marketplace.listing_id("owner1", batch_id)
    db.records[("marketplace_listings", key)] = {
        "owner_uid": "owner1", "batch_id": batch_id, "published": True,
        "price_per_plant": 4, "minimum_plants": 1, "contact": "public contact",
    }
    db.records[("users", "owner1")] = {
        "role": "nursery", "status": "active",
        "nursery_details": {
            "nursery_name": "Actual Nursery", "owner_name": "Private Owner",
            "registration_number": "PRIVATE-123", "phone_number": "9999999999",
            "village_town": "Town", "district": "District", "state": "State",
            "categories": ["fruit"], "specialties": "Mango grafts",
            "facilities": "Shade net", "nursery_type": "retail",
            "years_in_operation": 8, "production_capacity": 5000,
            "capacity_period": "season", "delivery_available": True,
        },
    }
    db.records[("users", "owner1", "nursery_batches", batch_id)] = {
        "status": "active", "is_sample": False, "plant_count": 250,
        "crop": "Mango", "variety": "Alphonso", "shed_id": "shed1",
    }
    db.records[("users", "owner1", "nursery_sheds", "shed1")] = {"name": "Shade House"}
    db.records[("marketplace_listings", marketplace.listing_id("owner2", "batch2"))] = {
        "owner_uid": "owner2", "batch_id": "batch2", "published": True,
    }
    db.records[("users", "owner2", "nursery_batches", "batch2")] = {
        "status": "active", "is_sample": True, "plant_count": 500,
        "crop": "Papaya", "shed_id": "shed2",
    }
    app = create_app()
    response = TestClient(app).get("/api/v1/marketplace/nurseries")

    assert response.status_code == 200
    nurseries = response.json()
    assert len(nurseries) == 1
    assert nurseries[0]["name"] == "Actual Nursery"
    assert nurseries[0]["listed_crops"] == ["Mango"]
    assert nurseries[0]["listed_plant_count"] == 250
    assert "owner_name" not in nurseries[0]
    assert "registration_number" not in nurseries[0]
    assert "phone_number" not in nurseries[0]
