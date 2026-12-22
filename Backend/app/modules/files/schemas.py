from pydantic import BaseModel, Field


class UploadIntentRequest(BaseModel):
    bucket: str
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=1, max_length=120)
    size_bytes: int = Field(gt=0)


class UploadIntentResponse(BaseModel):
    upload_session_id: str
    bucket: str
    object_path: str
    signed_url: str
    token: str


class FileMetadata(BaseModel):
    file_id: str
    bucket: str
    object_path: str
    content_type: str
    size_bytes: int
    owner_uid: str
    status: str
