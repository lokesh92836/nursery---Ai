import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.core.security import Principal, get_current_user


@pytest.mark.parametrize("role,status", [("farmer", 200), ("nursery", 403), ("nursery_worker", 403), ("agriculture_expert", 403), ("super_admin", 403)])
def test_farmer_route_requires_farmer_role(role, status):
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="test", role=role)
    assert TestClient(app).get("/api/v1/farmer/access").status_code == status


def test_farmer_route_requires_authentication():
    assert TestClient(create_app()).get("/api/v1/farmer/access").status_code == 401
