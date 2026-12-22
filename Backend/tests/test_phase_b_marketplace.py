import hashlib
from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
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


def test_my_listings_enrichment_and_public_catalog_filters_and_sorting(monkeypatch):
    db = FakeDB()
    for mod in (marketplace_module, nursery_repository_module, nursery_router_module):
        if hasattr(mod, "get_firestore_client"):
            monkeypatch.setattr(mod, "get_firestore_client", lambda: db)
        if hasattr(mod, "ensure_database_writes_enabled"):
            monkeypatch.setattr(mod, "ensure_database_writes_enabled", lambda: None)
        if hasattr(mod, "firestore"):
            monkeypatch.setattr(mod.firestore, "transactional", lambda fn: fn)

    repo = NurseryRepository()
    db.records["users/owner1"] = {
        "role": "nursery", "status": "active", "verified": True,
        "nursery_details": {
            "nursery_name": "Andhra Agro Nursery", "district": "Guntur", "state": "Andhra Pradesh",
            "categories": ["vegetable"], "delivery_available": True, "latitude": 16.3067, "longitude": 80.4365,
        },
    }
    db.records["users/owner2"] = {
        "role": "nursery", "status": "active", "verified": False,
        "nursery_details": {
            "nursery_name": "Telangana Fruit House", "district": "Rangareddy", "state": "Telangana",
            "categories": ["fruit"], "delivery_available": False, "latitude": 17.385, "longitude": 78.4867,
        },
    }
    s1 = repo.create_shed("owner1", {"name": "Poly A", "capacity": 500, "sections": ["S1"], "structure_type": "polyhouse", "photo_file_ids": []})
    s2 = repo.create_shed("owner2", {"name": "Shed B", "capacity": 500, "sections": ["S2"], "structure_type": "shed", "photo_file_ids": []})
    b1 = repo.save_batch("owner1", None, {"crop": "Tomato", "variety": "Arka", "sowing_date": "2026-10-01", "seed_quantity": 200, "germinated_count": 180, "plant_count": 100, "tray_count": 5, "plants_per_tray": 20, "growth_stage": "ready", "shed_id": s1["id"], "section": "S1", "status": "active", "photo_file_ids": [], "notes": ""}, creating=True)
    b2 = repo.save_batch("owner2", None, {"crop": "Mango", "variety": "Kesar", "sowing_date": "2026-10-05", "seed_quantity": 100, "germinated_count": 90, "plant_count": 40, "growth_stage": "seedling", "shed_id": s2["id"], "section": "S2", "status": "active", "photo_file_ids": [], "notes": ""}, creating=True)

    app = create_app()
    principal = Principal(uid="owner1", role="nursery")
    app.dependency_overrides[get_current_user] = lambda: principal
    client = TestClient(app)

    # Reject inconsistent tray price (< single plant or far above plants_per_tray * plant_price * 1.25)
    assert client.put("/api/v1/marketplace/my-listings", json={"batch_id": b1["id"], "price_per_plant": 5.0, "price_per_tray": 3.0, "minimum_plants": 5, "contact": "9876543210", "published": True}).status_code == 422
    assert client.put("/api/v1/marketplace/my-listings", json={"batch_id": b1["id"], "price_per_plant": 5.0, "price_per_tray": 500.0, "minimum_plants": 5, "contact": "9876543210", "published": True}).status_code == 422
    assert client.put("/api/v1/marketplace/my-listings", json={"batch_id": b1["id"], "price_per_plant": 5.0, "price_per_tray": 90.0, "minimum_plants": 5, "contact": "9876543210", "published": True}).status_code == 200

    # Seed stats & review for owner1 listing
    l1_id = hashlib.sha256(f"owner1:{b1['id']}".encode()).hexdigest()
    db.records[f"marketplace_orders/{'a'*32}"] = {"owner_uid": "owner1", "batch_id": b1["id"], "status": "confirmed"}
    db.records[f"marketplace_orders/{'b'*32}"] = {"owner_uid": "owner1", "batch_id": b1["id"], "status": "delivered"}
    db.records[f"nursery_reviews/{'b'*32}"] = {"owner_uid": "owner1", "listing_id": l1_id, "rating": 5}

    mine = client.get("/api/v1/marketplace/my-listings").json()
    assert len(mine) == 1
    assert mine[0]["computed_status"] == "published"
    assert mine[0]["open_orders"] == 1
    assert mine[0]["delivered_orders"] == 1
    assert mine[0]["average_rating"] == 5.0
    assert mine[0]["space"] == "Poly A"

    # Zero-stock batch hides listing publicly & marks out_of_stock in my-listings, then restock restores it
    repo.save_batch("owner1", b1["id"], {"crop": "Tomato", "variety": "Arka", "sowing_date": "2026-10-01", "seed_quantity": 200, "germinated_count": 180, "plant_count": 0, "tray_count": 5, "plants_per_tray": 20, "growth_stage": "ready", "shed_id": s1["id"], "section": "S1", "status": "active", "revision": b1["revision"], "photo_file_ids": [], "notes": ""})
    assert client.get("/api/v1/marketplace/my-listings").json()[0]["computed_status"] == "out_of_stock"
    assert client.get("/api/v1/marketplace/listings").json() == []
    repo.save_batch("owner1", b1["id"], {"crop": "Tomato", "variety": "Arka", "sowing_date": "2026-10-01", "seed_quantity": 200, "germinated_count": 180, "plant_count": 60, "tray_count": 5, "plants_per_tray": 20, "growth_stage": "ready", "shed_id": s1["id"], "section": "S1", "status": "active", "revision": 2, "photo_file_ids": [], "notes": ""})

    # Publish owner2 listing
    principal.uid = "owner2"
    assert client.put("/api/v1/marketplace/my-listings", json={"batch_id": b2["id"], "price_per_plant": 25.0, "minimum_plants": 2, "contact": "9111111111", "published": True}).status_code == 200

    # Public catalog filters & sorting
    assert len(client.get("/api/v1/marketplace/listings?verified_only=true").json()) == 1
    assert len(client.get("/api/v1/marketplace/listings?category=fruit&delivery_available=true").json()) == 0
    assert len(client.get("/api/v1/marketplace/listings?district=Guntur&min_price=4&max_price=10").json()) == 1
    by_price_desc = client.get("/api/v1/marketplace/listings?sort=price_desc").json()
    assert [i["crop"] for i in by_price_desc] == ["Mango", "Tomato"]
    by_distance = client.get("/api/v1/marketplace/listings?sort=distance&lat=17.38&lng=78.48").json()
    assert by_distance[0]["crop"] == "Mango"
    assert by_distance[0]["distance_km"] < by_distance[1]["distance_km"]
