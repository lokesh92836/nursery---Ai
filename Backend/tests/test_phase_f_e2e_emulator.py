"""End-to-end purchase, demo UPI payment, tracking, delivery stock deduction, invoice, and review flow.

Runs automatically against live Firebase Auth + Firestore Emulators when reachable
(127.0.0.1:9099 and 127.0.0.1:8080), and uses a strict transactional in-memory emulator
harness during offline `pytest` runs so every assertion executes in CI as well.
"""

from contextlib import ExitStack
import os
import socket
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
from google.api_core.exceptions import AlreadyExists

from app.core.config import Settings
from app.core.security import auth as security_auth
from app.main import create_app
from app.modules.auth import service as auth_service_module
from app.modules.marketplace import orders as orders_module
from app.modules.marketplace import payments as payments_module
from app.modules.marketplace import payments_demo as demo_module
from app.modules.marketplace import reviews as reviews_module
from app.modules.marketplace import router as marketplace_router
from app.modules.marketplace import wishlist as wishlist_module
from app.modules.notifications import service as notifications_service
from app.modules.nursery import repository as nursery_repo
from app.modules.users import repository as users_repo


def _port_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except OSError:
        return False


class _Snap:
    def __init__(self, data, doc_id: str, path: str):
        self._data = dict(data) if data is not None else None
        self.exists = data is not None
        self.id = doc_id
        self.reference = SimpleNamespace(path=path, id=doc_id)

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class _DocRef:
    def __init__(self, db, path: str):
        self.db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    def collection(self, name: str):
        return _ColRef(self.db, f"{self.path}/{name}")

    def get(self, transaction=None):
        return _Snap(self.db.records.get(self.path), self.id, self.path)

    def set(self, data: dict):
        self.db.records[self.path] = dict(data)

    def create(self, data: dict):
        if self.path in self.db.records:
            raise AlreadyExists(self.path)
        self.db.records[self.path] = dict(data)

    def update(self, data: dict):
        if self.path not in self.db.records:
            raise KeyError(self.path)
        self.db.records[self.path].update(dict(data))

    def delete(self):
        self.db.records.pop(self.path, None)


class _ColRef:
    def __init__(self, db, path: str):
        self.db = db
        self.path = path

    def document(self, doc_id: str | None = None):
        resolved = doc_id or uuid4().hex[:20]
        return _DocRef(self.db, f"{self.path}/{resolved}")

    def stream(self, transaction=None):
        prefix = self.path + "/"
        return [
            _Snap(val, key[len(prefix) :], key)
            for key, val in self.db.records.items()
            if key.startswith(prefix) and "/" not in key[len(prefix) :]
        ]

    def where(self, field: str, op: str, value):
        assert op == "=="
        return SimpleNamespace(
            stream=lambda: [snap for snap in self.stream() if (snap.to_dict() or {}).get(field) == value]
        )


class _Tx:
    def __init__(self, db):
        self.db = db
        self._max_attempts = 1
        self._read_only = False
        self._id = b"e2e-tx"
        self._wrote = False
        self._staged = []

    def _clean_up(self):
        self._wrote = False
        self._staged.clear()

    def _begin(self, retry_id=None):
        self._wrote = False
        self._staged.clear()

    def _commit(self):
        for op, ref, data in self._staged:
            if op == "create":
                ref.create(data)
            elif op == "set":
                ref.set(data)
            elif op == "update":
                ref.update(data)
            elif op == "delete":
                ref.delete()
        self._clean_up()

    def _rollback(self):
        self._clean_up()

    def get(self, ref_or_query):
        if self._wrote:
            raise ValueError("Firestore transaction violation: read attempted after write.")
        if hasattr(ref_or_query, "stream"):
            return ref_or_query.stream(transaction=self) if "transaction" in ref_or_query.stream.__code__.co_varnames else ref_or_query.stream()
        return ref_or_query.get(transaction=self)

    def set(self, ref, data):
        self._wrote = True
        self._staged.append(("set", ref, dict(data)))

    def create(self, ref, data):
        self._wrote = True
        self._staged.append(("create", ref, dict(data)))

    def update(self, ref, data):
        self._wrote = True
        self._staged.append(("update", ref, dict(data)))

    def delete(self, ref):
        self._wrote = True
        self._staged.append(("delete", ref, None))


class _WriteBatch:
    def __init__(self, db):
        self.db = db
        self.ops = []

    def create(self, ref, data):
        self.ops.append(("create", ref, dict(data)))

    def set(self, ref, data):
        self.ops.append(("set", ref, dict(data)))

    def update(self, ref, data):
        self.ops.append(("update", ref, dict(data)))

    def delete(self, ref):
        self.ops.append(("delete", ref, None))

    def commit(self):
        for op, ref, data in self.ops:
            if op == "create":
                ref.create(data)
            elif op == "set":
                ref.set(data)
            elif op == "update":
                ref.update(data)
            elif op == "delete":
                ref.delete()
        self.ops.clear()


class _InMemoryEmulatorDB:
    def __init__(self):
        self.records: dict[str, dict] = {}

    def collection(self, name: str):
        return _ColRef(self, name)

    def transaction(self):
        return _Tx(self)

    def batch(self):
        return _WriteBatch(self)


def _patch_hermetic_env(stack: ExitStack, db: _InMemoryEmulatorDB):
    users_by_email: dict[str, dict] = {}
    tokens: dict[str, dict] = {}

    async def fake_post(self_svc, endpoint: str, payload: dict):
        if endpoint == "accounts:signUp":
            uid = f"e2e-{len(users_by_email) + 1}-{uuid4().hex[:6]}"
            tok = f"tok-{uid}"
            rec = {
                "uid": uid,
                "email": payload["email"],
                "role": "farmer",
                "displayName": payload.get("displayName"),
                "refreshToken": f"ref-{uid}",
            }
            users_by_email[payload["email"]] = rec
            tokens[tok] = rec
            return {
                "localId": uid,
                "email": payload["email"],
                "idToken": tok,
                "refreshToken": rec["refreshToken"],
                "expiresIn": "3600",
            }
        raise AssertionError(f"Unexpected identitytoolkit endpoint: {endpoint}")

    def fake_set_claims(uid: str, claims: dict, app=None):
        for rec in users_by_email.values():
            if rec["uid"] == uid:
                rec["role"] = claims.get("role", rec["role"])

    async def fake_refresh(self_svc, payload):
        raw = payload.refresh_token.get_secret_value()
        for rec in users_by_email.values():
            if rec["refreshToken"] == raw:
                tok = f"tok-{rec['uid']}-{uuid4().hex[:6]}"
                tokens[tok] = rec
                return {
                    "uid": rec["uid"],
                    "id_token": tok,
                    "refresh_token": raw,
                    "expires_in": 3600,
                }
        raise AssertionError("Unknown refresh token")

    def fake_verify_id_token(token: str, app=None, check_revoked: bool = True):
        rec = tokens.get(token)
        if not rec:
            raise security_auth.InvalidIdTokenError("unknown token")
        return {"uid": rec["uid"], "email": rec["email"], "role": rec["role"]}

    stack.enter_context(patch.object(auth_service_module.FirebaseAuthService, "_post", fake_post))
    stack.enter_context(patch.object(auth_service_module.FirebaseAuthService, "refresh", fake_refresh))
    stack.enter_context(patch.object(auth_service_module.auth, "set_custom_user_claims", fake_set_claims))
    stack.enter_context(patch.object(security_auth, "verify_id_token", fake_verify_id_token))
    stack.enter_context(patch("app.core.security.get_firebase_app", lambda: object()))
    stack.enter_context(patch("app.modules.auth.service.get_firebase_app", lambda: object()))

    for mod in (
        users_repo,
        nursery_repo,
        marketplace_router,
        orders_module,
        payments_module,
        demo_module,
        reviews_module,
        wishlist_module,
        notifications_service,
    ):
        if hasattr(mod, "get_firestore_client"):
            stack.enter_context(patch.object(mod, "get_firestore_client", lambda _db=db: _db))
        if hasattr(mod, "ensure_database_writes_enabled"):
            stack.enter_context(patch.object(mod, "ensure_database_writes_enabled", lambda: None))

    demo_settings = Settings(
        app_env="development",
        payment_mode="demo",
        demo_payments_enabled=True,
        demo_upi_mpin="1234",
        demo_bank_password="demo123",
        demo_otp="1234",
        firebase_web_api_key="test-web-api-key",
    )
    for mod in (demo_module, payments_module):
        stack.enter_context(patch.object(mod, "get_settings", lambda _s=demo_settings: _s))


def test_end_to_end_nursery_to_farmer_order_upi_invoice_and_review():
    emulator_active = (
        os.environ.get("RUN_EMULATOR_E2E") == "1"
        and _port_open("127.0.0.1", 8080)
        and _port_open("127.0.0.1", 9099)
    )

    with ExitStack() as stack:
        db = _InMemoryEmulatorDB()
        if not emulator_active:
            _patch_hermetic_env(stack, db)

        app = create_app()
        client = TestClient(app)

        suffix = uuid4().hex[:8]
        # 1. Register Nursery and Farmer
        nursery_reg = client.post(
            "/api/v1/auth/register",
            json={
                "email": f"nursery.{suffix}@krishinest.test",
                "password": "Password123!",
                "display_name": "E2E Sunrise Nursery",
                "role": "nursery",
                "nursery_details": {
                    "nursery_name": "E2E Sunrise Polyhouse",
                    "owner_name": "Raju Rao",
                    "registration_number": f"TS-NUR-{suffix.upper()}",
                    "years_in_operation": 8,
                    "address_line": "Survey 42, Shamirpet",
                    "village_town": "Shamirpet",
                    "mandal_taluk": "Medchal",
                    "district": "Medchal-Malkajgiri",
                    "state": "Telangana",
                    "pin_code": "500078",
                    "latitude": 17.59,
                    "longitude": 78.57,
                    "phone_number": "9876501234",
                    "nursery_type": "both",
                    "categories": ["vegetable", "fruit"],
                    "specialties": "Grafted tomato and chilli seedlings",
                    "production_capacity": 50000,
                    "capacity_period": "month",
                    "delivery_available": True,
                    "delivery_radius_km": 40,
                },
            },
        )
        assert nursery_reg.status_code == 201, nursery_reg.text
        nursery_headers = {"Authorization": f"Bearer {nursery_reg.json()['id_token']}"}

        farmer_reg = client.post(
            "/api/v1/auth/register",
            json={
                "email": f"farmer.{suffix}@krishinest.test",
                "password": "Password123!",
                "display_name": "Lakshmi Farmer",
                "role": "farmer",
            },
        )
        assert farmer_reg.status_code == 201, farmer_reg.text
        farmer_headers = {"Authorization": f"Bearer {farmer_reg.json()['id_token']}"}

        # 2. Nursery creates a polyhouse shed & ready seedling batch
        shed_res = client.post(
            "/api/v1/nursery/sheds",
            headers=nursery_headers,
            json={
                "name": "Polyhouse North",
                "capacity": 1000,
                "structure_type": "polyhouse",
                "sections": ["Block A"],
            },
        )
        assert shed_res.status_code == 201, shed_res.text
        shed_id = shed_res.json()["id"]

        batch_res = client.post(
            "/api/v1/nursery/batches",
            headers=nursery_headers,
            json={
                "crop": "Tomato",
                "variety": "Arka Rakshak",
                "sowing_date": "2026-11-20",
                "seed_quantity": 500,
                "germinated_count": 460,
                "plant_count": 400,
                "tray_count": 4,
                "plants_per_tray": 100,
                "growth_stage": "ready",
                "shed_id": shed_id,
                "section": "Block A",
                "status": "active",
            },
        )
        assert batch_res.status_code == 201, batch_res.text
        batch_id = batch_res.json()["id"]

        # 3. Nursery publishes listing and inspects My Listings
        list_put = client.put(
            "/api/v1/marketplace/my-listings",
            headers=nursery_headers,
            json={
                "batch_id": batch_id,
                "price_per_plant": 4.5,
                "price_per_tray": 450.0,
                "minimum_plants": 50,
                "contact": "9876501234",
                "published": True,
            },
        )
        assert list_put.status_code == 200, list_put.text
        listing_id = list_put.json()["id"]

        # 4. Farmer browses catalog & submits idempotent order
        catalog = client.get("/api/v1/marketplace/listings?search=Tomato&in_stock=true")
        assert catalog.status_code == 200
        matched = [item for item in catalog.json() if item["id"] == listing_id]
        assert len(matched) == 1
        assert matched[0]["plant_count"] == 400

        order_req_id = uuid4().hex
        order_res = client.post(
            "/api/v1/marketplace/orders",
            headers=farmer_headers,
            json={
                "request_id": order_req_id,
                "listing_id": listing_id,
                "quantity": 2,
                "unit": "tray",
                "expected_unit_price": 450.0,
                "farmer_name": "Lakshmi Farmer",
                "phone": "9848011223",
                "fulfilment": "delivery",
                "address": "Plot 7, Kompally Village",
                "notes": "Morning delivery preferred",
            },
        )
        assert order_res.status_code == 201, order_res.text
        order = order_res.json()
        assert order["plants"] == 200
        assert order["subtotal"] == 900.0
        assert order["status"] == "requested"

        # 5. Nursery confirms order
        conf_res = client.patch(
            f"/api/v1/marketplace/orders/{order_req_id}",
            headers=nursery_headers,
            json={"status": "confirmed"},
        )
        assert conf_res.status_code == 200, conf_res.text
        assert conf_res.json()["status"] == "confirmed"
        assert conf_res.json()["invoice_number"].startswith("KN-")

        # 6. Farmer pays via Demo UPI + MPIN 123456
        start_pay = client.post(
            f"/api/v1/marketplace/orders/{order_req_id}/payments/start",
            headers=farmer_headers,
            json={
                "request_id": uuid4().hex,
                "method": "upi",
                "instrument": {"upi_id": "lakshmi@okicici", "app": "GPay"},
            },
        )
        assert start_pay.status_code == 200, start_pay.text
        attempt_id = start_pay.json()["attempt_id"]
        assert start_pay.json()["next_step"] == "mpin"

        auth_pay = client.post(
            f"/api/v1/marketplace/orders/{order_req_id}/payments/{attempt_id}/authorize",
            headers=farmer_headers,
            json={"step": "mpin", "value": "1234"},
        )
        assert auth_pay.status_code == 200, auth_pay.text
        assert auth_pay.json()["completed"] is True
        assert auth_pay.json()["payment_status"] == "paid"
        assert auth_pay.json()["payment_reference"].startswith("DEMO-")

        # 7. Nursery tracks fulfilment -> ready -> delivered (single stock deduction!)
        assert client.patch(
            f"/api/v1/marketplace/orders/{order_req_id}/tracking",
            headers=nursery_headers,
            json={"stage": "packed", "note": "200 grafted plants packed in 2 trays"},
        ).status_code == 200
        assert client.patch(
            f"/api/v1/marketplace/orders/{order_req_id}/tracking",
            headers=nursery_headers,
            json={"stage": "dispatched", "note": "Auto left nursery gate"},
        ).status_code == 200
        assert client.patch(
            f"/api/v1/marketplace/orders/{order_req_id}",
            headers=nursery_headers,
            json={"status": "ready"},
        ).status_code == 200

        deliv_res = client.patch(
            f"/api/v1/marketplace/orders/{order_req_id}",
            headers=nursery_headers,
            json={"status": "delivered"},
        )
        assert deliv_res.status_code == 200, deliv_res.text
        assert deliv_res.json()["status"] == "delivered"

        # Verify single stock deduction on both batch and shed
        batches_after = client.get("/api/v1/nursery/batches", headers=nursery_headers).json()
        sheds_after = client.get("/api/v1/nursery/sheds", headers=nursery_headers).json()
        batch_rec = next(item for item in batches_after if item["id"] == batch_id)
        shed_rec = next(item for item in sheds_after if item["id"] == shed_id)
        assert batch_rec["plant_count"] == 200
        assert shed_rec["occupied"] == 200

        # 8. Both parties can download valid PDF invoice with KN-YYYY-###### filename
        inv_farmer = client.get(f"/api/v1/marketplace/orders/{order_req_id}/invoice", headers=farmer_headers)
        assert inv_farmer.status_code == 200
        assert inv_farmer.headers["content-type"] == "application/pdf"
        assert inv_farmer.content.startswith(b"%PDF-")
        assert "invoice-KN-" in inv_farmer.headers["content-disposition"]

        inv_nursery = client.get(f"/api/v1/marketplace/orders/{order_req_id}/invoice", headers=nursery_headers)
        assert inv_nursery.status_code == 200
        assert inv_nursery.content.startswith(b"%PDF-")

        # 9. Farmer posts verified rating review -> Nursery replies -> Public catalog reflects rating
        rev_res = client.post(
            f"/api/v1/marketplace/orders/{order_req_id}/review",
            headers=farmer_headers,
            json={"rating": 5, "comment": "Strong roots and punctual delivery!"},
        )
        assert rev_res.status_code == 201, rev_res.text

        reply_res = client.post(
            f"/api/v1/marketplace/reviews/{order_req_id}/reply",
            headers=nursery_headers,
            json={"reply": "Thank you, happy transplanting!"},
        )
        assert reply_res.status_code == 200, reply_res.text

        catalog_after = client.get("/api/v1/marketplace/listings?search=Tomato").json()
        listing_after = next(item for item in catalog_after if item["id"] == listing_id)
        assert listing_after["plant_count"] == 200
        assert listing_after["average_rating"] == 5.0
        assert listing_after["review_count"] == 1
