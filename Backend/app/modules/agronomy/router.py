from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from app.core.errors import AppError
from app.core.firebase import get_firestore_client
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, require_roles
from app.modules.enterprise.pdf_reports import build_fertigation_schedule_pdf
from app.modules.agronomy.schemas import (
    CropRecommendInput,
    FertigationCalcInput,
    SaveFertigationPlanInput,
    SoilTestExtractInput,
    SoilTestInput,
)
from app.modules.agronomy.service import (
    calculate_fertigation_balance,
    create_fertigation_plan,
    delete_fertigation_plan,
    delete_soil_test,
    extract_soil_report_values,
    list_fertigation_plans,
    list_soil_tests,
    recommend_horticulture_crops,
    save_soil_test,
)

router = APIRouter(prefix="/agronomy", tags=["horticulture agronomy"])
allowed_users = require_roles("farmer", "nursery", "agriculture_expert", "super_admin")


def get_agronomy_db():
    return get_firestore_client()


@router.get("/soil-tests")
@limiter.limit(api_rate_limit())
def get_soil_tests(
    request: Request,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    return list_soil_tests(db, principal.uid)


@router.post("/soil-tests/extract")
@limiter.limit("10/minute")
async def extract_soil_test(
    request: Request,
    payload: SoilTestExtractInput,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    return await extract_soil_report_values(db, principal.uid, payload)


@router.post("/soil-tests", status_code=201)
@limiter.limit(api_rate_limit())
def create_soil_test(
    request: Request,
    payload: SoilTestInput,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    return save_soil_test(db, principal.uid, payload)


@router.delete("/soil-tests/{test_id}")
@limiter.limit(api_rate_limit())
def remove_soil_test(
    request: Request,
    test_id: str,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    if not test_id.replace("-", "").replace("_", "").isalnum() or len(test_id) > 80:
        raise AppError(404, "soil_test_not_found", "Soil or substrate record not found.")
    return delete_soil_test(db, principal.uid, test_id)


@router.post("/fertigation/calculate")
@limiter.limit(api_rate_limit())
def compute_fertigation(
    request: Request,
    payload: FertigationCalcInput,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    return calculate_fertigation_balance(db, principal.uid, payload)


@router.post("/fertigation/pdf")
@limiter.limit(api_rate_limit())
def download_fertigation_pdf(
    request: Request,
    payload: FertigationCalcInput,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    plan = calculate_fertigation_balance(db, principal.uid, payload)
    safe_crop = "".join(c.lower() for c in str(plan.get("crop") or "crop") if c.isalnum()) or "crop"
    return Response(
        content=build_fertigation_schedule_pdf(plan),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="fertigation-{safe_crop}.pdf"'},
    )


@router.get("/fertigation-plans")
@limiter.limit(api_rate_limit())
def get_fertigation_plans(
    request: Request,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    return list_fertigation_plans(db, principal.uid)


@router.post("/fertigation-plans", status_code=201)
@limiter.limit(api_rate_limit())
def save_fertigation_plan(
    request: Request,
    payload: SaveFertigationPlanInput,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    return create_fertigation_plan(db, principal.uid, payload.title, payload.request)


@router.delete("/fertigation-plans/{plan_id}")
@limiter.limit(api_rate_limit())
def remove_fertigation_plan(
    request: Request,
    plan_id: str,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    if not plan_id.replace("-", "").replace("_", "").isalnum() or len(plan_id) > 80:
        raise AppError(404, "plan_not_found", "Fertigation plan not found.")
    return delete_fertigation_plan(db, principal.uid, plan_id)


@router.post("/crops/recommend")
@limiter.limit("20/minute")
def recommend_crops(
    request: Request,
    payload: CropRecommendInput,
    principal: Annotated[Principal, Depends(allowed_users)],
    db=Depends(get_agronomy_db),
):
    return recommend_horticulture_crops(db, principal.uid, payload)
