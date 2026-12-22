import pytest
from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.farmer.router import get_farmer_repository


class PlantRepository:
    def __init__(self):
        self.owner_seen = None

    def list_active(self, uid, name):
        self.owner_seen = uid
        return [{"owner": uid, "collection": name}]

    def save_plot(self, uid, payload, plot_id=None, creating=False):
        self.owner_seen = uid
        return {"owner": uid, "id": plot_id or "plot-1", **payload.model_dump(mode="json")}

    def delete_plot(self, uid, plot_id, revision):
        return {"owner": uid, "id": plot_id, "revision": revision}

    def save_crop(self, uid, payload, crop_id=None):
        self.owner_seen = uid
        return {"owner": uid, "id": crop_id or "crop-1", **payload.model_dump(mode="json")}

    def delete_crop(self, uid, crop_id, revision):
        return {"owner": uid, "id": crop_id, "revision": revision}

    def list_timeline(self, uid, crop_id):
        return [{"owner": uid, "crop_id": crop_id}]

    def add_timeline(self, uid, crop_id, payload):
        return {"owner": uid, "crop_id": crop_id, "kind": payload.kind}

    def history(self, uid, crop_id):
        return [{"owner": uid, "crop_id": crop_id}]


def make_client(role="farmer"):
    app = create_app()
    repo = PlantRepository()
    app.dependency_overrides[get_farmer_repository] = lambda: repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer-1", role=role)
    return TestClient(app), repo


def plot_payload(**changes):
    return {"land_id": "land1", "name": "North bed", "area": 100, "unit": "sqm", "revision": 1, **changes}


def crop_payload(**changes):
    return {"land_id": "land1", "plot_id": "plot1", "crop": "Tomato", "variety": "Local",
            "status": "Planted", "planting_date": "2026-01-01", "quantity": 100,
            "unit": "plants", "source": "own seed", "stage": "Growing", "revision": 1, **changes}


def test_farmer_plot_crop_endpoints_are_uid_scoped():
    client, repo = make_client()
    assert client.post("/api/v1/farmer/plots", json=plot_payload()).status_code == 201
    assert client.get("/api/v1/farmer/plots").json()[0]["owner"] == "farmer-1"
    assert client.post("/api/v1/farmer/crops", json=crop_payload()).status_code == 201
    assert client.get("/api/v1/farmer/crops").json()[0]["owner"] == "farmer-1"
    assert repo.owner_seen == "farmer-1"


@pytest.mark.parametrize("role,status", [
    ("nursery", 403), ("nursery_worker", 403),
    ("agriculture_expert", 403), ("super_admin", 403),
])
def test_non_farmer_roles_blocked_from_plants(role, status):
    client, _ = make_client(role)
    assert client.get("/api/v1/farmer/crops").status_code == status
    assert client.post("/api/v1/farmer/plots", json=plot_payload()).status_code == status


@pytest.mark.parametrize("payload", [
    crop_payload(status="Planned", planting_date=None, expected_date=None),
    crop_payload(status="Planted", planting_date="2099-01-01"),
    crop_payload(quantity=0),
])
def test_invalid_crop_payloads_are_rejected(payload):
    client, _ = make_client()
    assert client.post("/api/v1/farmer/crops", json=payload).status_code == 422


def test_survival_validation_and_timeline_history():
    client, _ = make_client()
    assert client.post("/api/v1/farmer/crops/crop1/timeline", json={
        "kind": "survival", "date": "2026-01-01", "notes": "Weekly count",
        "alive_count": 90, "health_status": "healthy", "revision": 1,
    }).status_code == 201
    assert client.post("/api/v1/farmer/crops/crop1/timeline", json={
        "kind": "growth", "date": "2026-01-01", "notes": "Growing",
        "alive_count": 90, "revision": 1,
    }).status_code == 422
    assert client.get("/api/v1/farmer/crops/crop1/timeline").json()[0]["owner"] == "farmer-1"
    assert client.get("/api/v1/farmer/crops/crop1/history").json()[0]["owner"] == "farmer-1"


def test_repository_survival_revisions_soft_deletion_and_uid_scope(monkeypatch):
    from datetime import date
    import app.modules.farmer.router as module
    from tests.test_nursery_management import FakeDB
    from app.core.errors import AppError
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda fn: fn)
    db.records["users/farmer-a/farmer_fields/land1"] = {"name": "Land"}
    repo = module.FarmerRepository()
    p = repo.save_plot("farmer-a", module.PlotInput(**plot_payload()), creating=True)
    value = crop_payload(plot_id=p["id"], planting_date=date.today().isoformat())
    c = repo.save_crop("farmer-a", module.CropRecordInput(**value))
    assert c["survival_percent"] is None
    with pytest.raises(AppError):
        repo.add_timeline("farmer-b", c["id"], module.TimelineInput(kind="survival", date=date.today(), alive_count=2, health_status="healthy", revision=1))
    with pytest.raises(AppError):
        repo.add_timeline("farmer-a", c["id"], module.TimelineInput(kind="survival", date=date.today(), alive_count=101, health_status="healthy", revision=1))
    repo.add_timeline("farmer-a", c["id"], module.TimelineInput(kind="survival", date=date.today(), alive_count=80, health_status="healthy", revision=1))
    with pytest.raises(AppError):
        repo.save_crop("farmer-a", module.CropRecordInput(**value), c["id"])
    updated = repo.save_crop("farmer-a", module.CropRecordInput(**{**value, "revision":2, "notes":"updated"}), c["id"])
    assert updated["alive_count"] == 80 and updated["survival_percent"] == 80
    assert updated["last_survival_log"] == date.today().isoformat()
    with pytest.raises(AppError):
        repo.save_crop("farmer-a", module.CropRecordInput(**{**value, "revision":3, "quantity":50, "status":"Harvested"}), c["id"])
    with pytest.raises(AppError): repo.delete_plot("farmer-a", p["id"], 1)
    repo.delete_crop("farmer-a", c["id"], 3)
    assert not repo.list_active("farmer-a", "farmer_crop_records")
    assert any("/history/" in key for key in db.records)


def test_planned_crop_cannot_have_survival_and_convert_without_date(monkeypatch):
    from datetime import date
    import app.modules.farmer.router as module
    from tests.test_nursery_management import FakeDB
    from app.core.errors import AppError
    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda fn: fn)
    db.records["users/farmer-a/farmer_fields/land1"] = {"name":"Land"}
    repo = module.FarmerRepository()
    p = repo.save_plot("farmer-a", module.PlotInput(**plot_payload()), creating=True)
    c = repo.save_crop("farmer-a", module.CropRecordInput(**crop_payload(plot_id=p["id"], status="Planned", planting_date=None, expected_date=date.today(), stage=None)))
    assert c["survival_percent"] is None
    with pytest.raises(AppError): repo.add_timeline("farmer-a", c["id"], module.TimelineInput(kind="survival", date=date.today(), alive_count=5, health_status="healthy"))


def test_growth_observation_resets_stage_reminder(monkeypatch):
    from datetime import date
    import app.modules.farmer.router as module
    from tests.test_nursery_management import FakeDB

    db = FakeDB()
    monkeypatch.setattr(module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(module.firestore, "transactional", lambda fn: fn)
    db.records["users/farmer-a/farmer_fields/land1"] = {"name": "Land"}
    repo = module.FarmerRepository()
    plot = repo.save_plot("farmer-a", module.PlotInput(**plot_payload()), creating=True)
    crop = repo.save_crop("farmer-a", module.CropRecordInput(**crop_payload(
        plot_id=plot["id"], planting_date=date.today().isoformat(),
    )))

    repo.add_timeline("farmer-a", crop["id"], module.TimelineInput(
        kind="growth", date=date.today(), notes="New leaves", revision=crop["revision"],
    ))

    updated = repo.list_active("farmer-a", "farmer_crop_records")[0]
    assert updated["last_growth_update"]


@pytest.mark.parametrize("method,path,payload", [
    ("GET","/api/v1/farmer/plots",None), ("POST","/api/v1/farmer/plots",plot_payload()),
    ("PUT","/api/v1/farmer/plots/p1",plot_payload()), ("DELETE","/api/v1/farmer/plots/p1?revision=1",None),
    ("GET","/api/v1/farmer/crops",None), ("POST","/api/v1/farmer/crops",crop_payload()),
    ("PUT","/api/v1/farmer/crops/c1",crop_payload()), ("DELETE","/api/v1/farmer/crops/c1?revision=1",None),
    ("GET","/api/v1/farmer/crops/c1/timeline",None), ("POST","/api/v1/farmer/crops/c1/timeline",{"kind":"growth","date":"2026-01-01","revision":1}),
    ("GET","/api/v1/farmer/crops/c1/history",None),
])
def test_all_plants_endpoints_block_non_farmer(method,path,payload):
    client, _ = make_client("nursery")
    assert client.request(method, path, json=payload).status_code == 403

