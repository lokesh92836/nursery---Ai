from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class VerificationDecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    decision: Literal["approve", "reject"]
    reason: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def require_reason_for_rejection(self) -> "VerificationDecisionInput":
        if self.decision == "reject" and not self.reason:
            raise ValueError("Provide a rejection reason so the nursery owner knows what to update.")
        return self
