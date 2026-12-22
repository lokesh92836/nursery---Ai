import base64
import json
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.assistant import router as assistant_module
from app.modules.assistant.knowledge_base import retrieve_kb_chunks
from app.modules.farmer.router import get_farmer_repository
from app.modules.nursery.router import get_nursery_repository
from app.modules.quality import router as quality_module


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

    def get(self):
        return Snap(self.db.records.get(self.path), self.id)

    def set(self, data):
        self.db.records[self.path] = dict(data)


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


def test_quality_persistence_and_listing(monkeypatch):
    db = FakeDB()

    class Repo:
        def get_batch(self, uid, batch_id):
            if uid != "owner1" or batch_id != "batch1":
                return None
            return {
                "id": "batch1", "crop": "Tomato", "variety": "Arka", "sowing_date": "2026-03-01",
                "seed_quantity": 200, "germinated_count": 180, "plant_count": 170,
                "tray_count": 4, "plants_per_tray": 50, "growth_stage": "seedling",
                "status": "active", "section": "A", "is_sample": False,
            }

    async def fake_vision(supplied_image, instruction):
        return {
            "title": "Healthy plugs",
            "assessment": "Uniform stem thickness observed.",
            "observations": ["Even emergence", "Deep green foliage"],
            "next_steps": ["Continue balanced misting"],
            "uncertainty": "Photo only covers selected tray.",
        }

    monkeypatch.setattr(quality_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(quality_module, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(quality_module, "run_vision", fake_vision)

    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner1", role="nursery")
    app.dependency_overrides[get_nursery_repository] = lambda: Repo()
    client = TestClient(app)

    image = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff" + b"sample").decode()
    res = client.post("/api/v1/quality/assess", json={
        "batch_id": "batch1", "tray_number": 2, "height_cm": 11.2, "leaf_count": 4,
        "image": image, "save": True, "photo_file_id": "file123",
    })
    assert res.status_code == 200
    body = res.json()
    assert body["saved"] is True
    assert body["assessment_id"]

    hist = client.get("/api/v1/quality/batches/batch1/assessments")
    assert hist.status_code == 200
    items = hist.json()
    assert len(items) == 1
    assert items[0]["tray_number"] == 2
    assert items[0]["photo_file_id"] == "file123"
    assert items[0]["assessment"]["title"] == "Healthy plugs"


def test_ready_date_prediction_and_germination_estimate():
    class Repo:
        def get_batch(self, uid, batch_id):
            return {
                "id": "bactive", "crop": "Tomato", "variety": "Arka",
                "sowing_date": "2026-04-01", "growth_stage": "germination",
                "seed_quantity": 1000, "germinated_count": 880, "plant_count": 860,
                "status": "active", "is_sample": False,
            }

        def history(self, uid, batch_id):
            return [{"changed_at": "2026-04-06T09:00:00Z", "current": {"growth_stage": "germination", "plant_count": 860, "germinated_count": 880}}]

        def list_records(self, uid, name):
            if name == "nursery_batches":
                return [
                    {
                        "id": "closed1", "crop": "Tomato", "sowing_date": "2026-01-01",
                        "expected_ready_date": "2026-01-29", "seed_quantity": 500,
                        "germinated_count": 450, "plant_count": 410, "status": "closed", "is_sample": False,
                    },
                    {
                        "id": "closed2", "crop": "Tomato", "sowing_date": "2026-02-01",
                        "expected_ready_date": "2026-03-03", "seed_quantity": 1000,
                        "germinated_count": 900, "plant_count": 810, "status": "closed", "is_sample": False,
                    },
                    {
                        "id": "sample1", "crop": "Tomato", "sowing_date": "2026-01-01",
                        "expected_ready_date": "2026-04-01", "seed_quantity": 100,
                        "germinated_count": 10, "plant_count": 5, "status": "closed", "is_sample": True,
                    },
                ]
            if name == "nursery_seed_lots":
                return [{"id": "lot1", "crop": "Tomato", "grade": "A", "germination_rate": 94.0}]
            return []

    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner1", role="nursery")
    app.dependency_overrides[get_nursery_repository] = lambda: Repo()
    client = TestClient(app)

    pred_res = client.get("/api/v1/nursery/batches/bactive/prediction")
    assert pred_res.status_code == 200
    pred = pred_res.json()
    assert pred["is_estimate"] is True
    assert pred["sample_batches_used"] == 2  # Sample batch strictly excluded!
    assert pred["predicted_ready_date"] <= pred["range_end"]
    assert pred["range_start"] <= pred["predicted_ready_date"]

    est_res = client.post("/api/v1/nursery/batches/estimate-germination", json={
        "crop": "Tomato",
        "variety": "Arka",
        "seed_lot_id": "lot1",
        "sowing_date": "2026-07-10",
        "seasonal_suitability": "Kharif",
        "seed_quantity": 1000,
    })
    assert est_res.status_code == 200
    est = est_res.json()
    assert est["is_estimate"] is True
    assert est["sample_batches_used"] == 2
    assert 85.0 <= est["expected_germination_pct"] <= 99.0
    assert est["expected_surviving_plants"] > 700


def test_grounded_knowledge_base_citations_and_chat_response(monkeypatch):
    chunks = retrieve_kb_chunks("How do I prevent damping off in cocopeat pro-tray seedlings?", top_k=3)
    assert len(chunks) >= 1
    assert chunks[0]["source_name"]
    assert chunks[0]["source_url"].startswith("https://")

    class Repo:
        def list_records(self, uid, name):
            return []

        def get_irrigation_plan(self, uid, shed_id):
            return {"lines": []}

        def get_layout(self, uid):
            return None

    monkeypatch.setattr(assistant_module, "get_settings", lambda: SimpleNamespace(
        openrouter_api_key="test-key", openrouter_chat_model="chat-m", openrouter_vision_model="vis-m"
    ))

    class Resp:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": "Sanitize trays and avoid over-watering (ICAR-IIHR)."}}]}

    class Client:
        def __init__(self, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, url, **kw):
            sys_msg = kw["json"]["messages"][0]["content"]
            assert "knowledge_base_references" in sys_msg
            context_json = json.loads(sys_msg.split("Retrieved nursery page guidance and account records follow as JSON: ", 1)[1])
            assert len(context_json["knowledge_base_references"]) >= 1
            return Resp()

    monkeypatch.setattr(assistant_module.httpx, "AsyncClient", Client)

    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner1", role="nursery")
    app.dependency_overrides[get_nursery_repository] = lambda: Repo()
    app.dependency_overrides[get_farmer_repository] = lambda: None
    client = TestClient(app)

    res = client.post("/api/v1/nursery-assistant", json={
        "message": "How do I prevent damping off in nursery plug trays?",
        "language": "en",
        "history": [],
    })
    assert res.status_code == 200
    body = res.json()
    assert len(body["citations"]) >= 1
    assert body["citations"][0]["source_url"].startswith("https://")
