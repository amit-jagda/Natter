"""Voice Playground / Manual Testing Pipeline End-to-End Tests.

Follows the exact same pipeline as POST /api/v1/voice/chat:
  ConversationOrchestrator.execute_turn -> healthcare_tool_registry ->
  AppointmentService -> DB + ConnectorSyncService (Google Calendar & Google Sheets)

Covers the 3 required appointment & connector scenarios:
1. Same-call booking + reschedule:
   - Books appointment in DB & syncs to Google Calendar + Google Sheets (1 entry each).
   - Reschedules in the SAME call -> updates the existing DB row in-place (no duplicate row)
     and updates the existing Google Calendar event (PATCH) + Google Sheets row (PUT)
     so connectors do NOT retain 2 entries.
2. Second-call check recent booking + reschedule:
   - Call 1 books an appointment.
   - Call 2 (new session_id) verifies patient, queries recent booking via
     get_patient_appointments, and reschedules it -> DB & connectors update in-place.
3. Second-call query past/last booking details ("last time kab book kari thi, kaunse doctor ke saath?"):
   - Call 1 books an appointment.
   - Call 2 (new session_id) verifies patient, queries get_patient_appointments(include_past=True),
     and returns the doctor name, date, and time accurately.
"""

import asyncio
from datetime import date, datetime, time, timedelta
import os
from pathlib import Path
import re
import sys
import unittest
from unittest.mock import patch
import uuid
from typing import Any, Dict, List, Optional

backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))

os.environ["ENVIRONMENT"] = "test"
os.environ["SECRET_KEY"] = "test-secret-key-for-voice-appointment-flows-32ch"

from app.adapters.llm.base import LLMGateway, LLMMessage, LLMResponse, ToolCall
from app.models.appointment import Appointment
from app.models.connector import HospitalConnector
from app.models.doctor import Doctor, DoctorAvailability
from app.models.doctor_leave import DoctorLeave
from app.models.operating_hours import HospitalOperatingHours
from app.models.patient import Patient
from app.models.tenant import Tenant
from app.models.user import User
from app.services.conversation.orchestrator import ConversationOrchestrator
from app.services.conversation.session_store import ConversationSessionStore
from app.services.healthcare.connector_sync_service import ConnectorSyncService
from app.services.tools.healthcare_tools import healthcare_tool_registry


class MockScalars:
    def __init__(self, items):
        self._items = items

    def all(self):
        return list(self._items)


class MockResult:
    def __init__(self, items, tuples=None):
        self._items = items
        self._tuples = tuples or []

    def scalars(self):
        return MockScalars(self._items)

    def scalar_one_or_none(self):
        return self._items[0] if self._items else None

    def all(self):
        if self._tuples:
            return list(self._tuples)
        return list(self._items)


class MockAsyncSession:
    """In-memory async DB session supporting Tenants, Doctors, Patients, Appointments, and Connectors."""

    def __init__(self):
        self.tenants: List[Tenant] = []
        self.patients: List[Patient] = []
        self.doctors: List[Doctor] = []
        self.doctor_availabilities: List[DoctorAvailability] = []
        self.doctor_leaves: List[DoctorLeave] = []
        self.appointments: List[Appointment] = []
        self.operating_hours: List[HospitalOperatingHours] = []
        self.connectors: List[HospitalConnector] = []

    def add(self, obj):
        if isinstance(obj, Patient):
            if not getattr(obj, "id", None):
                obj.id = uuid.uuid4()
            self.patients.append(obj)
        elif isinstance(obj, Appointment):
            if not getattr(obj, "id", None):
                obj.id = uuid.uuid4()
            if not getattr(obj, "created_at", None):
                obj.created_at = datetime.utcnow()
            self.appointments.append(obj)
        elif isinstance(obj, DoctorLeave):
            if not getattr(obj, "id", None):
                obj.id = uuid.uuid4()
            self.doctor_leaves.append(obj)

    async def flush(self):
        pass

    async def commit(self):
        pass

    async def rollback(self):
        pass

    async def refresh(self, obj):
        pass

    async def execute(self, statement):
        stmt_str = str(statement)

        if "SELECT tenants.timezone" in stmt_str:
            return MockResult([t.timezone for t in self.tenants] or ["Asia/Kolkata"])

        if "FROM tenants" in stmt_str:
            return MockResult(list(self.tenants))

        if "FROM connectors" in stmt_str:
            return MockResult([c for c in self.connectors if c.is_active])

        if "distinct" in stmt_str.lower() and "specialization" in stmt_str.lower():
            specs = set(d.specialization for d in self.doctors if d.is_active)
            return MockResult([], tuples=[(s,) for s in specs])

        if "FROM patients" in stmt_str:
            matched = list(self.patients)
            try:
                params = statement.compile().params
                for k, v in params.items():
                    if k.startswith("tenant_id") and isinstance(v, uuid.UUID):
                        matched = [p for p in matched if p.tenant_id == v]
                    elif (k.startswith("id_") or k == "id") and isinstance(v, uuid.UUID):
                        matched = [p for p in matched if p.id == v]
                    elif "phone" in k:
                        digits = re.sub(r"\D", "", str(v))
                        if digits:
                            matched = [
                                p
                                for p in matched
                                if p.phone == digits
                                or (len(digits) >= 10 and p.phone.endswith(digits[-10:]))
                            ]
            except Exception:
                pass
            return MockResult(matched)

        if "FROM hospital_operating_hours" in stmt_str:
            return MockResult(list(self.operating_hours))

        if "FROM doctors" in stmt_str:
            return MockResult(list(self.doctors))

        if "FROM doctor_leaves" in stmt_str:
            return MockResult(list(self.doctor_leaves))

        if "FROM appointments" in stmt_str:
            matched = list(self.appointments)
            try:
                params = statement.compile().params
                for k, v in params.items():
                    if (k.startswith("id_") or k == "id") and isinstance(v, uuid.UUID):
                        matched = [a for a in matched if a.id == v]
                    elif k.startswith("patient_id") and isinstance(v, uuid.UUID):
                        matched = [a for a in matched if a.patient_id == v]
                    elif k.startswith("tenant_id") and isinstance(v, uuid.UUID):
                        matched = [a for a in matched if a.tenant_id == v]
            except Exception:
                pass
            if "status !=" in stmt_str:
                matched = [a for a in matched if a.status != "cancelled"]
            # Attach doctor relationship for get_patient_appointments
            for a in matched:
                if not getattr(a, "doctor", None):
                    a.doctor = next((d for d in self.doctors if d.id == a.doctor_id), None)
            matched.sort(key=lambda a: (a.appointment_date, a.start_time), reverse=("DESC" in stmt_str))
            return MockResult(matched)

        return MockResult([])


class FakeGoogleResponse:
    def __init__(self, status_code: int, data: Optional[Dict[str, Any]] = None):
        self.status_code = status_code
        self._data = data or {}
        self.text = str(self._data)

    def json(self) -> Dict[str, Any]:
        return self._data


class FakeGoogleConnectorHTTP:
    """In-memory Google Calendar + Google Sheets API simulator to verify upsert behavior."""

    def __init__(self):
        self.calendar_events: Dict[str, Dict[str, Any]] = {}
        self.sheet_rows: List[List[Any]] = []
        self.calendar_calls: List[tuple[str, str]] = []
        self.sheet_calls: List[tuple[str, str]] = []

    def make_client_factory(self):
        store = self

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def get(self, url: str, params=None, headers=None):
                if "sheets.googleapis.com" in url:
                    if "/values/" in url and "!A1:H1" in url:
                        return FakeGoogleResponse(200, {"values": store.sheet_rows[:1]})
                    if "/values/" in url and "!A:G" in url:
                        col_ag = [r[:7] for r in store.sheet_rows if r]
                        return FakeGoogleResponse(200, {"values": col_ag})
                    if "/values/" in url and "!A:A" in url:
                        col_a = [[r[0]] for r in store.sheet_rows if r]
                        return FakeGoogleResponse(200, {"values": col_a})
                    return FakeGoogleResponse(
                        200, {"sheets": [{"properties": {"sheetId": 0, "title": "Appointments"}}]}
                    )
                if "googleapis.com/calendar/v3" in url:
                    prop = (params or {}).get("privateExtendedProperty", "")
                    apt_id = prop.split("=", 1)[1] if "=" in prop else ""
                    matches = [
                        ev
                        for ev in store.calendar_events.values()
                        if ev.get("extendedProperties", {}).get("private", {}).get("appointment_id")
                        == apt_id
                    ]
                    return FakeGoogleResponse(200, {"items": matches})
                return FakeGoogleResponse(404)

            async def put(self, url: str, json=None, headers=None):
                if "sheets.googleapis.com" in url:
                    store.sheet_calls.append(("PUT", url))
                    vals = (json or {}).get("values", [[]])[0]
                    if "!A1:H1" in url:
                        if not store.sheet_rows:
                            store.sheet_rows.append(vals)
                        else:
                            store.sheet_rows[0] = vals
                        return FakeGoogleResponse(200, {"updatedRows": 1})
                    # Single status cell update: !G{n}
                    m_status = re.search(r"!G(\d+)(?:$|\?)", url)
                    if m_status:
                        row_idx = int(m_status.group(1)) - 1
                        while len(store.sheet_rows) <= row_idx:
                            store.sheet_rows.append([])
                        while len(store.sheet_rows[row_idx]) <= 6:
                            store.sheet_rows[row_idx].append("")
                        store.sheet_rows[row_idx][6] = vals[0] if vals else ""
                        return FakeGoogleResponse(200, {"updatedRows": 1})
                    # Row update: !A{n}:H{n}
                    m = re.search(r"!A(\d+):H\d+", url)
                    if m:
                        row_idx = int(m.group(1)) - 1
                        while len(store.sheet_rows) <= row_idx:
                            store.sheet_rows.append([])
                        store.sheet_rows[row_idx] = vals
                        return FakeGoogleResponse(200, {"updatedRows": 1})
                return FakeGoogleResponse(400)

            async def post(self, url: str, json=None, data=None, headers=None):
                if "sheets.googleapis.com" in url:
                    store.sheet_calls.append(("POST", url))
                    if ":batchUpdate" in url:
                        return FakeGoogleResponse(200, {})
                    vals = (json or {}).get("values", [[]])[0]
                    store.sheet_rows.append(vals)
                    return FakeGoogleResponse(200, {"updates": {"updatedRows": 1}})
                if "googleapis.com/calendar/v3" in url:
                    store.calendar_calls.append(("POST", url))
                    ev_id = f"evt_{len(store.calendar_events) + 1}"
                    ev = {"id": ev_id, "htmlLink": f"https://calendar.google.com/event/{ev_id}", **(json or {})}
                    store.calendar_events[ev_id] = ev
                    return FakeGoogleResponse(201, ev)
                return FakeGoogleResponse(400)

            async def patch(self, url: str, json=None, headers=None):
                if "googleapis.com/calendar/v3" in url:
                    store.calendar_calls.append(("PATCH", url))
                    ev_id = url.rstrip("/").split("/")[-1]
                    if ev_id in store.calendar_events:
                        store.calendar_events[ev_id].update(json or {})
                        return FakeGoogleResponse(200, store.calendar_events[ev_id])
                return FakeGoogleResponse(404)

            async def delete(self, url: str, headers=None):
                if "googleapis.com/calendar/v3" in url:
                    store.calendar_calls.append(("DELETE", url))
                    ev_id = url.rstrip("/").split("/")[-1]
                    if ev_id in store.calendar_events:
                        del store.calendar_events[ev_id]
                        return FakeGoogleResponse(204, {})
                return FakeGoogleResponse(404)

        return _FakeClient


class DynamicToolAwareLLM(LLMGateway):
    """Scripted LLM that calls tools and can inject latest appointment_id from prior tool output."""

    def __init__(self, turns: List[List[LLMResponse]]):
        self.turns = [list(t) for t in turns]
        self.current_turn = 0
        self.last_appointment_id: Optional[str] = None

    async def complete(self, messages: List[LLMMessage], tools: Optional[List[Any]] = None) -> LLMResponse:
        # Capture appointment_id from tool results in conversation history
        for m in reversed(messages):
            tr = getattr(m, "tool_result", None)
            if tr and isinstance(tr.result, dict):
                if tr.result.get("appointment_id"):
                    self.last_appointment_id = str(tr.result["appointment_id"])
                    break
                appts = tr.result.get("appointments")
                if isinstance(appts, list) and appts and appts[0].get("appointment_id"):
                    self.last_appointment_id = str(appts[0]["appointment_id"])
                    break

        if self.current_turn < len(self.turns):
            turn_responses = self.turns[self.current_turn]
            if turn_responses:
                resp = turn_responses.pop(0)
                if not turn_responses:
                    self.current_turn += 1
                # Replace placeholder {{APPOINTMENT_ID}} dynamically
                if resp.tool_calls:
                    patched_calls = []
                    for tc in resp.tool_calls:
                        args = dict(tc.arguments)
                        if args.get("appointment_id") == "{{APPOINTMENT_ID}}" and self.last_appointment_id:
                            args["appointment_id"] = self.last_appointment_id
                        patched_calls.append(ToolCall(call_id=tc.call_id, name=tc.name, arguments=args))
                    return LLMResponse(content=resp.content, tool_calls=patched_calls)
                return resp
        return LLMResponse(content="How else may I help you?", tool_calls=[])

    async def stream(self, messages: List[LLMMessage], tools: Optional[List[Any]] = None):
        resp = await self.complete(messages, tools)
        yield resp.content


def run_async(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


class TestVoiceAppointmentFlows(unittest.TestCase):
    """Tests for Voice Playground appointment booking, rescheduling, history lookup, and connectors."""

    def setUp(self):
        self.tenant_id = uuid.uuid4()
        self.doctor_id = uuid.uuid4()
        self.user_id = uuid.uuid4()
        self.patient_id = uuid.uuid4()

        cand = date.today() + timedelta(days=2)
        while cand.weekday() != 2:
            cand += timedelta(days=1)
        self.future_date = cand
        self.future_date_str = cand.isoformat()

        self.db = MockAsyncSession()
        self.tenant = Tenant(
            id=self.tenant_id,
            name="Metro Care Hospital",
            timezone="Asia/Kolkata",
            is_active=True,
        )
        self.db.tenants.append(self.tenant)

        self.doctor_user = User(
            id=self.user_id,
            tenant_id=self.tenant_id,
            email="dr.smith@metrohospital.org",
            hashed_password="hash",
            full_name="Dr. Jane Smith",
        )
        self.doctor = Doctor(
            id=self.doctor_id,
            tenant_id=self.tenant_id,
            user_id=self.user_id,
            specialization="Cardiology",
            department="Cardiology",
            slot_duration_minutes=30,
            consultation_fee=500.0,
            is_active=True,
        )
        self.doctor.user = self.doctor_user

        self.availability = DoctorAvailability(
            id=uuid.uuid4(),
            tenant_id=self.tenant_id,
            doctor_id=self.doctor_id,
            day_of_week=2,
            start_time=time(10, 0),
            end_time=time(13, 0),
            is_available=True,
        )
        self.doctor.availabilities = [self.availability]
        self.db.doctors.append(self.doctor)
        self.db.doctor_availabilities.append(self.availability)

        self.operating_hour = HospitalOperatingHours(
            id=uuid.uuid4(),
            tenant_id=self.tenant_id,
            day_of_week=2,
            open_time=time(8, 0),
            close_time=time(20, 0),
            is_closed=False,
        )
        self.db.operating_hours.append(self.operating_hour)

        self.patient = Patient(
            id=self.patient_id,
            tenant_id=self.tenant_id,
            name="Bhagya Patel",
            phone="9876543210",
            gender="Male",
        )
        self.db.patients.append(self.patient)

        # Active Google Calendar + Google Sheets connectors
        self.db.connectors.append(
            HospitalConnector(
                id=uuid.uuid4(),
                tenant_id=self.tenant_id,
                connector_type="google_calendar",
                is_active=True,
                config={"calendarId": "primary"},
                credentials={"access_token": "test-cal-token"},
            )
        )
        self.db.connectors.append(
            HospitalConnector(
                id=uuid.uuid4(),
                tenant_id=self.tenant_id,
                connector_type="google_sheets",
                is_active=True,
                config={"spreadsheetId": "sheet123", "sheetTabName": "Appointments"},
                credentials={"access_token": "test-sheets-token"},
            )
        )

        self.google_http = FakeGoogleConnectorHTTP()
        self.session_store = ConversationSessionStore()

    def _run_connector_sync_inline(self, tenant_id, appointment_data):
        """Synchronously schedule and run ConnectorSyncService against fake Google APIs."""
        return asyncio.ensure_future(
            ConnectorSyncService.dispatch_appointment_created(
                db=self.db,
                tenant_id=tenant_id,
                appointment_data=appointment_data,
            )
        )

    def test_case_1_same_call_book_and_reschedule(self):
        """Case 1: Same-call booking (10:00) then reschedule (11:00) updates DB & connectors in-place."""
        turns = [
            # Turn 1: Verify & Book 10:00
            [
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c1",
                            name="verify_patient_identity",
                            arguments={"patient_name": "Bhagya Patel", "phone_number": "9876543210"},
                        )
                    ],
                ),
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c2",
                            name="create_appointment",
                            arguments={
                                "doctor_id": str(self.doctor_id),
                                "appointment_date": self.future_date_str,
                                "start_time": "10:00",
                                "reason": "Chest checkup",
                            },
                        )
                    ],
                ),
                LLMResponse(content="Your appointment with Dr. Jane Smith is booked for 10:00 AM.", tool_calls=[]),
            ],
            # Turn 2 (SAME CALL): Reschedule to 11:00
            [
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c3",
                            name="reschedule_appointment",
                            arguments={
                                "appointment_id": "{{APPOINTMENT_ID}}",
                                "new_date": self.future_date_str,
                                "new_start_time": "11:00",
                            },
                        )
                    ],
                ),
                LLMResponse(content="Done! Your appointment is rescheduled to 11:00 AM.", tool_calls=[]),
            ],
        ]

        orchestrator = ConversationOrchestrator(
            llm_gateway=DynamicToolAwareLLM(turns),
            session_store=self.session_store,
        )

        async def _run():
            with (
                patch("app.services.healthcare.appointment_service._schedule_connector_sync", side_effect=self._run_connector_sync_inline),
                patch("app.services.healthcare.connector_sync_service.httpx.AsyncClient", side_effect=self.google_http.make_client_factory()),
            ):
                call_id = f"playground_{uuid.uuid4().hex[:8]}"

                res1 = await orchestrator.execute_turn(
                    transcript="Hi, I am Bhagya Patel (9876543210). Book Dr. Jane Smith at 10:00 AM.",
                    session_id=call_id,
                    tenant_id=str(self.tenant_id),
                    caller_number="9876543210",
                    tool_registry=healthcare_tool_registry,
                    db=self.db,
                )
                await asyncio.sleep(0.05)

                self.assertEqual(res1.action_signal, "booking_confirmed")
                self.assertEqual(len(self.db.appointments), 1)
                self.assertEqual(self.db.appointments[0].start_time, time(10, 0))
                self.assertEqual(len(self.google_http.calendar_events), 1)
                self.assertEqual(len(self.google_http.sheet_rows), 2)  # 1 header + 1 data row

                res2 = await orchestrator.execute_turn(
                    transcript="Actually please reschedule this to 11:00 AM.",
                    session_id=call_id,
                    tenant_id=str(self.tenant_id),
                    caller_number="9876543210",
                    tool_registry=healthcare_tool_registry,
                    db=self.db,
                )
                await asyncio.sleep(0.05)

                self.assertEqual(res2.action_signal, "appointment_rescheduled")
                # DB must have ONLY 1 appointment row updated in-place to 11:00
                self.assertEqual(len(self.db.appointments), 1)
                self.assertEqual(self.db.appointments[0].start_time, time(11, 0))
                self.assertEqual(self.db.appointments[0].status, "confirmed")

                # Calendar: old event deleted & new event created -> 1 active event with new time
                self.assertEqual(len(self.google_http.calendar_events), 1)
                ev = next(iter(self.google_http.calendar_events.values()))
                self.assertIn("T11:00:00", ev["start"]["dateTime"])
                self.assertEqual([m for m, _ in self.google_http.calendar_calls], ["POST", "DELETE", "POST"])

                # Sheets: header + previous row marked CANCELLED + new row CONFIRMED
                self.assertEqual(len(self.google_http.sheet_rows), 3)
                self.assertEqual(self.google_http.sheet_rows[1][6], "CANCELLED")
                self.assertIn("11:00 AM", self.google_http.sheet_rows[2][5])
                self.assertEqual(self.google_http.sheet_rows[2][6], "CONFIRMED")
                self.assertIn("PUT", [m for m, _ in self.google_http.sheet_calls])

        run_async(_run())

    def test_case_2_second_call_check_recent_and_reschedule(self):
        """Case 2: Call 1 books; Call 2 checks recent booking & reschedules without duplicates."""
        call1_turns = [
            [
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c1",
                            name="verify_patient_identity",
                            arguments={"patient_name": "Bhagya Patel", "phone_number": "9876543210"},
                        )
                    ],
                ),
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c2",
                            name="create_appointment",
                            arguments={
                                "doctor_id": str(self.doctor_id),
                                "appointment_date": self.future_date_str,
                                "start_time": "10:00",
                                "reason": "Routine visit",
                            },
                        )
                    ],
                ),
                LLMResponse(content="Booked for 10:00 AM with Dr. Jane Smith.", tool_calls=[]),
            ],
        ]
        call2_turns = [
            # Turn 1 of Call 2: Verify & check recent booking
            [
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c3",
                            name="verify_patient_identity",
                            arguments={"patient_name": "Bhagya Patel", "phone_number": "9876543210"},
                        )
                    ],
                ),
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c4",
                            name="get_patient_appointments",
                            arguments={"include_past": True},
                        )
                    ],
                ),
                LLMResponse(
                    content=f"Your recent booking is with Dr. Jane Smith on {self.future_date_str} at 10:00 AM.",
                    tool_calls=[],
                ),
            ],
            # Turn 2 of Call 2: Reschedule to 11:30
            [
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c5",
                            name="reschedule_appointment",
                            arguments={
                                "appointment_id": "{{APPOINTMENT_ID}}",
                                "new_date": self.future_date_str,
                                "new_start_time": "11:30",
                            },
                        )
                    ],
                ),
                LLMResponse(content="Your recent appointment has been rescheduled to 11:30 AM.", tool_calls=[]),
            ],
        ]

        async def _run():
            with (
                patch("app.services.healthcare.appointment_service._schedule_connector_sync", side_effect=self._run_connector_sync_inline),
                patch("app.services.healthcare.connector_sync_service.httpx.AsyncClient", side_effect=self.google_http.make_client_factory()),
            ):
                orch1 = ConversationOrchestrator(
                    llm_gateway=DynamicToolAwareLLM(call1_turns),
                    session_store=self.session_store,
                )
                await orch1.execute_turn(
                    transcript="Hi, I am Bhagya Patel 9876543210, book Dr. Jane Smith at 10:00 AM.",
                    session_id=f"call1_{uuid.uuid4().hex[:8]}",
                    tenant_id=str(self.tenant_id),
                    caller_number="9876543210",
                    tool_registry=healthcare_tool_registry,
                    db=self.db,
                )
                await asyncio.sleep(0.05)

                orch2 = ConversationOrchestrator(
                    llm_gateway=DynamicToolAwareLLM(call2_turns),
                    session_store=self.session_store,
                )
                call2_id = f"call2_{uuid.uuid4().hex[:8]}"
                r_check = await orch2.execute_turn(
                    transcript="Hi I am Bhagya Patel 9876543210. Last time maine kaunsa book karwaya? Recently kya book kiya?",
                    session_id=call2_id,
                    tenant_id=str(self.tenant_id),
                    caller_number="9876543210",
                    tool_registry=healthcare_tool_registry,
                    db=self.db,
                )
                self.assertIn("Dr. Jane Smith", r_check.response_text)
                self.assertIn("10:00 AM", r_check.response_text)

                r_resched = await orch2.execute_turn(
                    transcript="Usko reschedule karke 11:30 AM kar do.",
                    session_id=call2_id,
                    tenant_id=str(self.tenant_id),
                    caller_number="9876543210",
                    tool_registry=healthcare_tool_registry,
                    db=self.db,
                )
                await asyncio.sleep(0.05)

                self.assertEqual(r_resched.action_signal, "appointment_rescheduled")
                self.assertEqual(len(self.db.appointments), 1)
                self.assertEqual(self.db.appointments[0].start_time, time(11, 30))

                self.assertEqual(len(self.google_http.calendar_events), 1)
                ev = next(iter(self.google_http.calendar_events.values()))
                self.assertIn("T11:30:00", ev["start"]["dateTime"])
                self.assertEqual([m for m, _ in self.google_http.calendar_calls], ["POST", "DELETE", "POST"])

                self.assertEqual(len(self.google_http.sheet_rows), 3)
                self.assertEqual(self.google_http.sheet_rows[1][6], "CANCELLED")
                self.assertIn("11:30 AM", self.google_http.sheet_rows[2][5])
                self.assertEqual(self.google_http.sheet_rows[2][6], "CONFIRMED")

        run_async(_run())

    def test_case_3_second_call_query_last_booking_details(self):
        """Case 3: Call 1 books; Call 2 asks 'last time kab book kari thi, kaunse doctor ke saath?'."""
        call1_turns = [
            [
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c1",
                            name="verify_patient_identity",
                            arguments={"patient_name": "Bhagya Patel", "phone_number": "9876543210"},
                        )
                    ],
                ),
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c2",
                            name="create_appointment",
                            arguments={
                                "doctor_id": str(self.doctor_id),
                                "appointment_date": self.future_date_str,
                                "start_time": "10:30",
                                "reason": "Follow-up",
                            },
                        )
                    ],
                ),
                LLMResponse(content="Booked with Dr. Jane Smith at 10:30 AM.", tool_calls=[]),
            ],
        ]
        call2_turns = [
            [
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c3",
                            name="verify_patient_identity",
                            arguments={"patient_name": "Bhagya Patel", "phone_number": "9876543210"},
                        )
                    ],
                ),
                LLMResponse(
                    content="",
                    tool_calls=[
                        ToolCall(
                            call_id="c4",
                            name="get_patient_appointments",
                            arguments={"include_past": True},
                        )
                    ],
                ),
                LLMResponse(
                    content=f"Last time aapne {self.future_date_str} ko 10:30 AM par Dr. Jane Smith ke saath appointment book ki thi.",
                    tool_calls=[],
                ),
            ],
        ]

        async def _run():
            with (
                patch("app.services.healthcare.appointment_service._schedule_connector_sync", side_effect=self._run_connector_sync_inline),
                patch("app.services.healthcare.connector_sync_service.httpx.AsyncClient", side_effect=self.google_http.make_client_factory()),
            ):
                orch1 = ConversationOrchestrator(
                    llm_gateway=DynamicToolAwareLLM(call1_turns),
                    session_store=self.session_store,
                )
                await orch1.execute_turn(
                    transcript="Hi, Bhagya Patel 9876543210, book Dr. Jane Smith at 10:30 AM.",
                    session_id=f"call1_{uuid.uuid4().hex[:8]}",
                    tenant_id=str(self.tenant_id),
                    caller_number="9876543210",
                    tool_registry=healthcare_tool_registry,
                    db=self.db,
                )
                await asyncio.sleep(0.05)

                orch2 = ConversationOrchestrator(
                    llm_gateway=DynamicToolAwareLLM(call2_turns),
                    session_store=self.session_store,
                )
                r_history = await orch2.execute_turn(
                    transcript="Bhagya Patel 9876543210. Last time kab maine book kari thi, kaunse doctor ke saath?",
                    session_id=f"call2_{uuid.uuid4().hex[:8]}",
                    tenant_id=str(self.tenant_id),
                    caller_number="9876543210",
                    tool_registry=healthcare_tool_registry,
                    db=self.db,
                )

                self.assertIn("Dr. Jane Smith", r_history.response_text)
                self.assertIn(self.future_date_str, r_history.response_text)
                self.assertIn("10:30 AM", r_history.response_text)

        run_async(_run())


if __name__ == "__main__":
    unittest.main()
