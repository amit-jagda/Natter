"""Twilio Cloud Telephony Service for Real-World Outbound Patient Calling.

Enables placing cellular phone calls to patients without requiring any Android app,
connecting answered calls directly to the Voice AI Bot using TwiML Speech Gathering,
and displaying the hospital's registered phone number as Caller ID.
All parameters, URLs, voices, timeouts, and phone numbers are managed dynamically via .env settings.
"""

import logging
import uuid
from typing import Any, Dict, Optional
from urllib.parse import quote_plus
from xml.sax.saxutils import escape as xml_escape

import httpx

from app.core.config import settings
from app.services.session_store import session_store

logger = logging.getLogger(__name__)


def format_e164(phone: str, default_country_code: Optional[str] = None) -> str:
    """Formats phone number to standard E.164 international format (+91XXXXXXXXXX) using env configuration."""
    cc = default_country_code or getattr(settings, "TWILIO_DEFAULT_COUNTRY_CODE", "+91") or "+91"
    clean_cc = f"+{cc.lstrip('+')}"
    digits = "".join(filter(str.isdigit, phone))
    if phone.startswith("+"):
        return f"+{digits}"
    if len(digits) == 10:
        return f"{clean_cc}{digits}"
    cc_digits = clean_cc.lstrip("+")
    if len(digits) == (10 + len(cc_digits)) and digits.startswith(cc_digits):
        return f"+{digits}"
    return f"+{digits}" if digits else phone


TWILIO_DEFAULT_HINTS = (
    "yes, yeah, sure, ha, haan, ji, no, appointment, book, doctor, schedule, "
    "cardiology, dentist, dentistry, general physician, Dr Sachin, Dr Rohit, Dr Milan, Dr Raj, "
    "tomorrow, today, morning, evening, afternoon, confirm, cancel, reschedule, "
    "10 am, 11 am, 2 pm, 4 pm, 5 pm"
)


class TwilioTelephonyService:
    """Manages Twilio outbound calls, TwiML generation, and speech turn routing via environment configuration."""

    def __init__(self) -> None:
        self.account_sid = settings.TWILIO_ACCOUNT_SID
        self.auth_token = settings.TWILIO_AUTH_TOKEN
        self.default_phone = settings.TWILIO_PHONE_NUMBER
        self.default_to_phone = settings.TWILIO_TO_PHONE_NUMBER
        self.default_call_url = settings.TWILIO_CALL_URL
        self.webhook_url = settings.TWILIO_WEBHOOK_URL or settings.PUBLIC_URL
        self.voice = getattr(settings, "TWILIO_TTS_VOICE", "Polly.Aditi")
        self.language = getattr(settings, "TWILIO_LANGUAGE", "en-IN")
        self.speech_timeout = getattr(settings, "TWILIO_SPEECH_TIMEOUT", "auto")
        self.http_timeout = getattr(settings, "TWILIO_HTTP_TIMEOUT", 15.0)
        self._active_calls: Dict[str, Dict[str, Any]] = {}

    @property
    def is_configured(self) -> bool:
        """Check if Twilio account credentials are present in settings."""
        return bool(self.account_sid and self.auth_token)

    async def initiate_outbound_call(
        self,
        to_phone: Optional[str] = None,
        from_phone: Optional[str] = None,
        patient_name: str = "Patient",
        hospital_name: str = "Hospital",
        callback_base_url: Optional[str] = None,
        call_url: Optional[str] = None,
        tenant_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Dispatches an outbound phone call via Twilio to the patient using env-driven credentials and endpoints."""
        call_id = f"tw_{uuid.uuid4().hex[:10]}"
        raw_to = to_phone or self.default_to_phone or settings.TWILIO_TO_PHONE_NUMBER
        if not raw_to:
            logger.warning("No recipient phone number provided or configured in TWILIO_TO_PHONE_NUMBER.")
            return {
                "call_id": call_id,
                "patient_name": patient_name,
                "patient_phone": "",
                "hospital_phone": "",
                "status": "failed",
                "configured": False,
                "error": "Recipient phone number is required. Configure TWILIO_TO_PHONE_NUMBER in .env or pass to_phone.",
                "message": "Recipient phone number is required. Configure TWILIO_TO_PHONE_NUMBER in .env or pass to_phone.",
            }

        to_e164 = format_e164(raw_to)

        # Twilio caller ID ('From') must be the provisioned Twilio phone number configured in .env
        provisioned_twilio_number = self.default_phone or settings.TWILIO_PHONE_NUMBER
        if not provisioned_twilio_number:
            logger.warning("No Twilio phone number configured in TWILIO_PHONE_NUMBER.")
            return {
                "call_id": call_id,
                "patient_name": patient_name,
                "patient_phone": to_e164,
                "hospital_phone": "",
                "status": "failed",
                "configured": False,
                "error": "Twilio caller ID is required. Configure TWILIO_PHONE_NUMBER in .env.",
                "message": "Twilio caller ID is required. Configure TWILIO_PHONE_NUMBER in .env.",
            }

        from_e164 = format_e164(provisioned_twilio_number)
        display_hospital_phone = format_e164(from_phone) if from_phone else from_e164

        # Store session
        app_session = session_store.get_or_create_session(call_id)
        app_session.add_message(
            "system",
            f"Twilio outbound call to {patient_name} ({to_e164}) from Hospital ({display_hospital_phone}).",
        )

        initial_greeting = (
            f"Hello {patient_name}, this is the Voice AI receptionist calling from {hospital_name} "
            f"regarding your healthcare consultation. How can I assist you today?"
        )
        app_session.add_message("assistant", initial_greeting)

        call_record = {
            "call_id": call_id,
            "patient_name": patient_name,
            "patient_phone": to_e164,
            "hospital_phone": display_hospital_phone,
            "twilio_from": from_e164,
            "tenant_id": str(tenant_id) if tenant_id else None,
            "status": "queued",
            "initial_greeting": initial_greeting,
        }
        self._active_calls[call_id] = call_record

        if not self.is_configured:
            logger.warning("Twilio is not fully configured with TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in .env")
            return {
                **call_record,
                "configured": False,
                "provider": "twilio_unconfigured",
                "message": (
                    "Twilio credentials (TWILIO_ACCOUNT_SID & TWILIO_AUTH_TOKEN) need to be configured in .env. "
                    "Call simulation is ready."
                ),
            }

        # Dispatch real phone call to Twilio REST API
        twilio_url = f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Calls.json"

        # Resolve public webhook base URL for Twilio cloud to reach our AI Voice Agent from .env
        webhook_base = (
            settings.TWILIO_WEBHOOK_URL
            or settings.PUBLIC_URL
            or self.webhook_url
            or callback_base_url
            or ""
        ).rstrip("/")
        if webhook_base.startswith("http://") and not any(h in webhook_base for h in ["localhost", "127.0.0.1", "0.0.0.0"]):
            webhook_base = "https://" + webhook_base[len("http://"):]

        ai_agent_twiml_url = (
            f"{webhook_base}/api/v1/telephony/twilio/twiml?"
            f"call_id={call_id}&patient_name={quote_plus(patient_name)}&hospital_name={quote_plus(hospital_name)}"
        )
        if tenant_id:
            ai_agent_twiml_url += f"&tenant_id={tenant_id}"

        configured_call_url = call_url or self.default_call_url or settings.TWILIO_CALL_URL
        if configured_call_url and "Template/voice_speech_recognition" not in configured_call_url:
            target_call_url = configured_call_url
        else:
            target_call_url = ai_agent_twiml_url

        # Minimal payload for maximum Twilio carrier and trial compatibility
        data = {
            "To": to_e164,
            "From": from_e164,
            "Url": target_call_url,
        }

        try:
            async with httpx.AsyncClient(timeout=self.http_timeout) as client:
                res = await client.post(
                    twilio_url,
                    data=data,
                    auth=(self.account_sid, self.auth_token),
                )
                if res.status_code in (200, 201):
                    json_data = res.json()
                    twilio_call_sid = json_data.get("sid", "")
                    call_record["twilio_sid"] = twilio_call_sid
                    call_record["status"] = json_data.get("status", "queued")
                    call_record["target_url"] = target_call_url
                    logger.info(f"Twilio call successfully queued: {twilio_call_sid} from {from_e164} to {to_e164} with target {target_call_url}")
                    return {
                        **call_record,
                        "configured": True,
                        "provider": "twilio",
                        "twilio_sid": twilio_call_sid,
                    }
                else:
                    error_msg = res.text
                    try:
                        err_json = res.json()
                        error_msg = err_json.get("message", error_msg)
                    except Exception:
                        pass

                    logger.error(f"Twilio API Error ({res.status_code}): {error_msg}")
                    return {
                        **call_record,
                        "configured": True,
                        "status": "failed",
                        "error": error_msg,
                        "message": error_msg,
                        "status_code": res.status_code,
                    }
        except Exception as exc:
            logger.error(f"Failed to communicate with Twilio: {exc}")
            return {
                **call_record,
                "configured": True,
                "status": "error",
                "error": str(exc),
                "message": str(exc),
            }

    def generate_initial_twiml(
        self,
        call_id: str,
        patient_name: str,
        hospital_name: str,
        callback_base_url: Optional[str] = None,
        custom_greeting: Optional[str] = None,
        tenant_id: Optional[str] = None,
    ) -> str:
        """Returns TwiML for the initial greeting and speech gathering with real-time barge-in configured via .env."""
        greeting = custom_greeting or (
            f"Hello {patient_name}, this is the Voice AI receptionist calling from {hospital_name}. "
            f"How can I assist you with your healthcare consultation or doctor appointment today?"
        )
        base = (
            settings.TWILIO_WEBHOOK_URL
            or settings.PUBLIC_URL
            or self.webhook_url
            or callback_base_url
            or ""
        ).rstrip("/")
        if base.startswith("http://") and not any(h in base for h in ["localhost", "127.0.0.1", "0.0.0.0"]):
            base = "https://" + base[len("http://"):]

        turn_action_url = f"{base}/api/v1/telephony/twilio/turn?call_id={call_id}"
        if tenant_id:
            turn_action_url += f"&tenant_id={tenant_id}"

        safe_action_url = xml_escape(turn_action_url)
        safe_greeting = xml_escape(greeting)
        safe_hospital = xml_escape(hospital_name)

        voice = getattr(settings, "TWILIO_TTS_VOICE", self.voice)
        language = getattr(settings, "TWILIO_LANGUAGE", self.language)
        speech_timeout = getattr(settings, "TWILIO_SPEECH_TIMEOUT", self.speech_timeout)
        gather_timeout = getattr(settings, "TWILIO_GATHER_TIMEOUT", 8)
        speech_model = getattr(settings, "TWILIO_SPEECH_MODEL", "phone_call")
        hints = TWILIO_DEFAULT_HINTS

        return f"""<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Gather input="speech" action="{safe_action_url}" method="POST" speechTimeout="{speech_timeout}" timeout="{gather_timeout}" speechModel="{speech_model}" hints="{hints}" actionOnEmptyResult="true" language="{language}" bargeIn="true">
        <Say voice="{voice}" language="{language}">{safe_greeting}</Say>
    </Gather>
    <Gather input="speech" action="{safe_action_url}" method="POST" speechTimeout="3" timeout="{gather_timeout}" speechModel="{speech_model}" hints="{hints}" actionOnEmptyResult="true" language="{language}" bargeIn="true">
        <Say voice="{voice}" language="{language}">Are you still there? Please let me know how I can help you with your doctor appointment.</Say>
    </Gather>
    <Say voice="{voice}" language="{language}">Thank you for calling {safe_hospital}. Have a healthy day. Goodbye.</Say>
    <Hangup/>
</Response>"""

    def generate_turn_twiml(
        self,
        call_id: str,
        bot_reply: str,
        callback_base_url: Optional[str] = None,
        is_closing: bool = False,
        tenant_id: Optional[str] = None,
    ) -> str:
        """Returns TwiML with the Voice AI's spoken reply and next speech gather with barge-in configured via .env."""
        base = (
            settings.TWILIO_WEBHOOK_URL
            or settings.PUBLIC_URL
            or self.webhook_url
            or callback_base_url
            or ""
        ).rstrip("/")
        if base.startswith("http://") and not any(h in base for h in ["localhost", "127.0.0.1", "0.0.0.0"]):
            base = "https://" + base[len("http://"):]

        turn_action_url = f"{base}/api/v1/telephony/twilio/turn?call_id={call_id}"
        if tenant_id:
            turn_action_url += f"&tenant_id={tenant_id}"

        safe_action_url = xml_escape(turn_action_url)
        safe_reply = xml_escape(bot_reply)

        voice = getattr(settings, "TWILIO_TTS_VOICE", self.voice)
        language = getattr(settings, "TWILIO_LANGUAGE", self.language)
        speech_timeout = getattr(settings, "TWILIO_SPEECH_TIMEOUT", self.speech_timeout)
        gather_timeout = getattr(settings, "TWILIO_GATHER_TIMEOUT", 8)
        speech_model = getattr(settings, "TWILIO_SPEECH_MODEL", "phone_call")
        hints = TWILIO_DEFAULT_HINTS

        if is_closing:
            return f"""<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Say voice="{voice}" language="{language}">{safe_reply}</Say>
    <Hangup/>
</Response>"""

        return f"""<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Gather input="speech" action="{safe_action_url}" method="POST" speechTimeout="{speech_timeout}" timeout="{gather_timeout}" speechModel="{speech_model}" hints="{hints}" actionOnEmptyResult="true" language="{language}" bargeIn="true">
        <Say voice="{voice}" language="{language}">{safe_reply}</Say>
    </Gather>
    <Gather input="speech" action="{safe_action_url}" method="POST" speechTimeout="3" timeout="{gather_timeout}" speechModel="{speech_model}" hints="{hints}" actionOnEmptyResult="true" language="{language}" bargeIn="true">
        <Say voice="{voice}" language="{language}">Are you still with me? Please say yes to book an appointment, or let me know what you need.</Say>
    </Gather>
    <Say voice="{voice}" language="{language}">Thank you for contacting our hospital. Have a wonderful day.</Say>
    <Hangup/>
</Response>"""

    def update_call_status(self, call_id: str, new_status: str) -> None:
        """Updates status of active call."""
        if call_id in self._active_calls:
            self._active_calls[call_id]["status"] = new_status


twilio_service = TwilioTelephonyService()
