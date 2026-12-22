from pydantic import BaseModel, ConfigDict, Field


class PassportIssueInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    grade: str = Field(default="Grade A", min_length=1, max_length=40)
