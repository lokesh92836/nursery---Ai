from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user
from app.modules.files.schemas import FileMetadata, UploadIntentRequest, UploadIntentResponse
from app.modules.files.service import FileService

router = APIRouter(prefix="/files", tags=["files"])


@router.post("/upload-sessions", response_model=UploadIntentResponse, status_code=201)
@limiter.limit(api_rate_limit())
def create_upload_session(
    request: Request,
    payload: UploadIntentRequest,
    principal: Annotated[Principal, Depends(get_current_user)],
) -> UploadIntentResponse:
    return FileService().create_upload_intent(payload, principal.uid)


@router.post("/upload-sessions/{session_id}/complete", response_model=FileMetadata)
@limiter.limit(api_rate_limit())
def complete_upload(
    request: Request,
    session_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
) -> FileMetadata:
    return FileService().complete_upload(session_id, principal.uid)


@router.get("/{file_id}/download-url")
@limiter.limit(api_rate_limit())
def create_download_url(
    request: Request,
    file_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
) -> dict[str, str | int]:
    signed_url = FileService().create_download_url(file_id, principal.uid)
    return {"signed_url": signed_url, "expires_in_seconds": 300}


@router.delete("/{file_id}", status_code=204)
@limiter.limit(api_rate_limit())
def delete_file(
    request: Request,
    file_id: str,
    principal: Annotated[Principal, Depends(get_current_user)],
) -> Response:
    FileService().delete_file(file_id, principal.uid)
    return Response(status_code=204)
