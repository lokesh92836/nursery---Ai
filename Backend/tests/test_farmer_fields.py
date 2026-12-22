import pytest
from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.farmer.router import get_farmer_repository


class Fields:
    def __init__(self):
        self.saved = []
    def list_fields(self, uid):
        return [item for item in self.saved if item["owner"] == uid]
    def save_field(self, uid, payload, field_id=None):
        item = {"owner": uid, "id": field_id or "one", **payload.model_dump(mode="json")}
        self.saved.append(item)
        return item


@pytest.fixture
def client():
    app = create_app()
    repo = Fields()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer-1", role="farmer")
    app.dependency_overrides[get_farmer_repository] = lambda: repo
    return TestClient(app)


def field(**changes):
    return {"name": "North field", "water_source": "borewell", "boundary": [{"lat": 16, "lng": 80}, {"lat": 16, "lng": 80.001}, {"lat": 16.001, "lng": 80.001}, {"lat": 16.001, "lng": 80}], **changes}


def test_farmer_field_round_trip_and_user_scope(client):
    response = client.post("/api/v1/farmer/fields", json=field(crops=[{"season": "Kharif", "crop": "Tomato", "plot": "A"}]))
    assert response.status_code == 201
    assert response.json()["owner"] == "farmer-1"
    assert client.get("/api/v1/farmer/fields").json()[0]["crops"][0]["crop"] == "Tomato"


@pytest.mark.parametrize("points", [[], [{"lat": 16, "lng": 80}] * 3, [{"lat": 16, "lng": 80}, {"lat": 16.001, "lng": 80.001}, {"lat": 16, "lng": 80.001}, {"lat": 16.001, "lng": 80}]])
def test_invalid_boundaries_are_rejected(client, points):
    assert client.post("/api/v1/farmer/fields", json=field(boundary=points)).status_code == 422


def test_non_farmer_cannot_read_or_create_fields():
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="other", role="nursery")
    app.dependency_overrides[get_farmer_repository] = Fields
    client = TestClient(app)
    assert client.get("/api/v1/farmer/fields").status_code == 403
    assert client.post("/api/v1/farmer/fields", json=field()).status_code == 403


def test_known_boundary_area():
    from app.modules.farmer.router import FieldInput, polygon_area
    area = polygon_area(FieldInput(**field()).boundary)
    assert 11800 < area < 12000
