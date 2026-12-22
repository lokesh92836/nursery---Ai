from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.agronomy.router import get_agronomy_db
from app.modules.enterprise.router import get_enterprise_db
from app.modules.nursery.router import get_nursery_repository
from app.modules.passports.hashing import GENESIS_HASH, compute_chain_hash, passport_payload_for_hash
from app.modules.passports.repository import PassportRepository
from app.modules.passports.router import get_passport_repository


class Snap:
    def __init__(self, data, doc_id=None):
        self._data = dict(data) if data is not None else None
        self.exists = data is not None
        self.id = doc_id

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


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


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)


class FakeRepo:
    def __init__(self, db):
        self.db = db

    def list_records(self, uid, name):
        prefix = f"users/{uid}/{name}/"
        return [
            {**v, "id": k[len(prefix):]}
            for k, v in self.db.records.items()
            if k.startswith(prefix) and "/" not in k[len(prefix):]
        ]


def test_all_branded_pdfs_embed_logo_image_and_return_pdf():
    db = FakeDB()
    db.records["users/nursery-1"] = {
        "verified": True,
        "nursery_details": {
            "nursery_name": "KrishiNest Model Nursery",
            "district": "Siddipet",
            "state": "Telangana",
        },
    }
    db.records["users/nursery-1/nursery_sheds/s1"] = {
        "name": "Polyhouse 1",
        "structure_type": "polyhouse",
        "capacity": 5000,
        "occupied": 1200,
        "sections": ["A1", "A2"],
        "is_sample": False,
    }
    db.records["users/nursery-1/nursery_batches/b1"] = {
        "crop": "Tomato",
        "variety": "Arka Rakshak",
        "sowing_date": "2026-12-01",
        "plant_count": 1200,
        "growth_stage": "ready",
        "status": "active",
        "section": "A1",
        "is_sample": False,
    }
    db.records["users/nursery-1/nursery_seed_lots/l1"] = {
        "crop": "Tomato",
        "quantity": 50,
        "low_stock_threshold": 100,
    }

    tok = "tok_cert_public_01"
    passport = {
        "token": tok,
        "owner_uid": "nursery-1",
        "batch_id": "b1",
        "nursery_public_id": "np1",
        "nursery_name": "KrishiNest Model Nursery",
        "crop": "Tomato",
        "variety": "Arka Rakshak",
        "sowing_date": "2026-12-01",
        "germinated_count": 1300,
        "plant_count": 1200,
        "grade": "Grade A",
        "growth_stage": "ready",
        "issued_at": "2026-12-10T08:00:00+00:00",
        "revoked": False,
        "previous_hash": GENESIS_HASH,
        "head_history_hash": GENESIS_HASH,
    }
    passport["content_hash"] = compute_chain_hash(GENESIS_HASH, passport_payload_for_hash(passport))
    db.records[f"plant_passports/{tok}"] = passport

    app = create_app()
    repo = FakeRepo(db)
    p_repo = PassportRepository(db=db)
    app.dependency_overrides[get_enterprise_db] = lambda: db
    app.dependency_overrides[get_agronomy_db] = lambda: db
    app.dependency_overrides[get_nursery_repository] = lambda: repo
    app.dependency_overrides[get_passport_repository] = lambda: p_repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    client = TestClient(app)

    for method, url, payload in [
        ("get", "/api/v1/enterprise/reports/nursery-summary.pdf", None),
        ("get", "/api/v1/schemes/readiness.pdf", None),
        ("get", f"/api/v1/passports/{tok}/pdf", None),
        ("post", "/api/v1/agronomy/fertigation/pdf", {"mode": "nursery_tray", "crop": "Tomato", "stage": "seedling", "tray_count": 50, "plants_per_tray": 98}),
    ]:
        res = client.get(url) if method == "get" else client.post(url, json=payload)
        assert res.status_code == 200, f"{url} returned {res.status_code}"
        assert res.headers["content-type"] == "application/pdf"
        assert res.content.startswith(b"%PDF-")
        # Embedded PNG logo registers a PDF Image XObject cleanly
        assert b"/Subtype /Image" in res.content, f"{url} did not embed the logo image"
