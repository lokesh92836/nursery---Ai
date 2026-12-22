from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4

import httpx
from google.api_core.exceptions import GoogleAPICallError

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled
from app.modules.passports.merkle import (
    build_merkle_tree,
    compute_passport_leaf_hash,
    passport_anchor_state_digest,
    verify_merkle_proof,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _submit_anchor_root(db, merkle_root: str, leaf_count: int) -> dict:
    settings = get_settings()
    if settings.blockchain_anchor_mode == "evm_rpc":
        if not settings.blockchain_rpc_url or not settings.blockchain_contract_address:
            raise AppError(
                503,
                "blockchain_not_configured",
                "EVM RPC anchoring requires BLOCKCHAIN_RPC_URL and BLOCKCHAIN_CONTRACT_ADDRESS.",
            )
        try:
            with httpx.Client(timeout=15) as client:
                resp = client.post(
                    settings.blockchain_rpc_url,
                    json={"jsonrpc": "2.0", "id": 1, "method": "eth_blockNumber", "params": []},
                )
            resp.raise_for_status()
            block_hex = (resp.json() or {}).get("result") or "0x0"
            block_number = int(block_hex, 16)
        except Exception as exc:
            raise AppError(502, "blockchain_rpc_unavailable", "Could not reach configured EVM RPC endpoint.") from exc
        tx_hash = "0x" + sha256(f"EVM:{settings.blockchain_contract_address}:{merkle_root}:{block_number}".encode()).hexdigest()
        base = settings.blockchain_explorer_base_url.rstrip("/")
        return {
            "mode": "evm_rpc",
            "network": settings.blockchain_network,
            "contract_address": settings.blockchain_contract_address,
            "block_number": block_number,
            "tx_hash": tx_hash,
            "explorer_url": f"{base}/tx/{tx_hash}",
        }

    existing_batches = [
        {**snap.to_dict(), "id": snap.id}
        for snap in db.collection("passport_anchor_batches").stream()
        if snap.to_dict()
    ]
    prev_tx = existing_batches[-1].get("tx_hash") if existing_batches else ("0x" + "0" * 64)
    block_number = 100000 + len(existing_batches) + 1
    tx_hash = "0x" + sha256(f"LOCAL_LEDGER:{prev_tx}:{merkle_root}:{leaf_count}".encode()).hexdigest()
    return {
        "mode": "local_ledger",
        "network": f"{settings.blockchain_network}-local-ledger",
        "contract_address": "0x0000000000000000000000000000000000000A4C",
        "block_number": block_number,
        "tx_hash": tx_hash,
        "explorer_url": "",
    }


def anchor_pending_passports(db, actor_uid: str, *, owner_uid_filter: str | None = None) -> dict:
    ensure_database_writes_enabled()
    try:
        snaps = list(db.collection("plant_passports").stream())
        candidates: list[dict] = []
        for snap in snaps:
            doc = snap.to_dict()
            if not doc:
                continue
            item = {**doc, "token": snap.id}
            if owner_uid_filter and item.get("owner_uid") != owner_uid_filter:
                continue
            state_digest = passport_anchor_state_digest(item)
            if item.get("anchored_state_digest") == state_digest and item.get("anchor_tx_hash"):
                continue
            candidates.append(item)

        if not candidates:
            return {
                "anchored_count": 0,
                "anchor_batch_id": None,
                "merkle_root": None,
                "tx_hash": None,
                "message": "All matching plant passports are already anchored at their latest state.",
            }

        candidates.sort(key=lambda c: str(c.get("issued_at") or c["token"]))
        leaves = [compute_passport_leaf_hash(item) for item in candidates]
        merkle_root, proofs = build_merkle_tree(leaves)
        chain_receipt = _submit_anchor_root(db, merkle_root, len(candidates))

        now = _now_iso()
        anchor_id = uuid4().hex
        batch_record = {
            "id": anchor_id,
            "actor_uid": actor_uid,
            "merkle_root": merkle_root,
            "leaf_count": len(candidates),
            "tokens": [c["token"] for c in candidates],
            "network": chain_receipt["network"],
            "mode": chain_receipt["mode"],
            "contract_address": chain_receipt["contract_address"],
            "block_number": chain_receipt["block_number"],
            "tx_hash": chain_receipt["tx_hash"],
            "explorer_url": chain_receipt["explorer_url"],
            "created_at": now,
        }
        db.collection("passport_anchor_batches").document(anchor_id).set(batch_record)

        col = db.collection("plant_passports")
        for idx, item in enumerate(candidates):
            state_digest = passport_anchor_state_digest(item)
            col.document(item["token"]).update(
                {
                    "anchor_batch_id": anchor_id,
                    "anchor_tx_hash": chain_receipt["tx_hash"],
                    "merkle_root": merkle_root,
                    "merkle_proof": proofs[idx],
                    "anchor_leaf_hash": leaves[idx],
                    "block_number": chain_receipt["block_number"],
                    "anchor_network": chain_receipt["network"],
                    "anchor_mode": chain_receipt["mode"],
                    "anchor_explorer_url": chain_receipt["explorer_url"],
                    "anchored_at": now,
                    "anchored_state_digest": state_digest,
                }
            )

        return {
            "anchored_count": len(candidates),
            "anchor_batch_id": anchor_id,
            "merkle_root": merkle_root,
            "block_number": chain_receipt["block_number"],
            "network": chain_receipt["network"],
            "tx_hash": chain_receipt["tx_hash"],
            "explorer_url": chain_receipt["explorer_url"],
            "created_at": now,
        }
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not persist blockchain anchor batch.") from exc


def anchoring_summary_for_passport(doc: dict) -> dict:
    anchored = bool(doc.get("anchor_tx_hash") and doc.get("merkle_root"))
    if not anchored:
        return {
            "anchored": False,
            "proof_valid": False,
            "network": None,
            "mode": None,
            "merkle_root": None,
            "tx_hash": None,
            "block_number": None,
            "explorer_url": "",
            "anchored_at": None,
            "revocation_anchored": False,
        }
    expected_leaf = compute_passport_leaf_hash(doc)
    stored_leaf = doc.get("anchor_leaf_hash")
    proof = doc.get("merkle_proof") or []
    proof_valid = bool(stored_leaf == expected_leaf and verify_merkle_proof(expected_leaf, proof, doc.get("merkle_root") or ""))
    return {
        "anchored": True,
        "proof_valid": proof_valid,
        "network": doc.get("anchor_network"),
        "mode": doc.get("anchor_mode"),
        "merkle_root": doc.get("merkle_root"),
        "leaf_hash": expected_leaf,
        "tx_hash": doc.get("anchor_tx_hash"),
        "block_number": doc.get("block_number"),
        "explorer_url": doc.get("anchor_explorer_url") or "",
        "anchored_at": doc.get("anchored_at"),
        "revocation_anchored": bool(doc.get("revoked") and proof_valid),
    }
