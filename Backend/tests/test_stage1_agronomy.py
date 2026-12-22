from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.agronomy.router import get_agronomy_db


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

    def delete(self):
        self.db.records.pop(self.path, None)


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


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)


def _client(db, role="nursery", uid="owner-1"):
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid=uid, email=f"{uid}@test.com", role=role)
    app.dependency_overrides[get_agronomy_db] = lambda: db
    return TestClient(app)


def test_soil_and_nursery_media_crud_and_ratings(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()
    db = FakeDB()
    db.records["users/owner-1/nursery_sheds/shed1"] = {"name": "Polyhouse 1", "structure_type": "polyhouse"}
    client = _client(db, role="nursery", uid="owner-1")

    created = client.post(
        "/api/v1/agronomy/soil-tests",
        json={
            "sample_kind": "nursery_media",
            "media_type": "cocopeat",
            "label": "Cocopeat Batch #14",
            "shed_id": "shed1",
            "lab_name": "IIHR Substrates Lab",
            "test_date": "2026-12-20",
            "ph": 5.9,
            "ec_ds_m": 2.4,
            "nitrogen_kg_ha": 150,
            "phosphorus_kg_ha": 14,
            "potassium_kg_ha": 160,
            "porosity_pct": 28,
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["ratings"]["ph"] == "optimal"
    assert body["ratings"]["ec_ds_m"] == "high"
    assert body["ratings"]["nitrogen_kg_ha"] == "low"
    assert "leach" in body["advisory_summary"].lower()

    listed = client.get("/api/v1/agronomy/soil-tests")
    assert listed.status_code == 200
    assert len(listed.json()) == 1

    removed = client.delete(f"/api/v1/agronomy/soil-tests/{body['id']}")
    assert removed.status_code == 200
    assert client.get("/api/v1/agronomy/soil-tests").json() == []


def test_extract_soil_report_requires_human_review_offline(monkeypatch):
    db = FakeDB()
    client = _client(db, role="farmer", uid="farmer-1")
    res = client.post(
        "/api/v1/agronomy/soil-tests/extract",
        json={"sample_kind": "field_soil", "media_type": "soil"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["requires_human_review"] is True
    assert data["extraction_mode"] == "manual_review_required"
    assert data["fields"]["ph"] is None


def test_fertigation_deterministic_nursery_and_field_plans(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()
    db = FakeDB()
    client = _client(db, role="nursery", uid="owner-1")

    tray_calc = client.post(
        "/api/v1/agronomy/fertigation/calculate",
        json={
            "mode": "nursery_tray",
            "crop": "Tomato",
            "stage": "seedling",
            "tray_count": 100,
            "plants_per_tray": 98,
            "ph": 6.4,
            "ec_ds_m": 1.8,
            "water_ec_ds_m": 0.7,
        },
    )
    assert tray_calc.status_code == 200
    t_data = tray_calc.json()
    assert t_data["product_quantities"]["total_seedlings"] == 9800
    assert t_data["product_quantities"]["tank_volume_litres_per_cycle"] == 160.0
    assert t_data["product_quantities"]["wsf_19_19_19_g_per_cycle"] > 0
    assert any("EC" in w for w in t_data["warnings"])
    assert "ICAR-IIHR" in t_data["citation"]

    saved_plan = client.post(
        "/api/v1/agronomy/fertigation-plans",
        json={
            "title": "Rabi Tomato Field Basal Plan",
            "request": {
                "mode": "field_crop",
                "crop": "Tomato",
                "stage": "field_basal",
                "area_acres": 2.0,
                "ph": 6.8,
                "nitrogen_kg_ha": 210,
                "phosphorus_kg_ha": 10,
                "potassium_kg_ha": 130,
                "organic_priority": False,
            },
        },
    )
    assert saved_plan.status_code == 201
    p_data = saved_plan.json()
    assert p_data["plan"]["product_quantities"]["dap_kg"] > 0
    assert len(p_data["plan"]["split_schedule"]) == 3
    assert len(client.get("/api/v1/agronomy/fertigation-plans").json()) == 1


def test_horticulture_crop_recommendations_join_live_marketplace():
    db = FakeDB()
    db.records["users/nursery-1"] = {
        "status": "active",
        "verified": True,
        "nursery_details": {"nursery_name": "GreenRoots Horticulture", "district": "Rangareddy", "state": "Telangana"},
    }
    db.records["users/nursery-1/nursery_sheds/s1"] = {"name": "Polyhouse A", "structure_type": "polyhouse"}
    db.records["users/nursery-1/nursery_batches/b1"] = {
        "crop": "Tomato",
        "variety": "Arka Rakshak F1",
        "status": "active",
        "is_sample": False,
        "plant_count": 1200,
        "shed_id": "s1",
        "growth_stage": "ready",
    }
    db.records["marketplace_listings/list1"] = {
        "owner_uid": "nursery-1",
        "batch_id": "b1",
        "published": True,
        "price_per_plant": 2.5,
        "price_per_tray": 240.0,
        "minimum_plants": 50,
        "contact": "9876543210",
    }
    # Sample batch should never surface
    db.records["users/nursery-1/nursery_batches/b2"] = {
        "crop": "Chilli",
        "variety": "Sample Seed",
        "status": "active",
        "is_sample": True,
        "plant_count": 500,
        "shed_id": "s1",
    }
    db.records["marketplace_listings/list2"] = {
        "owner_uid": "nursery-1",
        "batch_id": "b2",
        "published": True,
        "price_per_plant": 1.5,
        "minimum_plants": 25,
        "contact": "9876543210",
    }

    client = _client(db, role="farmer", uid="farmer-1")
    res = client.post(
        "/api/v1/agronomy/crops/recommend",
        json={
            "ph": 6.6,
            "ec_ds_m": 0.6,
            "season": "rabi",
            "water_source": "drip",
            "temperature_c": 24.0,
            "protected_cultivation": True,
        },
    )
    assert res.status_code == 200
    recs = res.json()["recommendations"]
    assert len(recs) == 3
    assert all("rootstock" in rec and "marketplace_url" in rec for rec in recs)
    tomato = next((r for r in recs if r["crop"] == "Tomato"), None)
    assert tomato is not None
    assert len(tomato["matching_listings"]) == 1
    assert tomato["matching_listings"][0]["nursery_name"] == "GreenRoots Horticulture"
