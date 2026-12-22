import secrets
from datetime import datetime, timezone
from hashlib import sha256

from google.api_core.exceptions import GoogleAPICallError
from google.cloud import firestore

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.modules.passports.anchoring import (
    anchor_pending_passports,
    anchoring_summary_for_passport,
)
from app.modules.passports.hashing import (
    GENESIS_HASH,
    compute_chain_hash,
    passport_payload_for_hash,
    sort_history_entries,
    verify_passport_and_history,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def nursery_public_id_for(uid: str) -> str:
    return sha256(uid.encode("utf-8")).hexdigest()


def _sanitize_seed_lot(seed_lot_id: str | None, lot_doc: dict | None) -> dict | None:
    if not seed_lot_id or not lot_doc:
        return None
    return {
        "id": seed_lot_id,
        "lot_number": lot_doc.get("lot_number") or "",
        "supplier": lot_doc.get("supplier") or "",
        "grade": lot_doc.get("grade") or "ungraded",
        "germination_rate": lot_doc.get("germination_rate"),
    }


def _sanitize_timeline(history_entries: list[dict]) -> list[dict]:
    timeline: list[dict] = []
    for entry in sort_history_entries(history_entries):
        current = entry.get("current") or {}
        previous = entry.get("previous")
        stage = current.get("growth_stage") or "sown"
        plants = current.get("plant_count")
        germinated = current.get("germinated_count")
        if previous is None:
            event = f"Batch recorded ({stage})"
        elif entry.get("marketplace_order_id") or entry.get("order_id"):
            event = f"Fulfilment handover updated stock to {plants} plants"
        elif previous.get("growth_stage") != current.get("growth_stage"):
            event = f"Stage updated: {previous.get('growth_stage')} -> {stage}"
        elif previous.get("status") != current.get("status"):
            event = f"Status changed to {current.get('status')}"
        else:
            event = f"Batch count updated ({plants} plants, {germinated} germinated)"
        timeline.append(
            {
                "id": entry.get("id", ""),
                "sequence": entry.get("sequence"),
                "changed_at": entry.get("changed_at") or "",
                "event": event,
                "growth_stage": stage,
                "status": current.get("status") or "active",
                "plant_count": plants,
                "germinated_count": germinated,
                "content_hash": entry.get("content_hash"),
                "previous_hash": entry.get("previous_hash"),
            }
        )
    return list(reversed(timeline))


def public_passport_view(doc: dict, *, nursery_verified: bool = False, timeline: list[dict] | None = None) -> dict:
    return {
        "token": doc.get("token"),
        "batch_id": doc.get("batch_id"),
        "seed_lot_id": doc.get("seed_lot_id"),
        "seed_lot": doc.get("seed_lot"),
        "nursery_public_id": doc.get("nursery_public_id"),
        "nursery_name": doc.get("nursery_name") or "Registered Nursery",
        "nursery_verified": nursery_verified,
        "crop": doc.get("crop") or "",
        "variety": doc.get("variety") or "",
        "sowing_date": doc.get("sowing_date") or "",
        "germinated_count": doc.get("germinated_count", 0),
        "plant_count": doc.get("plant_count", 0),
        "grade": doc.get("grade") or "Grade A",
        "growth_stage": doc.get("growth_stage") or "sown",
        "issued_at": doc.get("issued_at") or "",
        "revoked": bool(doc.get("revoked", False)),
        "revoked_at": doc.get("revoked_at"),
        "content_hash": doc.get("content_hash"),
        "previous_hash": doc.get("previous_hash") or GENESIS_HASH,
        "head_history_hash": doc.get("head_history_hash") or GENESIS_HASH,
        "anchoring": anchoring_summary_for_passport(doc),
        **({"timeline": timeline} if timeline is not None else {}),
    }


class PassportRepository:
    def __init__(self, db=None):
        self.db = db or get_firestore_client()

    def _batch_history(self, uid: str, batch_id: str, transaction=None) -> list[dict]:
        col = (
            self.db.collection("users")
            .document(uid)
            .collection("nursery_batches")
            .document(batch_id)
            .collection("history")
        )
        if not hasattr(col, "stream"):
            return []
        try:
            snapshots = col.stream(transaction=transaction) if transaction is not None else col.stream()
        except TypeError:
            snapshots = col.stream()
        return [{**snap.to_dict(), "id": snap.id} for snap in snapshots if snap.to_dict()]

    def issue_passport(self, uid: str, batch_id: str, *, grade: str = "Grade A") -> dict:
        ensure_database_writes_enabled()
        user_ref = self.db.collection("users").document(uid)
        batch_ref = user_ref.collection("nursery_batches").document(batch_id)
        passports_col = self.db.collection("plant_passports")
        token = secrets.token_urlsafe(24)
        new_ref = passports_col.document(token)
        timestamp = _now_iso()

        @firestore.transactional
        def issue(transaction):
            batch_snap = batch_ref.get(transaction=transaction)
            if not batch_snap.exists:
                raise AppError(404, "batch_not_found", "This batch was not found.")
            batch = batch_snap.to_dict()
            if batch.get("is_sample"):
                raise AppError(422, "sample_batch", "Example batches cannot receive live plant passports.")

            user_snap = user_ref.get(transaction=transaction)
            user_data = user_snap.to_dict() if user_snap.exists else {}
            nursery_details = user_data.get("nursery_details") or {}
            nursery_name = nursery_details.get("nursery_name") or user_data.get("name") or "Registered Nursery"
            nursery_verified = bool(user_data.get("verified"))

            seed_lot_id = batch.get("seed_lot_id")
            seed_lot_snapshot = None
            if seed_lot_id:
                lot_snap = user_ref.collection("nursery_seed_lots").document(seed_lot_id).get(transaction=transaction)
                if lot_snap.exists:
                    seed_lot_snapshot = _sanitize_seed_lot(seed_lot_id, lot_snap.to_dict())

            history_entries = sort_history_entries(self._batch_history(uid, batch_id, transaction=transaction))
            head_history_hash = (
                history_entries[-1].get("content_hash")
                if history_entries and history_entries[-1].get("content_hash")
                else GENESIS_HASH
            )

            query = passports_col.where("batch_id", "==", batch_id)
            try:
                prior_snaps = list(query.stream(transaction=transaction))
            except TypeError:
                prior_snaps = list(query.stream())
            prior_owned = [
                {**snap.to_dict(), "token": snap.id}
                for snap in prior_snaps
                if snap.to_dict().get("owner_uid") == uid
            ]
            prior_owned.sort(key=lambda item: str(item.get("issued_at") or ""))
            previous_hash = prior_owned[-1].get("content_hash") if prior_owned and prior_owned[-1].get("content_hash") else GENESIS_HASH
            for old in prior_owned:
                if not old.get("revoked"):
                    transaction.update(
                        passports_col.document(old["token"]),
                        {"revoked": True, "revoked_at": timestamp},
                    )

            record = {
                "token": token,
                "owner_uid": uid,
                "batch_id": batch_id,
                "seed_lot_id": seed_lot_id,
                "seed_lot": seed_lot_snapshot,
                "nursery_public_id": nursery_public_id_for(uid),
                "nursery_name": nursery_name,
                "crop": batch.get("crop") or "",
                "variety": batch.get("variety") or "",
                "sowing_date": batch.get("sowing_date") or "",
                "germinated_count": batch.get("germinated_count", 0),
                "plant_count": batch.get("plant_count", 0),
                "grade": grade,
                "growth_stage": batch.get("growth_stage") or "sown",
                "issued_at": timestamp,
                "revoked": False,
                "revoked_at": None,
                "previous_hash": previous_hash,
                "head_history_hash": head_history_hash,
            }
            record["content_hash"] = compute_chain_hash(previous_hash, passport_payload_for_hash(record))
            transaction.set(new_ref, record)
            return public_passport_view(record, nursery_verified=nursery_verified, timeline=_sanitize_timeline(history_entries))

        try:
            return issue(self.db.transaction())
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plant passport could not be issued.") from exc

    def get_active_for_batch(self, uid: str, batch_id: str) -> dict | None:
        try:
            batch_snap = self.db.collection("users").document(uid).collection("nursery_batches").document(batch_id).get()
            if not batch_snap.exists:
                raise AppError(404, "batch_not_found", "This batch was not found.")
            matches = [
                {**snap.to_dict(), "token": snap.id}
                for snap in self.db.collection("plant_passports").where("batch_id", "==", batch_id).stream()
                if snap.to_dict().get("owner_uid") == uid
            ]
            if not matches:
                return None
            matches.sort(key=lambda item: (bool(item.get("revoked", False)), item.get("issued_at") or ""))
            # Prefer non-revoked newest, else most recently issued
            active = [item for item in matches if not item.get("revoked")]
            chosen = active[-1] if active else sorted(matches, key=lambda item: item.get("issued_at") or "")[-1]
            return public_passport_view(chosen)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plant passport could not be loaded.") from exc

    def revoke_by_batch(self, uid: str, batch_id: str) -> dict:
        ensure_database_writes_enabled()
        try:
            batch_snap = self.db.collection("users").document(uid).collection("nursery_batches").document(batch_id).get()
            if not batch_snap.exists:
                raise AppError(404, "batch_not_found", "This batch was not found.")
            col = self.db.collection("plant_passports")
            revoked_tokens: list[str] = []
            timestamp = _now_iso()
            for snap in col.where("batch_id", "==", batch_id).stream():
                data = snap.to_dict()
                if data.get("owner_uid") == uid and not data.get("revoked"):
                    col.document(snap.id).update({"revoked": True, "revoked_at": timestamp})
                    revoked_tokens.append(snap.id)
            return {"batch_id": batch_id, "revoked_count": len(revoked_tokens), "revoked_tokens": revoked_tokens}
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plant passport could not be revoked.") from exc

    def revoke_by_token(self, uid: str, token: str) -> dict:
        ensure_database_writes_enabled()
        try:
            ref = self.db.collection("plant_passports").document(token)
            snap = ref.get()
            if not snap.exists:
                raise AppError(404, "passport_not_found", "Plant passport not found.")
            data = snap.to_dict()
            if data.get("owner_uid") != uid:
                raise AppError(404, "passport_not_found", "Plant passport not found.")
            timestamp = data.get("revoked_at") or _now_iso()
            if not data.get("revoked"):
                ref.update({"revoked": True, "revoked_at": timestamp})
            return {"token": token, "revoked": True, "revoked_at": timestamp}
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plant passport could not be revoked.") from exc

    def get_public_passport(self, token: str) -> dict:
        try:
            snap = self.db.collection("plant_passports").document(token).get()
            if not snap.exists:
                raise AppError(404, "passport_not_found", "No registered plant passport matches this token.")
            doc = {**snap.to_dict(), "token": snap.id}
            owner_uid = doc.get("owner_uid") or ""
            nursery_verified = False
            timeline: list[dict] = []
            if owner_uid:
                user_snap = self.db.collection("users").document(owner_uid).get()
                if user_snap.exists:
                    nursery_verified = bool((user_snap.to_dict() or {}).get("verified"))
                if doc.get("batch_id"):
                    history_entries = self._batch_history(owner_uid, doc["batch_id"])
                    timeline = _sanitize_timeline(history_entries)
            return public_passport_view(doc, nursery_verified=nursery_verified, timeline=timeline)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plant passport could not be loaded.") from exc

    def verify_passport(self, token: str) -> dict:
        try:
            snap = self.db.collection("plant_passports").document(token).get()
            if not snap.exists:
                raise AppError(404, "passport_not_found", "No registered plant passport matches this token.")
            doc = {**snap.to_dict(), "token": snap.id}
            owner_uid = doc.get("owner_uid") or ""
            history_entries = self._batch_history(owner_uid, doc["batch_id"]) if owner_uid and doc.get("batch_id") else []
            verification = verify_passport_and_history(doc, history_entries)
            anchoring = anchoring_summary_for_passport(doc)
            verification["checks"]["anchored_on_chain"] = anchoring["proof_valid"]
            return {
                "token": token,
                "batch_id": doc.get("batch_id"),
                "nursery_public_id": doc.get("nursery_public_id"),
                "nursery_name": doc.get("nursery_name") or "Registered Nursery",
                "issued_at": doc.get("issued_at"),
                "anchoring": anchoring,
                **verification,
            }
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The plant passport could not be verified.") from exc

    def anchor_passports(self, actor_uid: str, *, include_all: bool = False) -> dict:
        return anchor_pending_passports(
            self.db,
            actor_uid,
            owner_uid_filter=None if include_all else actor_uid,
        )

    def list_anchor_batches(self, limit: int = 20) -> list[dict]:
        try:
            items = [
                {
                    "id": snap.id,
                    "merkle_root": (snap.to_dict() or {}).get("merkle_root"),
                    "leaf_count": (snap.to_dict() or {}).get("leaf_count", 0),
                    "network": (snap.to_dict() or {}).get("network"),
                    "mode": (snap.to_dict() or {}).get("mode"),
                    "contract_address": (snap.to_dict() or {}).get("contract_address"),
                    "block_number": (snap.to_dict() or {}).get("block_number"),
                    "tx_hash": (snap.to_dict() or {}).get("tx_hash"),
                    "explorer_url": (snap.to_dict() or {}).get("explorer_url") or "",
                    "created_at": (snap.to_dict() or {}).get("created_at") or "",
                }
                for snap in self.db.collection("passport_anchor_batches").stream()
                if snap.to_dict()
            ]
            items.sort(key=lambda b: str(b.get("created_at") or ""), reverse=True)
            return items[:limit]
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Could not load anchor batches.") from exc
