"""Tenant Twilio Telephony Configuration Data Model.

Dedicated PostgreSQL table (`twilio_configs`) storing per-tenant Twilio
credentials, phone numbers, webhook base URL, and voice/language preferences.
"""

import uuid
from typing import TYPE_CHECKING, Any, Dict, Optional

from sqlalchemy import ForeignKey, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.tenant import Tenant


class TwilioConfig(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Per-tenant Twilio configuration persisted in the `twilio_configs` table."""

    __tablename__ = "twilio_configs"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
        comment="Hospital tenant owning this Twilio configuration",
    )
    account_sid: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    auth_token: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    phone_number: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    to_phone_number: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    webhook_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    call_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    tts_voice: Mapped[str] = mapped_column(
        String(128),
        default="Google.en-IN-Neural2-A",
        nullable=False,
        server_default="Google.en-IN-Neural2-A",
    )
    language: Mapped[str] = mapped_column(
        String(32),
        default="en-IN",
        nullable=False,
        server_default="en-IN",
    )
    speech_timeout: Mapped[str] = mapped_column(
        String(16),
        default="auto",
        nullable=False,
        server_default="auto",
    )
    default_country_code: Mapped[str] = mapped_column(
        String(8),
        default="+91",
        nullable=False,
        server_default="+91",
    )

    tenant: Mapped["Tenant"] = relationship(
        "Tenant",
        back_populates="twilio_config",
        lazy="select",
    )

    def to_runtime_dict(self) -> Dict[str, Any]:
        """Convert row fields into normalized dict for TwilioTelephonyService."""
        return {
            "account_sid": (self.account_sid or "").strip() or None,
            "auth_token": (self.auth_token or "").strip() or None,
            "phone_number": (self.phone_number or "").strip() or None,
            "to_phone_number": (self.to_phone_number or "").strip() or None,
            "webhook_url": (self.webhook_url or "").strip() or None,
            "call_url": (self.call_url or "").strip() or None,
            "tts_voice": (self.tts_voice or "Google.en-IN-Neural2-A").strip(),
            "language": (self.language or "en-IN").strip(),
            "speech_timeout": (self.speech_timeout or "auto").strip(),
            "default_country_code": (self.default_country_code or "+91").strip(),
        }

    def __repr__(self) -> str:
        return f"<TwilioConfig id={self.id} tenant_id={self.tenant_id} sid={self.account_sid}>"
