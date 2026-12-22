import base64
from fastapi.testclient import TestClient
from app.main import create_app
from app.core.security import Principal, get_current_user
from app.modules.nursery.router import get_nursery_repository
import app.modules.quality.router as quality


def test_quality_uses_owner_batch_and_validates_tray(monkeypatch):
    class Repo:
        def get_batch(self, uid, batch_id):
            if uid != "owner-a" or batch_id != "batch1": return None
            return {"id": "batch1", "crop": "Tomato", "variety": "Local", "sowing_date": "2026-01-01", "seed_quantity": 100, "germinated_count": 80, "plant_count": 75, "tray_count": 2, "plants_per_tray": 50, "growth_stage": "seedling", "status": "active", "section": "A"}
    app = create_app(); app.dependency_overrides[get_nursery_repository] = lambda: Repo()
    client = TestClient(app)
    image = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff" + b"sample").decode()
    payload = {"batch_id": "batch1", "tray_number": 2, "height_cm": 12.5, "leaf_count": 4, "image": image}
    assert client.post("/api/v1/quality/assess", json=payload).status_code == 401
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="other", role="nursery")
    assert client.post("/api/v1/quality/assess", json=payload).status_code == 404
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-a", role="farmer")
    assert client.post("/api/v1/quality/assess", json=payload).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-a", role="nursery")
    assert client.post("/api/v1/quality/assess", json={**payload, "tray_number": 3}).status_code == 422
    assert client.post("/api/v1/quality/assess", json={**payload, "image": "data:image/png;base64,not-valid"}).status_code == 422
    async def fake_vision(supplied_image, instruction):
        assert supplied_image == image
        assert '"crop": "Tomato"' in instruction
        assert '"plant_count": 75' in instruction
        assert '"tray_number": 2' in instruction
        return {"title": "Review", "assessment": "Mixed growth", "observations": ["Leaves visible"], "next_steps": ["Inspect plants"], "uncertainty": "Photo is limited"}
    monkeypatch.setattr(quality, "run_vision", fake_vision)
    response = client.post("/api/v1/quality/assess", json=payload)
    assert response.status_code == 200
    assert response.json()["result"]["title"] == "Review"
    assert response.json()["context"]["plant_count"] == 75
    assert "image" not in response.json()
