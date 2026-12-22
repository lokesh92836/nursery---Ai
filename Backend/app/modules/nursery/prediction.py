"""Compatibility wrapper delegating nursery predictions to the versioned horticulture ML service."""

from datetime import date

from app.modules.ml.models import estimate_germination_ml, predict_batch_ready_ml


def predict_batch_ready_date(
    batch: dict,
    batch_history: list[dict],
    peer_batches: list[dict],
    *,
    shed: dict | None = None,
    seed_lot: dict | None = None,
    today: date | None = None,
) -> dict:
    return predict_batch_ready_ml(
        batch,
        batch_history,
        peer_batches,
        shed=shed,
        seed_lot=seed_lot,
        today=today,
    )


def estimate_germination_and_survival(
    *,
    crop: str,
    variety: str = "",
    seed_lot: dict | None = None,
    sowing_date: date | None = None,
    seasonal_suitability: str = "",
    seed_quantity: int = 100,
    peer_batches: list[dict] | None = None,
    structure_type: str | None = None,
) -> dict:
    return estimate_germination_ml(
        crop=crop,
        variety=variety,
        seed_lot=seed_lot,
        sowing_date=sowing_date,
        seasonal_suitability=seasonal_suitability,
        seed_quantity=seed_quantity,
        peer_batches=peer_batches,
        structure_type=structure_type,
    )
