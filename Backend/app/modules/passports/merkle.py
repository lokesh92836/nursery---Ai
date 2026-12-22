from hashlib import sha256
from app.modules.passports.hashing import canonical_json


def _sha256_hex(raw: str) -> str:
    return sha256(raw.encode("utf-8")).hexdigest()


def passport_anchor_state_digest(passport: dict) -> str:
    return _sha256_hex(
        canonical_json(
            {
                "token": passport.get("token") or "",
                "head_history_hash": passport.get("head_history_hash") or "",
                "content_hash": passport.get("content_hash") or "",
                "revoked": bool(passport.get("revoked", False)),
                "revoked_at": passport.get("revoked_at") or "",
            }
        )
    )


def compute_passport_leaf_hash(passport: dict) -> str:
    """Zero-PII Merkle leaf binding passport content, head batch hash, and revocation state."""
    return _sha256_hex(
        canonical_json(
            {
                "v": 1,
                "token": passport.get("token") or "",
                "batch_id": passport.get("batch_id") or "",
                "nursery_public_id": passport.get("nursery_public_id") or "",
                "head_history_hash": passport.get("head_history_hash") or "",
                "content_hash": passport.get("content_hash") or "",
                "revoked": bool(passport.get("revoked", False)),
                "revoked_at": passport.get("revoked_at") or "",
            }
        )
    )


def _pair_hash(left: str, right: str) -> str:
    return _sha256_hex(f"{left}:{right}")


def build_merkle_tree(leaf_hashes: list[str]) -> tuple[str, list[list[dict]]]:
    """Build balanced binary SHA-256 Merkle tree returning (root, proofs_by_index)."""
    if not leaf_hashes:
        raise ValueError("Cannot build Merkle tree with zero leaves.")

    n = len(leaf_hashes)
    proofs: list[list[dict]] = [[] for _ in range(n)]
    # Track which original leaf indices belong to each node at current level
    level: list[tuple[str, list[int]]] = [(h, [i]) for i, h in enumerate(leaf_hashes)]

    while len(level) > 1:
        if len(level) % 2 == 1:
            last_hash, _ = level[-1]
            level.append((last_hash, []))
        next_level: list[tuple[str, list[int]]] = []
        for idx in range(0, len(level), 2):
            left_hash, left_members = level[idx]
            right_hash, right_members = level[idx + 1]
            for leaf_idx in left_members:
                proofs[leaf_idx].append({"position": "right", "hash": right_hash})
            for leaf_idx in right_members:
                proofs[leaf_idx].append({"position": "left", "hash": left_hash})
            next_level.append((_pair_hash(left_hash, right_hash), left_members + right_members))
        level = next_level

    return level[0][0], proofs


def verify_merkle_proof(leaf_hash: str, proof: list[dict], expected_root: str) -> bool:
    if not leaf_hash or not expected_root:
        return False
    current = leaf_hash
    for step in proof or []:
        sibling = step.get("hash") or ""
        pos = step.get("position")
        if pos == "left":
            current = _pair_hash(sibling, current)
        elif pos == "right":
            current = _pair_hash(current, sibling)
        else:
            return False
    return current == expected_root
