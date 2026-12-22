from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.enterprise.router import get_enterprise_db
from app.modules.nursery.router import get_nursery_repository


class Snap:
    def __init__(self, data, doc_id=None):
        self._data = dict(data) if data is not None else None
        self.exists = data is not None
        self.id = doc_id

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class Query:
    def __init__(self, items):
        self._items = items

    def stream(self, transaction=None):
        return list(self._items)


class DocRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    def collection(self, name):
        return ColRef(self.db, f"{self.path}/{name}")

    def get(self, transaction=None):
        return Snap(self.db.records.get(self.path), self.id)

    def set(self, data):
        self.db.records[self.path] = dict(data)

    def update(self, data):
        self.db.records[self.path].update(data)


class ColRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path

    def document(self, doc_id):
        return DocRef(self.db, f"{self.path}/{doc_id}")

    def stream(self):
        prefix = self.path + "/"
        return [
            Snap(v, k[len(prefix):])
            for k, v in self.db.records.items()
            if k.startswith(prefix) and "/" not in k[len(prefix):]
        ]

    def where(self, field, op, value):
        items = [s for s in self.stream() if (s.to_dict() or {}).get(field) == value]
        return Query(items)


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)


class FakeNurseryRepo:
    def __init__(self, db):
        self.db = db
        self.saved_batches = []

    def get_batch(self, uid, batch_id):
        rec = self.db.records.get(f"users/{uid}/nursery_batches/{batch_id}")
        return {**rec, "id": batch_id} if rec else None

    def list_records(self, uid, name):
        prefix = f"users/{uid}/{name}/"
        return [
            {**v, "id": k[len(prefix):]}
            for k, v in self.db.records.items()
            if k.startswith(prefix) and "/" not in k[len(prefix):]
        ]

    def history(self, uid, batch_id):
        return [{"sequence": 1, "changed_at": "2026-12-01T08:00:00Z", "current": {"growth_stage": "ready", "plant_count": 600}, "content_hash": "a" * 64}]

    def save_batch(self, uid, batch_id, data, creating=False):
        bid = batch_id or f"dest-{len(self.saved_batches) + 1}"
        rec = {**data, "id": bid, "revision": (data.get("revision") or 0) + 1}
        self.db.records[f"users/{uid}/nursery_batches/{bid}"] = rec
        self.saved_batches.append(rec)
        return rec


def test_multi_branch_org_stock_transfer_and_worker_tasks(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()

    db = FakeDB()
    db.records["users/nursery-1/nursery_sheds/shed1"] = {"name": "Branch A", "capacity": 2000, "occupied": 600, "structure_type": "polyhouse", "is_sample": False}
    db.records["users/nursery-1/nursery_sheds/shed2"] = {"name": "Branch B", "capacity": 1500, "occupied": 0, "structure_type": "shade_net", "is_sample": False}
    db.records["users/nursery-1/nursery_batches/b1"] = {
        "crop": "Tomato", "variety": "Arka", "sowing_date": "2026-11-01",
        "seed_quantity": 700, "germinated_count": 650, "plant_count": 600,
        "growth_stage": "ready", "shed_id": "shed1", "section": "A",
        "status": "active", "is_sample": False, "revision": 1,
    }
    repo = FakeNurseryRepo(db)
    app = create_app()
    app.dependency_overrides[get_enterprise_db] = lambda: db
    app.dependency_overrides[get_nursery_repository] = lambda: repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", email="owner@n.com", role="nursery")
    client = TestClient(app)

    org = client.post("/api/v1/organizations", json={"name": "Deccan Horti Group", "district": "Rangareddy", "state": "Telangana"}).json()
    assert len(client.get("/api/v1/organizations/mine").json()) == 1

    # Transfer 200 plants to Branch B shed2
    xfer = client.post(
        f"/api/v1/organizations/{org['id']}/transfer-stock",
        json={"from_batch_id": "b1", "to_shed_id": "shed2", "to_section": "B1", "quantity": 200},
    )
    assert xfer.status_code == 200
    assert db.records["users/nursery-1/nursery_batches/b1"]["plant_count"] == 400
    assert xfer.json()["destination_batch"]["plant_count"] == 200

    # Create & complete live worker task
    task = client.post(
        "/api/v1/organizations/worker-tasks",
        json={"title": "Flush cocopeat benches", "section": "Polyhouse B2", "due_time": "10:00 AM"},
    ).json()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="worker-1", role="nursery_worker")
    assert len(client.get("/api/v1/organizations/worker-tasks").json()) == 1
    done = client.patch(f"/api/v1/organizations/worker-tasks/{task['id']}", json={"status": "Completed"}).json()
    assert done["status"] == "Completed"


def test_b2b_rfq_traceability_carbon_and_schemes(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()

    db = FakeDB()
    db.records["users/nursery-1"] = {"verified": True, "nursery_details": {"nursery_name": "SunHorti Grafts", "state": "Telangana"}}
    db.records["users/nursery-1/nursery_sheds/s1"] = {"structure_type": "polyhouse", "capacity": 10000, "occupied": 1000, "is_sample": False}
    db.records["users/nursery-1/nursery_batches/b1"] = {
        "crop": "Mango", "variety": "Banganapalle", "sowing_date": "2026-09-01",
        "seed_quantity": 800, "germinated_count": 700, "plant_count": 600,
        "growth_stage": "ready", "shed_id": "s1", "section": "Grafts",
        "status": "active", "is_sample": False, "seed_lot_id": "lot1",
    }
    db.records["users/nursery-1/nursery_seed_lots/lot1"] = {"supplier": "IIHR Seeds", "lot_number": "LOT-77", "grade": "A", "germination_rate": 90}
    db.records["marketplace_orders/ord1"] = {"owner_uid": "nursery-1", "batch_id": "b1", "crop": "Mango", "plants": 500, "status": "delivered"}
    repo = FakeNurseryRepo(db)

    app = create_app()
    app.dependency_overrides[get_enterprise_db] = lambda: db
    app.dependency_overrides[get_nursery_repository] = lambda: repo
    client = TestClient(app)

    # Farmer/FPO creates B2B RFQ -> Nursery bids -> Buyer awards
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="fpo-1", role="farmer", email="fpo@org.in")
    rfq = client.post(
        "/api/v1/b2b/rfqs",
        json={"buyer_type": "fpo", "crop": "Mango", "variety": "Banganapalle", "quantity": 1000, "delivery_district": "Nalgonda", "staggered_dispatches": 2},
    ).json()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    bid_res = client.post(
        f"/api/v1/b2b/rfqs/{rfq['id']}/bids",
        json={"unit_price": 40.0, "tier_discount_pct": 10.0, "gst_rate_pct": 0.0, "dispatch_schedule": "500 in Jan, 500 in Feb"},
    )
    assert bid_res.status_code == 201
    bid_id = bid_res.json()["bids"][0]["bid_id"]
    assert bid_res.json()["bids"][0]["total_with_gst"] == 36000.0

    app.dependency_overrides[get_current_user] = lambda: Principal(uid="fpo-1", role="farmer")
    award = client.post(f"/api/v1/b2b/rfqs/{rfq['id']}/award", json={"bid_id": bid_id})
    assert award.status_code == 200
    assert award.json()["status"] == "awarded"

    # Traceability PDF + Carbon Estimate JSON & PDF
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    trace_pdf = client.get("/api/v1/enterprise/reports/batches/b1/traceability-pdf")
    assert trace_pdf.status_code == 200
    assert trace_pdf.content.startswith(b"%PDF")

    carbon = client.get("/api/v1/enterprise/reports/carbon-estimate").json()
    assert carbon["is_estimate"] is True
    assert carbon["estimated_annual_kg_co2"] > 0
    carbon_pdf = client.get("/api/v1/enterprise/reports/carbon-estimate.pdf")
    assert carbon_pdf.status_code == 200
    assert carbon_pdf.content.startswith(b"%PDF")

    # Horticulture schemes evaluation + application tracking
    ev = client.post("/api/v1/schemes/evaluate").json()
    assert ev["nursery_verified"] is True
    assert any(s["scheme_id"] == "nhb-accreditation" and s["eligible"] for s in ev["eligible_schemes"])
    tracked = client.post(
        "/api/v1/schemes/applications",
        json={"scheme_id": "midh", "scheme_name": "MIDH Nursery Subsidy", "reference_number": "MIDH-2026-991", "deadline_date": "2026-12-31"},
    ).json()
    assert len(client.get("/api/v1/schemes/applications").json()) == 1
    patched = client.patch(f"/api/v1/schemes/applications/{tracked['id']}", json={"status": "approved"}).json()
    assert patched["status"] == "approved"
