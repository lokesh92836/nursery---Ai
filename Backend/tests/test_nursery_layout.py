from fastapi.testclient import TestClient
from app.main import create_app
from app.core.security import Principal, get_current_user
from app.modules.nursery.router import get_nursery_repository


def test_layout_is_user_scoped_and_validated():
    class Repo:
        data = {}
        def get_layout(self, uid): return self.data.get(uid)
        def save_layout(self, uid, data): self.data[uid] = data; return data
    repo = Repo()
    app = create_app()
    app.dependency_overrides[get_nursery_repository] = lambda: repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-a", role="nursery")
    client = TestClient(app)
    payload = {"center": {"lat": 17.4, "lng": 78.5}, "zoom": 17, "boundary": [{"lat": 17.4, "lng": 78.5}, {"lat": 17.41, "lng": 78.5}, {"lat": 17.4, "lng": 78.51}], "structures": [{"id": "one", "name": "House", "kind": "polyhouse", "shed_id": "s1", "lat": 17.4, "lng": 78.5, "width": 20, "height": 10, "rotation": 30}]}
    assert client.put("/api/v1/nursery/layout", json=payload).status_code == 200
    saved = client.get("/api/v1/nursery/layout").json()
    assert saved["structures"][0]["corners"] == []
    polygon = [{"lat": 17.4, "lng": 78.5}, {"lat": 17.401, "lng": 78.5}, {"lat": 17.4, "lng": 78.501}]
    outlined = {**payload, "structures": [{**payload["structures"][0], "corners": polygon}]}
    assert client.put("/api/v1/nursery/layout", json=outlined).json()["structures"][0]["corners"] == polygon
    assert client.get("/api/v1/nursery/layout").json()["structures"][0]["corners"] == polygon
    incomplete = {**payload, "structures": [{**payload["structures"][0], "corners": polygon[:2]}]}
    assert client.put("/api/v1/nursery/layout", json=incomplete).status_code == 422
    invalid = {**payload, "structures": [{**payload["structures"][0], "width": -5}]}
    assert client.put("/api/v1/nursery/layout", json=invalid).status_code == 422
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="owner-b", role="nursery")
    assert client.get("/api/v1/nursery/layout").json() is None
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="farmer", role="farmer")
    assert client.get("/api/v1/nursery/layout").status_code == 403
