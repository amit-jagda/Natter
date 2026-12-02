"""Create dedicated twilio_configs table and backfill from tenant settings.

Revision ID: 0008_create_twilio_configs_table
Revises: 0007_call_analytics_tables
Create Date: 2026-12-02 11:25:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0008_create_twilio_configs_table"
down_revision: Union[str, None] = "0007_call_analytics_tables"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "twilio_configs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("account_sid", sa.String(length=64), nullable=True),
        sa.Column("auth_token", sa.String(length=128), nullable=True),
        sa.Column("phone_number", sa.String(length=32), nullable=True),
        sa.Column("to_phone_number", sa.String(length=32), nullable=True),
        sa.Column("webhook_url", sa.String(length=512), nullable=True),
        sa.Column("call_url", sa.String(length=512), nullable=True),
        sa.Column(
            "tts_voice",
            sa.String(length=128),
            server_default=sa.text("'Google.en-IN-Neural2-A'"),
            nullable=False,
        ),
        sa.Column(
            "language",
            sa.String(length=32),
            server_default=sa.text("'en-IN'"),
            nullable=False,
        ),
        sa.Column(
            "speech_timeout",
            sa.String(length=16),
            server_default=sa.text("'auto'"),
            nullable=False,
        ),
        sa.Column(
            "default_country_code",
            sa.String(length=8),
            server_default=sa.text("'+91'"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(op.f("ix_twilio_configs_id"), "twilio_configs", ["id"], unique=False)
    op.create_index(
        op.f("ix_twilio_configs_tenant_id"),
        "twilio_configs",
        ["tenant_id"],
        unique=True,
    )

    # Backfill existing per-tenant settings['twilio_config'] JSONB records into twilio_configs
    op.execute(
        """
        INSERT INTO twilio_configs (
            id,
            tenant_id,
            account_sid,
            auth_token,
            phone_number,
            to_phone_number,
            webhook_url,
            call_url,
            tts_voice,
            language,
            speech_timeout,
            default_country_code,
            created_at,
            updated_at
        )
        SELECT
            gen_random_uuid(),
            t.id,
            NULLIF(BTRIM(t.settings->'twilio_config'->>'account_sid'), ''),
            NULLIF(BTRIM(t.settings->'twilio_config'->>'auth_token'), ''),
            NULLIF(BTRIM(t.settings->'twilio_config'->>'phone_number'), ''),
            NULLIF(BTRIM(t.settings->'twilio_config'->>'to_phone_number'), ''),
            NULLIF(BTRIM(t.settings->'twilio_config'->>'webhook_url'), ''),
            NULLIF(BTRIM(t.settings->'twilio_config'->>'call_url'), ''),
            COALESCE(NULLIF(BTRIM(t.settings->'twilio_config'->>'tts_voice'), ''), 'Google.en-IN-Neural2-A'),
            COALESCE(NULLIF(BTRIM(t.settings->'twilio_config'->>'language'), ''), 'en-IN'),
            COALESCE(NULLIF(BTRIM(t.settings->'twilio_config'->>'speech_timeout'), ''), 'auto'),
            COALESCE(NULLIF(BTRIM(t.settings->'twilio_config'->>'default_country_code'), ''), '+91'),
            NOW(),
            NOW()
        FROM tenants t
        WHERE t.settings IS NOT NULL
          AND t.settings ? 'twilio_config'
          AND jsonb_typeof(t.settings->'twilio_config') = 'object'
        ON CONFLICT (tenant_id) DO NOTHING;
        """
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_twilio_configs_tenant_id"), table_name="twilio_configs")
    op.drop_index(op.f("ix_twilio_configs_id"), table_name="twilio_configs")
    op.drop_table("twilio_configs")
