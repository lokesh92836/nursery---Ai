from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4

from google.api_core.exceptions import GoogleAPICallError
from google.cloud import firestore

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.modules.passports.hashing import GENESIS_HASH, append_batch_history, read_batch_history_tip


def now():
    return datetime.now(timezone.utc).isoformat()


class NurseryRepository:
    def __init__(self):
        self.db = get_firestore_client()

    def _collection(self, uid, name):
        return self.db.collection("users").document(uid).collection(name)

    def _listing_ref(self, uid, batch_id):
        return self.db.collection("marketplace_listings").document(sha256(f"{uid}:{batch_id}".encode()).hexdigest())

    def _has_open_marketplace_orders(self, uid, batch_ids, transaction=None):
        mp_col = self.db.collection("marketplace_orders")
        if hasattr(mp_col, "where"):
            query = mp_col.where("owner_uid", "==", uid)
            try:
                snaps = query.stream() if transaction is None else query.stream(transaction=transaction)
            except TypeError:
                try:
                    snaps = query.stream()
                except TypeError:
                    snaps = mp_col.stream()
        else:
            snaps = mp_col.stream() if transaction is None else mp_col.stream(transaction=transaction)
        open_statuses = {"requested", "confirmed", "ready"}
        for snap in snaps:
            item = snap.to_dict() if hasattr(snap, "to_dict") else None
            if not item or item.get("owner_uid") != uid:
                continue
            if item.get("batch_id") in batch_ids and item.get("status") in open_statuses:
                return True
        return False

    def list_records(self, uid, name):
        try:
            return [{**snapshot.to_dict(), "id": snapshot.id} for snapshot in self._collection(uid, name).stream() if name != "nursery_seed_lots" or not snapshot.to_dict().get("deleted_at")]
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Nursery records are unavailable.") from exc

    def list_marketplace_listings(self, uid):
        try:
            return [{**snapshot.to_dict(), "id": snapshot.id} for snapshot in self.db.collection("marketplace_listings").where("owner_uid", "==", uid).stream() if snapshot.to_dict()]
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Your marketplace listings are unavailable.") from exc

    def get_irrigation_plan(self, uid, shed_id):
        try:
            shed = self._collection(uid, "nursery_sheds").document(shed_id).get()
            if not shed.exists:
                raise AppError(404, "shed_not_found", "The growing space was not found.")
            plan = self._collection(uid, "nursery_irrigation").document(shed_id).get()
            return plan.to_dict() if plan.exists else {"lines": []}
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The irrigation plan could not be loaded.") from exc

    def save_irrigation_plan(self, uid, shed_id, data):
        ensure_database_writes_enabled()
        try:
            shed = self._collection(uid, "nursery_sheds").document(shed_id).get()
            if not shed.exists:
                raise AppError(404, "shed_not_found", "The growing space was not found.")
            for line in data["lines"]:
                if line.get("batch_id"):
                    batch = self.get_batch(uid, line["batch_id"])
                    if not batch or batch.get("shed_id") != shed_id:
                        raise AppError(422, "invalid_batch", "Choose a batch belonging to this growing space.")
            self._collection(uid, "nursery_irrigation").document(shed_id).set(data)
            return data
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The irrigation plan could not be saved.") from exc

    def get_batch(self, uid, batch_id):
        try:
            snapshot = self._collection(uid, "nursery_batches").document(batch_id).get()
            return {**snapshot.to_dict(), "id": snapshot.id} if snapshot.exists else None
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The batch could not be loaded.") from exc

    def get_layout(self, uid):
        try:
            snapshot = self._collection(uid, "nursery_layout").document("map").get()
            return snapshot.to_dict() if snapshot.exists else None
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Nursery map is unavailable.") from exc

    def save_layout(self, uid, data):
        ensure_database_writes_enabled()
        try:
            self._collection(uid, "nursery_layout").document("map").set(data)
            return data
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Nursery map could not be saved.") from exc

    def create_shed(self, uid, data):
        ensure_database_writes_enabled()
        shed_id = uuid4().hex
        record = {**data, "occupied": 0, "created_at": now(), "updated_at": now()}
        try:
            self._collection(uid, "nursery_sheds").document(shed_id).create(record)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The shed could not be saved.") from exc
        return {**record, "id": shed_id}

    def save_seed_lot(self, uid, data, lot_id=None):
        ensure_database_writes_enabled()
        creating = lot_id is None
        lot_id = lot_id or uuid4().hex
        ref = self._collection(uid, "nursery_seed_lots").document(lot_id)
        transaction = self.db.transaction()

        @firestore.transactional
        def save(transaction):
            snapshot = ref.get(transaction=transaction)
            if not creating and (not snapshot.exists or snapshot.to_dict().get("deleted_at")):
                raise AppError(404, "seed_lot_not_found", "This seed lot was not found.")
            previous = snapshot.to_dict() if snapshot.exists else None
            if previous and data["revision"] != previous.get("revision", 1):
                raise AppError(409, "seed_lot_changed", "This seed lot changed elsewhere. Reload before saving.")
            if previous and data["unit"] != previous.get("unit"):
                raise AppError(409, "seed_lot_unit_changed", "A seed lot's unit cannot be changed after creation.")
            timestamp = now()
            fields = {key: value for key, value in data.items() if key != "revision"}
            record = {**fields, "revision": previous.get("revision", 1) + 1 if previous else 1, "created_at": previous["created_at"] if previous else timestamp, "updated_at": timestamp}
            transaction.set(ref, record)
            transaction.set(ref.collection("history").document(uuid4().hex), {"previous": previous, "current": record, "changed_at": timestamp, "actor_uid": uid})
            return {**record, "id": lot_id}
        try:
            return save(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The seed lot could not be saved.") from exc

    def delete_seed_lot(self, uid, lot_id, revision):
        ensure_database_writes_enabled()
        ref = self._collection(uid, "nursery_seed_lots").document(lot_id)
        transaction = self.db.transaction()

        @firestore.transactional
        def delete(transaction):
            snapshot = ref.get(transaction=transaction)
            if not snapshot.exists or snapshot.to_dict().get("deleted_at"):
                raise AppError(404, "seed_lot_not_found", "This seed lot was not found.")
            previous = snapshot.to_dict()
            if previous.get("revision", 1) != revision:
                raise AppError(409, "seed_lot_changed", "This seed lot changed elsewhere. Reload before deleting.")
            timestamp = now()
            record = {**previous, "revision": revision + 1, "updated_at": timestamp, "deleted_at": timestamp}
            transaction.set(ref, record)
            transaction.set(ref.collection("history").document(uuid4().hex), {"previous": previous, "current": record, "changed_at": timestamp, "actor_uid": uid})
            return {"deleted": True}
        try:
            return delete(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The seed lot could not be deleted.") from exc

    def update_shed(self, uid, shed_id, data):
        ensure_database_writes_enabled()
        shed_ref = self._collection(uid, "nursery_sheds").document(shed_id)
        transaction = self.db.transaction()

        @firestore.transactional
        def update(transaction):
            snapshot = shed_ref.get(transaction=transaction)
            if not snapshot.exists:
                raise AppError(404, "shed_not_found", "This shed was not found.")
            existing = snapshot.to_dict()
            if bool(data.get("is_sample", False)) != bool(existing.get("is_sample", False)):
                raise AppError(422, "sample_status_changed", "Example records cannot be changed into live records.")
            if data["capacity"] < existing.get("occupied", 0):
                raise AppError(409, "shed_capacity_exceeded", "Capacity cannot be lower than current occupancy.")
            records = self._collection(uid, "nursery_batches").stream(transaction=transaction)
            if any(item.to_dict().get("shed_id") == shed_id and item.to_dict().get("section") not in data["sections"] for item in records):
                raise AppError(409, "section_in_use", "Move batches before removing their section.")
            record = {**existing, **data, "updated_at": now()}
            transaction.set(shed_ref, record)
            return {**record, "id": shed_id}

        try:
            return update(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The shed could not be saved.") from exc

    def delete_shed(self, uid, shed_id, delete_batches=False, expected_batch_ids=None):
        ensure_database_writes_enabled()
        ref = self._collection(uid, "nursery_sheds").document(shed_id)
        transaction = self.db.transaction()

        @firestore.transactional
        def delete(transaction):
            snapshot = ref.get(transaction=transaction)
            if not snapshot.exists:
                raise AppError(404, "shed_not_found", "This growing space was not found.")
            batches = [item for item in self._collection(uid, "nursery_batches").stream(transaction=transaction) if item.to_dict().get("shed_id") == shed_id]
            if delete_batches and {item.id for item in batches} != set(expected_batch_ids or []):
                raise AppError(409, "shed_batches_changed", "The batches in this space changed. Refresh and review them before deleting.")
            if batches and not delete_batches:
                raise AppError(409, "shed_in_use", "Delete or move its batches before deleting this growing space.")
            if batches:
                batch_ids = {item.id for item in batches}
                orders = self._collection(uid, "nursery_orders").stream(transaction=transaction)
                if any(item.to_dict().get("batch_id") in batch_ids for item in orders):
                    raise AppError(409, "shed_has_orders", "This growing space has batches linked to orders. Move those batches to another space before deleting it.")
                if self._has_open_marketplace_orders(uid, batch_ids, transaction=transaction):
                    raise AppError(409, "shed_has_orders", "This growing space has batches with open marketplace orders.")
                batch_collection = self._collection(uid, "nursery_batches")
                refs = []
                for item in batches:
                    batch_ref = batch_collection.document(item.id)
                    history = list(batch_ref.collection("history").stream(transaction=transaction))
                    refs.extend(batch_ref.collection("history").document(entry.id) for entry in history)
                    listing_ref = self._listing_ref(uid, item.id)
                    if listing_ref.get(transaction=transaction).exists:
                        refs.append(listing_ref)
                    refs.append(batch_ref)
                if len(refs) + 1 > 400:
                    raise AppError(409, "shed_history_too_large", "This space has too many batch records to delete at once. Delete batches individually first.")
                for batch_ref in refs:
                    transaction.delete(batch_ref)
            transaction.delete(ref)
            return {"deleted": True, "deleted_batches": len(batches)}
        try:
            return delete(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The growing space could not be deleted.") from exc

    def delete_batch(self, uid, batch_id):
        ensure_database_writes_enabled()
        ref = self._collection(uid, "nursery_batches").document(batch_id)
        transaction = self.db.transaction()

        @firestore.transactional
        def delete(transaction):
            snapshot = ref.get(transaction=transaction)
            if not snapshot.exists:
                raise AppError(404, "batch_not_found", "This batch was not found.")
            batch = snapshot.to_dict()
            shed_ref = self._collection(uid, "nursery_sheds").document(batch["shed_id"])
            shed = shed_ref.get(transaction=transaction)
            if not shed.exists:
                raise AppError(409, "shed_not_found", "The batch's growing space was not found.")
            orders = self._collection(uid, "nursery_orders").stream(transaction=transaction)
            if any(item.to_dict().get("batch_id") == batch_id for item in orders):
                raise AppError(409, "batch_has_orders", "This batch has orders and cannot be deleted. Archive it instead.")
            if self._has_open_marketplace_orders(uid, {batch_id}, transaction=transaction):
                raise AppError(409, "batch_has_orders", "This batch has open marketplace orders and cannot be deleted.")
            history = list(ref.collection("history").stream(transaction=transaction))
            listing_ref = self._listing_ref(uid, batch_id)
            listing_snap = listing_ref.get(transaction=transaction)
            if len(history) > 400:
                raise AppError(409, "batch_history_too_large", "This batch has extensive history. Archive it instead.")
            count = batch.get("plant_count", 0) if batch.get("status") == "active" else 0
            occupied = shed.to_dict().get("occupied", 0)
            if occupied < count:
                raise AppError(409, "invalid_occupancy", "Growing space occupancy does not match this batch.")
            transaction.update(shed_ref, {"occupied": occupied - count, "updated_at": now()})
            for item in history:
                transaction.delete(ref.collection("history").document(item.id))
            if listing_snap.exists:
                transaction.delete(listing_ref)
            transaction.delete(ref)
            return {"deleted": True}
        try:
            return delete(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The batch could not be deleted.") from exc

    def save_batch(self, uid, batch_id, data, creating=False):
        ensure_database_writes_enabled()
        batch_id = uuid4().hex if creating else batch_id
        batches = self._collection(uid, "nursery_batches")
        sheds = self._collection(uid, "nursery_sheds")
        batch_ref = batches.document(batch_id)
        updated_at = now()
        transaction = self.db.transaction()

        @firestore.transactional
        def save(transaction):
            previous_snapshot = batch_ref.get(transaction=transaction)
            if not creating and not previous_snapshot.exists:
                raise AppError(404, "batch_not_found", "This batch was not found.")
            previous = previous_snapshot.to_dict() if previous_snapshot.exists else None
            if previous and data.get("revision") is not None and data["revision"] != previous.get("revision", 1):
                raise AppError(409, "batch_changed", "This batch changed elsewhere. Reload before saving.")
            if previous and bool(data.get("is_sample", False)) != bool(previous.get("is_sample", False)):
                raise AppError(422, "sample_status_changed", "Example records cannot be changed into live records.")
            new_shed_ref = sheds.document(data["shed_id"])
            new_snapshot = new_shed_ref.get(transaction=transaction)
            old_shed_ref = sheds.document(previous["shed_id"]) if previous and previous["shed_id"] != data["shed_id"] else None
            old_snapshot = old_shed_ref.get(transaction=transaction) if old_shed_ref else None
            if not new_snapshot.exists or (old_snapshot is not None and not old_snapshot.exists):
                raise AppError(404, "shed_not_found", "The selected shed was not found.")
            shed = new_snapshot.to_dict()
            if bool(data.get("is_sample", False)) != bool(shed.get("is_sample", False)):
                raise AppError(422, "sample_mismatch", "Example batches must stay in example growing spaces.")
            if data["section"] not in shed["sections"]:
                raise AppError(422, "invalid_section", "Choose a section in the selected shed.")
            new_count = data["plant_count"] if data["status"] == "active" else 0
            old_count = previous["plant_count"] if previous and previous["status"] == "active" else 0
            occupied = shed.get("occupied", 0) + new_count - (old_count if not old_shed_ref else 0)
            if occupied > shed["capacity"] or occupied < 0:
                raise AppError(409, "shed_capacity_exceeded", "The selected shed does not have enough available capacity.")
            if old_shed_ref and old_snapshot.to_dict().get("occupied", 0) < old_count:
                raise AppError(409, "invalid_occupancy", "The previous shed occupancy does not match this batch.")
            seed_lot_id = data.get("seed_lot_id")
            if seed_lot_id:
                seed_lot_snap = self._collection(uid, "nursery_seed_lots").document(seed_lot_id).get(transaction=transaction)
                if not seed_lot_snap.exists or seed_lot_snap.to_dict().get("deleted_at"):
                    raise AppError(422, "invalid_seed_lot", "Choose an active, non-deleted seed lot belonging to your nursery.")
            history_state = (GENESIS_HASH, 1) if previous is None else read_batch_history_tip(batch_ref, transaction)
            listing_ref = self._listing_ref(uid, batch_id) if not creating and data.get("status") == "closed" else None
            listing_snap = listing_ref.get(transaction=transaction) if listing_ref else None
            fields = {key: value for key, value in data.items() if key != "revision"}
            record = {
                **fields,
                "revision": (previous.get("revision", 1) + 1) if previous else 1,
                "created_at": previous.get("created_at", updated_at) if previous else updated_at,
                "updated_at": updated_at,
            }
            transaction.set(batch_ref, record)
            transaction.update(new_shed_ref, {"occupied": occupied, "updated_at": updated_at})
            if old_shed_ref:
                transaction.update(old_shed_ref, {"occupied": old_snapshot.to_dict().get("occupied", 0) - old_count, "updated_at": updated_at})
            if listing_snap and listing_snap.exists and (listing_snap.to_dict() or {}).get("published"):
                transaction.update(listing_ref, {"published": False, "updated_at": updated_at})
            append_batch_history(
                transaction,
                batch_ref,
                previous=previous,
                current=record,
                changed_at=updated_at,
                actor_uid=uid,
                history_state=history_state,
            )
            return {**record, "id": batch_id}

        try:
            return save(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The batch could not be saved.") from exc

    def history(self, uid, batch_id):
        try:
            batch = self._collection(uid, "nursery_batches").document(batch_id)
            if not batch.get().exists:
                raise AppError(404, "batch_not_found", "This batch was not found.")
            return [{**item.to_dict(), "id": item.id} for item in batch.collection("history").order_by("changed_at", direction=firestore.Query.DESCENDING).stream()]
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "Batch history is unavailable.") from exc

    def create_order(self, uid, data):
        ensure_database_writes_enabled()
        transaction = self.db.transaction()
        order_id = uuid4().hex
        order_ref = self._collection(uid, "nursery_orders").document(order_id)
        batch_ref = self._collection(uid, "nursery_batches").document(data["batch_id"])

        @firestore.transactional
        def create(transaction):
            snapshot = batch_ref.get(transaction=transaction)
            if not snapshot.exists or snapshot.to_dict().get("status") != "active":
                raise AppError(404, "batch_not_found", "Choose an active batch in your nursery.")
            batch = snapshot.to_dict()
            if batch.get("is_sample", False):
                raise AppError(422, "sample_batch", "Example batches cannot be used for real orders.")
            if data["quantity"] > batch["plant_count"]:
                raise AppError(409, "insufficient_stock", "The batch does not have enough plants for this order.")
            record = {**data, "status": "pending", "created_at": now(), "updated_at": now()}
            transaction.set(order_ref, record)
            return {**record, "id": order_id}
        try:
            return create(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The order could not be saved.") from exc

    def fulfill_order(self, uid, order_id):
        ensure_database_writes_enabled()
        transaction = self.db.transaction()
        order_ref = self._collection(uid, "nursery_orders").document(order_id)

        @firestore.transactional
        def fulfill(transaction):
            snapshot = order_ref.get(transaction=transaction)
            if not snapshot.exists:
                raise AppError(404, "order_not_found", "This order was not found.")
            order = snapshot.to_dict()
            if order["status"] == "fulfilled":
                return {**order, "id": order_id}
            if order["status"] != "pending":
                raise AppError(409, "invalid_order_status", "Only pending orders can be fulfilled.")
            batch_ref = self._collection(uid, "nursery_batches").document(order["batch_id"])
            batch_snapshot = batch_ref.get(transaction=transaction)
            if not batch_snapshot.exists:
                raise AppError(404, "batch_not_found", "The order batch was not found.")
            batch = batch_snapshot.to_dict()
            shed_ref = self._collection(uid, "nursery_sheds").document(batch["shed_id"])
            shed_snapshot = shed_ref.get(transaction=transaction)
            if batch.get("is_sample", False):
                raise AppError(422, "sample_batch", "Example batches cannot be used for real orders.")
            if not shed_snapshot.exists or batch["status"] != "active" or batch["plant_count"] < order["quantity"]:
                raise AppError(409, "insufficient_stock", "There are not enough active plants to fulfill this order.")
            occupied = shed_snapshot.to_dict().get("occupied", 0)
            if occupied < order["quantity"]:
                raise AppError(409, "invalid_occupancy", "Shed occupancy does not match this order. Review the batch before fulfilling it.")
            history_state = read_batch_history_tip(batch_ref, transaction)
            timestamp = now()
            updated_batch = {
                **batch,
                "plant_count": batch["plant_count"] - order["quantity"],
                "revision": batch.get("revision", 1) + 1,
                "updated_at": timestamp,
            }
            updated_order = {**order, "status": "fulfilled", "updated_at": timestamp}
            transaction.set(batch_ref, updated_batch)
            transaction.update(shed_ref, {"occupied": occupied - order["quantity"], "updated_at": timestamp})
            transaction.set(order_ref, updated_order)
            append_batch_history(
                transaction,
                batch_ref,
                previous=batch,
                current=updated_batch,
                changed_at=timestamp,
                actor_uid=uid,
                extra={"order_id": order_id},
                history_state=history_state,
            )
            return {**updated_order, "id": order_id}
        try:
            return fulfill(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The order could not be fulfilled.") from exc

    def save_issue(self, uid, data, issue_id=None):
        ensure_database_writes_enabled()
        creating = issue_id is None
        issue_id = issue_id or uuid4().hex
        ref = self._collection(uid, "nursery_issues").document(issue_id)
        transaction = self.db.transaction()

        @firestore.transactional
        def save(transaction):
            existing = ref.get(transaction=transaction)
            if not creating and not existing.exists:
                raise AppError(404, "issue_not_found", "This issue was not found.")
            if data.get("order_id"):
                order = self._collection(uid, "nursery_orders").document(data["order_id"]).get(transaction=transaction)
                if not order.exists:
                    raise AppError(404, "order_not_found", "This order was not found.")
            previous = existing.to_dict() if existing.exists else None
            record = {**data, "created_at": previous.get("created_at", now()) if previous else now(), "updated_at": now()}
            transaction.set(ref, record)
            return {**record, "id": issue_id}
        try:
            return save(transaction)
        except GoogleAPICallError as exc:
            raise AppError(503, "database_unavailable", "The issue could not be saved.") from exc
