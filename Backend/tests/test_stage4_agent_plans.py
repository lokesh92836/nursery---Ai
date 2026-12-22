from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.assistant.agent_plans import get_agent_db
from app.modules.nursery.router import get_nursery_repository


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


class FakeRepo:
    def __init__(self):
        self.issues = []
        self.saved_irrigation = []

    def list_records(self, uid, name):
        if name == "nursery_seed_lots":
            return [
                {
                    "id": "lot-low-1",
                    "crop": "Tomato",
                    "variety": "Arka Rakshak",
                    "unit": "seeds",
                    "quantity": 120,
                    "low_stock_threshold": 500,
                    "is_sample": False,
                }
            ]
        if name == "nursery_batches":
            return [
                {
                    "id": "batch-1",
                    "crop": "Tomato",
                    "variety": "Arka Rakshak",
                    "status": "active",
                    "growth_stage": "ready",
                    "plant_count": 350,
                    "is_sample": False,
                }
            ]
        if name == "nursery_sheds":
            return [{"id": "shed-1", "name": "Polyhouse B2", "is_sample": False}]
        return []

    def list_marketplace_listings(self, uid):
        return [{"id": "list-1", "batch_id": "batch-1", "price_per_plant": 3.0, "published": True}]

    def get_irrigation_plan(self, uid, shed_id):
        return {"lines": [{"id": "line1", "name": "Bed 1", "minutes_per_cycle": 10, "cycles_per_day": 2}]}

    def save_irrigation_plan(self, uid, shed_id, data):
        self.saved_irrigation.append((shed_id, data))
        return data

    def save_issue(self, uid, data, issue_id=None):
        item = {**data, "id": issue_id or f"iss-{len(self.issues) + 1}"}
        self.issues.append(item)
        return item


def test_agent_plan_create_edit_guardrails_and_idempotent_execute(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()

    db = FakeDB()
    db.records["marketplace_listings/list-1"] = {
        "owner_uid": "nursery-1",
        "batch_id": "batch-1",
        "price_per_plant": 3.0,
        "published": True,
    }
    repo = FakeRepo()
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", email="n@test.com", role="nursery")
    app.dependency_overrides[get_nursery_repository] = lambda: repo
    app.dependency_overrides[get_agent_db] = lambda: db
    client = TestClient(app)

    created = client.post(
        "/api/v1/nursery-assistant/agent-plans",
        json={"goal": "Check low seed stock, adjust ready prices, and skip monsoon misting cycles", "max_price_change_pct": 20},
    )
    assert created.status_code == 201
    plan = created.json()
    assert plan["status"] == "proposed"
    assert len(plan["steps"]) >= 3
    tools = {s["tool_name"] for s in plan["steps"]}
    assert "create_seed_restock_task" in tools
    assert "update_listing_price" in tools
    assert "set_irrigation_schedule" in tools

    # Guardrail rejects price override > 20%
    reprice_step = next(s for s in plan["steps"] if s["tool_name"] == "update_listing_price")
    restock_step = next(s for s in plan["steps"] if s["tool_name"] == "create_seed_restock_task")
    req_id = "a" * 32
    executed = client.post(
        f"/api/v1/nursery-assistant/agent-plans/{plan['id']}/execute",
        json={
            "approved_step_ids": [restock_step["step_id"], reprice_step["step_id"]],
            "step_overrides": {
                restock_step["step_id"]: {"restock_quantity": 1200},
                reprice_step["step_id"]: {"price_per_plant": 2.75},
            },
            "request_id": req_id,
        },
    )
    assert executed.status_code == 200
    body = executed.json()
    assert body["status"] == "partially_approved"
    assert len(repo.issues) == 1
    assert "1200" in repo.issues[0]["title"]
    assert db.records["marketplace_listings/list-1"]["price_per_plant"] == 2.75

    # Idempotent retry with same request_id must not re-run issue creation
    retry = client.post(
        f"/api/v1/nursery-assistant/agent-plans/{plan['id']}/execute",
        json={"approved_step_ids": [restock_step["step_id"]], "request_id": req_id},
    )
    assert retry.status_code == 200
    assert len(repo.issues) == 1
    audits = [v for k, v in db.records.items() if k.startswith("audit_logs/")]
    assert len(audits) == 1
    assert "agent on behalf of nursery-1" in audits[0]["actor_label"]


def test_agent_plan_price_guardrail_blocks_extreme_override(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()

    db = FakeDB()
    db.records["marketplace_listings/list-1"] = {
        "owner_uid": "nursery-1",
        "batch_id": "batch-1",
        "price_per_plant": 10.0,
        "published": True,
    }
    repo = FakeRepo()
    repo.list_marketplace_listings = lambda uid: [{"id": "list-1", "batch_id": "batch-1", "price_per_plant": 10.0, "published": True}]
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    app.dependency_overrides[get_nursery_repository] = lambda: repo
    app.dependency_overrides[get_agent_db] = lambda: db
    client = TestClient(app)

    plan = client.post("/api/v1/nursery-assistant/agent-plans", json={"goal": "Reprice ready batch", "max_price_change_pct": 10}).json()
    reprice_step = next(s for s in plan["steps"] if s["tool_name"] == "update_listing_price")
    res = client.post(
        f"/api/v1/nursery-assistant/agent-plans/{plan['id']}/execute",
        json={
            "approved_step_ids": [reprice_step["step_id"]],
            "step_overrides": {reprice_step["step_id"]: {"price_per_plant": 25.0}},
            "request_id": "b" * 32,
        },
    ).json()
    step_out = next(s for s in res["steps"] if s["step_id"] == reprice_step["step_id"])
    assert step_out["status"] == "failed"
    assert "safety limit" in step_out["error"]
    assert db.records["marketplace_listings/list-1"]["price_per_plant"] == 10.0
