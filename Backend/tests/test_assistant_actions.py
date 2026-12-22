import json
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.assistant import router as assistant
from app.modules.nursery.router import get_nursery_repository


class Repo:
    def list_marketplace_listings(self, uid):
        assert uid == "owner1"
        return [{"batch_id": "batch1", "price_per_plant": 12, "published": True, "contact": "private"}]

    def list_records(self, uid, collection):
        assert uid == "owner1"
        if collection == "nursery_sheds":
            return [{"id": "shed1", "name": "North", "sections": ["A"]}]
        if collection == "nursery_batches":
            return [{"id": "batch1", "crop": "Tomato", "shed_id": "shed1", "section": "A"}]
        return []


def client_for(monkeypatch, response, role="nursery"):
    monkeypatch.setattr(assistant, "get_settings", lambda: SimpleNamespace(openrouter_api_key="key", openrouter_chat_model="model"))

    class ModelClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, *args, **kwargs):
            return SimpleNamespace(status_code=200, json=lambda: {"choices": [{"message": {"content": json.dumps(response)}}]})

    monkeypatch.setattr(assistant.httpx, "AsyncClient", ModelClient)
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner1", role=role)
    app.dependency_overrides[get_nursery_repository] = lambda: Repo()
    return TestClient(app)


def test_prepare_valid_space_without_writing(monkeypatch):
    client = client_for(monkeypatch, {"answer": "Ready", "action": {"type": "create_space", "payload": {"name": "North", "capacity": 100, "structure_type": "polyhouse", "sections": ["A"]}}})
    response = client.post("/api/v1/nursery-assistant/prepare-action", json={"message": "Add North polyhouse", "language": "en"})
    assert response.status_code == 200
    assert response.json()["action"]["payload"]["name"] == "North"


def test_listing_requires_explicit_visibility_and_owner_batch(monkeypatch):
    action = {"type": "save_listing", "payload": {"batch_id": "batch1", "price_per_plant": 10, "contact": "123"}}
    client = client_for(monkeypatch, {"answer": "Ready", "action": action})
    response = client.post("/api/v1/nursery-assistant/prepare-action", json={"message": "List tomatoes", "language": "en"})
    assert response.status_code == 200
    assert response.json()["action"] is None

    action["payload"].update({"published": True, "batch_id": "other"})
    response = client.post("/api/v1/nursery-assistant/prepare-action", json={"message": "Publish tomatoes", "language": "en"})
    assert response.json()["action"] is None


def test_farmer_cannot_prepare_nursery_actions(monkeypatch):
    client = client_for(monkeypatch, {"answer": "Ready", "action": None}, role="farmer")
    response = client.post("/api/v1/nursery-assistant/prepare-action", json={"message": "Add a shed", "language": "en"})
    assert response.status_code == 403


def test_tamil_and_kannada_action_and_speech_languages(monkeypatch):
    for language in ("ta", "kn"):
        client = client_for(monkeypatch, {"answer": "Please provide details", "action": None})
        response = client.post("/api/v1/nursery-assistant/prepare-action", json={"message": "Create a shed", "language": language})
        assert response.status_code == 200
        assert assistant.SpeechInput(text="Hello", language=language).language == language


def test_listing_context_excludes_private_contact():
    context = assistant.nursery_context(Repo(), "owner1", "my marketplace listings and prices")
    assert context["marketplace_listings"][0]["price_per_plant"] == 12
    assert context["marketplace_listings"][0]["crop"] == "Tomato"
    assert "contact" not in context["marketplace_listings"][0]


def test_update_preserves_existing_space_fields(monkeypatch):
    class SpaceRepo(Repo):
        def list_records(self, uid, collection):
            if collection == "nursery_sheds":
                return [{"id": "shed1", "name": "North", "capacity": 500, "sections": ["A"], "structure_type": "polyhouse"}]
            return super().list_records(uid, collection)
    client = client_for(monkeypatch, {"answer": "Ready", "action": {"type": "update_space", "payload": {"target_id": "shed1", "changes": {"capacity": 900}}}})
    client.app.dependency_overrides[get_nursery_repository] = lambda: SpaceRepo()
    response = client.post("/api/v1/nursery-assistant/prepare-action", json={"message": "Set North capacity to 900", "language": "en"})
    assert response.status_code == 200
    record = response.json()["action"]["payload"]["record"]
    assert record["capacity"] == 900
    assert record["name"] == "North" and record["sections"] == ["A"]
