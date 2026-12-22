from datetime import datetime, timedelta, timezone
from decimal import Decimal
import statistics
from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from google.api_core.exceptions import GoogleAPICallError
from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import AppError
from app.core.firebase import ensure_database_writes_enabled, get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, require_roles
from app.modules.ml.models import forecast_horticulture_demand
from app.modules.nursery.repository import NurseryRepository
from app.modules.nursery.router import get_nursery_repository

agent_router = APIRouter(tags=["nursery agent plans"])
nursery_only = require_roles("nursery")


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now_utc().isoformat()


def get_agent_db():
    return get_firestore_client()


class CreateAgentPlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)
    goal: str = Field(min_length=4, max_length=600)
    max_price_change_pct: float = Field(default=20.0, gt=0.0, le=30.0)


class ExecuteAgentPlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    approved_step_ids: list[str] = Field(min_length=1, max_length=20)
    step_overrides: dict[str, dict[str, Any]] = Field(default_factory=dict)
    request_id: str = Field(pattern=r"^[0-9a-f]{32}$")


def _round_price(value: float) -> float:
    return round(float(Decimal(str(value)).quantize(Decimal("0.01"))), 2)


def _read_low_stock_seeds(repo: NurseryRepository, uid: str) -> list[dict]:
    lots = [s for s in repo.list_records(uid, "nursery_seed_lots") if not s.get("deleted_at") and not s.get("is_sample")]
    low = []
    for lot in lots:
        qty = float(lot.get("quantity") or 0)
        threshold = float(lot.get("low_stock_threshold") or 0)
        if threshold > 0 and qty <= threshold:
            target = max(10.0, threshold * 2.0)
            suggested_order = max(1.0, round(target - qty, 2))
            low.append(
                {
                    "lot_id": lot["id"],
                    "crop": lot.get("crop") or "",
                    "variety": lot.get("variety") or "",
                    "unit": lot.get("unit") or "seeds",
                    "quantity": qty,
                    "low_stock_threshold": threshold,
                    "suggested_restock": suggested_order,
                }
            )
    return low[:5]


def _read_listing_reprice_opportunities(repo: NurseryRepository, db, uid: str, max_pct: float) -> list[dict]:
    batches = {b["id"]: b for b in repo.list_records(uid, "nursery_batches") if not b.get("is_sample") and b.get("id")}
    own_listings = repo.list_marketplace_listings(uid)
    if not own_listings:
        return []

    # Peer prices by crop (anonymized, public non-sample listings)
    peer_prices_by_crop: dict[str, list[float]] = {}
    for snap in db.collection("marketplace_listings").stream():
        doc = snap.to_dict()
        if not doc or not doc.get("published") or doc.get("owner_uid") == uid:
            continue
        p = doc.get("price_per_plant")
        if not isinstance(p, (int, float)) or p <= 0:
            continue
        b_snap = db.collection("users").document(doc["owner_uid"]).collection("nursery_batches").document(doc.get("batch_id", "")).get()
        if not b_snap.exists:
            continue
        b = b_snap.to_dict() or {}
        if b.get("status") == "active" and not b.get("is_sample") and b.get("crop"):
            key = b["crop"].strip().casefold()
            peer_prices_by_crop.setdefault(key, []).append(float(p))

    proposals = []
    for item in own_listings:
        b = batches.get(item.get("batch_id"))
        if not b or b.get("status") != "active":
            continue
        cur = float(item.get("price_per_plant") or 0)
        if cur <= 0:
            continue
        crop_key = (b.get("crop") or "").strip().casefold()
        peers = peer_prices_by_crop.get(crop_key) or []
        if peers:
            market_med = float(statistics.median(peers))
            raw_target = cur * 0.5 + market_med * 0.5
        elif b.get("growth_stage") == "ready" and (b.get("plant_count") or 0) >= 200:
            # Gentle ready-stock discount to prevent overgrowth in trays
            market_med = cur * 0.9
            raw_target = market_med
        else:
            continue

        cap_low = cur * (1.0 - max_pct / 100.0)
        cap_high = cur * (1.0 + max_pct / 100.0)
        bounded = _round_price(max(0.5, min(cap_high, max(cap_low, raw_target))))
        if abs(bounded - cur) >= 0.05:
            proposals.append(
                {
                    "listing_id": item["id"],
                    "batch_id": b["id"],
                    "crop": b.get("crop") or "",
                    "variety": b.get("variety") or "",
                    "current_price": cur,
                    "suggested_price": bounded,
                    "market_reference": round(market_med, 2),
                }
            )
    return proposals[:3]


def _read_irrigation_adjustments(repo: NurseryRepository, uid: str, goal: str) -> list[dict]:
    g_lower = goal.casefold()
    sheds = [s for s in repo.list_records(uid, "nursery_sheds") if not s.get("is_sample")]
    adjustments = []
    rain_hint = any(k in g_lower for k in ("rain", "monsoon", "skip", "reduce", "humidity", "irrigation", "misting"))
    heat_hint = any(k in g_lower for k in ("heat", "summer", "hot", "dry"))
    for shed in sheds[:4]:
        plan = repo.get_irrigation_plan(uid, shed["id"])
        lines = plan.get("lines") or []
        if not lines:
            continue
        new_lines = []
        changed = False
        for line in lines:
            orig_mins = int(line.get("minutes_per_cycle") or 10)
            orig_cycles = int(line.get("cycles_per_day") or 2)
            if rain_hint and not heat_hint:
                new_mins = max(3, round(orig_mins * 0.7))
                new_cycles = max(1, orig_cycles - 1 if orig_cycles > 1 else 1)
            elif heat_hint:
                new_mins = min(120, round(orig_mins * 1.2))
                new_cycles = min(12, orig_cycles + 1)
            else:
                new_mins = orig_mins
                new_cycles = orig_cycles
            if new_mins != orig_mins or new_cycles != orig_cycles:
                changed = True
            new_lines.append({**line, "minutes_per_cycle": new_mins, "cycles_per_day": new_cycles})
        if changed:
            adjustments.append(
                {
                    "shed_id": shed["id"],
                    "shed_name": shed.get("name") or shed["id"],
                    "before_lines": lines,
                    "after_lines": new_lines,
                }
            )
    return adjustments[:2]


def synthesize_agent_plan(db, repo: NurseryRepository, uid: str, payload: CreateAgentPlanInput) -> dict:
    ensure_database_writes_enabled()
    goal = payload.goal
    trace: list[str] = []
    steps: list[dict] = []

    low_seeds = _read_low_stock_seeds(repo, uid)
    trace.append(f"get_low_stock_seeds -> {len(low_seeds)} lot(s) below threshold")
    for item in low_seeds:
        step_id = f"step_{len(steps) + 1}"
        steps.append(
            {
                "step_id": step_id,
                "tool_name": "create_seed_restock_task",
                "title": f"Draft seed restock order: {item['crop']} {item['variety']}".strip(),
                "rationale": f"Current lot stock ({item['quantity']} {item['unit']}) is at/below threshold ({item['low_stock_threshold']}).",
                "target_id": item["lot_id"],
                "before": {"quantity": item["quantity"], "threshold": item["low_stock_threshold"], "unit": item["unit"]},
                "after": {"suggested_restock_quantity": item["suggested_restock"], "task_status": "open"},
                "payload": {
                    "lot_id": item["lot_id"],
                    "crop": item["crop"],
                    "variety": item["variety"],
                    "restock_quantity": item["suggested_restock"],
                    "unit": item["unit"],
                },
                "editable_fields": ["restock_quantity"],
                "status": "pending",
            }
        )

    reprices = _read_listing_reprice_opportunities(repo, db, uid, payload.max_price_change_pct)
    trace.append(f"get_ready_batches_for_repricing -> {len(reprices)} price proposal(s)")
    for rp in reprices:
        step_id = f"step_{len(steps) + 1}"
        steps.append(
            {
                "step_id": step_id,
                "tool_name": "update_listing_price",
                "title": f"Adjust listing price for {rp['crop']} {rp['variety']}".strip(),
                "rationale": f"Aligns with peer horticulture benchmark (~₹{rp['market_reference']}) within ±{payload.max_price_change_pct:.0f}% owner guardrail.",
                "target_id": rp["batch_id"],
                "before": {"price_per_plant": rp["current_price"]},
                "after": {"price_per_plant": rp["suggested_price"]},
                "payload": {
                    "listing_id": rp["listing_id"],
                    "batch_id": rp["batch_id"],
                    "price_per_plant": rp["suggested_price"],
                    "original_price": rp["current_price"],
                },
                "editable_fields": ["price_per_plant"],
                "status": "pending",
            }
        )

    irri_changes = _read_irrigation_adjustments(repo, uid, goal)
    trace.append(f"get_irrigation_lines -> {len(irri_changes)} schedule update(s)")
    for adj in irri_changes:
        step_id = f"step_{len(steps) + 1}"
        before_mins = adj["before_lines"][0].get("minutes_per_cycle")
        after_mins = adj["after_lines"][0].get("minutes_per_cycle")
        steps.append(
            {
                "step_id": step_id,
                "tool_name": "set_irrigation_schedule",
                "title": f"Tune irrigation cycles for {adj['shed_name']}",
                "rationale": "Balances polyhouse/shade-net moisture cycles according to seasonal goal without unattended hardware actuation.",
                "target_id": adj["shed_id"],
                "before": {"lines_count": len(adj["before_lines"]), "sample_minutes_per_cycle": before_mins},
                "after": {"lines_count": len(adj["after_lines"]), "sample_minutes_per_cycle": after_mins},
                "payload": {
                    "shed_id": adj["shed_id"],
                    "lines": adj["after_lines"],
                },
                "editable_fields": [],
                "status": "pending",
            }
        )

    # Check forecast gaps -> propose next sowing task
    batches = repo.list_records(uid, "nursery_batches")
    orders = repo.list_records(uid, "nursery_orders")
    demand = forecast_horticulture_demand(batches, orders, [])
    trace.append(f"forecast_horticulture_demand -> {len(demand['sowing_recommendations'])} crop target(s)")
    for rec in [r for r in demand["sowing_recommendations"] if r["recommended_trays_98cell"] > 0][:2]:
        step_id = f"step_{len(steps) + 1}"
        steps.append(
            {
                "step_id": step_id,
                "tool_name": "create_sowing_plan_task",
                "title": f"Schedule pro-tray sowing: {rec['crop']} ({rec['recommended_trays_98cell']} trays)",
                "rationale": f"Forecast shows upcoming gap of {rec['shortage_gap']} plants; sow by {rec['target_sow_by']} ({rec['lead_days']}d lead).",
                "target_id": rec["crop"],
                "before": {"active_plants": rec["active_plants"]},
                "after": {"planned_trays_98cell": rec["recommended_trays_98cell"], "target_sow_by": rec["target_sow_by"]},
                "payload": {
                    "crop": rec["crop"],
                    "trays_98cell": rec["recommended_trays_98cell"],
                    "target_sow_by": rec["target_sow_by"],
                },
                "editable_fields": ["trays_98cell"],
                "status": "pending",
            }
        )

    # Ensure even an empty nursery gets a clear safe planning checklist note
    now_dt = _now_utc()
    plan_id = uuid4().hex
    plan = {
        "id": plan_id,
        "owner_uid": uid,
        "goal": goal,
        "status": "proposed",
        "max_price_change_pct": payload.max_price_change_pct,
        "steps": steps,
        "tool_trace": trace,
        "prompt_injection_protected": True,
        "execution_request_id": None,
        "expires_at": (now_dt + timedelta(hours=24)).isoformat(),
        "created_at": now_dt.isoformat(),
        "updated_at": now_dt.isoformat(),
    }
    try:
        db.collection("users").document(uid).collection("agent_plans").document(plan_id).set(plan)
        return plan
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not persist agent plan.") from exc


@agent_router.post("/agent-plans", status_code=201)
@limiter.limit("10/minute")
def create_agent_plan_endpoint(
    request: Request,
    payload: CreateAgentPlanInput,
    principal: Annotated[Principal, Depends(nursery_only)],
    repo: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_agent_db),
):
    return synthesize_agent_plan(db, repo, principal.uid, payload)


@agent_router.get("/agent-plans")
@limiter.limit(api_rate_limit())
def list_agent_plans_endpoint(
    request: Request,
    principal: Annotated[Principal, Depends(nursery_only)],
    db=Depends(get_agent_db),
):
    try:
        items = [
            {**snap.to_dict(), "id": snap.id}
            for snap in db.collection("users").document(principal.uid).collection("agent_plans").stream()
            if snap.to_dict()
        ]
        items.sort(key=lambda p: str(p.get("created_at") or ""), reverse=True)
        return items[:25]
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not load agent plans.") from exc


@agent_router.post("/agent-plans/{plan_id}/execute")
@limiter.limit(api_rate_limit())
def execute_agent_plan_endpoint(
    request: Request,
    plan_id: str,
    payload: ExecuteAgentPlanInput,
    principal: Annotated[Principal, Depends(nursery_only)],
    repo: Annotated[NurseryRepository, Depends(get_nursery_repository)],
    db=Depends(get_agent_db),
):
    ensure_database_writes_enabled()
    try:
        plan_ref = db.collection("users").document(principal.uid).collection("agent_plans").document(plan_id)
        snap = plan_ref.get()
        if not snap.exists:
            raise AppError(404, "plan_not_found", "Agent plan was not found.")
        plan = snap.to_dict() or {}

        if plan.get("execution_request_id") == payload.request_id:
            return {**plan, "id": plan_id}

        if plan.get("status") not in {"proposed", "partially_approved"}:
            raise AppError(409, "plan_already_finalized", f"This plan has already been finalized ({plan.get('status')}).")

        exp_raw = plan.get("expires_at")
        if exp_raw:
            exp_dt = datetime.fromisoformat(exp_raw.replace("Z", "+00:00"))
            if _now_utc() > exp_dt:
                plan_ref.update({"status": "expired", "updated_at": _now_iso()})
                raise AppError(409, "plan_expired", "This agent plan has expired. Generate a fresh plan.")

        approved_set = set(payload.approved_step_ids)
        max_pct = float(plan.get("max_price_change_pct") or 25.0)
        steps = plan.get("steps") or []
        valid_ids = {s["step_id"] for s in steps}
        if not approved_set.issubset(valid_ids):
            raise AppError(422, "invalid_step_id", "Approved step IDs must belong to this plan.")

        executed_count = 0
        failed_count = 0
        updated_steps = []
        now_str = _now_iso()

        for step in steps:
            sid = step["step_id"]
            if sid not in approved_set:
                updated_steps.append({**step, "status": "skipped"})
                continue

            overrides = payload.step_overrides.get(sid) or {}
            merged_payload = {**(step.get("payload") or {})}
            tool = step.get("tool_name")

            try:
                if tool == "create_seed_restock_task":
                    qty = float(overrides.get("restock_quantity", merged_payload["restock_quantity"]))
                    if qty <= 0 or qty > 100000:
                        raise ValueError("Restock quantity out of safe range (1-100000).")
                    created = repo.save_issue(
                        principal.uid,
                        {
                            "title": f"Restock {merged_payload['crop']} {merged_payload.get('variety', '')} ({qty} {merged_payload['unit']})".strip(),
                            "owner": f"agent on behalf of {principal.email or principal.uid}",
                            "status": "open",
                            "order_id": None,
                            "notes": f"Approved via Agent Plan {plan_id}: reorder {qty} {merged_payload['unit']} for lot {merged_payload['lot_id']}.",
                        },
                    )
                    updated_steps.append({**step, "status": "executed", "result_id": created["id"]})
                    executed_count += 1

                elif tool == "create_sowing_plan_task":
                    trays = int(overrides.get("trays_98cell", merged_payload["trays_98cell"]))
                    if trays <= 0 or trays > 10000:
                        raise ValueError("Tray count out of safe range (1-10000).")
                    created = repo.save_issue(
                        principal.uid,
                        {
                            "title": f"Sow {trays} trays of {merged_payload['crop']} by {merged_payload['target_sow_by']}",
                            "owner": f"agent on behalf of {principal.email or principal.uid}",
                            "status": "open",
                            "order_id": None,
                            "notes": f"Forecast-driven sowing checklist item approved in plan {plan_id}.",
                        },
                    )
                    updated_steps.append({**step, "status": "executed", "result_id": created["id"]})
                    executed_count += 1

                elif tool == "update_listing_price":
                    orig = float(merged_payload["original_price"])
                    new_price = _round_price(float(overrides.get("price_per_plant", merged_payload["price_per_plant"])))
                    if orig <= 0 or new_price < 0.5:
                        raise ValueError("Listing price must be at least 0.50 INR.")
                    pct_delta = abs(new_price - orig) / orig * 100.0
                    if pct_delta > max_pct + 0.01:
                        raise ValueError(f"Price edit ({pct_delta:.1f}%) exceeds safety limit (±{max_pct:.0f}%).")
                    listing_ref = db.collection("marketplace_listings").document(merged_payload["listing_id"])
                    if not listing_ref.get().exists:
                        raise ValueError("Listing no longer exists.")
                    listing_ref.update({"price_per_plant": new_price, "updated_at": now_str})
                    updated_steps.append({**step, "status": "executed", "applied_price": new_price})
                    executed_count += 1

                elif tool == "set_irrigation_schedule":
                    repo.save_irrigation_plan(principal.uid, merged_payload["shed_id"], {"lines": merged_payload["lines"]})
                    updated_steps.append({**step, "status": "executed"})
                    executed_count += 1

                else:
                    raise ValueError("Unsupported or forbidden write tool.")

            except (ValueError, AppError) as exc:
                msg = exc.message if isinstance(exc, AppError) else str(exc)
                updated_steps.append({**step, "status": "failed", "error": msg})
                failed_count += 1

        final_status = (
            "failed"
            if executed_count == 0 and failed_count > 0
            else "executed"
            if len(approved_set) == len(steps) and failed_count == 0
            else "partially_approved"
        )
        updates = {
            "status": final_status,
            "steps": updated_steps,
            "execution_request_id": payload.request_id,
            "executed_at": now_str,
            "updated_at": now_str,
        }
        plan_ref.update(updates)

        db.collection("audit_logs").document(uuid4().hex).set(
            {
                "actor_uid": principal.uid,
                "actor_email": principal.email or "",
                "actor_label": f"agent on behalf of {principal.uid}",
                "action": "agent_plan_executed",
                "target_label": plan_id,
                "reason": f"{executed_count} executed, {failed_count} failed",
                "created_at": now_str,
            }
        )
        return {**plan, **updates, "id": plan_id}
    except GoogleAPICallError as exc:
        raise AppError(503, "database_unavailable", "Could not execute agent plan.") from exc
