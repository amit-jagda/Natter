"""Tenant (Hospital) Schemas with Pydantic Validation."""

import re
import uuid
from datetime import datetime, time
from typing import Any, Dict, List, Optional, Union

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_serializer,
    field_validator,
    model_validator,
)

TIME_REGEX = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$")


class OperatingHoursItem(BaseModel):
    """Single day operating hours representation."""

    model_config = ConfigDict(from_attributes=True)

    day_of_week: int = Field(ge=0, le=6, description="0=Monday, 6=Sunday")
    open_time: Optional[Union[time, str]] = Field(default="09:00", description="HH:MM format")
    close_time: Optional[Union[time, str]] = Field(default="20:00", description="HH:MM format")
    is_closed: bool = False

    @field_validator("open_time", "close_time")
    @classmethod
    def validate_time_format(cls, v: Optional[Union[time, str]]) -> Optional[Union[time, str]]:
        if v is None or v == "" or (isinstance(v, str) and not v.strip()):
            return None
        if isinstance(v, str):
            cleaned = v.strip()
            if len(cleaned) == 8 and cleaned.count(":") == 2:
                cleaned = cleaned[:5]
            if not TIME_REGEX.match(cleaned):
                raise ValueError("Time must be in 24-hour 'HH:MM' format (e.g. '09:00', '18:30').")
            return cleaned
        return v

    @model_validator(mode="after")
    def validate_open_before_close(self) -> "OperatingHoursItem":
        if self.is_closed:
            return self
        if self.open_time and self.close_time:
            t1 = (
                self.open_time.strftime("%H:%M")
                if isinstance(self.open_time, time)
                else str(self.open_time)[:5]
            )
            t2 = (
                self.close_time.strftime("%H:%M")
                if isinstance(self.close_time, time)
                else str(self.close_time)[:5]
            )
            if t1 >= t2:
                raise ValueError(f"Opening time ({t1}) must be earlier than closing time ({t2}).")
        return self

    @field_serializer("open_time", "close_time")
    def serialize_time(self, v: Optional[Union[time, str]]) -> Optional[str]:
        if isinstance(v, time):
            return v.strftime("%H:%M")
        return v


class TenantBase(BaseModel):
    """Base tenant schema."""

    name: str = Field(min_length=2, max_length=120)
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-z0-9-]+$")
    phone_number: Optional[str] = None
    emergency_contact: Optional[str] = None
    address: Dict[str, Any] = Field(default_factory=dict)
    timezone: str = "Asia/Kolkata"
    settings: Dict[str, Any] = Field(default_factory=dict)

    @field_validator("phone_number", "emergency_contact")
    @classmethod
    def validate_phone(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v == "" or (isinstance(v, str) and not v.strip()):
            return None
        cleaned = re.sub(r"[\s\-\(\)\.]", "", str(v))
        if not cleaned:
            return None
        if not re.match(r"^\+?[0-9]{3,15}$", cleaned):
            raise ValueError("Contact number must be between 3 and 15 digits.")
        return str(v).strip()


class TenantCreate(TenantBase):
    """Schema for tenant creation."""

    pass


class TenantUpdate(BaseModel):
    """Schema for tenant updates."""

    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    phone_number: Optional[str] = None
    emergency_contact: Optional[str] = None
    address: Optional[Dict[str, Any]] = None
    timezone: Optional[str] = None
    settings: Optional[Dict[str, Any]] = None
    is_active: Optional[bool] = None


class HospitalProfileUpdate(BaseModel):
    """Update payload for hospital profile and operating hours."""

    phone_number: Optional[str] = None
    emergency_contact: Optional[str] = None
    address: Optional[Dict[str, Any]] = None
    timezone: Optional[str] = "Asia/Kolkata"
    operating_hours: Optional[List[OperatingHoursItem]] = None

    @field_validator("phone_number", "emergency_contact")
    @classmethod
    def validate_phone(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v == "" or (isinstance(v, str) and not v.strip()):
            return None
        cleaned = re.sub(r"[\s\-\(\)\.]", "", str(v))
        if not cleaned:
            return None
        if not re.match(r"^\+?[0-9]{3,15}$", cleaned):
            raise ValueError("Contact number must be between 3 and 15 digits.")
        return str(v).strip()


class TenantRead(TenantBase):
    """Schema for tenant responses."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    onboarding_status: str
    is_active: bool
    operating_hours: List[OperatingHoursItem] = []
    created_at: datetime
    updated_at: datetime


class OnboardingStatusResponse(BaseModel):
    """Summary status of hospital onboarding progress."""

    onboarding_status: str
    hospital_name: str
    hospital_id: uuid.UUID
    profile_complete: bool
    operating_hours_configured: bool
    doctors_count: int


class StaticPromptPartItem(BaseModel):
    """Read-only universal safety/system guardrail part."""

    key: str
    title: str
    content: str


class PromptPartsConfig(BaseModel):
    """Tenant-editable prompt sections."""

    persona_and_greeting: str = Field(min_length=10, max_length=2500)
    spoken_delivery: str = Field(min_length=10, max_length=2500)
    doctor_list_presentation: str = Field(min_length=10, max_length=2500)
    patient_registration_and_booking: str = Field(min_length=10, max_length=3000)
    custom_instructions: str = Field(default="", max_length=2500)


class AgentConfigUpdate(BaseModel):
    """Update payload for tenant AI agent configuration."""

    override_calling_number: Optional[str] = None
    override_calling_number_enabled: bool = False
    silent_new_patient_registration: bool = True
    inactivity_timeout_seconds: int = Field(
        default=30,
        ge=10,
        le=300,
        description="Seconds of caller silence before auto-terminating an active call.",
    )
    prompt_parts: PromptPartsConfig

    @field_validator("override_calling_number")
    @classmethod
    def validate_override_number(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v == "" or (isinstance(v, str) and not v.strip()):
            return None
        cleaned = re.sub(r"[\s\-\(\)\.]", "", str(v))
        if not re.match(r"^\+?[0-9]{10,15}$", cleaned):
            raise ValueError(
                "Override calling number must be 10 to 15 digits (optional leading +)."
            )
        return cleaned

    @model_validator(mode="after")
    def validate_override_enabled_has_number(self) -> "AgentConfigUpdate":
        if self.override_calling_number_enabled and not self.override_calling_number:
            raise ValueError(
                "Override calling number is required when priority override is enabled."
            )
        return self


class AgentConfigRead(BaseModel):
    """Full tenant AI agent configuration including locked static parts and assembled preview."""

    override_calling_number: Optional[str] = None
    override_calling_number_enabled: bool = False
    silent_new_patient_registration: bool = True
    inactivity_timeout_seconds: int = 30
    prompt_parts: PromptPartsConfig
    static_parts: List[StaticPromptPartItem]
    full_assembled_prompt: str
    hospital_name: str


class TwilioConfigUpdate(BaseModel):
    """Per-tenant Twilio cloud calling configuration persisted in PostgreSQL."""

    account_sid: Optional[str] = Field(default=None, max_length=128)
    auth_token: Optional[str] = Field(default=None, max_length=256)
    phone_number: Optional[str] = Field(default=None, max_length=32)
    to_phone_number: Optional[str] = Field(default=None, max_length=32)
    webhook_url: Optional[str] = Field(default=None, max_length=512)
    call_url: Optional[str] = Field(default=None, max_length=512)
    tts_voice: str = Field(default="Google.en-IN-Neural2-A", max_length=128)
    language: str = Field(default="en-IN", max_length=32)
    speech_timeout: str = Field(default="auto", max_length=16)
    default_country_code: str = Field(default="+91", max_length=8)

    @field_validator(
        "account_sid",
        "auth_token",
        "phone_number",
        "to_phone_number",
        "webhook_url",
        "call_url",
    )
    @classmethod
    def strip_optional_text(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        return cleaned if cleaned else None


class TwilioConfigRead(BaseModel):
    """Sanitized per-tenant Twilio configuration response."""

    tenant_id: str
    hospital_name: str
    configured: bool
    account_sid: Optional[str] = None
    auth_token_set: bool = False
    auth_token_preview: Optional[str] = None
    phone_number: Optional[str] = None
    to_phone_number: Optional[str] = None
    webhook_url: Optional[str] = None
    call_url: Optional[str] = None
    tts_voice: str = "Google.en-IN-Neural2-A"
    language: str = "en-IN"
    speech_timeout: str = "auto"
    default_country_code: str = "+91"
