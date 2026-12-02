"""Unit tests for Twilio Cloud Telephony integration."""

from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient, Response

from app.main import app
from app.services.twilio_service import format_e164, twilio_service


def test_format_e164():
    """Verify phone numbers are correctly converted to international E.164 format."""
    assert format_e164("8980616264") == "+918980616264"
    assert format_e164("9328291692") == "+919328291692"
    assert format_e164("+918980616264") == "+918980616264"
    assert format_e164("918980616264") == "+918980616264"
    assert format_e164("+14155552671") == "+14155552671"


def test_twiml_initial_generation():
    """Verify initial TwiML contains patient greeting and speech gather with barge-in."""
    xml = twilio_service.generate_initial_twiml(
        call_id="test_call_01",
        patient_name="tushar",
        hospital_name="City Hospital",
        callback_base_url="http://localhost:8000",
    )
    assert "<Response>" in xml
    assert "tushar" in xml
    assert '<Gather input="speech"' in xml
    assert 'bargeIn="true"' in xml
    assert "/api/v1/telephony/twilio/turn?call_id=test_call_01" in xml


def test_twiml_turn_generation():
    """Verify conversational turn TwiML contains the AI's reply with barge-in."""
    reply_xml = twilio_service.generate_turn_twiml(
        call_id="test_call_01",
        bot_reply="Your appointment with Dr. Sharma is confirmed for 4 PM.",
        callback_base_url="http://localhost:8000",
        is_closing=False,
    )
    assert "<Response>" in reply_xml
    assert "Dr. Sharma" in reply_xml
    assert '<Gather input="speech"' in reply_xml
    assert 'bargeIn="true"' in reply_xml

    closing_xml = twilio_service.generate_turn_twiml(
        call_id="test_call_01",
        bot_reply="Thank you for choosing our hospital. Goodbye!",
        callback_base_url="http://localhost:8000",
        is_closing=True,
    )
    assert "<Hangup/>" in closing_xml


@pytest.mark.asyncio
async def test_twilio_config_status_endpoint():
    """Verify GET /api/v1/telephony/twilio/config-status reports status."""
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        resp = await client.get("/api/v1/telephony/twilio/config-status")
        assert resp.status_code == 200
        data = resp.json()
        assert "configured" in data
        assert "account_sid_present" in data


@pytest.mark.asyncio
async def test_twilio_twiml_endpoint():
    """Verify POST /api/v1/telephony/twilio/twiml serves application/xml."""
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        resp = await client.post(
            "/api/v1/telephony/twilio/twiml?call_id=c123&patient_name=tushar&hospital_name=xyz",
        )
        assert resp.status_code == 200
        assert "application/xml" in resp.headers.get("content-type", "")
        assert "tushar" in resp.text


@pytest.mark.asyncio
async def test_direct_twilio_call_endpoint():
    """Verify POST /api/v1/telephony/twilio/direct-call initiates outbound call with .env defaults."""
    mock_result = {
        "call_id": "tw_test12345",
        "patient_name": "Patient",
        "patient_phone": "+919328291692",
        "hospital_phone": "+17372508034",
        "status": "queued",
        "configured": True,
        "twilio_sid": "CAmocked1234567890abcdef",
    }
    with patch.object(twilio_service, "initiate_outbound_call", new_callable=AsyncMock) as mock_call:
        mock_call.return_value = mock_result
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            resp = await client.post("/api/v1/telephony/twilio/direct-call")
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "queued"
            assert data["twilio_sid"] == "CAmocked1234567890abcdef"
            assert data["patient_phone"] == "+919328291692"
            mock_call.assert_awaited_once()


@pytest.mark.asyncio
async def test_direct_twilio_call_custom_to_override():
    """Verify POST /api/v1/telephony/twilio/direct-call respects custom ?to_phone query param."""
    with patch.object(twilio_service, "initiate_outbound_call", new_callable=AsyncMock) as mock_call:
        mock_call.return_value = {"status": "queued", "patient_phone": "+919876543210"}
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            resp = await client.post("/api/v1/telephony/twilio/direct-call?to_phone=%2B919876543210")
            assert resp.status_code == 200
            assert resp.json()["patient_phone"] == "+919876543210"
            mock_call.assert_awaited_once()
            _, kwargs = mock_call.call_args
            assert kwargs["to_phone"] == "+919876543210"


@pytest.mark.asyncio
async def test_initiate_outbound_call_success_mock_httpx():
    """Verify initiate_outbound_call handles successful 201 response from Twilio REST API."""
    mock_response = Response(
        status_code=201,
        json={"sid": "CAabcdef123456", "status": "queued"},
    )
    test_cfg = {
        "account_sid": "ACtest00000000000000000000000001",
        "auth_token": "test_auth_token_001",
        "phone_number": "+17372508034",
        "webhook_url": "https://test-webhook.example.com",
    }
    with patch("httpx.AsyncClient.post", new_callable=AsyncMock) as mock_post:
        mock_post.return_value = mock_response
        result = await twilio_service.initiate_outbound_call(
            to_phone="+919328291692",
            from_phone="+17372508034",
            call_url="https://webhooks.twilio.com/v1/Voice/Template/voice_speech_recognition",
            twilio_config=test_cfg,
        )
        assert result["status"] == "queued"
        assert result["twilio_sid"] == "CAabcdef123456"
        assert result["configured"] is True


@pytest.mark.asyncio
async def test_initiate_outbound_call_trial_unverified_error_mock_httpx():
    """Verify initiate_outbound_call handles 422 trial account unverified recipient response gracefully."""
    error_payload = {
        "code": 21608,
        "message": "No Twilio trial phone number is assigned for voice calls to this destination number. Please add the 'to' number as a verified recipient.",
        "status": 422,
    }
    mock_response = Response(
        status_code=422,
        json=error_payload,
    )
    test_cfg = {
        "account_sid": "ACtest00000000000000000000000001",
        "auth_token": "test_auth_token_001",
        "phone_number": "+17372508034",
        "webhook_url": "https://test-webhook.example.com",
    }
    with patch("httpx.AsyncClient.post", new_callable=AsyncMock) as mock_post:
        mock_post.return_value = mock_response
        result = await twilio_service.initiate_outbound_call(
            to_phone="+918980616264",
            from_phone="+17372508034",
            twilio_config=test_cfg,
        )
        assert result["status"] == "failed"
        assert result["status_code"] == 422
        assert "verified recipient" in result["error"]


@pytest.mark.asyncio
async def test_twilio_turn_endpoint_connects_to_ai_agent():
    """Verify POST /api/v1/telephony/twilio/turn executes conversation orchestrator turn."""
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        resp = await client.post(
            "/api/v1/telephony/twilio/turn?call_id=c_ai_test",
            data={"SpeechResult": "I need an appointment with cardiology tomorrow"},
        )
        assert resp.status_code == 200
        assert "application/xml" in resp.headers.get("content-type", "")
        assert "<Response>" in resp.text
        assert '<Gather input="speech"' in resp.text
