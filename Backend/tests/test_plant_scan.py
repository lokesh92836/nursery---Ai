import base64
import json
from types import SimpleNamespace
from fastapi.testclient import TestClient
from app.core.security import Principal, get_current_user
from app.main import create_app
import app.modules.plant_scan.router as scan_module


def test_scan_auth_validation_and_provider_response(monkeypatch):
    app = create_app()
    client = TestClient(app)
    jpeg = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff" + b"test image").decode()
    assert client.post("/api/v1/plant-scan", json={"scan_type": "plant", "image": jpeg}).status_code == 401
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="test")
    monkeypatch.setattr(scan_module, "get_settings", lambda: SimpleNamespace(openrouter_api_key="test-secret", openrouter_vision_model="test-vision"))
    assert client.post("/api/v1/plant-scan", json={"scan_type": "plant", "image": "data:image/png;base64,invaliddata"}).status_code == 422
    result = {"title": "Possible tomato", "assessment": "A leafy plant", "observations": ["Green leaves"], "next_steps": ["Check leaves"], "uncertainty": "Not certain"}
    class Response:
        status_code = 200
        def json(self): return {"choices": [{"message": {"content": json.dumps(result)}}]}
    class FakeClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            assert kwargs["json"]["messages"][0]["content"][1]["image_url"]["url"] == jpeg
            return Response()
    monkeypatch.setattr(scan_module.httpx, "AsyncClient", FakeClient)
    response = client.post("/api/v1/plant-scan", json={"scan_type": "plant", "image": jpeg})
    assert response.status_code == 200
    assert response.json() == result
    Response.status_code = 401
    response = client.post("/api/v1/plant-scan", json={"scan_type": "disease", "image": jpeg})
    assert response.status_code == 502
    assert "test-secret" not in response.text

    Response.status_code = 404
    response = client.post("/api/v1/plant-scan", json={"scan_type": "plant", "image": jpeg})
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "scan_model_unavailable"
    Response.status_code = 402
    response = client.post("/api/v1/plant-scan", json={"scan_type": "plant", "image": jpeg})
    assert response.json()["error"]["code"] == "scan_provider_credits"
