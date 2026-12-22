from fastapi.testclient import TestClient

from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.passports.hashing import GENESIS_HASH, compute_chain_hash, passport_payload_for_hash
from app.modules.passports.merkle import build_merkle_tree, verify_merkle_proof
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


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)


def test_merkle_tree_odd_and_even_proof_verification():
    leaves = ["a" * 64, "b" * 64, "c" * 64]
    root, proofs = build_merkle_tree(leaves)
    assert len(root) == 64
    for idx, leaf in enumerate(leaves):
        assert verify_merkle_proof(leaf, proofs[idx], root) is True
    assert verify_merkle_proof("d" * 64, proofs[0], root) is False


def test_passport_merkle_anchoring_and_revocation_reanchor(monkeypatch):
    monkeypatch.setenv("ALLOW_PRODUCTION_WRITES", "true")
    from app.core.config import get_settings
    get_settings.cache_clear()

    db = FakeDB()
    token = "tok_graft_mango_01"
    passport = {
        "token": token,
        "owner_uid": "nursery-1",
        "batch_id": "batch-mango-1",
        "seed_lot_id": None,
        "seed_lot": None,
        "nursery_public_id": "npub-1",
        "nursery_name": "GreenGrafts",
        "crop": "Mango",
        "variety": "Banganapalle",
        "sowing_date": "2026-10-01",
        "germinated_count": 400,
        "plant_count": 380,
        "grade": "Grade A",
        "growth_stage": "ready",
        "issued_at": "2026-12-01T10:00:00+00:00",
        "revoked": False,
        "revoked_at": None,
        "previous_hash": GENESIS_HASH,
        "head_history_hash": GENESIS_HASH,
    }
    passport["content_hash"] = compute_chain_hash(GENESIS_HASH, passport_payload_for_hash(passport))
    db.records[f"plant_passports/{token}"] = passport

    app = create_app()
    repo = PassportRepository(db=db)
    app.dependency_overrides[get_passport_repository] = lambda: repo
    app.dependency_overrides[get_current_user] = lambda: Principal(uid="nursery-1", role="nursery")
    client = TestClient(app)

    anchor_res = client.post("/api/v1/passports/anchor/run")
    assert anchor_res.status_code == 200
    anchor_data = anchor_res.json()
    assert anchor_data["anchored_count"] == 1
    assert anchor_data["tx_hash"].startswith("0x")

    verify_res = client.get(f"/api/v1/passports/{token}/verify")
    assert verify_res.status_code == 200
    v = verify_res.json()
    assert v["valid"] is True
    assert v["checks"]["anchored_on_chain"] is True
    assert v["anchoring"]["proof_valid"] is True
    assert v["anchoring"]["merkle_root"] == anchor_data["merkle_root"]

    # Idempotent run when nothing changed anchors 0
    repeat_res = client.post("/api/v1/passports/anchor/run")
    assert repeat_res.json()["anchored_count"] == 0

    # Revoking changes state -> re-anchoring records revocation on-chain cleanly
    revoke_res = client.delete(f"/api/v1/passports/{token}")
    assert revoke_res.status_code == 200
    reanchor_res = client.post("/api/v1/passports/anchor/run")
    assert reanchor_res.json()["anchored_count"] == 1

    revoked_verify = client.get(f"/api/v1/passports/{token}/verify").json()
    assert revoked_verify["status"] == "revoked"
    assert revoked_verify["anchoring"]["revocation_anchored"] is True
    assert len(client.get("/api/v1/passports/anchors").json()) == 2
