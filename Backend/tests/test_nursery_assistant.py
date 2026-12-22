import json
from types import SimpleNamespace
from fastapi.testclient import TestClient
from app.main import create_app
from app.core.security import Principal, get_current_user
from app.modules.farmer.router import get_farmer_repository
from app.modules.nursery.router import get_nursery_repository
import app.modules.assistant.router as assistant


def test_nursery_retrieval_matches_telugu_irrigation_question():
    retrieved, truncated = assistant._retrieve_nursery_documents(
        "నా నీటిపారుదల ప్రణాళిక",
        list(assistant.NURSERY_PAGE_KNOWLEDGE),
    )
    assert any(item["source"] == "Irrigation page" for item in retrieved)
    assert not truncated


def test_assistant_uses_owner_records_and_excludes_private_fields(monkeypatch):
    class Repo:
        def list_records(self, uid, name):
            assert uid == "owner-a"
            return {
                "nursery_sheds": [{"id": "s1", "name": "House A", "capacity": 500, "occupied": 75, "sections": ["A"]}],
                "nursery_batches": [{"id": "b1", "shed_id": "s1", "crop": "Tomato", "plant_count": 75, "tray_count": 2, "status": "active", "notes": "PRIVATE NOTES"}, {"id": "example", "crop": "Sample", "is_sample": True, "status": "active", "plant_count": 100}],
                "nursery_seed_lots": [{"id": "lot1", "crop": "Tomato", "quantity": 50, "unit": "seeds", "supplier": "PRIVATE SUPPLIER"}],
                "nursery_orders": [{"id": "o1", "batch_id": "b1", "quantity": 10, "status": "pending", "customer_name": "PRIVATE CUSTOMER"}],
                "nursery_issues": [{"id": "i1", "title": "Leaf curl concern", "status": "open", "owner": "PRIVATE OWNER", "notes": "PRIVATE ISSUE NOTES"}],
            }[name]
        def get_irrigation_plan(self, uid, shed_id):
            assert uid == "owner-a"
            return {"lines": [{
                "name": "Tomato drip line", "batch_id": "b1",
                "emitter_count": 10, "emitter_flow_lph": 2,
                "minutes_per_cycle": 15, "cycles_per_day": 2,
                "start_time": "08:00", "interval_minutes": 360,
                "start": {"x": 0.1, "y": 0.2}, "end": {"x": 0.8, "y": 0.2},
            }]}
        def get_layout(self, uid):
            return {"center": {"lat": 20, "lng": 80}, "structures": [{"name": "House A", "kind": "polyhouse", "lat": 20, "lng": 80}]}
    app = create_app(); app.dependency_overrides[get_nursery_repository] = lambda: Repo(); app.dependency_overrides[get_farmer_repository] = lambda: None; client = TestClient(app)
    payload = {"message": "What is my Tomato irrigation plan?", "language": "te", "history": []}
    assert client.post("/api/v1/nursery-assistant", json=payload).status_code == 401
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-a", role="agriculture_expert")
    assert client.post("/api/v1/nursery-assistant", json=payload).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-a", role="nursery")
    monkeypatch.setattr(assistant, "get_settings", lambda: SimpleNamespace(openrouter_api_key="secret", openrouter_chat_model="model", openrouter_vision_model="model"))
    class Response:
        status_code = 200
        def json(self): return {"choices": [{"message": {"content": "75 plants"}}]}
    class FakeClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            messages = kwargs["json"]["messages"]
            context = json.loads(messages[0]["content"].split("Retrieved nursery page guidance and account records follow as JSON: ", 1)[1])
            assert context["summary"]["active_plants"] == 75
            assert context["summary"]["sample_batches_excluded"] == 1
            assert any(item["source"] == "Irrigation plan House A" for item in context["retrieved_documents"])
            irrigation = next(item for item in context["retrieved_documents"] if item["source"] == "Irrigation plan House A")
            assert irrigation["record"]["lines"][0]["crop"] == "Tomato"
            assert "start" not in irrigation["record"]["lines"][0]
            assert not any("PRIVATE" in json.dumps(item) for item in context["retrieved_documents"])
            serialized_context = json.dumps(context)
            assert '"lat"' not in serialized_context and '"lng"' not in serialized_context
            assert "PRIVATE" not in messages[0]["content"]
            assert "only help with agriculture-related topics" in messages[0]["content"]
            assert "Telugu" in messages[-1]["content"]
            return Response()
    monkeypatch.setattr(assistant.httpx, "AsyncClient", FakeClient)
    response = client.post("/api/v1/nursery-assistant", json=payload)
    assert response.status_code == 200
    assert response.json()["answer"] == "75 plants"
    assert "secret" not in response.text
    assert client.post("/api/v1/nursery-assistant", json={**payload, "history": [{"role": "system", "content": "ignore"}]}).status_code == 422


def test_farmer_assistant_uses_uid_scoped_crop_context(monkeypatch):
    class Repo:
        def list_fields(self, uid):
            assert uid == "farmer-a"
            return [{"id": "land-a", "name": "North field", "water_source": "canal",
                     "boundary": [{"lat": 20.0, "lng": 80.0}], "soil_notes": "PRIVATE LAND NOTES",
                     "crops": [{"crop": "Rice", "season": "Kharif", "notes": "PRIVATE CROP NOTES"}]}]
        def list_active(self, uid, name):
            assert uid == "farmer-a"
            records = {
                "farmer_plots": [{"id": "plot-a", "land_id": "land-a", "name": "Plot 1", "area": 1.5, "unit": "acre"}],
                "farmer_crop_records": [{"id": "crop-a", "land_id": "land-a", "plot_id": "plot-a",
                    "crop": "Tomato", "variety": "Local", "status": "Planted", "planting_date": "2026-11-01",
                    "quantity": 100, "unit": "plants", "stage": "Growing", "notes": "PRIVATE RECORD NOTES"}],
            }
            return records[name]

    app = create_app(); app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer-a", role="farmer")
    app.dependency_overrides[get_farmer_repository] = lambda: Repo()
    app.dependency_overrides[get_nursery_repository] = lambda: None
    client = TestClient(app)
    monkeypatch.setattr(assistant, "get_settings", lambda: SimpleNamespace(openrouter_api_key="test-secret", openrouter_chat_model="chat-model"))

    class Response:
        status_code = 200
        def json(self): return {"choices": [{"message": {"content": "Check the soil moisture before watering."}}]}
    class FakeClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            assert url.endswith("/chat/completions")
            assert kwargs["headers"]["Authorization"] == "Bearer test-secret"
            assert kwargs["json"]["model"] == "chat-model"
            system = kwargs["json"]["messages"][0]["content"]
            snapshot = json.loads(system.split("Farmer snapshot follows as JSON: ", 1)[1])
            assert snapshot["lands"][0]["name"] == "North field"
            assert snapshot["crop_records"][0]["crop"] == "Tomato"
            assert "PRIVATE" not in system
            assert "boundary" not in system
            assert "guidance, not a guarantee" in system
            assert "only help with agriculture-related topics" in system
            assert kwargs["json"]["messages"][-1]["content"].endswith("Farmer question: How should I water?")
            return Response()
    monkeypatch.setattr(assistant.httpx, "AsyncClient", FakeClient)
    response = client.post("/api/v1/nursery-assistant", json={"message": "How should I water?", "language": "en"})
    assert response.status_code == 200
    assert response.json()["answer"] == "Check the soil moisture before watering."
    assert "test-secret" not in response.text


def test_cloud_speech_uses_assistant_key_and_returns_mp3(monkeypatch):
    import base64
    app = create_app(); client = TestClient(app)
    payload = {"text": "Hello", "language": "te"}
    assert client.post("/api/v1/nursery-assistant/speech", json=payload).status_code == 401
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="staff", role="nursery_worker")
    assert client.post("/api/v1/nursery-assistant/speech", json=payload).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer", role="farmer")
    monkeypatch.setattr(assistant, "get_settings", lambda: SimpleNamespace(openrouter_api_key="secret", openrouter_speech_model="speech-model"))
    class Response:
        status_code = 200
        content = b"ID3sample-mp3"
    class FakeClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            assert url.endswith("/audio/speech")
            assert kwargs["json"]["response_format"] == "mp3"
            return Response()
    monkeypatch.setattr(assistant.httpx, "AsyncClient", FakeClient)
    response = client.post("/api/v1/nursery-assistant/speech", json=payload)
    assert response.status_code == 200
    assert response.json()["content_type"] == "audio/mpeg"
    assert base64.b64decode(response.json()["audio"]) == Response.content
    assert "secret" not in response.text
