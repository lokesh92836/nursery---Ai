import base64
from datetime import date, timedelta
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.ml.models import forecast_horticulture_demand, predict_batch_ready_ml
from app.modules.ml.router import get_ml_db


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


def test_ml_quantile_switches_from_coldstart_at_30_closed_batches():
    batch = {
        "id": "b-now",
        "crop": "Tomato",
        "variety": "Arka",
        "sowing_date": "2026-12-01",
        "growth_stage": "germination",
        "seed_quantity": 500,
        "germinated_count": 460,
        "plant_count": 450,
        "status": "active",
        "is_sample": False,
    }
    shed = {"structure_type": "polyhouse"}
    seed_lot = {"grade": "A", "germination_rate": 93.0}

    # <30 closed batches -> cold start hybrid
    few_peers = [
        {
            "id": f"c{i}",
            "crop": "Tomato",
            "sowing_date": "2026-09-01",
            "expected_ready_date": "2026-09-29",
            "status": "closed",
            "is_sample": False,
        }
        for i in range(5)
    ]
    res_cold = predict_batch_ready_ml(batch, [], few_peers, shed=shed, seed_lot=seed_lot, today=date(2026, 12, 8))
    assert res_cold["cold_start_mode"] is True
    assert "hybrid" in res_cold["model_version"]
    assert any("Structure" in c["feature"] for c in res_cold["feature_contributions"])

    # >=30 closed batches -> quantile regression model
    many_peers = [
        {
            "id": f"m{i}",
            "crop": "Tomato",
            "sowing_date": "2026-08-01",
            "expected_ready_date": (date(2026, 8, 1) + timedelta(days=26 + (i % 5))).isoformat(),
            "status": "closed",
            "is_sample": False,
        }
        for i in range(32)
    ]
    res_ml = predict_batch_ready_ml(batch, [], many_peers, shed=shed, seed_lot=seed_lot, today=date(2026, 12, 8))
    assert res_ml["cold_start_mode"] is False
    assert res_ml["model_type"] == "ml_quantile_regression"
    assert res_ml["training_samples_count"] == 32


def test_ml_seasonal_demand_forecast_and_mape():
    batches = [
        {"id": "b1", "crop": "Tomato", "status": "active", "plant_count": 300, "is_sample": False},
        {"id": "bs", "crop": "Chilli", "status": "active", "plant_count": 9999, "is_sample": True},
    ]
    n_orders = [
        {"batch_id": "b1", "quantity": 400, "status": "fulfilled", "updated_at": "2026-10-05T10:00:00Z"},
        {"batch_id": "b1", "quantity": 500, "status": "fulfilled", "updated_at": "2026-10-12T10:00:00Z"},
        {"batch_id": "b1", "quantity": 550, "status": "fulfilled", "updated_at": "2026-10-19T10:00:00Z"},
        {"batch_id": "bs", "quantity": 8000, "status": "fulfilled", "updated_at": "2026-10-20T10:00:00Z"},
    ]
    out = forecast_horticulture_demand(batches, n_orders, [], today=date(2026, 11, 1))
    assert out["weeks_of_history"] == 3
    assert out["mape_pct"] is not None
    assert len(out["weekly_forecast"]) == 4
    assert all(r["crop"] != "Chilli" for r in out["sowing_recommendations"])


def test_expert_active_learning_escalation_and_decision(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()
    db = FakeDB()
    app = create_app()
    app.dependency_overrides[get_ml_db] = lambda: db

    # Nursery escalates scan
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    client = TestClient(app)
    esc = client.post(
        "/api/v1/ml/expert-reviews/escalate",
        json={
            "source_type": "quality_assessment",
            "subject": "Tomato Pro-Tray Batch #41",
            "batch_id": "b41",
            "classifier_label": "Early Chlorosis / Nutrient Stress Watch",
            "classifier_confidence": 0.61,
            "ai_draft": "Observed lower leaf yellowing on 4 trays.",
        },
    )
    assert esc.status_code == 201
    review_id = esc.json()["id"]

    # Agriculture expert reviews and corrects label
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="expert-1", role="agriculture_expert", email="expert@test.com")
    queue = client.get("/api/v1/ml/expert-reviews").json()
    assert len(queue) == 1
    dec = client.post(
        f"/api/v1/ml/expert-reviews/{review_id}/decide",
        json={
            "decision": "corrected",
            "verified_label": "Iron/Magnesium Chlorosis",
            "expert_notes": "Check cocopeat pH; foliar chelate if pH > 6.8.",
        },
    )
    assert dec.status_code == 200
    assert dec.json()["status"] == "Corrected Label"
    assert dec.json()["active_learning_ready"] is True
    assert client.get("/api/v1/ml/models").json()["expert_labeled_samples"] == 1

    jpeg = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff" + b"leaf-sample").decode()
    cls_res = client.post("/api/v1/ml/classify-seedling", json={"image": jpeg})
    assert cls_res.status_code == 200
    assert cls_res.json()["model_version"] == "horti-leaf-edge-v2.0"
