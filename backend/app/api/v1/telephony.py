"""Telephony & LiveKit Calling API Router.

Provides endpoints to initiate outbound hospital calls to patients,
accept inbound calls from callers, generate LiveKit room tokens,
and handle conversational turns with interruption (barge-in).
"""

import asyncio
import logging
import re
import time
import uuid
from typing import Any, Dict, Optional, Tuple
from urllib.parse import quote_plus
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.llm.factory import get_llm_gateway
from app.api.deps import get_current_tenant, get_current_user
from app.core.config import settings
from app.database.session import AsyncSessionLocal, get_db
from app.models.doctor import Doctor
from app.models.patient import Patient
from app.models.tenant import Tenant
from app.models.twilio_config import TwilioConfig
from app.models.user import User
from app.services.analytics.session_logger import record_or_update_session
from app.services.conversation.orchestrator import conversation_orchestrator
from app.services.exotel_service import exotel_service
from app.services.livekit_service import livekit_telephony_service
from app.services.session_store import session_store
from app.services.tools.healthcare_tools import healthcare_tool_registry
from app.services.twilio_service import twilio_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/telephony", tags=["Telephony & LiveKit Calling"])

# In-flight Twilio turn tasks keyed by call_id so webhooks always respond <= 3.5s
_PENDING_TWILIO_TURNS: Dict[str, asyncio.Task] = {}
_TWILIO_TURN_SYNC_BUDGET_S = 3.5


def _format_twilio_session_transcript(messages: list) -> str:
    """Format session messages into speaker-labeled transcript lines for CallSession."""
    lines = []
    for msg in messages:
        role = getattr(msg, "role", None)
        content = (getattr(msg, "content", None) or "").strip()
        if not content:
            continue
        if role == "user":
            lines.append(f"Caller: {content}")
        elif role == "assistant":
            lines.append(f"Assistant: {content}")
    return "\n".join(lines)


async def _sync_twilio_call_session(
    *,
    db: Optional[AsyncSession],
    call_id: str,
    tenant_id: Optional[str],
    caller_phone: Optional[str] = None,
    dialed_number: Optional[str] = None,
    status: str = "in_progress",
    duration_seconds: Optional[int] = None,
    action_signal: Optional[str] = None,
    clarification_count: int = 0,
    had_error: bool = False,
    is_closing: bool = False,
) -> None:
    """Persist live Twilio call transcript & resolution metadata into CallSession."""
    if not db or not tenant_id or tenant_id == "default":
        return
    try:
        session = session_store.get_or_create_session(call_id)
        transcript = _format_twilio_session_transcript(session.messages)
        call_meta_src = twilio_service._active_calls.get(call_id, {})
        resolved_phone = caller_phone or call_meta_src.get("patient_phone") or ""
        patient_name = call_meta_src.get("patient_name")

        # Track seen action signals in active_calls dict for accurate call-end classification
        signals = list(call_meta_src.get("action_signals") or [])
        if action_signal and action_signal not in signals:
            signals.append(action_signal)
            if call_id in twilio_service._active_calls:
                twilio_service._active_calls[call_id]["action_signals"] = signals

        resolved_signals = {"appointment_booked", "appointment_rescheduled", "appointment_cancelled", "call_completed"}
        has_terminal_resolution = bool(set(signals) & resolved_signals) or is_closing
        has_user_speech = any(getattr(m, "role", None) == "user" for m in session.messages)

        unresolved = False
        unresolved_reason: Optional[str] = None
        if action_signal == "escalate_to_human" or "escalate_to_human" in signals or status == "escalated":
            unresolved = True
            unresolved_reason = "escalated"
        elif had_error or clarification_count >= 2:
            unresolved = True
            unresolved_reason = "ai_not_understood"
        elif status in ("dropped", "failed", "busy", "no-answer", "canceled"):
            unresolved = True
            unresolved_reason = "time_exceeded" if (duration_seconds or 0) >= 80 else "incomplete"
        elif status == "completed" and has_user_speech and not has_terminal_resolution:
            unresolved = True
            unresolved_reason = "time_exceeded" if (duration_seconds or 0) >= 80 else "incomplete"

        meta: Dict[str, Any] = {
            "action_signals": signals,
            "clarification_count": clarification_count,
            "resolved_by_ai": has_terminal_resolution and not unresolved,
            "unresolved": unresolved,
        }
        if unresolved_reason:
            meta["unresolved_reason"] = unresolved_reason
        if patient_name and patient_name != "Patient":
            meta["patient_name"] = patient_name

        await record_or_update_session(
            db=db,
            session_id=call_id,
            tenant_id=tenant_id,
            transcript=transcript,
            caller_phone=resolved_phone or None,
            dialed_number=dialed_number,
            channel="twilio_phone",
            status=status,
            duration_seconds=duration_seconds,
            call_metadata=meta,
        )
    except Exception as log_err:
        logger.warning("[TWILIO][SESSION_LOG] Non-blocking error logging call %s: %s", call_id, log_err)


async def _run_twilio_turn_task(
    *,
    speech_result: str,
    resolved_call_id: str,
    resolved_tenant_id: str,
    caller_phone: str,
    session_messages: list,
) -> Tuple[str, bool]:
    """Execute orchestrator turn in its own DB session so it safely outlives HTTP redirect polls."""
    try:
        async with AsyncSessionLocal() as task_db:
            turn_result = await conversation_orchestrator.execute_turn(
                transcript=speech_result,
                session_id=resolved_call_id,
                tenant_id=resolved_tenant_id,
                caller_number=caller_phone or "caller",
                language="en",
                tool_registry=healthcare_tool_registry,
                db=task_db,
            )
            bot_reply = turn_result.response_text.strip()
            closing_pattern = re.compile(
                r"\b(goodbye|bye bye|bye for now|thank you bye|no thank you bye)\b",
                re.IGNORECASE,
            )
            is_closing = (
                turn_result.action_signal == "call_completed"
                or bool(closing_pattern.search(speech_result.strip()))
            )
            session = session_store.get_or_create_session(resolved_call_id)
            clarification_cnt = getattr(session, "clarification_count", 0)
            turn_status = (
                "escalated"
                if turn_result.action_signal == "escalate_to_human"
                else ("completed" if is_closing else "in_progress")
            )
            session.add_message("assistant", bot_reply)
            await _sync_twilio_call_session(
                db=task_db,
                call_id=resolved_call_id,
                tenant_id=resolved_tenant_id,
                caller_phone=caller_phone,
                status=turn_status,
                action_signal=turn_result.action_signal,
                clarification_count=clarification_cnt,
                is_closing=is_closing,
            )
            return bot_reply, is_closing
    except Exception as exc:
        logger.warning(f"Twilio AI Voice Agent turn error, using LLM fallback: {exc}")
        try:
            async with AsyncSessionLocal() as err_db:
                await _sync_twilio_call_session(
                    db=err_db,
                    call_id=resolved_call_id,
                    tenant_id=resolved_tenant_id,
                    caller_phone=caller_phone,
                    status="in_progress",
                    had_error=True,
                )
        except Exception:
            pass
        try:
            llm = get_llm_gateway()
            llm_res = await llm.generate_response(session_messages)
            return llm_res.text.strip(), False
        except Exception:
            return (
                "Thank you for calling. Our hospital receptionist is available to assist you with appointment bookings and doctor schedules.",
                False,
            )


def _build_twilio_redirect_poll_twiml(
    effective_base_url: str,
    call_id: str,
    tenant_id: str,
) -> str:
    """Return immediate valid TwiML that pauses 2s and polls for the completed AI response."""
    poll_url = (
        f"{effective_base_url.rstrip('/')}/api/v1/telephony/twilio/turn/poll"
        f"?call_id={quote_plus(call_id)}&tenant_id={quote_plus(tenant_id)}"
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<Response>\n"
        '    <Pause length="2"/>\n'
        f'    <Redirect method="POST">{xml_escape(poll_url)}</Redirect>\n'
        "</Response>"
    )


class OutboundCallRequest(BaseModel):
    patient_name: str = Field(..., description="Full name of the patient")
    patient_phone: str = Field(..., description="Mobile number of the patient")
    patient_id: Optional[str] = Field(None, description="Patient record ID if available")
    hospital_phone: Optional[str] = Field(None, description="Hospital caller ID phone number")


class InboundCallRequest(BaseModel):
    caller_phone: Optional[str] = Field(None, description="Incoming caller phone number")
    hospital_phone: Optional[str] = Field(None, description="Hospital phone number dialed")


class EndCallRequest(BaseModel):
    call_id: str = Field(..., description="Active call session identifier")


class ChatTurnRequest(BaseModel):
    call_id: str = Field(..., description="Active call session identifier")
    message: str = Field(..., description="Spoken transcript or text message from caller/patient")


class PhoneCallDispatchRequest(BaseModel):
    patient_name: str = Field(..., description="Full name of the patient")
    patient_phone: str = Field(..., description="Mobile number of the patient")
    patient_id: Optional[str] = Field(None, description="Patient record ID if available")
    hospital_phone: Optional[str] = Field(None, description="Hospital caller ID phone number")


@router.post(
    "/phone-dispatch",
    summary="Dispatch direct phone dial to physical phone with Caller ID validation",
    status_code=status.HTTP_200_OK,
)
async def dispatch_phone_call(
    payload: PhoneCallDispatchRequest,
    tenant: Tenant = Depends(get_current_tenant),
) -> Dict[str, Any]:
    """Prepares and validates direct phone calling from hospital mobile to patient phone."""
    hospital_number = (payload.hospital_phone or tenant.phone_number or "").strip()
    if not hospital_number:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Hospital phone number is not configured in Hospital Profile. Please configure your hospital phone number in Hospital Profile before making calls.",
        )

    clean_patient_phone = "".join(filter(lambda c: c.isdigit() or c == "+", payload.patient_phone))
    clean_hospital_phone = "".join(filter(lambda c: c.isdigit() or c == "+", hospital_number))

    call_id = f"phone_{uuid.uuid4().hex[:10]}"
    app_session = session_store.get_or_create_session(call_id)
    app_session.add_message(
        "system",
        f"Direct Phone Call dispatched from Hospital Phone ({clean_hospital_phone}) to Patient {payload.patient_name} ({clean_patient_phone}).",
    )

    tenant_name = tenant.name or "Hospital"
    wa_msg = quote_plus(f"Hello {payload.patient_name}, this is from {tenant_name}. We called you regarding your medical consultation.")

    return {
        "call_id": call_id,
        "status": "dispatched",
        "hospital_phone": hospital_number,
        "patient_phone": clean_patient_phone,
        "patient_name": payload.patient_name,
        "tel_uri": f"tel:{clean_patient_phone}",
        "whatsapp_uri": f"https://wa.me/{clean_patient_phone.replace('+', '')}?text={wa_msg}",
    }


@router.post(
    "/outbound-call",
    summary="Initiate an outbound call from hospital to patient via LiveKit",
    status_code=status.HTTP_200_OK,
)
async def initiate_outbound_call(
    payload: OutboundCallRequest,
    tenant: Tenant = Depends(get_current_tenant),
    user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """Initiate an outbound call to a patient.

    Uses the hospital's registered phone number as Caller ID,
    creates a secure LiveKit room, and connects the call to the Voice AI agent.
    """
    hospital_number = (payload.hospital_phone or tenant.phone_number or "").strip()
    if not hospital_number:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Hospital phone number is not configured in Hospital Profile. Please save your hospital phone number in Hospital Profile before placing calls.",
        )

    result = livekit_telephony_service.initiate_outbound_call(
        hospital_phone=hospital_number,
        patient_phone=payload.patient_phone,
        patient_name=payload.patient_name,
        patient_id=payload.patient_id,
        tenant_name=tenant.name,
    )

    logger.info(
        f"Outbound call initiated: {result['call_id']} | From: {hospital_number} | To: {payload.patient_phone}"
    )
    return result


@router.post(
    "/inbound-call",
    summary="Simulate or connect an inbound caller into the Hospital Voice Agent",
    status_code=status.HTTP_200_OK,
)
async def initiate_inbound_call(
    payload: InboundCallRequest,
    tenant: Tenant = Depends(get_current_tenant),
) -> Dict[str, Any]:
    """Accept an inbound call from a patient to the hospital AI agent."""
    hospital_number = (payload.hospital_phone or tenant.phone_number or "").strip()
    if not hospital_number:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Hospital phone number is not configured in Hospital Profile. Please configure your hospital phone number in Hospital Profile before accepting inbound calls.",
        )

    result = livekit_telephony_service.initiate_inbound_call(
        patient_phone=payload.caller_phone,
        hospital_phone=hospital_number,
        tenant_name=tenant.name,
    )

    logger.info(f"Inbound call connected: {result['call_id']} | Caller: {payload.caller_phone}")
    return result


@router.post(
    "/end-call",
    summary="Terminate or hang up an active call session",
    status_code=status.HTTP_200_OK,
)
async def end_call(
    payload: EndCallRequest,
) -> Dict[str, Any]:
    """Terminates an ongoing call session."""
    success = livekit_telephony_service.end_call(payload.call_id)
    return {"call_id": payload.call_id, "status": "ended" if success else "not_found"}


@router.post(
    "/chat-turn",
    summary="Process conversational turn with AI assistant during call",
    status_code=status.HTTP_200_OK,
)
async def process_telephony_turn(
    payload: ChatTurnRequest,
) -> Dict[str, Any]:
    """Processes speech transcript from patient or caller, queries LLM, and returns assistant reply."""
    session = session_store.get_or_create_session(payload.call_id)
    session.add_message("user", payload.message)

    try:
        llm = get_llm_gateway()
        llm_res = await llm.generate_response(session.messages)
        bot_reply = llm_res.text.strip()
    except Exception as exc:
        logger.warning(f"Telephony LLM fallback triggered: {exc}")
        msg_lower = payload.message.lower()
        if "appointment" in msg_lower or "book" in msg_lower:
            bot_reply = "I would be happy to help you schedule an appointment. Which doctor or department would you like to consult?"
        elif "timing" in msg_lower or "time" in msg_lower or "available" in msg_lower:
            bot_reply = "Our OPD operates Monday through Saturday from 9:00 AM to 5:00 PM. Would you like to check doctor schedules?"
        elif "emergency" in msg_lower or "urgent" in msg_lower:
            bot_reply = "If this is a medical emergency, please reach out to our emergency casualty wing or dial 108 immediately."
        else:
            bot_reply = f"Thank you for sharing that. I have noted: '{payload.message}'. How else may I assist you with your hospital visit?"

    if not session.messages or getattr(session.messages[-1], "content", None) != bot_reply:
        session.add_message("assistant", bot_reply)
    return {"call_id": payload.call_id, "reply": bot_reply}


class TwilioCallRequest(BaseModel):
    patient_name: Optional[str] = Field("Patient", description="Full name of the patient")
    patient_phone: Optional[str] = Field(None, description="Mobile number of the patient (defaults to TWILIO_TO_PHONE_NUMBER from .env)")
    hospital_phone: Optional[str] = Field(None, description="Hospital caller ID phone number (defaults to TWILIO_PHONE_NUMBER from .env)")
    call_url: Optional[str] = Field(None, description="Custom Twilio webhook URL (defaults to TWILIO_CALL_URL from .env)")


class TwilioTestCallRequest(BaseModel):
    to_phone: Optional[str] = Field(None, description="Recipient mobile number override for test call")
    patient_name: Optional[str] = Field("Patient", description="Optional caller name for test greeting")


def _extract_tenant_twilio_config(tenant: Optional[Tenant]) -> Optional[Dict[str, Any]]:
    """Extract DB-loaded TwilioConfig relationship from a Tenant instance if present."""
    if tenant is None:
        return None
    record = getattr(tenant, "twilio_config", None)
    if isinstance(record, TwilioConfig):
        return record.to_runtime_dict()
    return None


async def _load_tenant_twilio_config(
    db: Optional[AsyncSession],
    tenant_id: Optional[uuid.UUID],
    tenant: Optional[Tenant] = None,
) -> Optional[Dict[str, Any]]:
    """Load per-tenant Twilio config directly from the `twilio_configs` table."""
    if db is not None and tenant_id is not None:
        try:
            res = await db.execute(select(TwilioConfig).where(TwilioConfig.tenant_id == tenant_id))
            record = res.scalar_one_or_none()
            if record is not None:
                return record.to_runtime_dict()
        except Exception:
            pass
    return _extract_tenant_twilio_config(tenant)


async def _resolve_twilio_config_for_turn(
    db: AsyncSession,
    resolved_tenant_id: Optional[str],
    resolved_call_id: str,
) -> Optional[Dict[str, Any]]:
    """Resolve per-tenant Twilio config from active call cache or `twilio_configs` table."""
    cached_cfg = twilio_service._active_calls.get(resolved_call_id, {}).get("twilio_config")
    if isinstance(cached_cfg, dict) and cached_cfg:
        return cached_cfg
    if resolved_tenant_id and resolved_tenant_id != "default":
        try:
            tenant_uuid = uuid.UUID(str(resolved_tenant_id))
            cfg = await _load_tenant_twilio_config(db, tenant_uuid)
            if not cfg:
                t_res = await db.execute(select(Tenant).where(Tenant.id == tenant_uuid))
                t_obj = t_res.scalar_one_or_none()
                cfg = _extract_tenant_twilio_config(t_obj)
            if cfg and resolved_call_id in twilio_service._active_calls:
                twilio_service._active_calls[resolved_call_id]["twilio_config"] = cfg
            return cfg
        except Exception:
            pass
    return None


@router.get("/twilio/config-status", summary="Check Twilio configuration status")
async def get_twilio_status() -> Dict[str, Any]:
    """Checks whether Twilio credentials are configured in the environment."""
    return {
        "configured": twilio_service.is_configured,
        "account_sid_present": bool(twilio_service.account_sid),
        "auth_token_present": bool(twilio_service.auth_token),
        "from_phone_number": twilio_service.default_phone or "Not configured",
        "to_phone_number": twilio_service.default_to_phone or settings.TWILIO_TO_PHONE_NUMBER or "Not configured",
        "call_url": twilio_service.default_call_url or settings.TWILIO_CALL_URL or "Default TwiML",
    }


@router.post("/twilio/direct-call", summary="Directly initiate Twilio outbound call using .env parameters")
async def direct_twilio_call(
    request: Request,
    to_phone: Optional[str] = Query(None, description="Optional recipient phone number override"),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """Directly triggers outbound Twilio call using environment configuration."""
    base_url = str(request.base_url).rstrip("/")
    resolved_tenant_id = None
    hospital_name = "Hospital"
    tenant_twilio_cfg: Optional[Dict[str, Any]] = None

    # 1. Try resolving tenant from user's JWT Authorization token
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        try:
            token = auth_header.split(" ", 1)[1]
            from app.core.security import decode_token
            payload = decode_token(token)
            t_id_str = payload.get("tenant_id")
            if t_id_str:
                res = await db.execute(select(Tenant).where(Tenant.id == uuid.UUID(t_id_str)))
                t_user = res.scalar_one_or_none()
                if t_user:
                    resolved_tenant_id = str(t_user.id)
                    hospital_name = t_user.name or "Hospital"
                    tenant_twilio_cfg = await _load_tenant_twilio_config(db, t_user.id, t_user)
        except Exception:
            pass

    # 2. Fallback: select tenant with active registered doctors, preferring named hospitals (e.g. xyz)
    if not resolved_tenant_id:
        try:
            t_res = await db.execute(
                select(Tenant)
                .join(Doctor, Doctor.tenant_id == Tenant.id)
                .where(Tenant.is_active.is_(True), Doctor.is_active.is_(True))
                .order_by(Tenant.updated_at.desc())
            )
            candidate_tenants = t_res.scalars().all()
            chosen_t = None
            for ct in candidate_tenants:
                if ct.name and "xyz" in ct.name.lower():
                    chosen_t = ct
                    break
            if not chosen_t and candidate_tenants:
                chosen_t = candidate_tenants[0]

            if chosen_t:
                resolved_tenant_id = str(chosen_t.id)
                hospital_name = chosen_t.name or "Hospital"
                tenant_twilio_cfg = await _load_tenant_twilio_config(db, chosen_t.id, chosen_t)
        except Exception:
            pass

    return await twilio_service.initiate_outbound_call(
        to_phone=to_phone or (tenant_twilio_cfg or {}).get("to_phone_number") or settings.TWILIO_TO_PHONE_NUMBER,
        from_phone=(tenant_twilio_cfg or {}).get("phone_number") or settings.TWILIO_PHONE_NUMBER,
        patient_name="Patient",
        hospital_name=hospital_name,
        callback_base_url=base_url,
        call_url=(tenant_twilio_cfg or {}).get("call_url") or settings.TWILIO_CALL_URL,
        tenant_id=resolved_tenant_id,
        twilio_config=tenant_twilio_cfg,
    )


@router.post("/twilio/test-call", summary="Dispatch test Twilio call using tenant DB configuration")
async def test_tenant_twilio_call(
    request: Request,
    payload: Optional[TwilioTestCallRequest] = None,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """Places a test outbound Twilio call using strictly the tenant's DB-saved Twilio configuration (no .env fallback)."""
    payload_obj = payload or TwilioTestCallRequest()
    cfg = (await _load_tenant_twilio_config(db, tenant.id, tenant)) or {}
    account_sid = (cfg.get("account_sid") or "").strip()
    auth_token = (cfg.get("auth_token") or "").strip()
    from_number = (cfg.get("phone_number") or "").strip()
    to_number = (payload_obj.to_phone or cfg.get("to_phone_number") or "").strip()
    webhook_url = (cfg.get("webhook_url") or "").strip()
    call_url = (cfg.get("call_url") or "").strip()

    missing = []
    if not account_sid:
        missing.append("Account SID")
    if not auth_token:
        missing.append("Auth Token")
    if not from_number:
        missing.append("Twilio From Number")
    if not to_number:
        missing.append("Test Recipient Phone Number")
    if not (webhook_url or call_url):
        missing.append("Public Webhook Base URL")

    if missing:
        msg = f"Please fill and save the missing Twilio DB settings first: {', '.join(missing)}."
        return {
            "status": "failed",
            "configured": False,
            "error": msg,
            "message": msg,
        }

    return await twilio_service.initiate_outbound_call(
        to_phone=to_number,
        from_phone=from_number,
        patient_name=payload_obj.patient_name or "Patient",
        hospital_name=tenant.name or "Hospital",
        callback_base_url=webhook_url or None,
        call_url=call_url or None,
        tenant_id=str(tenant.id),
        twilio_config=cfg,
        strict_db_only=True,
    )


@router.post("/twilio/call", summary="Dispatch real outbound phone call via Twilio to patient")
async def dispatch_twilio_call(
    request: Request,
    payload: Optional[TwilioCallRequest] = None,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """Places an outbound telephone call to the patient's real phone via Twilio."""
    payload_obj = payload or TwilioCallRequest()
    tenant_twilio_cfg = (
        await _load_tenant_twilio_config(db, tenant.id, tenant) if tenant else None
    )
    target_to = (
        payload_obj.patient_phone
        or (tenant_twilio_cfg or {}).get("to_phone_number")
        or settings.TWILIO_TO_PHONE_NUMBER
    )
    hospital_number = (
        payload_obj.hospital_phone
        or (tenant_twilio_cfg or {}).get("phone_number")
        or (tenant.phone_number if tenant else None)
        or settings.TWILIO_PHONE_NUMBER
        or ""
    ).strip()

    base_url = str(request.base_url).rstrip("/") if request else "http://localhost:8000"
    result = await twilio_service.initiate_outbound_call(
        to_phone=target_to,
        from_phone=hospital_number,
        patient_name=payload_obj.patient_name or "Patient",
        hospital_name=(tenant.name if tenant else "Hospital"),
        callback_base_url=base_url,
        call_url=payload_obj.call_url or (tenant_twilio_cfg or {}).get("call_url") or settings.TWILIO_CALL_URL,
        tenant_id=str(tenant.id) if tenant else None,
        twilio_config=tenant_twilio_cfg,
    )
    return result


@router.api_route("/twilio/twiml", methods=["GET", "POST"], summary="Twilio initial greeting TwiML webhook")
async def get_initial_twiml(
    request: Request,
    call_id: Optional[str] = Query(None),
    patient_name: Optional[str] = Query(None),
    hospital_name: Optional[str] = Query(None),
    tenant_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Provides initial TwiML greeting with speech gather when patient answers or when an inbound caller dials the hospital."""
    form_data: Dict[str, Any] = {}
    if request.method == "POST":
        try:
            raw_form = await request.form()
            form_data = dict(raw_form)
        except Exception:
            pass

    resolved_call_id = call_id or str(form_data.get("CallSid") or f"tw_{uuid.uuid4().hex[:10]}")
    caller_phone = str(form_data.get("From", "")).strip()

    webhook_override = getattr(settings, "TWILIO_WEBHOOK_URL", None) or getattr(settings, "PUBLIC_URL", None)
    if webhook_override:
        base_url = webhook_override.rstrip("/")
    else:
        proto = request.headers.get("x-forwarded-proto", request.url.scheme)
        base_url = f"{proto}://{request.url.netloc}".rstrip("/")

    # Resolve tenant_id:
    # 1. Query parameter
    # 2. In-memory active call record
    # 3. Caller's patient record match
    # 4. Active tenant with active doctors (never pick empty dummy test tenant)
    resolved_tenant_id = tenant_id or (
        twilio_service._active_calls.get(resolved_call_id, {}).get("tenant_id")
        if resolved_call_id in twilio_service._active_calls
        else None
    )

    resolved_patient = patient_name
    matched_patient = None
    if caller_phone:
        clean_digits = "".join(filter(str.isdigit, caller_phone))[-10:]
        if clean_digits:
            try:
                p_res = await db.execute(
                    select(Patient).where(Patient.phone.contains(clean_digits)).limit(1)
                )
                matched_patient = p_res.scalar_one_or_none()
                if matched_patient:
                    if not resolved_patient and matched_patient.name:
                        resolved_patient = matched_patient.name
                    if not resolved_tenant_id and matched_patient.tenant_id:
                        resolved_tenant_id = str(matched_patient.tenant_id)
            except Exception:
                pass

    if not resolved_patient:
        resolved_patient = "Patient" if call_id else "Caller"

    # Find the active hospital tenant
    resolved_hospital = hospital_name
    active_t = None
    if resolved_tenant_id:
        try:
            t_res = await db.execute(select(Tenant).where(Tenant.id == uuid.UUID(resolved_tenant_id)))
            active_t = t_res.scalar_one_or_none()
        except Exception:
            pass

    if not active_t and hospital_name:
        try:
            t_res = await db.execute(
                select(Tenant).where(Tenant.name.ilike(hospital_name.strip()), Tenant.is_active.is_(True)).limit(1)
            )
            h_match = t_res.scalar_one_or_none()
            if h_match:
                active_t = h_match
                resolved_tenant_id = str(h_match.id)
        except Exception:
            pass

    if not active_t:
        try:
            # Pick active tenant that actually has doctors populated
            t_res = await db.execute(
                select(Tenant)
                .join(Doctor, Doctor.tenant_id == Tenant.id)
                .where(Tenant.is_active.is_(True), Doctor.is_active.is_(True))
                .order_by(Tenant.updated_at.desc())
                .limit(1)
            )
            active_t = t_res.scalar_one_or_none()
            if active_t:
                resolved_tenant_id = str(active_t.id)
        except Exception:
            pass

    if not active_t:
        try:
            t_res = await db.execute(
                select(Tenant).where(Tenant.is_active.is_(True)).order_by(Tenant.updated_at.desc()).limit(1)
            )
            active_t = t_res.scalar_one_or_none()
            if active_t:
                resolved_tenant_id = str(active_t.id)
        except Exception:
            pass

    if active_t and active_t.name and not resolved_hospital:
        resolved_hospital = active_t.name
    if not resolved_hospital:
        resolved_hospital = "City Care Hospital"

    # Ensure tenant_id is preserved for active call
    if resolved_call_id in twilio_service._active_calls:
        twilio_service._active_calls[resolved_call_id]["tenant_id"] = resolved_tenant_id
    else:
        twilio_service._active_calls[resolved_call_id] = {
            "call_id": resolved_call_id,
            "patient_name": resolved_patient,
            "patient_phone": caller_phone,
            "hospital_name": resolved_hospital,
            "tenant_id": resolved_tenant_id,
            "status": "in-progress",
        }

    tenant_twilio_cfg = (
        await _load_tenant_twilio_config(db, active_t.id, active_t)
        if active_t is not None
        else None
    ) or await _resolve_twilio_config_for_turn(db, resolved_tenant_id, resolved_call_id)
    use_strict_db = bool(tenant_twilio_cfg)
    effective_base_url = (
        (tenant_twilio_cfg or {}).get("webhook_url")
        if use_strict_db
        else ((tenant_twilio_cfg or {}).get("webhook_url") or base_url)
    )
    effective_base_url = (effective_base_url or base_url).rstrip("/")
    runtime_cfg = twilio_service._resolve_runtime_config(
        tenant_twilio_cfg, strict_db_only=use_strict_db
    )

    session = session_store.get_or_create_session(resolved_call_id)
    is_inbound = not call_id or bool(caller_phone and caller_phone != runtime_cfg["phone_number"])

    if is_inbound and caller_phone:
        greeting_text = (
            f"Hello {resolved_patient}, thank you for calling {resolved_hospital}. "
            f"I am your Voice AI medical receptionist. How can I assist you with your doctor appointment or medical consultation today?"
        )
        session.add_message("system", f"Inbound phone call from {resolved_patient} ({caller_phone}) to {resolved_hospital}.")
    else:
        greeting_text = (
            f"Hello {resolved_patient}, this is the Voice AI receptionist calling from {resolved_hospital}. "
            f"How can I assist you with your healthcare consultation or doctor appointment today?"
        )
        session.add_message("system", f"Outbound call connected to {resolved_patient}.")

    session.add_message("assistant", greeting_text)
    await _sync_twilio_call_session(
        db=db,
        call_id=resolved_call_id,
        tenant_id=resolved_tenant_id,
        caller_phone=caller_phone,
        dialed_number=runtime_cfg.get("phone_number"),
        status="in_progress",
    )

    logger.info(
        "[TWILIO][TWIML] call_id=%s tenant=%s voice=%s lang=%s base_url=%s",
        resolved_call_id,
        resolved_tenant_id,
        runtime_cfg["tts_voice"],
        runtime_cfg["language"],
        effective_base_url,
    )
    xml_content = twilio_service.generate_initial_twiml(
        call_id=resolved_call_id,
        patient_name=resolved_patient,
        hospital_name=resolved_hospital,
        callback_base_url=effective_base_url,
        custom_greeting=greeting_text,
        tenant_id=resolved_tenant_id,
        twilio_config=tenant_twilio_cfg,
        strict_db_only=use_strict_db,
    )
    return Response(content=xml_content, media_type="application/xml")


@router.api_route("/twilio/turn", methods=["GET", "POST"], summary="Twilio Speech gathering turn webhook")
async def process_twilio_turn(
    request: Request,
    call_id: Optional[str] = Query(None),
    tenant_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Processes spoken speech from patient, queries AI voice agent with healthcare tools, and responds with audio via TwiML."""
    turn_started = time.perf_counter()
    webhook_override = getattr(settings, "TWILIO_WEBHOOK_URL", None) or getattr(settings, "PUBLIC_URL", None)
    if webhook_override:
        base_url = webhook_override.rstrip("/")
    else:
        proto = request.headers.get("x-forwarded-proto", request.url.scheme)
        base_url = f"{proto}://{request.url.netloc}".rstrip("/")
    try:
        raw_form = await request.form()
        form_data = dict(raw_form)
        speech_result = str(form_data.get("SpeechResult", "")).strip()
    except Exception:
        form_data = {}
        speech_result = ""

    resolved_call_id = call_id or str(form_data.get("CallSid") or "unknown_call")
    caller_phone = str(form_data.get("From", "")).strip()
    logger.info(
        "[TWILIO][TURN_IN] call_id=%s speech_result=%r call_status=%s",
        resolved_call_id,
        speech_result,
        form_data.get("CallStatus"),
    )
    session = session_store.get_or_create_session(resolved_call_id)
    if speech_result:
        session.add_message("user", speech_result)

    bot_reply = "Thank you for contacting our hospital. How can I help you today?"
    is_closing = False

    try:
        # Resolve tenant_id:
        resolved_tenant_id = tenant_id or (
            twilio_service._active_calls.get(resolved_call_id, {}).get("tenant_id")
            if resolved_call_id in twilio_service._active_calls
            else None
        )
        if not resolved_tenant_id and caller_phone:
            clean_digits = "".join(filter(str.isdigit, caller_phone))[-10:]
            if clean_digits:
                try:
                    p_res = await db.execute(
                        select(Patient).where(Patient.phone.contains(clean_digits)).limit(1)
                    )
                    pat = p_res.scalar_one_or_none()
                    if pat and pat.tenant_id:
                        resolved_tenant_id = str(pat.tenant_id)
                except Exception:
                    pass

        if not resolved_tenant_id:
            # Fallback to tenant with active doctors
            t_res = await db.execute(
                select(Tenant)
                .join(Doctor, Doctor.tenant_id == Tenant.id)
                .where(Tenant.is_active.is_(True), Doctor.is_active.is_(True))
                .order_by(Tenant.updated_at.desc())
                .limit(1)
            )
            active_t = t_res.scalar_one_or_none()
            if active_t:
                resolved_tenant_id = str(active_t.id)
            else:
                t_res2 = await db.execute(
                    select(Tenant).where(Tenant.is_active.is_(True)).order_by(Tenant.updated_at.desc()).limit(1)
                )
                active_t2 = t_res2.scalar_one_or_none()
                resolved_tenant_id = str(active_t2.id) if active_t2 else "default"

        if resolved_call_id in twilio_service._active_calls:
            twilio_service._active_calls[resolved_call_id]["tenant_id"] = resolved_tenant_id

        tenant_twilio_cfg = await _resolve_twilio_config_for_turn(
            db, resolved_tenant_id, resolved_call_id
        )
        use_strict_db = bool(tenant_twilio_cfg)
        effective_base_url = ((tenant_twilio_cfg or {}).get("webhook_url") or base_url).rstrip("/")

        if speech_result:
            prev_task = _PENDING_TWILIO_TURNS.pop(resolved_call_id, None)
            if prev_task and not prev_task.done():
                prev_task.cancel()

            turn_task = asyncio.create_task(
                _run_twilio_turn_task(
                    speech_result=speech_result,
                    resolved_call_id=resolved_call_id,
                    resolved_tenant_id=resolved_tenant_id,
                    caller_phone=caller_phone,
                    session_messages=session.messages,
                )
            )
            _PENDING_TWILIO_TURNS[resolved_call_id] = turn_task

            try:
                bot_reply, is_closing = await asyncio.wait_for(
                    asyncio.shield(turn_task),
                    timeout=_TWILIO_TURN_SYNC_BUDGET_S,
                )
                _PENDING_TWILIO_TURNS.pop(resolved_call_id, None)
            except asyncio.TimeoutError:
                logger.info(
                    "[TWILIO][TURN_REDIRECT] call_id=%s elapsed_ms=%.0f delegating to /turn/poll",
                    resolved_call_id,
                    (time.perf_counter() - turn_started) * 1000,
                )
                redirect_xml = _build_twilio_redirect_poll_twiml(
                    effective_base_url, resolved_call_id, resolved_tenant_id
                )
                return Response(content=redirect_xml, media_type="application/xml")
        else:
            bot_reply = "I'm sorry, I did not catch that clearly. Could you please repeat? If you would like to book an appointment, please say yes or tell me which doctor or specialty you prefer."
            session.add_message("assistant", bot_reply)
            await _sync_twilio_call_session(
                db=db,
                call_id=resolved_call_id,
                tenant_id=resolved_tenant_id,
                caller_phone=caller_phone,
                status="completed" if str(form_data.get("CallStatus", "")).lower() == "completed" else "in_progress",
                had_error=not speech_result and str(form_data.get("CallStatus", "")).lower() != "completed",
            )
    except Exception as exc:
        logger.warning(f"Twilio AI Voice Agent turn error, using LLM fallback: {exc}")
        try:
            llm = get_llm_gateway()
            llm_res = await llm.generate_response(session.messages)
            bot_reply = llm_res.text.strip()
        except Exception:
            bot_reply = "Thank you for calling. Our hospital receptionist is available to assist you with appointment bookings and doctor schedules."
        tenant_twilio_cfg = await _resolve_twilio_config_for_turn(
            db, resolved_tenant_id, resolved_call_id
        )
        use_strict_db = bool(tenant_twilio_cfg)
        effective_base_url = ((tenant_twilio_cfg or {}).get("webhook_url") or base_url).rstrip("/")

    if not session.messages or getattr(session.messages[-1], "content", None) != bot_reply:
        session.add_message("assistant", bot_reply)
    xml_content = twilio_service.generate_turn_twiml(
        call_id=resolved_call_id,
        bot_reply=bot_reply,
        callback_base_url=effective_base_url,
        is_closing=is_closing,
        tenant_id=resolved_tenant_id,
        twilio_config=tenant_twilio_cfg,
        strict_db_only=use_strict_db,
    )
    if is_closing and resolved_call_id in twilio_service._active_calls:
        twilio_service._active_calls[resolved_call_id]["backend_closing"] = True
    logger.info(
        "[TWILIO][TURN_OUT] call_id=%s elapsed_ms=%.0f closing=%s twiml_action=%s",
        resolved_call_id,
        (time.perf_counter() - turn_started) * 1000,
        is_closing,
        "HANGUP" if is_closing else "GATHER",
    )
    return Response(content=xml_content, media_type="application/xml")


@router.api_route("/twilio/turn/poll", methods=["GET", "POST"], summary="Poll pending Twilio AI turn")
async def poll_twilio_turn(
    request: Request,
    call_id: str = Query(...),
    tenant_id: str = Query(...),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Completes a turn that exceeded the 3.5s sync budget and returns the AI response TwiML."""
    poll_started = time.perf_counter()
    webhook_override = getattr(settings, "TWILIO_WEBHOOK_URL", None) or getattr(settings, "PUBLIC_URL", None)
    if webhook_override:
        base_url = webhook_override.rstrip("/")
    else:
        proto = request.headers.get("x-forwarded-proto", request.url.scheme)
        base_url = f"{proto}://{request.url.netloc}".rstrip("/")

    tenant_twilio_cfg = await _resolve_twilio_config_for_turn(db, tenant_id, call_id)
    use_strict_db = bool(tenant_twilio_cfg)
    effective_base_url = ((tenant_twilio_cfg or {}).get("webhook_url") or base_url).rstrip("/")

    turn_task = _PENDING_TWILIO_TURNS.get(call_id)
    if turn_task is None:
        bot_reply = "I'm sorry, could you please repeat that?"
        is_closing = False
    else:
        try:
            bot_reply, is_closing = await asyncio.wait_for(
                asyncio.shield(turn_task),
                timeout=_TWILIO_TURN_SYNC_BUDGET_S,
            )
            _PENDING_TWILIO_TURNS.pop(call_id, None)
        except asyncio.TimeoutError:
            logger.info(
                "[TWILIO][TURN_POLL_WAIT] call_id=%s elapsed_ms=%.0f still running",
                call_id,
                (time.perf_counter() - poll_started) * 1000,
            )
            redirect_xml = _build_twilio_redirect_poll_twiml(effective_base_url, call_id, tenant_id)
            return Response(content=redirect_xml, media_type="application/xml")

    session = session_store.get_or_create_session(call_id)
    if not session.messages or getattr(session.messages[-1], "content", None) != bot_reply:
        session.add_message("assistant", bot_reply)
    xml_content = twilio_service.generate_turn_twiml(
        call_id=call_id,
        bot_reply=bot_reply,
        callback_base_url=effective_base_url,
        is_closing=is_closing,
        tenant_id=tenant_id,
        twilio_config=tenant_twilio_cfg,
        strict_db_only=use_strict_db,
    )
    if is_closing and call_id in twilio_service._active_calls:
        twilio_service._active_calls[call_id]["backend_closing"] = True
    logger.info(
        "[TWILIO][TURN_POLL_OUT] call_id=%s elapsed_ms=%.0f closing=%s twiml_action=%s",
        call_id,
        (time.perf_counter() - poll_started) * 1000,
        is_closing,
        "HANGUP" if is_closing else "GATHER",
    )
    return Response(content=xml_content, media_type="application/xml")


@router.post("/twilio/status-callback", summary="Twilio call status updates")
async def twilio_status_callback(
    request: Request,
    call_id: str = Query(...),
    tenant_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    """Captures Twilio call lifecycle events (initiated, ringing, answered, completed)."""
    form_data = await request.form()
    call_status = str(form_data.get("CallStatus", "unknown")).lower()
    raw_duration = form_data.get("CallDuration") or form_data.get("Duration")
    try:
        call_duration = int(raw_duration) if raw_duration is not None else None
    except (TypeError, ValueError):
        call_duration = None
    twilio_service.update_call_status(call_id, call_status)
    resolved_tenant = tenant_id or twilio_service._active_calls.get(call_id, {}).get("tenant_id")
    mapped_status = (
        "dropped"
        if call_status in ("failed", "busy", "no-answer", "canceled")
        else ("completed" if call_status == "completed" else "in_progress")
    )
    if resolved_tenant and call_status in ("completed", "failed", "busy", "no-answer", "canceled"):
        await _sync_twilio_call_session(
            db=db,
            call_id=call_id,
            tenant_id=resolved_tenant,
            status=mapped_status,
            duration_seconds=call_duration,
        )
    logger.info(
        "[TWILIO][CALL_ENDED] call_id=%s call_status=%s duration_s=%s error_code=%s error_msg=%s sip_code=%s form_keys=%s",
        call_id,
        call_status,
        call_duration,
        form_data.get("ErrorCode"),
        form_data.get("ErrorMessage"),
        form_data.get("SipResponseCode"),
        list(form_data.keys()),
    )
    was_backend_closing = bool(
        twilio_service._active_calls.get(call_id, {}).get("backend_closing")
    )
    cutoff_source = (
        "BACKEND_CLOSING_HANGUP"
        if was_backend_closing
        else "TWILIO_EXTERNAL_OR_CALLER_HANGUP"
    )
    logger.warning(
        "[TWILIO][CALL_CUTOFF_SOURCE] call_id=%s source=%s call_status=%s duration_s=%s backend_sent_hangup=%s",
        call_id,
        cutoff_source,
        call_status,
        call_duration,
        was_backend_closing,
    )
    return {"status": "ok", "call_id": call_id, "call_status": call_status}


class UnifiedCallRequest(BaseModel):
    patient_name: Optional[str] = Field("Patient", description="Full name of the patient")
    patient_phone: Optional[str] = Field(None, description="Mobile number of the patient (defaults to TWILIO_TO_PHONE_NUMBER in .env)")
    hospital_phone: Optional[str] = Field(None, description="Hospital caller ID phone number")
    provider: Optional[str] = Field(None, description="Optional override provider ('twilio' or 'exotel')")
    call_url: Optional[str] = Field(None, description="Optional custom webhook or template URL")


@router.get("/provider-status", summary="Get status of all configured telephony providers")
async def get_telephony_providers_status() -> Dict[str, Any]:
    """Returns active calling provider and readiness of Twilio and Exotel."""
    active_prov = settings.ACTIVE_CALLING_PROVIDER
    return {
        "active_provider": active_prov,
        "calling_provider_setting": settings.CALLING_PROVIDER or settings.TELEPHONY_PROVIDER,
        "twilio": {
            "configured": twilio_service.is_configured,
            "account_sid_present": bool(twilio_service.account_sid),
            "phone_number": twilio_service.default_phone or "Will use hospital caller ID",
            "to_phone_number": settings.TWILIO_TO_PHONE_NUMBER or "Not configured",
            "call_url": settings.TWILIO_CALL_URL,
        },
        "exotel": {
            "configured": exotel_service.is_configured,
            "api_key_present": bool(exotel_service.api_key),
            "subdomain": exotel_service.subdomain or "Not set",
            "caller_id": exotel_service.caller_id or "Will use hospital caller ID",
        },
    }


@router.post("/dispatch-call", summary="Dispatch outbound call via active provider (Twilio or Exotel)")
async def dispatch_unified_call(
    payload: UnifiedCallRequest,
    request: Request,
    tenant: Tenant = Depends(get_current_tenant),
) -> Dict[str, Any]:
    """Dynamically routes call to Twilio or Exotel based on CALLING_PROVIDER in .env."""
    target_to = payload.patient_phone or settings.TWILIO_TO_PHONE_NUMBER
    hospital_number = (
        payload.hospital_phone
        or (tenant.phone_number if tenant else None)
        or settings.TWILIO_PHONE_NUMBER
        or ""
    ).strip()

    base_url = str(request.base_url).rstrip("/")
    target_provider = (payload.provider or settings.ACTIVE_CALLING_PROVIDER).strip().lower()
    patient_name = payload.patient_name or "Patient"

    if target_provider == "exotel":
        logger.info(f"Routing outbound call to Exotel for patient {patient_name} ({target_to})")
        return await exotel_service.initiate_outbound_call(
            to_phone=target_to,
            from_phone=hospital_number,
            patient_name=patient_name,
            hospital_name=tenant.name or "Hospital",
            callback_base_url=base_url,
        )
    else:
        logger.info(f"Routing outbound call to Twilio for patient {patient_name} ({target_to})")
        return await twilio_service.initiate_outbound_call(
            to_phone=target_to,
            from_phone=hospital_number,
            patient_name=patient_name,
            hospital_name=tenant.name or "Hospital",
            callback_base_url=base_url,
            call_url=payload.call_url or settings.TWILIO_CALL_URL,
            tenant_id=str(tenant.id) if tenant else None,
        )


@router.post("/exotel/status-callback", summary="Exotel call status webhook")
async def exotel_status_callback(
    request: Request,
    call_id: str = Query(...),
) -> Dict[str, Any]:
    """Captures Exotel call lifecycle callbacks."""
    form_data = await request.form()
    call_status = str(form_data.get("Status", form_data.get("CallStatus", "unknown")))
    exotel_service.update_call_status(call_id, call_status)
    logger.info(f"Exotel status callback: Call {call_id} -> {call_status}")
    return {"status": "ok", "call_id": call_id, "exotel_status": call_status}

