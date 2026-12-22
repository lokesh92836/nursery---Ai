from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import Principal, get_current_user
from app.main import create_app
import app.modules.marketplace.orders as mp_orders
import app.modules.marketplace.plant_requests as mp_requests
from app.modules.notifications.repository import NotificationDeviceRepository
from app.modules.notifications.router import get_device_repository
from app.modules.notifications.service import PushNotificationService
import app.modules.notifications.service as notif_service
import app.modules.nursery.repository as nursery_repo_mod
from app.modules.nursery.repository import NurseryRepository
import app.modules.nursery.router as nursery_router


class Snap:
    def __init__(self, value, doc_id=None):
        self.value = dict(value) if value is not None else None
        self.exists = value is not None
        self.id = doc_id

    def to_dict(self):
        return dict(self.value) if self.value is not None else None


class FakeDoc:
    def __init__(self, db, path):
        self.db = db
        self.path = path

    def collection(self, name):
        return FakeCol(self.db, f"{self.path}/{name}")

    def get(self, transaction=None):
        return Snap(self.db.records.get(self.path), self.path.rsplit("/", 1)[-1])

    def set(self, data):
        self.db.records[self.path] = dict(data)

    def create(self, data):
        self.db.records[self.path] = dict(data)

    def delete(self):
        self.db.records.pop(self.path, None)


class FakeCol:
    def __init__(self, db, path):
        self.db = db
        self.path = path

    def document(self, name):
        return FakeDoc(self.db, f"{self.path}/{name}")

    def stream(self, transaction=None):
        prefix = self.path + "/"
        return [
            Snap(val, path[len(prefix):])
            for path, val in self.db.records.items()
            if path.startswith(prefix) and "/" not in path[len(prefix):]
        ]


class FakeTx:
    def __init__(self, db):
        self.db = db

    def set(self, ref, data):
        self.db.records[ref.path] = dict(data)

    def update(self, ref, data):
        self.db.records[ref.path].update(data)

    def delete(self, ref):
        self.db.records.pop(ref.path, None)


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return FakeCol(self, name)

    def transaction(self):
        return FakeTx(self)


def test_batch_revision_optimistic_locking(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(nursery_repo_mod, "get_firestore_client", lambda: db)
    monkeypatch.setattr(nursery_repo_mod, "ensure_database_writes_enabled", lambda: None)
    monkeypatch.setattr(nursery_repo_mod.firestore, "transactional", lambda fn: fn)
    repo = NurseryRepository()

    shed = repo.create_shed("owner-a", {"name": "House A", "capacity": 100, "sections": ["A"], "photo_file_ids": []})
    batch_data = {
        "crop": "Tomato",
        "variety": "Arka",
        "sowing_date": "2026-01-01",
        "seed_quantity": 50,
        "germinated_count": 40,
        "plant_count": 30,
        "growth_stage": "seedling",
        "shed_id": shed["id"],
        "section": "A",
        "status": "active",
        "photo_file_ids": [],
        "notes": "",
    }
    created = repo.save_batch("owner-a", None, batch_data, creating=True)
    assert created["revision"] == 1

    updated = repo.save_batch("owner-a", created["id"], {**batch_data, "plant_count": 28, "revision": 1})
    assert updated["revision"] == 2

    with pytest.raises(AppError) as conflict:
        repo.save_batch("owner-a", created["id"], {**batch_data, "plant_count": 25, "revision": 1})
    assert conflict.value.code == "batch_changed"
    assert conflict.value.status_code == 409

    order = repo.create_order("owner-a", {"batch_id": created["id"], "customer_name": "Buyer", "quantity": 5, "notes": ""})
    repo.fulfill_order("owner-a", order["id"])
    assert db.records[f"users/owner-a/nursery_batches/{created['id']}"]["revision"] == 3


def test_device_registration_list_and_delete(monkeypatch):
    import app.modules.notifications.repository as repo_mod

    db = FakeDB()
    monkeypatch.setattr(repo_mod, "get_firestore_client", lambda: db)
    monkeypatch.setattr(repo_mod, "ensure_database_writes_enabled", lambda: None)

    app = create_app()
    principal = Principal(uid="user-1", role="nursery")
    app.dependency_overrides[get_current_user] = lambda: principal
    app.dependency_overrides[get_device_repository] = NotificationDeviceRepository
    client = TestClient(app)

    created = client.post(
        "/api/v1/notifications/devices",
        json={"token": "fcm-token-1234567890", "platform": "web", "device_name": "Pixel Chrome"},
    )
    assert created.status_code == 201
    device = created.json()
    assert "token" not in device
    assert device["platform"] == "web"
    assert len(device["id"]) == 32

    listed = client.get("/api/v1/notifications/devices")
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert "token" not in listed.json()[0]

    principal.uid = "user-2"
    assert client.get("/api/v1/notifications/devices").json() == []
    assert client.delete(f"/api/v1/notifications/devices/{device['id']}").status_code == 404

    principal.uid = "user-1"
    assert client.delete(f"/api/v1/notifications/devices/{device['id']}").status_code == 204
    assert client.get("/api/v1/notifications/devices").json() == []


def test_push_notification_service_respects_preferences_and_prunes_stale_tokens(monkeypatch):
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "demo-proj")
    get_settings.cache_clear()
    monkeypatch.setattr(notif_service, "get_firebase_app", lambda settings=None: SimpleNamespace(project_id="demo-proj"))

    removed = []

    class FakeRepo:
        def __init__(self, prefs):
            self._prefs = prefs

        def get_preferences(self, uid):
            return self._prefs

        def list_devices(self, uid, include_tokens=False):
            return [
                {"id": "dev-good", "token": "tok-good", "enabled": True},
                {"id": "dev-stale", "token": "tok-stale", "enabled": True},
            ]

        def disable_device(self, uid, device_id):
            removed.append((uid, device_id))

    sent_messages = []

    class FakeMessaging:
        class UnregisteredError(Exception):
            pass

        class Notification:
            def __init__(self, title, body):
                self.title = title
                self.body = body

        class MulticastMessage:
            def __init__(self, tokens, notification, data):
                self.tokens = tokens
                self.notification = notification
                self.data = data

        @staticmethod
        def send_each_for_multicast(message, app=None):
            sent_messages.append(message)
            return SimpleNamespace(
                success_count=1,
                failure_count=1,
                responses=[
                    SimpleNamespace(success=True, exception=None),
                    SimpleNamespace(success=False, exception=FakeMessaging.UnregisteredError("gone")),
                ],
            )

    monkeypatch.setattr(notif_service, "messaging", FakeMessaging)

    skipped = PushNotificationService(FakeRepo({"orders": False})).notify_user(
        "user-a",
        category="orders",
        title="Order update",
        body="Body",
    )
    assert skipped == {"sent": 0, "failed": 0, "skipped": 1}
    assert sent_messages == []

    result = PushNotificationService(FakeRepo({"orders": True})).notify_user(
        "user-a",
        category="orders",
        title="New order",
        body="20 plants",
        data={"route": "/orders"},
    )
    assert result == {"sent": 1, "failed": 1, "skipped": 0}
    assert len(sent_messages) == 1
    assert removed == [("user-a", "dev-stale")]

    monkeypatch.delenv("FIREBASE_PROJECT_ID", raising=False)
    get_settings.cache_clear()


def test_low_seed_stock_dispatches_push_notification(monkeypatch):
    dispatched = []
    monkeypatch.setattr(
        nursery_router,
        "dispatch_push_notification",
        lambda uid, **kwargs: dispatched.append((uid, kwargs)) or {"sent": 1},
    )

    class Repo:
        def save_seed_lot(self, uid, data, lot_id=None):
            return {**data, "id": "lot1", "revision": 1}

    app = create_app()
    app.dependency_overrides[nursery_router.get_nursery_repository] = Repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    client = TestClient(app)

    res = client.post(
        "/api/v1/nursery/seeds",
        json={
            "crop": "Tomato",
            "variety": "F1",
            "category": "vegetable",
            "quantity": 5,
            "unit": "seeds",
            "low_stock_threshold": 10,
        },
    )
    assert res.status_code == 201
    assert len(dispatched) == 1
    assert dispatched[0][0] == "nursery-1"
    assert dispatched[0][1]["category"] == "seeds"
