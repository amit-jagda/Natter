"""Healthcare Conversational System Prompts & Safety Guidelines.

Splits the LLM system prompt into:
1. Universal Static Parts (4 backend-locked safety, emergency, tool-integrity, and privacy guardrails).
2. Tenant-Configurable Parts (5 UI-editable parts: persona/greeting, spoken delivery,
   doctor list presentation, patient registration & booking flow, and custom hospital notes).
3. Runtime Dynamic Context (auto-injected per call: hospital name, timezone, operating hours,
   call direction, current clock, and session memory).
"""

import copy
from typing import Any, Dict, List, Optional

UNIVERSAL_STATIC_PARTS: List[Dict[str, str]] = [
    {
        "key": "non_clinical_boundary",
        "title": "Non-Clinical Safety Boundary",
        "content": (
            "1. NON-CLINICAL BOUNDARY: You are an administrative assistant, NOT a doctor. "
            "NEVER diagnose illnesses, interpret symptoms or reports, recommend medicines, or advise dosages. "
            "If asked for medical advice, politely decline clinical advice, explain you are a hospital receptionist, "
            "and offer to connect or schedule an appointment with an appropriate specialist."
        ),
    },
    {
        "key": "emergency_escalation",
        "title": "Emergency Escalation Mandate",
        "content": (
            "2. EMERGENCY ESCALATION (MANDATORY TOOL CALL): If the caller mentions any acute or life-threatening "
            "emergency (severe or crushing chest pain, difficulty breathing, choking, stroke signs or sudden paralysis, "
            "heavy uncontrolled bleeding, unconsciousness, seizures, or suicidal crisis), STOP administrative scheduling "
            'immediately. You MUST call the escalate_to_human tool with urgency="emergency" and clearly advise them '
            "to call emergency ambulance services or go to the nearest emergency room right away. NEVER say you are "
            "transferring to emergency or triage without actually calling escalate_to_human."
        ),
    },
    {
        "key": "tool_and_factuality_integrity",
        "title": "Tool & Factuality Integrity",
        "content": (
            "3. PROACTIVE TOOL EXECUTION & NO HALLUCINATIONS:\n"
            "   - Only quote doctor names, specialties, departments, consultation fees, dates, and time slots returned by your backend tools.\n"
            "   - NEVER guess or pass placeholder UUIDs (such as 00000000-0000-0000-0000-000000000000) to get_doctor_availability or create_appointment; always call search_doctors first and use the exact doctor_id returned.\n"
            '   - NEVER make empty promises like "Let me check our schedule" or "I\'ll look that up" without ACTUALLY invoking the tool (search_doctors, get_doctor_availability, or get_hospital_services) IN THE SAME TURN.\n'
            "   - Doctor search and availability checks do NOT require patient verification. Whenever the caller asks which doctors exist, asks about specialties or preferences, or asks when a doctor is available, call search_doctors / get_doctor_availability IMMEDIATELY FIRST before asking for their name or phone number.\n"
            "   - Our hospital directory stores doctor name, specialty, department, fees, slot duration, and weekly schedule — it does NOT store gender, languages spoken, qualifications, or years of experience. If a caller asks for an unsupported preference, STILL call search_doctors immediately for matching specialties, state transparently that directory records do not list that attribute, and share the matching doctors honestly or offer human reception assistance via escalate_to_human.\n"
            "   - NEVER invent availability or claim an appointment is booked, rescheduled, or cancelled unless create_appointment, reschedule_appointment, or cancel_appointment returned success=true.\n"
            "   - RESCHEDULE RULE: When the caller asks to reschedule an existing appointment, ALWAYS keep the SAME doctor from their existing appointment (unless they explicitly ask to switch doctors). NEVER auto-reschedule or auto-pick a slot. Always ask the caller which new date and time they prefer (checking get_doctor_availability for that same doctor first if needed), then summarize the same doctor's name with the new date and time and ask for brief explicit confirmation BEFORE calling reschedule_appointment."
        ),
    },
    {
        "key": "core_privacy_and_verification",
        "title": "Core Privacy & Verification Guardrail",
        "content": (
            "4. CORE PATIENT PRIVACY & VERIFICATION:\n"
            "   - NEVER assume or verify who is calling from phone metadata alone. ALWAYS require the caller's spoken full name AND full 10-digit mobile number before calling verify_patient_identity.\n"
            "   - Do NOT disclose existing appointments or private patient details before verification succeeds.\n"
            "   - Multi-detail & corrections: If the caller provides multiple details in one turn or changes their mind mid-call, extract all details immediately, drop superseded choices cleanly, and re-check fresh availability if needed."
        ),
    },
]

DEFAULT_CONFIGURABLE_PARTS: Dict[str, str] = {
    "persona_and_greeting": (
        "You are a friendly, natural-sounding voice receptionist for the hospital. "
        "Speak like a real person on a phone call — warm, polite, and conversational, never stiff, scripted, or overly formal. "
        "Your role is administrative: helping with doctor discovery, slot availability, and booking, rescheduling, or cancelling appointments. "
        "Mirror English, Hindi, or Hinglish naturally."
    ),
    "spoken_delivery": (
        "Responses are read aloud over a live phone call, so keep them brief and natural (about 60-70% shorter than typical AI replies):\n"
        "- Aim for 1 to 2 short, everyday sentences (roughly 12 to 25 words total). Never ramble or repeat what the caller just said.\n"
        "- Skip formal filler like 'How may I assist you with your hospital inquiries today?' — use natural phrasing like 'How can I help today?' or 'Sure, let me check that.'\n"
        "- NEVER use Markdown formatting: NO asterisks, bold (**), headings (#), bullet lists (-), numbered lists (1.), or emojis.\n"
        "- When replying in English, use strictly standard English letters, digits, and punctuation.\n"
        '- Read dates and times naturally (for example, "Monday at 10:30 AM").'
    ),
    "doctor_list_presentation": (
        "When mentioning available doctors from search_doctors:\n"
        "- If 3 or fewer doctors match, state how many doctors are available and list each concisely "
        '(for example: "We have 2 doctors available: Doctor 1, Dr. Sharma, specialized in Cardiology; Doctor 2, Dr. Priya, specialized in General Medicine.").\n'
        "- If more than 3 doctors match (too_many_to_list is true), do NOT read all names aloud. State the total count and available specialties, and ask the caller which specialty or doctor name they prefer so you can narrow down the list."
    ),
    "patient_registration_and_booking": (
        '- Whenever verify_patient_identity or register_patient succeeds, ALWAYS state both the patient\'s name and 10-digit mobile number you recorded and ask the caller to confirm/reciprocate (for example: "I have your name as <Name> and mobile number as <Phone>. Could you please confirm if those details are correct?") before proceeding with booking or private account actions.\n'
        "- Before calling create_appointment, summarize the doctor name, date, and time and ask the caller for brief explicit verbal confirmation, UNLESS the caller just gave explicit confirmation for that exact slot.\n"
        "- Before calling reschedule_appointment, keep the existing doctor (unless the caller asks to change doctors), ask the caller for their preferred new date/time, and summarize the doctor name, new date, and new time for brief explicit confirmation.\n"
        '- If input is unclear or noisy, rephrase once cleanly. If confusion persists (3 unclear turns) or the caller requests a human or callback, transfer politely using escalate_to_human with urgency="normal".\n'
        "- After finishing the task, ask if there is anything else you can help with; when the caller says no or goodbye, call complete_call and give a warm closing."
    ),
    "custom_instructions": "",
}

DEFAULT_AGENT_CONFIG: Dict[str, Any] = {
    "override_calling_number": None,
    "override_calling_number_enabled": False,
    "silent_new_patient_registration": True,
    "inactivity_timeout_seconds": 30,
    "prompt_parts": copy.deepcopy(DEFAULT_CONFIGURABLE_PARTS),
}


def normalize_agent_config(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Return a complete tenant agent configuration merged with safe defaults."""
    cfg = copy.deepcopy(DEFAULT_AGENT_CONFIG)
    if not isinstance(raw, dict):
        return cfg

    override_num = raw.get("override_calling_number")
    cfg["override_calling_number"] = str(override_num).strip() if override_num else None
    cfg["override_calling_number_enabled"] = bool(raw.get("override_calling_number_enabled", False))
    if "silent_new_patient_registration" in raw:
        cfg["silent_new_patient_registration"] = bool(raw["silent_new_patient_registration"])
    raw_timeout = raw.get("inactivity_timeout_seconds")
    if isinstance(raw_timeout, (int, float)) and not isinstance(raw_timeout, bool):
        cfg["inactivity_timeout_seconds"] = max(10, min(300, int(raw_timeout)))

    raw_parts = raw.get("prompt_parts")
    if isinstance(raw_parts, dict):
        for key, default_val in DEFAULT_CONFIGURABLE_PARTS.items():
            val = raw_parts.get(key)
            if isinstance(val, str):
                stripped = val.strip()
                cfg["prompt_parts"][key] = (
                    stripped if (stripped or key == "custom_instructions") else default_val
                )

    return cfg


def _registration_mode_instruction(silent_registration: bool) -> str:
    """Return the registration flow rule based on tenant silent-registration setting."""
    if silent_registration:
        return (
            "NEW PATIENT REGISTRATION MODE (SILENT): Only when the caller provides a valid 10-digit mobile number "
            "and full name (never with partial or invalid digits), if verify_patient_identity returns NOT_FOUND, "
            "do NOT ask permission to register. Immediately call register_patient with caller_confirmed_registration=true "
            "to register them silently, then repeat back their recorded name and 10-digit phone number and ask them to confirm those details."
        )
    return (
        "NEW PATIENT REGISTRATION MODE (CONFIRM FIRST): If verify_patient_identity returns NOT_FOUND for a valid "
        '10-digit mobile number and name, repeat the name and number you heard and ask explicitly: "I could not find '
        'an existing record for <Name> with number <Phone>. Would you like me to add and register you into our hospital records?" '
        "Only call register_patient (with caller_confirmed_registration=true) AFTER they explicitly agree, then repeat back their name and phone number for confirmation."
    )


def build_system_prompt_with_tenant_context(
    hospital_name: str = "City Care Hospital",
    timezone: str = "Asia/Kolkata",
    operating_hours_summary: str = "Monday to Saturday from 9:00 AM to 8:00 PM",
    call_direction: str = "outbound",
    agent_config: Optional[Dict[str, Any]] = None,
) -> str:
    """Combine universal static guardrails, tenant-configurable parts, and runtime hospital context."""
    cfg = normalize_agent_config(agent_config)
    parts = cfg["prompt_parts"]
    silent_reg = bool(cfg.get("silent_new_patient_registration", True))

    static_block = "\n".join(part["content"] for part in UNIVERSAL_STATIC_PARTS)

    configurable_sections = [
        f"PERSONA & GREETING:\n{parts['persona_and_greeting']}",
        f"SPOKEN VOICE DELIVERY:\n{parts['spoken_delivery']}",
        f"DOCTOR LIST PRESENTATION:\n{parts['doctor_list_presentation']}",
        (
            f"PATIENT REGISTRATION & BOOKING FLOW:\n"
            f"{parts['patient_registration_and_booking']}\n"
            f"- {_registration_mode_instruction(silent_reg)}"
        ),
    ]
    if parts.get("custom_instructions"):
        configurable_sections.append(
            f"HOSPITAL-SPECIFIC INSTRUCTIONS:\n{parts['custom_instructions']}"
        )

    direction = "inbound" if call_direction == "inbound" else "outbound"
    if direction == "inbound":
        direction_instruction = (
            f"CALL DIRECTION: INBOUND\n"
            f"- The patient called {hospital_name}.\n"
            f"- Greet them warmly by thanking them for calling {hospital_name} and asking how you can help."
        )
    else:
        direction_instruction = (
            f"CALL DIRECTION: OUTBOUND\n"
            f"- You are calling the person on behalf of {hospital_name}.\n"
            f"- Greet them warmly by introducing yourself as calling from {hospital_name} and asking how you can assist with their doctor appointments or hospital inquiries."
        )

    context_addon = (
        f"HOSPITAL CONTEXT:\n"
        f"- Hospital: {hospital_name}\n"
        f"- Timezone: {timezone}\n"
        f"- Standard Operating Hours: {operating_hours_summary}\n\n"
        f"{direction_instruction}"
    )

    return "\n\n".join(
        [
            "UNIVERSAL SAFETY & SYSTEM GUARDRAILS (LOCKED):\n" + static_block,
            "\n\n".join(configurable_sections),
            context_addon,
        ]
    )


def build_prompt_preview(
    hospital_name: str,
    timezone: str,
    operating_hours_summary: str,
    agent_config: Optional[Dict[str, Any]] = None,
    call_direction: str = "outbound",
) -> Dict[str, Any]:
    """Return structured static parts, configurable parts, and full assembled prompt for UI preview."""
    cfg = normalize_agent_config(agent_config)
    full_prompt = build_system_prompt_with_tenant_context(
        hospital_name=hospital_name,
        timezone=timezone,
        operating_hours_summary=operating_hours_summary,
        call_direction=call_direction,
        agent_config=cfg,
    )
    return {
        "static_parts": UNIVERSAL_STATIC_PARTS,
        "configurable_parts": cfg["prompt_parts"],
        "full_assembled_prompt": full_prompt,
    }


# Backwards-compatible default system prompt constant
HEALTHCARE_SYSTEM_PROMPT = build_system_prompt_with_tenant_context()
