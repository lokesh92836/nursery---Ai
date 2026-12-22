import json
from hashlib import sha256
from uuid import uuid4

GENESIS_HASH = "0" * 64

PASSPORT_SNAPSHOT_FIELDS = (
    "token",
    "batch_id",
    "seed_lot_id",
    "seed_lot",
    "nursery_public_id",
    "nursery_name",
    "crop",
    "variety",
    "sowing_date",
    "germinated_count",
    "plant_count",
    "grade",
    "growth_stage",
    "issued_at",
    "head_history_hash",
)


def canonical_json(payload: dict) -> str:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str, ensure_ascii=False)


def compute_chain_hash(previous_hash: str, payload: dict) -> str:
    prefix = previous_hash or GENESIS_HASH
    return sha256(f"{prefix}{canonical_json(payload)}".encode("utf-8")).hexdigest()


def history_payload_for_hash(entry: dict) -> dict:
    return {
        key: value
        for key, value in entry.items()
        if key not in {"id", "previous_hash", "content_hash"}
    }


def passport_payload_for_hash(passport: dict) -> dict:
    return {field: passport.get(field) for field in PASSPORT_SNAPSHOT_FIELDS}


def sort_history_entries(entries: list[dict]) -> list[dict]:
    return sorted(
        entries,
        key=lambda item: (
            int(item.get("sequence") or 0),
            str(item.get("changed_at") or ""),
            str(item.get("id") or ""),
        ),
    )


def read_batch_history_tip(batch_ref, transaction=None) -> tuple[str, int]:
    """Read batch history before writes so transactions obey Firestore read-before-write."""
    history_col = batch_ref.collection("history")
    existing_entries: list[dict] = []
    if hasattr(history_col, "stream"):
        try:
            snapshots = history_col.stream(transaction=transaction) if transaction is not None else history_col.stream()
        except TypeError:
            snapshots = history_col.stream()
        existing_entries = [{**snap.to_dict(), "id": snap.id} for snap in snapshots if snap.to_dict()]
    ordered = sort_history_entries(existing_entries)
    prev_hash = ordered[-1].get("content_hash") if ordered and ordered[-1].get("content_hash") else GENESIS_HASH
    next_seq = max((int(item.get("sequence") or 0) for item in ordered), default=len(ordered)) + 1
    return prev_hash, next_seq


def append_batch_history(
    transaction,
    batch_ref,
    *,
    previous,
    current: dict,
    changed_at: str,
    actor_uid: str,
    extra: dict | None = None,
    history_state: tuple[str, int] | None = None,
) -> dict:
    prev_hash, next_seq = history_state if history_state is not None else read_batch_history_tip(batch_ref, transaction)
    history_col = batch_ref.collection("history")
    body = {
        "previous": previous,
        "current": current,
        "changed_at": changed_at,
        "actor_uid": actor_uid,
        "sequence": next_seq,
        **(extra or {}),
    }
    content_hash = compute_chain_hash(prev_hash, body)
    entry = {**body, "previous_hash": prev_hash, "content_hash": content_hash}
    transaction.set(history_col.document(uuid4().hex), entry)
    return entry


def verify_passport_and_history(passport: dict, history_entries: list[dict]) -> dict:
    ordered = sort_history_entries(history_entries)
    expected_passport_hash = compute_chain_hash(
        passport.get("previous_hash") or GENESIS_HASH,
        passport_payload_for_hash(passport),
    )
    passport_hash_valid = expected_passport_hash == passport.get("content_hash")

    hashed_entries = [entry for entry in ordered if entry.get("content_hash")]
    history_chain_valid = True
    verified_hashes: list[str] = []
    broken_entry_id: str | None = None

    expected_prev = GENESIS_HASH
    for entry in hashed_entries:
        recorded_prev = entry.get("previous_hash") or ""
        if recorded_prev != expected_prev:
            history_chain_valid = False
            broken_entry_id = str(entry.get("id") or "")
            break
        recomputed = compute_chain_hash(recorded_prev, history_payload_for_hash(entry))
        if recomputed != entry.get("content_hash"):
            history_chain_valid = False
            broken_entry_id = str(entry.get("id") or "")
            break
        verified_hashes.append(recomputed)
        expected_prev = recomputed

    head_hash = passport.get("head_history_hash") or GENESIS_HASH
    head_link_valid = head_hash == GENESIS_HASH or head_hash in verified_hashes

    revoked = bool(passport.get("revoked"))
    tamper_free = passport_hash_valid and history_chain_valid and head_link_valid

    if revoked:
        status = "revoked"
        valid = False
    elif tamper_free:
        status = "valid"
        valid = True
    else:
        status = "invalid"
        valid = False

    return {
        "valid": valid,
        "status": status,
        "revoked": revoked,
        "content_hash": passport.get("content_hash"),
        "computed_hash": expected_passport_hash,
        "previous_hash": passport.get("previous_hash") or GENESIS_HASH,
        "history_entries_verified": len(verified_hashes),
        "checks": {
            "passport_digest": passport_hash_valid,
            "history_chain": history_chain_valid,
            "history_head_link": head_link_valid,
            "not_revoked": not revoked,
        },
        **({"broken_entry_id": broken_entry_id} if broken_entry_id else {}),
    }
