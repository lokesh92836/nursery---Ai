from fastapi.testclient import TestClient
from app.main import create_app
from app.core.security import Principal, get_current_user
from app.modules.nursery.router import get_nursery_repository


def test_irrigation_plan_access_and_schedule_validation():
    class Repo:
        data = {}
        def get_irrigation_plan(self, uid, shed_id): return self.data.get((uid, shed_id), {"lines": []})
        def save_irrigation_plan(self, uid, shed_id, data): self.data[(uid, shed_id)] = data; return data
    repo = Repo(); app = create_app(); app.dependency_overrides[get_nursery_repository] = lambda: repo
    client = TestClient(app)
    line = {"id": "l1", "name": "North", "start": {"x": .1, "y": .2}, "end": {"x": .8, "y": .2}, "batch_id": None, "emitter_count": 10, "emitter_flow_lph": 2, "minutes_per_cycle": 15, "cycles_per_day": 2, "start_time": "08:00", "interval_minutes": 240}
    assert client.get("/api/v1/nursery/sheds/shed1/irrigation").status_code == 401
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="a", role="nursery")
    assert client.put("/api/v1/nursery/sheds/shed1/irrigation", json={"lines": [line]}).status_code == 200
    assert client.get("/api/v1/nursery/sheds/shed1/irrigation").json()["lines"][0]["interval_minutes"] == 240
    assert client.put("/api/v1/nursery/sheds/shed1/irrigation", json={"lines": [{**line, "interval_minutes": None}]}).status_code == 422
    assert client.put("/api/v1/nursery/sheds/shed1/irrigation", json={"lines": [{**line, "start_time": "23:00"}]}).status_code == 422
    assert client.put("/api/v1/nursery/sheds/shed1/irrigation", json={"lines": [{**line, "start": {"x": 2, "y": 0}}]}).status_code == 422
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="b", role="nursery")
    assert client.get("/api/v1/nursery/sheds/shed1/irrigation").json() == {"lines": []}
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="f", role="farmer")
    assert client.get("/api/v1/nursery/sheds/shed1/irrigation").status_code == 403
