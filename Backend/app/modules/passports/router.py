import re
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Request, Response

from app.core.errors import AppError
from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, require_roles
from app.modules.enterprise.pdf_reports import build_passport_certificate_pdf
from app.modules.passports.repository import PassportRepository
from app.modules.passports.schemas import PassportIssueInput

router = APIRouter(tags=["passports"])
owner = require_roles("nursery")
anchor_actor = require_roles("nursery", "super_admin")
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")
_BATCH_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")


def get_passport_repository() -> PassportRepository:
    return PassportRepository()


@router.get("/nursery/batches/{batch_id}/passport")
@limiter.limit(api_rate_limit())
def get_batch_passport(
    request: Request,
    batch_id: str,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    if not _BATCH_RE.match(batch_id):
        raise AppError(404, "batch_not_found", "This batch was not found.")
    passport = repository.get_active_for_batch(principal.uid, batch_id)
    if not passport:
        raise AppError(404, "passport_not_found", "No plant passport has been issued for this batch yet.")
    return passport


@router.post("/nursery/batches/{batch_id}/passport", status_code=201)
@limiter.limit(api_rate_limit())
def issue_batch_passport(
    request: Request,
    batch_id: str,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
    payload: PassportIssueInput | None = Body(default=None),
):
    if not _BATCH_RE.match(batch_id):
        raise AppError(404, "batch_not_found", "This batch was not found.")
    grade = payload.grade if payload else "Grade A"
    return repository.issue_passport(principal.uid, batch_id, grade=grade)


@router.delete("/nursery/batches/{batch_id}/passport")
@limiter.limit(api_rate_limit())
def revoke_batch_passport(
    request: Request,
    batch_id: str,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    if not _BATCH_RE.match(batch_id):
        raise AppError(404, "batch_not_found", "This batch was not found.")
    return repository.revoke_by_batch(principal.uid, batch_id)


@router.get("/passports/anchors")
@limiter.limit(api_rate_limit())
def list_passport_anchors(
    request: Request,
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    return repository.list_anchor_batches()


@router.post("/passports/anchor/run")
@limiter.limit("10/minute")
def run_passport_anchoring(
    request: Request,
    principal: Annotated[Principal, Depends(anchor_actor)],
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    return repository.anchor_passports(principal.uid, include_all=(principal.role == "super_admin"))


@router.get("/passports/{token}")
@limiter.limit(api_rate_limit())
def get_public_passport(
    request: Request,
    token: str,
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    if not _TOKEN_RE.match(token):
        raise AppError(404, "passport_not_found", "No registered plant passport matches this token.")
    return repository.get_public_passport(token)


@router.get("/passports/{token}/verify")
@limiter.limit(api_rate_limit())
def verify_public_passport(
    request: Request,
    token: str,
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    if not _TOKEN_RE.match(token):
        raise AppError(404, "passport_not_found", "No registered plant passport matches this token.")
    return repository.verify_passport(token)


@router.get("/passports/{token}/pdf")
@limiter.limit(api_rate_limit())
def download_public_passport_pdf(
    request: Request,
    token: str,
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    if not _TOKEN_RE.match(token):
        raise AppError(404, "passport_not_found", "No registered plant passport matches this token.")
    passport = repository.get_public_passport(token)
    verification = repository.verify_passport(token)
    pdf_bytes = build_passport_certificate_pdf(passport, verification)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="passport-{token[:12]}.pdf"'},
    )


@router.delete("/passports/{token}")
@limiter.limit(api_rate_limit())
def revoke_passport_by_token(
    request: Request,
    token: str,
    principal: Annotated[Principal, Depends(owner)],
    repository: Annotated[PassportRepository, Depends(get_passport_repository)],
):
    if not _TOKEN_RE.match(token):
        raise AppError(404, "passport_not_found", "Plant passport not found.")
    return repository.revoke_by_token(principal.uid, token)
