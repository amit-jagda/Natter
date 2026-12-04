"""Healthcare Tool Implementations for Conversational Agent.

Provides structured tool models and executable handlers for:
1. Patient demographic verification and phone candidate lookup.
2. Patient registration.
3. Doctor and medical specialty search.
4. Dynamic shift and slot availability checking.
5. Atomic appointment booking with PostgreSQL interval exclusion protection.
6. Appointment retrieval, cancellation, and atomic rescheduling.
7. Human escalation and emergency diversion signaling.
"""

import logging
import re
import uuid
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.appointment import Appointment
from app.models.doctor import Doctor, DoctorAvailability
from app.models.operating_hours import HospitalOperatingHours
from app.models.patient import Patient
from app.models.tenant import Tenant
from app.services.conversation.prompts import normalize_agent_config
from app.services.conversation.state import ConversationState
from app.services.healthcare.appointment_service import AppointmentService
from app.services.healthcare.availability_service import AvailabilityService, get_tenant_now
from app.services.healthcare.patient_service import PatientVerificationService
from app.services.tools.registry import ToolRegistry

logger = logging.getLogger(__name__)

# Registry instance for healthcare tools
healthcare_tool_registry = ToolRegistry()

_SPECIALTY_SYNONYMS: Dict[str, str] = {
    "heart": "Cardiology",
    "cardiac": "Cardiology",
    "cardiologist": "Cardiology",
    "chest": "Cardiology",
    "bp": "Cardiology",
    "hypertension": "Cardiology",
    "skin": "Dermatology",
    "rash": "Dermatology",
    "allergy": "Dermatology",
    "dermatologist": "Dermatology",
    "child": "Pediatrics",
    "children": "Pediatrics",
    "kid": "Pediatrics",
    "kids": "Pediatrics",
    "baby": "Pediatrics",
    "pediatric": "Pediatrics",
    "pediatrician": "Pediatrics",
    "bone": "Orthopedics",
    "bones": "Orthopedics",
    "joint": "Orthopedics",
    "knee": "Orthopedics",
    "fracture": "Orthopedics",
    "ortho": "Orthopedics",
    "orthopedic": "Orthopedics",
    "fever": "General Medicine",
    "cold": "General Medicine",
    "cough": "General Medicine",
    "physician": "General Medicine",
    "general": "General Medicine",
    "gp": "General Medicine",
}

_DAY_ABBREV = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
_DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _format_working_days(availabilities: Optional[List[DoctorAvailability]]) -> List[str]:
    """Summarize recurring shifts concisely for spoken explanations."""
    if not availabilities:
        return []
    grouped: Dict[int, List[str]] = {}
    for av in sorted(availabilities, key=lambda a: (a.day_of_week, a.start_time)):
        if not av.is_available:
            continue
        grouped.setdefault(av.day_of_week, []).append(
            f"{av.start_time.strftime('%H:%M')}-{av.end_time.strftime('%H:%M')}"
        )
    summary = []
    for dow, windows in grouped.items():
        day_lbl = _DAY_ABBREV[dow] if 0 <= dow < 7 else str(dow)
        summary.append(f"{day_lbl} ({', '.join(windows)})")
    return summary


# =============================================================================
# 1. Patient Verification & Registration Tools
# =============================================================================


class LookupPatientParams(BaseModel):
    phone_number: str = Field(
        ...,
        description="Patient contact mobile phone number (digits only or with standard format).",
    )


@healthcare_tool_registry.register(
    name="lookup_patient",
    description="Look up patient records matching a contact phone number. Useful for identifying returning patients.",
    parameter_model=LookupPatientParams,
    requires_verification=False,
)
async def handle_lookup_patient(
    params: LookupPatientParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    clean_phone = re.sub(r"\D", "", params.phone_number or "")
    if len(clean_phone) < 10 or len(clean_phone) > 15:
        return {
            "success": False,
            "error_code": "INVALID_PHONE_NUMBER",
            "message": (
                f"The provided phone number has {len(clean_phone)} digits, which is invalid. "
                "Ask the caller to clearly repeat their full 10-digit mobile number."
            ),
        }

    candidates = await PatientVerificationService.lookup_candidates_by_phone(
        db, tenant_id, params.phone_number
    )
    if not candidates:
        return {
            "success": True,
            "count": 0,
            "message": "No registered patient records found for this phone number.",
            "candidates": [],
        }

    return {
        "success": True,
        "count": len(candidates),
        "requires_name_verification": True,
        "message": (
            f"Found {len(candidates)} registered patient record(s) linked to this phone number. "
            "For privacy and security, do NOT guess their name. Ask the caller to state their full name, "
            "then call verify_patient_identity with both their spoken name and phone number."
        ),
    }


class VerifyPatientIdentityParams(BaseModel):
    patient_name: str = Field(
        ...,
        description="Patient full name as stated by caller.",
    )
    phone_number: str = Field(
        ...,
        description="Patient contact mobile number.",
    )


def _normalize_10_digit_phone(raw_phone: Optional[str]) -> tuple[Optional[str], int]:
    """Normalize a spoken phone number to 10 digits (stripping optional +91/0 prefix)."""
    digits = re.sub(r"\D", "", raw_phone or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) != 10:
        return None, len(digits)
    return digits, 10


async def _is_silent_registration_enabled(db: AsyncSession, tenant_id: uuid.UUID) -> bool:
    """Check whether the tenant enables silent registration for new patients."""
    try:
        res = await db.execute(select(Tenant).where(Tenant.id == tenant_id))
        tenant_obj = res.scalar_one_or_none()
        raw_cfg = (
            tenant_obj.settings.get("agent_config")
            if tenant_obj is not None and isinstance(getattr(tenant_obj, "settings", None), dict)
            else None
        )
        return bool(normalize_agent_config(raw_cfg).get("silent_new_patient_registration", True))
    except Exception:
        return True


@healthcare_tool_registry.register(
    name="verify_patient_identity",
    description="Verify patient identity using name and phone number before booking, cancelling, or viewing appointments.",
    parameter_model=VerifyPatientIdentityParams,
    requires_verification=False,
)
async def handle_verify_patient_identity(
    params: VerifyPatientIdentityParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    # 1. Enforce active lockout
    if session_state.is_verification_locked():
        return {
            "success": False,
            "verified": False,
            "error_code": "VERIFICATION_LOCKED",
            "message": "Verification attempts are temporarily locked. Transferring to human staff.",
            "action_signal": "transfer_to_human",
            "stage": "escalated",
        }

    # 1.5 Validate phone number length (strictly 10 digits after optional +91/0 prefix)
    clean_phone, digit_count = _normalize_10_digit_phone(params.phone_number)
    if clean_phone is None:
        return {
            "success": False,
            "verified": False,
            "error_code": "INVALID_PHONE_NUMBER",
            "message": (
                f"The phone number has {digit_count} digits instead of a valid 10-digit mobile number. "
                "Do NOT register or verify. Politely apologize that you may have missed or misheard some digits, "
                "and ask the caller to repeat their full 10-digit mobile number."
            ),
        }

    # 2. Look up candidate patients registered under this phone number
    candidates = await PatientVerificationService.lookup_candidates_by_phone(
        db, tenant_id, params.phone_number
    )

    if not candidates:
        session_state.verification_attempts += 1
        if session_state.verification_attempts >= 3:
            session_state.verification_locked_until = datetime.now().timestamp() + 900.0
            session_state.verification_status = "locked"
            return {
                "success": False,
                "verified": False,
                "error_code": "VERIFICATION_LOCKED",
                "message": "Maximum verification attempts exceeded. Verification locked for 15 minutes.",
                "action_signal": "transfer_to_human",
                "stage": "escalated",
            }
        remaining = 3 - session_state.verification_attempts
        silent_reg = await _is_silent_registration_enabled(db, tenant_id)
        not_found_msg = (
            f"No registered patient found for name '{params.patient_name}' with phone number {clean_phone}. "
            "Silent registration mode is enabled: immediately call register_patient with "
            "caller_confirmed_registration=true using this name and phone number, then confirm by repeating "
            "back their perceived name and phone number."
            if silent_reg
            else (
                f"No registered patient found for name '{params.patient_name}' with phone number {clean_phone}. "
                f"{remaining} attempt(s) remaining. Repeat the name and number you heard when asking if they want to register."
            )
        )
        return {
            "success": False,
            "verified": False,
            "error_code": "NOT_FOUND",
            "silent_registration": silent_reg,
            "patient_name": params.patient_name,
            "phone_number": clean_phone,
            "message": not_found_msg,
            "attempts_remaining": remaining,
        }

    # 3. Test demographic name matching against candidate records
    last_res = None
    for cand in candidates:
        cand_id = uuid.UUID(cand["patient_id"])
        last_res = await PatientVerificationService.verify_patient_demographics(
            db,
            tenant_id,
            cand_id,
            params.patient_name,
            session_state,
        )
        if last_res.success:
            session_state.verified_patient_name = last_res.patient_name
            return {
                "success": True,
                "verified": True,
                "patient_id": last_res.patient_id,
                "patient_name": last_res.patient_name,
                "phone_number": clean_phone,
                "message": (
                    f"Patient identity verified successfully for {last_res.patient_name} "
                    f"(phone: {clean_phone}). State both their recorded name and phone number back to the caller "
                    "and ask them to confirm/reciprocate that these details are correct."
                ),
            }

    # If none matched, return the failure
    return {
        "success": False,
        "verified": False,
        "error_code": "VERIFICATION_LOCKED"
        if (last_res and last_res.is_locked)
        else "VERIFICATION_FAILED",
        "message": (last_res.error if last_res else "Patient identity could not be verified."),
        "attempts_remaining": last_res.attempts_remaining if last_res else 0,
        "action_signal": "transfer_to_human" if (last_res and last_res.is_locked) else None,
        "stage": "escalated" if (last_res and last_res.is_locked) else None,
    }


class RegisterPatientParams(BaseModel):
    full_name: str = Field(
        ...,
        description="Patient's full legal name.",
    )
    phone_number: str = Field(
        ...,
        description="Patient's 10-digit mobile contact phone number.",
    )
    caller_confirmed_registration: bool = Field(
        ...,
        description="Must be true ONLY after you have explicitly told the caller they are not in hospital records and they confirmed they want to be registered.",
    )
    email: Optional[str] = Field(
        None,
        description="Patient's email address (optional).",
    )
    gender: Optional[str] = Field(
        None,
        description="Patient's gender (Male, Female, Other, optional).",
    )


@healthcare_tool_registry.register(
    name="register_patient",
    description="Register a new patient into the hospital records ONLY after explicitly informing the caller and receiving their confirmation.",
    parameter_model=RegisterPatientParams,
    requires_verification=False,
)
async def handle_register_patient(
    params: RegisterPatientParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    if not params.caller_confirmed_registration:
        silent_reg = await _is_silent_registration_enabled(db, tenant_id)
        if not silent_reg:
            return {
                "success": False,
                "error_code": "REGISTRATION_CONFIRMATION_REQUIRED",
                "message": (
                    "Do not register silently. Explicitly tell the caller that no existing record was found "
                    "and ask if they would like to be registered into the hospital records first."
                ),
            }

    clean_phone, digit_count = _normalize_10_digit_phone(params.phone_number)
    clean_name = params.full_name.strip()

    if clean_phone is None:
        return {
            "success": False,
            "error_code": "INVALID_PHONE_NUMBER",
            "message": (
                f"Cannot register patient: phone number has {digit_count} digits instead of a valid 10-digit mobile number. "
                "Politely apologize that you may have missed or misheard some digits, and ask the caller to repeat their full 10-digit mobile number."
            ),
        }
    if len(clean_name) < 2:
        return {
            "success": False,
            "error_code": "INVALID_NAME",
            "message": "Cannot register patient: please ask the caller for their full name.",
        }

    # Check if a record already exists with identical name and phone
    existing_query = select(Patient).where(
        Patient.tenant_id == tenant_id,
        Patient.phone == clean_phone,
    )
    result = await db.execute(existing_query)
    existing_patients = result.scalars().all()

    for p in existing_patients:
        if p.name.strip().lower() == clean_name.lower():
            session_state.set_verified(
                str(p.id),
                verification_method="registration_existing",
                patient_name=p.name,
            )
            return {
                "success": True,
                "patient_id": str(p.id),
                "patient_name": p.name,
                "phone_number": clean_phone,
                "message": (
                    f"Patient '{p.name}' (phone: {clean_phone}) was already registered and is now verified. "
                    "State both their recorded name and phone number back to the caller and ask them to confirm/reciprocate that these details are correct."
                ),
            }

    # Register new patient
    new_patient = Patient(
        tenant_id=tenant_id,
        name=clean_name,
        phone=clean_phone,
        email=params.email.strip() if params.email else None,
        gender=params.gender.strip() if params.gender else None,
        date=date.today().isoformat(),
    )
    db.add(new_patient)
    await db.commit()
    await db.refresh(new_patient)

    session_state.set_verified(
        str(new_patient.id),
        verification_method="registration_new",
        patient_name=new_patient.name,
    )

    return {
        "success": True,
        "patient_id": str(new_patient.id),
        "patient_name": new_patient.name,
        "phone_number": clean_phone,
        "message": (
            f"Patient '{new_patient.name}' (phone: {clean_phone}) successfully registered and verified. "
            "State both their recorded name and phone number back to the caller and ask them to confirm/reciprocate that these details are correct."
        ),
    }


# =============================================================================
# 2. Doctor & Hospital Service Discovery Tools
# =============================================================================


class SearchDoctorsParams(BaseModel):
    specialty: Optional[str] = Field(
        None,
        description="Medical specialty, symptom keyword, or department (e.g., Cardiology, heart, Pediatrics, skin, OPD Block A).",
    )
    doctor_name: Optional[str] = Field(
        None,
        description="Doctor's name or part of name to search for.",
    )
    preference_note: Optional[str] = Field(
        None,
        description="Optional caller preference (e.g., female doctor, Hindi speaking, experience, morning).",
    )


@healthcare_tool_registry.register(
    name="search_doctors",
    description="Search for active hospital doctors by medical specialty, symptom/department, or name.",
    parameter_model=SearchDoctorsParams,
    requires_verification=False,
)
async def handle_search_doctors(
    params: SearchDoctorsParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    query = (
        select(Doctor)
        .options(selectinload(Doctor.user), selectinload(Doctor.availabilities))
        .where(
            Doctor.tenant_id == tenant_id,
            Doctor.is_active.is_(True),
        )
    )

    raw_spec = params.specialty.strip() if params.specialty else None
    normalized_spec = raw_spec
    if raw_spec:
        for kw, canonical in _SPECIALTY_SYNONYMS.items():
            if kw in raw_spec.lower():
                normalized_spec = canonical
                break
        query = query.where(
            or_(
                Doctor.specialization.ilike(f"%{normalized_spec}%"),
                Doctor.specialization.ilike(f"%{raw_spec}%"),
                Doctor.department.ilike(f"%{raw_spec}%"),
            )
        )

    result = await db.execute(query)
    doctors = result.scalars().all()

    # Fallback: if synonym/keyword didn't match SQL filter (or in mocks without OR support), inspect active doctors
    if not doctors and raw_spec:
        all_res = await db.execute(
            select(Doctor)
            .options(selectinload(Doctor.user), selectinload(Doctor.availabilities))
            .where(Doctor.tenant_id == tenant_id, Doctor.is_active.is_(True))
        )
        all_docs = all_res.scalars().all()
        target_l = (normalized_spec or raw_spec).lower()
        raw_l = raw_spec.lower()
        doctors = [
            d
            for d in all_docs
            if target_l in (d.specialization or "").lower()
            or raw_l in (d.specialization or "").lower()
            or raw_l in (d.department or "").lower()
        ]

    doctor_list = []
    name_filter = params.doctor_name.strip().lower() if params.doctor_name else None

    for doc in doctors:
        doc_user_name = doc.user.full_name if doc.user else "Doctor"
        if name_filter:
            # Strip common honorifics (Dr., Doctor, etc.) to match both "Dr. Rohit" and "rohit"
            clean_search = re.sub(
                r"^(dr\.?|doctor|ડૉ\.?|ડોક્ટર|डॉ\.?|डॉक्टर)\s*", "", name_filter, flags=re.IGNORECASE
            ).strip()
            clean_doc = re.sub(
                r"^(dr\.?|doctor|ડૉ\.?|ડોક્ટર|डॉ\.?|डॉक्टर)\s*",
                "",
                doc_user_name.lower(),
                flags=re.IGNORECASE,
            ).strip()
            if clean_search:
                if clean_search not in clean_doc and clean_doc not in clean_search:
                    continue
            else:
                if name_filter not in doc_user_name.lower():
                    continue

        fee = float(doc.consultation_fee) if doc.consultation_fee is not None else None
        doctor_list.append(
            {
                "doctor_id": str(doc.id),
                "doctor_name": doc_user_name,
                "specialty": doc.specialization,
                "department": doc.department,
                "consultation_fee": fee,
                "slot_duration_minutes": doc.slot_duration_minutes,
                "working_days": _format_working_days(getattr(doc, "availabilities", None)),
            }
        )

    # Check if caller requested attributes absent from schema (gender, languages, qualifications, experience)
    unsupported_note = None
    pref_text = (params.preference_note or "").lower()
    if any(
        term in pref_text
        for term in (
            "female",
            "male",
            "lady",
            "woman",
            "man",
            "gender",
            "language",
            "hindi",
            "tamil",
            "marathi",
            "english",
            "experience",
            "senior",
            "degree",
            "qualification",
            "md",
            "mbbs",
        )
    ):
        unsupported_note = (
            "Hospital directory records do not track doctor gender, spoken languages, "
            "years of experience, or academic qualifications. Inform the caller honestly "
            "and share the matching available doctors above."
        )

    if len(doctor_list) == 1:
        session_state.selected_doctor_id = doctor_list[0]["doctor_id"]
        session_state.selected_doctor_name = doctor_list[0]["doctor_name"]

    too_many = len(doctor_list) > 3
    specialties = sorted({d["specialty"] for d in doctor_list if d.get("specialty")})
    summary_msg = (
        f"Found {len(doctor_list)} doctors, which is too many to list individually by name on a voice call. "
        f"Available specialties: {', '.join(specialties)}. "
        "Mention the total count and specialties, and ask the caller for a specific specialty or doctor name to narrow the list."
        if too_many
        else f"Found {len(doctor_list)} doctor(s) matching criteria. State how many are available and list each concisely with their specialty."
    )

    response_payload: Dict[str, Any] = {
        "success": True,
        "count": len(doctor_list),
        "too_many_to_list": too_many,
        "available_specialties": specialties,
        "doctors": doctor_list,
        "message": summary_msg,
    }
    if unsupported_note:
        response_payload["schema_limitations_note"] = unsupported_note
    return response_payload


class GetDoctorAvailabilityParams(BaseModel):
    doctor_id: str = Field(
        ...,
        description="Unique UUID string of the doctor.",
    )
    date: str = Field(
        ...,
        description="Target appointment date in YYYY-MM-DD format.",
    )
    time_preference: Optional[str] = Field(
        None,
        description="Optional time-of-day window: 'morning' (<12:00), 'afternoon' (12:00-16:59), or 'evening' (>=17:00).",
    )


@healthcare_tool_registry.register(
    name="get_doctor_availability",
    description="Check available appointment time slots for a doctor on a specific date, with optional morning/afternoon/evening filtering and next open dates fallback.",
    parameter_model=GetDoctorAvailabilityParams,
    requires_verification=False,
)
async def handle_get_doctor_availability(
    params: GetDoctorAvailabilityParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    try:
        doctor_uuid = uuid.UUID(params.doctor_id.strip())
    except (ValueError, AttributeError):
        return {
            "success": False,
            "error_code": "INVALID_DOCTOR_ID",
            "message": "Invalid doctor ID format. Must be a valid UUID.",
        }

    try:
        target_date = datetime.strptime(params.date.strip(), "%Y-%m-%d").date()
    except ValueError:
        return {
            "success": False,
            "error_code": "INVALID_DATE_FORMAT",
            "message": "Invalid date format. Please specify the date as YYYY-MM-DD.",
        }

    doc_res = await db.execute(
        select(Doctor)
        .options(selectinload(Doctor.user), selectinload(Doctor.availabilities))
        .where(Doctor.id == doctor_uuid, Doctor.tenant_id == tenant_id)
    )
    doctor_obj = doc_res.scalar_one_or_none()
    if doctor_obj:
        session_state.selected_doctor_id = str(doctor_uuid)
        session_state.selected_doctor_name = (
            doctor_obj.user.full_name if doctor_obj.user else session_state.selected_doctor_name
        )
    session_state.selected_date = target_date.isoformat()

    slots = await AvailabilityService.get_doctor_available_slots(
        db, tenant_id, doctor_uuid, target_date
    )

    all_times = [s.start_time for s in slots]
    morning_slots = [s.start_time for s in slots if int(s.start_time[:2]) < 12]
    afternoon_slots = [s.start_time for s in slots if 12 <= int(s.start_time[:2]) < 17]
    evening_slots = [s.start_time for s in slots if int(s.start_time[:2]) >= 17]

    pref = (params.time_preference or "").strip().lower()
    filtered_times = all_times
    if pref in ("morning", "am"):
        session_state.preferred_time_window = "morning"
        filtered_times = morning_slots
    elif pref == "afternoon":
        session_state.preferred_time_window = "afternoon"
        filtered_times = afternoon_slots
    elif pref in ("evening", "night", "pm"):
        session_state.preferred_time_window = "evening"
        filtered_times = evening_slots

    # Check next available dates (up to 7 days ahead) if no slots match on requested day/window
    next_available_dates: List[Dict[str, Any]] = []
    if not filtered_times:
        tz_res = await db.execute(select(Tenant.timezone).where(Tenant.id == tenant_id))
        tz_row = tz_res.scalar_one_or_none()
        today_local = get_tenant_now(tz_row if isinstance(tz_row, str) else "Asia/Kolkata").date()
        probe_start = max(target_date + timedelta(days=1), today_local)
        for offset in range(7):
            cand_date = probe_start + timedelta(days=offset)
            cand_slots = await AvailabilityService.get_doctor_available_slots(
                db, tenant_id, doctor_uuid, cand_date
            )
            if pref in ("morning", "am"):
                cand_matching = [s.start_time for s in cand_slots if int(s.start_time[:2]) < 12]
            elif pref == "afternoon":
                cand_matching = [
                    s.start_time for s in cand_slots if 12 <= int(s.start_time[:2]) < 17
                ]
            elif pref in ("evening", "night", "pm"):
                cand_matching = [s.start_time for s in cand_slots if int(s.start_time[:2]) >= 17]
            else:
                cand_matching = [s.start_time for s in cand_slots]

            if cand_matching:
                next_available_dates.append(
                    {
                        "date": cand_date.isoformat(),
                        "day": _DAY_FULL[cand_date.weekday()],
                        "sample_slots": cand_matching[:4],
                    }
                )
            if len(next_available_dates) >= 2:
                break

    logger.info(
        "[TOOL][get_doctor_availability] doctor=%s date=%s time_pref=%r total_open_slots=%d matching_slots=%d next_available=%s",
        session_state.selected_doctor_name or str(doctor_uuid),
        target_date.isoformat(),
        pref or None,
        len(all_times),
        len(filtered_times),
        [d["date"] for d in next_available_dates],
    )

    msg = (
        f"Found {len(filtered_times)} open slot(s) on {target_date.isoformat()}."
        if filtered_times
        else f"No matching slots open on {target_date.isoformat()}."
    )
    if not filtered_times and all_times:
        msg += f" However, there are {len(all_times)} slot(s) in other times of day that same day."

    return {
        "success": True,
        "doctor_id": str(doctor_uuid),
        "doctor_name": doctor_obj.user.full_name if (doctor_obj and doctor_obj.user) else None,
        "date": target_date.isoformat(),
        "total_available_slots": len(filtered_times),
        "available_slots": filtered_times,
        "all_day_available_slots": all_times,
        "morning_slots": morning_slots,
        "afternoon_slots": afternoon_slots,
        "evening_slots": evening_slots,
        "working_days": _format_working_days(getattr(doctor_obj, "availabilities", None))
        if doctor_obj
        else [],
        "next_available_dates": next_available_dates,
        "message": msg,
    }


class GetHospitalServicesParams(BaseModel):
    pass


@healthcare_tool_registry.register(
    name="get_hospital_services",
    description="Retrieve available medical specialties, departments, and general operating hours for the hospital.",
    parameter_model=GetHospitalServicesParams,
    requires_verification=False,
)
async def handle_get_hospital_services(
    params: GetHospitalServicesParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    # 1. Distinct specialties
    spec_query = (
        select(Doctor.specialization)
        .distinct()
        .where(
            Doctor.tenant_id == tenant_id,
            Doctor.is_active.is_(True),
        )
    )
    spec_result = await db.execute(spec_query)
    specialties = [s[0] for s in spec_result.all() if s[0]]

    # 2. Operating hours
    hours_query = (
        select(HospitalOperatingHours)
        .where(HospitalOperatingHours.tenant_id == tenant_id)
        .order_by(HospitalOperatingHours.day_of_week)
    )
    hours_result = await db.execute(hours_query)
    operating_hours = []
    day_names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

    for h in hours_result.scalars().all():
        operating_hours.append(
            {
                "day": day_names[h.day_of_week] if 0 <= h.day_of_week < 7 else str(h.day_of_week),
                "is_closed": h.is_closed,
                "open_time": h.open_time.strftime("%H:%M") if h.open_time else None,
                "close_time": h.close_time.strftime("%H:%M") if h.close_time else None,
            }
        )

    return {
        "success": True,
        "specialties": specialties,
        "operating_hours": operating_hours,
        "message": f"Hospital offers {len(specialties)} specialties.",
    }


# =============================================================================
# 3. Appointment Management Tools (Strictly Verification-Gated)
# =============================================================================


class CreateAppointmentParams(BaseModel):
    doctor_id: str = Field(
        ...,
        description="UUID string of the doctor.",
    )
    appointment_date: str = Field(
        ...,
        description="Appointment date in YYYY-MM-DD format.",
    )
    start_time: str = Field(
        ...,
        description="Appointment start time in HH:MM format (24-hour).",
    )
    reason: Optional[str] = Field(
        None,
        description="Optional reason for visit or clinical symptoms.",
    )
    idempotency_key: Optional[str] = Field(
        None,
        description="Optional client idempotency key to prevent accidental duplicate bookings.",
    )


@healthcare_tool_registry.register(
    name="create_appointment",
    description="Book a confirmed healthcare appointment for the verified patient. Patient must be verified first.",
    parameter_model=CreateAppointmentParams,
    requires_verification=True,
    is_idempotent=True,
)
async def handle_create_appointment(
    params: CreateAppointmentParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    patient_id = uuid.UUID(session_state.verified_patient_id)

    try:
        doctor_uuid = uuid.UUID(params.doctor_id.strip())
    except (ValueError, AttributeError):
        return {
            "success": False,
            "error_code": "INVALID_DOCTOR_ID",
            "message": "Invalid doctor ID. Please provide a valid UUID.",
        }

    try:
        appt_date = datetime.strptime(params.appointment_date.strip(), "%Y-%m-%d").date()
    except ValueError:
        return {
            "success": False,
            "error_code": "INVALID_DATE_FORMAT",
            "message": "Invalid date format. Use YYYY-MM-DD.",
        }

    # Execute booking via atomic service
    booking_result = await AppointmentService.book_appointment(
        db,
        tenant_id=tenant_id,
        patient_id=patient_id,
        doctor_id=doctor_uuid,
        appointment_date=appt_date,
        start_time_str=params.start_time.strip(),
        notes=params.reason,
        idempotency_key=params.idempotency_key,
        session_state=session_state,
    )

    if booking_result.success:
        session_state.selected_doctor_id = (
            str(booking_result.doctor_id) if booking_result.doctor_id else None
        )
        session_state.selected_doctor_name = booking_result.doctor_name
        session_state.selected_date = (
            str(booking_result.appointment_date) if booking_result.appointment_date else None
        )
        session_state.selected_slot = booking_result.start_time
        session_state.pending_appointment_id = booking_result.appointment_id
        return {
            "success": True,
            "appointment_id": booking_result.appointment_id,
            "doctor_name": booking_result.doctor_name,
            "appointment_date": str(booking_result.appointment_date)
            if booking_result.appointment_date
            else None,
            "start_time": booking_result.start_time,
            "end_time": booking_result.end_time,
            "message": booking_result.message,
            "action_signal": "booking_confirmed",
            "stage": "confirmed",
        }

    return {
        "success": False,
        "error_code": booking_result.error_code,
        "message": booking_result.message,
        "alternative_slots": booking_result.alternative_slots,
    }


class GetPatientAppointmentsParams(BaseModel):
    include_past: Optional[bool] = Field(
        False,
        description="Whether to include past or cancelled appointments.",
    )


@healthcare_tool_registry.register(
    name="get_patient_appointments",
    description="Retrieve upcoming and recent appointments for the verified patient.",
    parameter_model=GetPatientAppointmentsParams,
    requires_verification=True,
)
async def handle_get_patient_appointments(
    params: GetPatientAppointmentsParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    patient_id = uuid.UUID(session_state.verified_patient_id)

    query = (
        select(Appointment)
        .options(
            selectinload(Appointment.doctor).selectinload(Doctor.user),
        )
        .where(
            Appointment.tenant_id == tenant_id,
            Appointment.patient_id == patient_id,
        )
    )

    if not params.include_past:
        query = query.where(Appointment.status != "cancelled")

    query = query.order_by(Appointment.appointment_date.desc(), Appointment.start_time.desc())
    result = await db.execute(query)
    appointments = result.scalars().all()

    appt_list = []
    for apt in appointments:
        doc_name = apt.doctor.user.full_name if apt.doctor and apt.doctor.user else "Doctor"
        spec = apt.doctor.specialization if apt.doctor else "General"
        appt_list.append(
            {
                "appointment_id": str(apt.id),
                "doctor_id": str(apt.doctor_id),
                "doctor_name": doc_name,
                "specialization": spec,
                "appointment_date": apt.appointment_date.isoformat(),
                "start_time": apt.start_time.strftime("%H:%M"),
                "end_time": apt.end_time.strftime("%H:%M"),
                "formatted_time": apt.start_time.strftime("%I:%M %p").lstrip("0"),
                "status": apt.status,
                "notes": apt.notes,
                "booked_at": apt.created_at.isoformat() if getattr(apt, "created_at", None) else None,
            }
        )

    return {
        "success": True,
        "count": len(appt_list),
        "appointments": appt_list,
        "message": f"Found {len(appt_list)} appointment(s).",
    }


class CancelAppointmentParams(BaseModel):
    appointment_id: str = Field(
        ...,
        description="UUID string of the appointment to cancel.",
    )
    reason: Optional[str] = Field(
        None,
        description="Reason for cancellation.",
    )


@healthcare_tool_registry.register(
    name="cancel_appointment",
    description="Cancel an existing appointment for the verified patient.",
    parameter_model=CancelAppointmentParams,
    requires_verification=True,
    is_idempotent=True,
)
async def handle_cancel_appointment(
    params: CancelAppointmentParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    try:
        apt_uuid = uuid.UUID(params.appointment_id.strip())
    except (ValueError, AttributeError):
        return {
            "success": False,
            "error_code": "INVALID_APPOINTMENT_ID",
            "message": "Invalid appointment ID.",
        }

    cancel_result = await AppointmentService.cancel_appointment(
        db,
        tenant_id=tenant_id,
        appointment_id=apt_uuid,
        reason=params.reason,
        session_state=session_state,
    )

    if cancel_result.get("success"):
        if session_state.pending_appointment_id == str(apt_uuid):
            session_state.pending_appointment_id = None
        cancel_result["action_signal"] = "appointment_cancelled"
        cancel_result["stage"] = "cancelled"

    return cancel_result


class RescheduleAppointmentParams(BaseModel):
    appointment_id: str = Field(
        ...,
        description="UUID string of the existing appointment to reschedule.",
    )
    new_date: str = Field(
        ...,
        description="New appointment date in YYYY-MM-DD format.",
    )
    new_start_time: str = Field(
        ...,
        description="New appointment start time in HH:MM format.",
    )
    reason: Optional[str] = Field(
        None,
        description="Reason for rescheduling.",
    )


@healthcare_tool_registry.register(
    name="reschedule_appointment",
    description="Reschedule an existing appointment to a new date and time atomically.",
    parameter_model=RescheduleAppointmentParams,
    requires_verification=True,
    is_idempotent=True,
)
async def handle_reschedule_appointment(
    params: RescheduleAppointmentParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    try:
        apt_uuid = uuid.UUID(params.appointment_id.strip())
    except (ValueError, AttributeError):
        return {
            "success": False,
            "error_code": "INVALID_APPOINTMENT_ID",
            "message": "Invalid appointment ID.",
        }

    try:
        parsed_new_date = datetime.strptime(params.new_date.strip(), "%Y-%m-%d").date()
    except ValueError:
        return {
            "success": False,
            "error_code": "INVALID_DATE_FORMAT",
            "message": "Invalid date format. Use YYYY-MM-DD.",
        }

    reschedule_result = await AppointmentService.reschedule_appointment(
        db,
        tenant_id=tenant_id,
        appointment_id=apt_uuid,
        new_date=parsed_new_date,
        new_start_time_str=params.new_start_time.strip(),
        session_state=session_state,
    )

    if reschedule_result.success:
        session_state.selected_doctor_id = (
            str(reschedule_result.doctor_id)
            if reschedule_result.doctor_id
            else session_state.selected_doctor_id
        )
        session_state.selected_doctor_name = (
            reschedule_result.doctor_name or session_state.selected_doctor_name
        )
        session_state.selected_date = (
            str(reschedule_result.appointment_date) if reschedule_result.appointment_date else None
        )
        session_state.selected_slot = reschedule_result.start_time
        session_state.pending_appointment_id = reschedule_result.appointment_id
        return {
            "success": True,
            "appointment_id": reschedule_result.appointment_id,
            "doctor_name": reschedule_result.doctor_name,
            "appointment_date": str(reschedule_result.appointment_date)
            if reschedule_result.appointment_date
            else None,
            "start_time": reschedule_result.start_time,
            "end_time": reschedule_result.end_time,
            "message": reschedule_result.message or "Appointment successfully rescheduled.",
            "action_signal": "appointment_rescheduled",
            "stage": "rescheduled",
        }

    return {
        "success": False,
        "error_code": reschedule_result.error_code,
        "message": reschedule_result.message,
        "alternative_slots": reschedule_result.alternative_slots,
    }


# =============================================================================
# 4. Human Escalation & Emergency Divert Tool
# =============================================================================


class EscalateToHumanParams(BaseModel):
    reason: str = Field(
        ...,
        description="Reason for escalating caller to human hospital staff.",
    )
    urgency: Optional[str] = Field(
        "normal",
        description="Urgency level: 'normal', 'high', or 'emergency'.",
    )


@healthcare_tool_registry.register(
    name="escalate_to_human",
    description="Escalate the call to a human receptionist or medical emergency triage.",
    parameter_model=EscalateToHumanParams,
    requires_verification=False,
)
async def handle_escalate_to_human(
    params: EscalateToHumanParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    is_emergency = params.urgency.strip().lower() in ("emergency", "critical", "urgent")
    action_signal = "emergency_divert" if is_emergency else "transfer_to_human"

    session_state.action_signal = action_signal
    session_state.current_stage = "escalated"

    return {
        "success": True,
        "action_signal": action_signal,
        "stage": "escalated",
        "urgency": params.urgency,
        "message": (
            "Immediately connecting caller to emergency triage team."
            if is_emergency
            else "Connecting caller to hospital reception."
        ),
    }


class CompleteCallParams(BaseModel):
    summary: Optional[str] = Field(
        None,
        description="Brief summary of completed assistance before hanging up.",
    )


@healthcare_tool_registry.register(
    name="complete_call",
    description="Mark the conversation complete and emit call_completed when the caller has finished and said goodbye.",
    parameter_model=CompleteCallParams,
    requires_verification=False,
)
async def handle_complete_call(
    params: CompleteCallParams,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    session_state: ConversationState,
) -> Dict[str, Any]:
    session_state.action_signal = "call_completed"
    session_state.current_stage = "completed"
    return {
        "success": True,
        "action_signal": "call_completed",
        "stage": "completed",
        "message": params.summary or "Call concluded politely.",
    }
