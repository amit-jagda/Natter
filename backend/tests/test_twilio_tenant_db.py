"""Tests for strict per-tenant DB Twilio configuration and test-call isolation.

Verifies that:
1. Tenant Twilio configuration is stored and retrieved per tenant_id (never leaking .env values).
2. POST /api/v1/telephony/twilio/test-call uses strictly DB-saved config (never falls back to .env).
3. Masked/blank auth_token on partial updates preserves existing DB token.
4. TwiML (/twiml and /turn) uses tenant DB voice, language, and webhook URL over .env defaults.
"""

import uuid
from contextlib import contextmanager
from typing import Any, Dict, List, Optional
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient, Response

from app.api.deps import get_current_tenant, require_write_permission
from app.core.config import settings
from app.database.session import get_db
from app.main import app
from app.models.enums import TenantRole, UserStatus
from app.models.tenant import Tenant
from app.models.twilio_config import TwilioConfig
from app.models.user import User


class _FakeScalarResult:
    def __init__(self, items: List[Any]):
        self._items = items

    def scalar_one_or_none(self) -> Optional[Any]:
        return self._items[0] if self._items else None

    def scalars(self):
        return self

    def all(self) -> List[Any]:
        return list(self._items)


class _FakeAsyncDB:
    """In-memory async DB session stub supporting Tenant and TwilioConfig table queries."""

    def __init__(self, tenants: List[Tenant]):
        self.tenants = tenants
        self.twilio_configs: Dict[uuid.UUID, TwilioConfig] = {}
        for t in tenants:
            rec = getattr(t, "twilio_config", None)
            if isinstance(rec, TwilioConfig):
                self.twilio_configs[t.id] = rec
        self.committed = False

    def add(self, obj: Any) -> None:
        if isinstance(obj, TwilioConfig):
            if obj.id is None:
                obj.id = uuid.uuid4()
            self.twilio_configs[obj.tenant_id] = obj

    async def execute(self, statement: Any):
        stmt_str = str(statement)
        if "FROM twilio_configs" in stmt_str:
            compiled = statement.compile()
            for val in compiled.params.values():
                if isinstance(val, uuid.UUID):
                    rec = self.twilio_configs.get(val)
                    return _FakeScalarResult([rec] if rec else [])
            return _FakeScalarResult(list(self.twilio_configs.values()))
        if "FROM tenants" in stmt_str:
            compiled = statement.compile()
            for val in compiled.params.values():
                if isinstance(val, uuid.UUID):
                    matched = [t for t in self.tenants if t.id == val]
                    return _FakeScalarResult(matched)
            return _FakeScalarResult(self.tenants)
        return _FakeScalarResult([])

    async def commit(self) -> None:
        self.committed = True

    async def refresh(self, obj: Any) -> None:
        return None


def _make_tenant(
    name: str,
    slug: str,
    twilio_cfg: Optional[Dict[str, Any]] = None,
) -> Tenant:
    tenant_id = uuid.uuid4()
    tenant = Tenant(
        id=tenant_id,
        name=name,
        slug=slug,
        is_active=True,
        timezone="Asia/Kolkata",
        settings={},
    )
    if twilio_cfg is not None:
        tenant.twilio_config = TwilioConfig(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            **twilio_cfg,
        )
    return tenant


def _make_admin_user(tenant: Tenant) -> User:
    return User(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        email=f"admin@{tenant.slug}.test",
        full_name="Admin User",
        hashed_password="hashed",
        role=TenantRole.ADMIN,
        status=UserStatus.ACTIVE,
        is_active=True,
    )


@contextmanager
def _override_tenant_context(tenant: Tenant, user: User, db: _FakeAsyncDB):
    async def _get_tenant():
        return tenant

    async def _get_writer():
        return user

    async def _get_db():
        yield db

    app.dependency_overrides[get_current_tenant] = _get_tenant
    app.dependency_overrides[require_write_permission] = _get_writer
    app.dependency_overrides[get_db] = _get_db
    try:
        yield
    finally:
        app.dependency_overrides.pop(get_current_tenant, None)
        app.dependency_overrides.pop(require_write_permission, None)
        app.dependency_overrides.pop(get_db, None)


@pytest.mark.asyncio
async def test_get_twilio_config_does_not_leak_env_values():
    """Fresh tenant without DB twilio_config must return unconfigured even if .env has credentials."""
    tenant_a = _make_tenant("Alpha Hospital", "alpha")
    user_a = _make_admin_user(tenant_a)
    fake_db = _FakeAsyncDB([tenant_a])

    with (
        patch.object(settings, "TWILIO_ACCOUNT_SID", "AC_ENV_SHOULD_NOT_LEAK"),
        patch.object(settings, "TWILIO_AUTH_TOKEN", "env_secret_token"),
        patch.object(settings, "TWILIO_PHONE_NUMBER", "+15550009999"),
        patch.object(settings, "TWILIO_TO_PHONE_NUMBER", "+919999000011"),
        patch.object(settings, "TWILIO_WEBHOOK_URL", "https://env-url.example.com"),
        _override_tenant_context(tenant_a, user_a, fake_db),
    ):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.get("/api/v1/tenants/me/twilio-config")
            assert resp.status_code == 200
            data = resp.json()
            assert data["tenant_id"] == str(tenant_a.id)
            assert data["configured"] is False
            assert data["account_sid"] is None
            assert data["auth_token_set"] is False
            assert data["phone_number"] is None
            assert data["to_phone_number"] is None
            assert data["webhook_url"] is None


@pytest.mark.asyncio
async def test_put_twilio_config_per_tenant_isolation_and_token_preservation():
    """Saving Twilio config persists per tenant_id, isolates other tenants, and preserves saved token."""
    tenant_a = _make_tenant("XYZ Hospital", "xyz-test")
    tenant_b = _make_tenant("Beta Clinic", "beta-test")
    user_a = _make_admin_user(tenant_a)
    user_b = _make_admin_user(tenant_b)
    fake_db = _FakeAsyncDB([tenant_a, tenant_b])

    payload = {
        "account_sid": "AC_XYZ_TENANT_001",
        "auth_token": "tok_xyz_secret_1234",
        "phone_number": "+17370001111",
        "to_phone_number": "+919328200001",
        "webhook_url": "https://xyz-tunnel.example.com/",
        "call_url": None,
        "tts_voice": "Google.en-IN-Neural2-A",
        "language": "en-IN",
        "speech_timeout": "auto",
        "default_country_code": "+91",
    }

    with _override_tenant_context(tenant_a, user_a, fake_db):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            put_resp = await client.put("/api/v1/tenants/me/twilio-config", json=payload)
            assert put_resp.status_code == 200
            saved = put_resp.json()
            assert saved["configured"] is True
            assert saved["account_sid"] == "AC_XYZ_TENANT_001"
            assert saved["auth_token_set"] is True
            assert saved["auth_token_preview"].endswith("1234")
            assert saved["webhook_url"] == "https://xyz-tunnel.example.com"

            # Partial update with blank auth_token keeps previously saved token
            put_resp_2 = await client.put(
                "/api/v1/tenants/me/twilio-config",
                json={**payload, "auth_token": "", "tts_voice": "Polly.Kajal-Neural"},
            )
            assert put_resp_2.status_code == 200
            saved_2 = put_resp_2.json()
            assert saved_2["auth_token_set"] is True
            assert saved_2["tts_voice"] == "Polly.Kajal-Neural"
            assert tenant_a.twilio_config is not None
            assert tenant_a.twilio_config.auth_token == "tok_xyz_secret_1234"
            assert fake_db.twilio_configs[tenant_a.id].tts_voice == "Polly.Kajal-Neural"

    # Tenant B must remain completely unconfigured
    with _override_tenant_context(tenant_b, user_b, fake_db):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp_b = await client.get("/api/v1/tenants/me/twilio-config")
            assert resp_b.status_code == 200
            assert resp_b.json()["configured"] is False
            assert resp_b.json()["account_sid"] is None


@pytest.mark.asyncio
async def test_test_call_never_uses_env_fallback_when_db_unconfigured():
    """POST /twilio/test-call must refuse to dial using .env when tenant DB config is missing."""
    tenant = _make_tenant("Empty DB Tenant", "empty-db")
    user = _make_admin_user(tenant)
    fake_db = _FakeAsyncDB([tenant])

    with (
        patch.object(settings, "TWILIO_ACCOUNT_SID", "AC_ENV_ONLY_DO_NOT_USE"),
        patch.object(settings, "TWILIO_AUTH_TOKEN", "env_only_token"),
        patch.object(settings, "TWILIO_PHONE_NUMBER", "+15551112222"),
        patch.object(settings, "TWILIO_TO_PHONE_NUMBER", "+919876543210"),
        patch.object(settings, "TWILIO_WEBHOOK_URL", "https://env-only.example.com"),
        patch("httpx.AsyncClient.post", new_callable=AsyncMock) as mock_post,
        _override_tenant_context(tenant, user, fake_db),
    ):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.request("POST", "/api/v1/telephony/twilio/test-call", json={})
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "failed"
            assert data["configured"] is False
            assert "Account SID" in data["error"]
            mock_post.assert_not_awaited()


@pytest.mark.asyncio
async def test_test_call_requires_webhook_url_in_tenant_db():
    """POST /twilio/test-call must require webhook_url (or call_url) in DB instead of reading .env."""
    tenant = _make_tenant(
        "Partial DB Tenant",
        "partial-db",
        twilio_cfg={
            "account_sid": "AC_PARTIAL_001",
            "auth_token": "tok_partial",
            "phone_number": "+14150002222",
            "to_phone_number": "+919111222333",
            "webhook_url": None,
            "call_url": None,
        },
    )
    user = _make_admin_user(tenant)
    fake_db = _FakeAsyncDB([tenant])

    with (
        patch.object(settings, "TWILIO_WEBHOOK_URL", "https://env-webhook.example.com"),
        patch("httpx.AsyncClient.post", new_callable=AsyncMock) as mock_post,
        _override_tenant_context(tenant, user, fake_db),
    ):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.request("POST", "/api/v1/telephony/twilio/test-call", json={})
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "failed"
            assert "Public Webhook Base URL" in data["error"]
            mock_post.assert_not_awaited()


@pytest.mark.asyncio
async def test_test_call_uses_strictly_tenant_db_config_ignoring_conflicting_env():
    """POST /twilio/test-call must dispatch exclusively with tenant DB fields, ignoring .env."""
    tenant = _make_tenant(
        "XYZ Hospital",
        "xyz-strict",
        twilio_cfg={
            "account_sid": "AC_TENANT_DB_999",
            "auth_token": "tenant_db_secret_tok",
            "phone_number": "+14158880000",
            "to_phone_number": "+919328211111",
            "webhook_url": "https://tenant-db-tunnel.example.com",
            "call_url": None,
            "tts_voice": "Google.en-IN-Neural2-A",
            "language": "en-IN",
            "speech_timeout": "auto",
            "default_country_code": "+91",
        },
    )
    user = _make_admin_user(tenant)
    fake_db = _FakeAsyncDB([tenant])

    mock_twilio_resp = Response(status_code=201, json={"sid": "CA_TENANT_CALL_01", "status": "queued"})

    with (
        patch.object(settings, "TWILIO_ACCOUNT_SID", "AC_ENV_WRONG"),
        patch.object(settings, "TWILIO_AUTH_TOKEN", "wrong_env_token"),
        patch.object(settings, "TWILIO_PHONE_NUMBER", "+10000000000"),
        patch.object(settings, "TWILIO_TO_PHONE_NUMBER", "+910000000000"),
        patch.object(settings, "TWILIO_WEBHOOK_URL", "https://wrong-env-url.example.com"),
        patch("httpx.AsyncClient.post", new_callable=AsyncMock, return_value=mock_twilio_resp) as mock_post,
        _override_tenant_context(tenant, user, fake_db),
    ):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.request("POST", "/api/v1/telephony/twilio/test-call", json={})
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "queued"
            assert data["twilio_sid"] == "CA_TENANT_CALL_01"
            assert data["twilio_from"] == "+14158880000"
            assert data["patient_phone"] == "+919328211111"
            assert data["tenant_id"] == str(tenant.id)
            assert "https://tenant-db-tunnel.example.com/api/v1/telephony/twilio/twiml" in data["target_url"]

            # Verify HTTP call to Twilio REST API used DB credentials & payload
            posted_url = mock_post.call_args.args[0]
            assert "AC_TENANT_DB_999" in posted_url
            assert mock_post.call_args.kwargs["auth"] == ("AC_TENANT_DB_999", "tenant_db_secret_tok")
            assert mock_post.call_args.kwargs["data"]["From"] == "+14158880000"
            assert mock_post.call_args.kwargs["data"]["To"] == "+919328211111"


@pytest.mark.asyncio
async def test_twiml_and_turn_use_tenant_db_voice_language_and_webhook():
    """Webhooks /twiml and /turn must render DB-saved tts_voice, language, and webhook_url for tenant_id."""
    tenant = _make_tenant(
        "XYZ Care",
        "xyz-voice",
        twilio_cfg={
            "account_sid": "AC_TENANT_VOICE_1",
            "auth_token": "tok_voice_1",
            "phone_number": "+14157770000",
            "to_phone_number": "+919328291692",
            "webhook_url": "https://db-voice-webhook.example.com",
            "tts_voice": "Google.hi-IN-Neural2-A",
            "language": "hi-IN",
            "speech_timeout": "4",
            "default_country_code": "+91",
        },
    )
    user = _make_admin_user(tenant)
    fake_db = _FakeAsyncDB([tenant])

    with (
        patch.object(settings, "TWILIO_TTS_VOICE", "Polly.Aditi"),
        patch.object(settings, "TWILIO_LANGUAGE", "en-US"),
        patch.object(settings, "TWILIO_WEBHOOK_URL", "https://env-override-should-lose.example.com"),
        _override_tenant_context(tenant, user, fake_db),
    ):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            twiml_resp = await client.post(
                f"/api/v1/telephony/twilio/twiml?call_id=c_db_1&tenant_id={tenant.id}&patient_name=Bhagya&hospital_name=XYZ"
            )
            assert twiml_resp.status_code == 200
            xml = twiml_resp.text
            assert 'voice="Google.hi-IN-Neural2-A"' in xml
            assert 'language="hi-IN"' in xml
            assert 'speechTimeout="4"' in xml
            assert "https://db-voice-webhook.example.com/api/v1/telephony/twilio/turn" in xml

            turn_resp = await client.post(
                f"/api/v1/telephony/twilio/turn?call_id=c_db_1&tenant_id={tenant.id}",
                data={"SpeechResult": ""},
            )
            assert turn_resp.status_code == 200
            turn_xml = turn_resp.text
            assert 'voice="Google.hi-IN-Neural2-A"' in turn_xml
            assert 'language="hi-IN"' in turn_xml
            assert "https://db-voice-webhook.example.com/api/v1/telephony/twilio/turn" in turn_xml
