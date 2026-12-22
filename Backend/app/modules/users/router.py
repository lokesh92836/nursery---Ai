from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from app.core.rate_limit import api_rate_limit, limiter
from app.core.security import Principal, get_current_user
from app.modules.users.schemas import UserProfileInput, UserProfilePatch, UserProfileResponse
from app.modules.users.service import UserService

router = APIRouter(prefix="/users", tags=["users"])


def get_user_service() -> UserService:
    return UserService()


@router.get("/me", response_model=UserProfileResponse)
@limiter.limit(api_rate_limit())
def read_my_profile(
    request: Request,
    principal: Annotated[Principal, Depends(get_current_user)],
    service: Annotated[UserService, Depends(get_user_service)],
) -> UserProfileResponse:
    return UserProfileResponse(**service.get_profile(principal))


@router.post("/me", response_model=UserProfileResponse)
@limiter.limit(api_rate_limit())
def create_my_profile(
    request: Request,
    payload: UserProfileInput,
    response: Response,
    principal: Annotated[Principal, Depends(get_current_user)],
    service: Annotated[UserService, Depends(get_user_service)],
) -> UserProfileResponse:
    profile, created = service.create_profile(principal, payload)
    response.status_code = 201 if created else 200
    return UserProfileResponse(**profile)


@router.patch("/me", response_model=UserProfileResponse)
@limiter.limit(api_rate_limit())
def update_my_profile(
    request: Request,
    payload: UserProfilePatch,
    principal: Annotated[Principal, Depends(get_current_user)],
    service: Annotated[UserService, Depends(get_user_service)],
) -> UserProfileResponse:
    return UserProfileResponse(**service.update_profile(principal, payload))
