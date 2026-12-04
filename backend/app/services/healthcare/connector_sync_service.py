"""External Connector Sync Service.

Handles multi-tenant synchronization of hospital appointments with:
- Google Calendar (Doctor schedule)
- Google Sheets (Receptionist booking records)
- Radicale CalDAV (Independent self-hosted calendar)
"""

import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Tuple

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.connector import HospitalConnector

logger = logging.getLogger(__name__)


class ConnectorSyncService:
    """Dispatches appointment events to hospital-configured external connectors."""

    @classmethod
    async def dispatch_appointment_created(
        cls,
        db: AsyncSession,
        tenant_id: uuid.UUID,
        appointment_data: Dict[str, Any],
    ) -> Dict[str, Any]:
        """Dispatches a newly confirmed appointment to all active connectors for this hospital."""
        try:
            result = await db.execute(
                select(HospitalConnector).where(
                    HospitalConnector.tenant_id == tenant_id,
                    HospitalConnector.is_active,
                )
            )
            connectors = result.scalars().all()
            if not connectors:
                logger.info("No active external connectors found for tenant %s", tenant_id)
                return {"synced": 0, "connectors": []}

            results = []
            now = datetime.now(timezone.utc)

            for conn in connectors:
                success = False
                err_msg = None
                try:
                    if conn.connector_type == "google_sheets":
                        success, err_msg = await cls._sync_google_sheets(conn, appointment_data)
                    elif conn.connector_type == "google_calendar":
                        success, err_msg = await cls._sync_google_calendar(conn, appointment_data)

                    if success:
                        conn.synced_count = (conn.synced_count or 0) + 1
                        conn.last_sync_at = now
                        conn.sync_status = "synced"
                        conn.sync_error = None
                    else:
                        conn.sync_status = "error"
                        conn.sync_error = err_msg

                    results.append({"type": conn.connector_type, "success": success, "error": err_msg})
                except Exception as ex:
                    logger.warning("Error syncing connector %s: %s", conn.connector_type, ex)
                    conn.sync_status = "error"
                    conn.sync_error = str(ex)
                    results.append({"type": conn.connector_type, "success": False, "error": str(ex)})

            await db.commit()
            return {"synced": sum(1 for r in results if r["success"]), "details": results}

        except Exception as exc:
            logger.error("Failed to dispatch appointment sync for tenant %s: %s", tenant_id, exc)
            return {"synced": 0, "error": str(exc)}

    @classmethod
    async def _get_google_access_token(
        cls, conn: HospitalConnector
    ) -> Tuple[Optional[str], Optional[str]]:
        """Retrieves or refreshes a valid Google OAuth access token."""
        creds = conn.credentials or {}
        access_token = creds.get("access_token")
        refresh_token = creds.get("refresh_token")

        # If we have a refresh_token and client credentials, attempt token refresh
        if refresh_token and not refresh_token.startswith("oauth_rt_") and settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET:
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.post(
                        "https://oauth2.googleapis.com/token",
                        data={
                            "client_id": settings.GOOGLE_CLIENT_ID,
                            "client_secret": settings.GOOGLE_CLIENT_SECRET,
                            "refresh_token": refresh_token,
                            "grant_type": "refresh_token",
                        },
                    )
                    if resp.status_code == 200:
                        token_info = resp.json()
                        new_access_token = token_info.get("access_token")
                        if new_access_token:
                            conn.credentials = {
                                **(conn.credentials or {}),
                                "access_token": new_access_token,
                            }
                            return new_access_token, None
                    elif resp.status_code == 400 and access_token:
                        return access_token, None
            except Exception as ex:
                logger.warning("Error refreshing Google OAuth token: %s", ex)
                if access_token:
                    return access_token, None

        if access_token:
            return access_token, None

        return None, "No valid Google OAuth access token or refresh token found"

    @staticmethod
    def _format_time_ampm(t_str: str) -> str:
        """Converts HH:MM string to 12-hour AM/PM format."""
        try:
            parts = t_str.split(":")
            h, m = int(parts[0]), int(parts[1])
            suffix = "PM" if h >= 12 else "AM"
            h12 = h % 12
            if h12 == 0:
                h12 = 12
            return f"{h12}:{m:02d} {suffix}"
        except Exception:
            return t_str

    @classmethod
    async def _sync_google_sheets(
        cls, conn: HospitalConnector, data: Dict[str, Any]
    ) -> Tuple[bool, Optional[str]]:
        webhook_url = (conn.config or {}).get("webhookUrl")
        if webhook_url:
            payload = {
                "appointment_id": data.get("appointment_id"),
                "patient_name": data.get("patient_name"),
                "phone": data.get("patient_phone", ""),
                "doctor_name": data.get("doctor_name"),
                "slot_time": f"{data.get('appointment_date')} {data.get('start_time')}",
                "status": data.get("status", "CONFIRMED"),
                "notes": data.get("notes", "Booked via Hospital Voice Agent"),
            }
            try:
                async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                    resp = await client.post(webhook_url, json=payload)
                    if resp.status_code in (200, 201):
                        return True, None
                    return False, f"Google Sheets webhook returned HTTP {resp.status_code}: {resp.text[:200]}"
            except Exception as err:
                logger.warning("Google Sheets sync request notice: %s", err)
                return False, str(err)

        raw_target = (
            (conn.config or {}).get("spreadsheetId")
            or (conn.config or {}).get("sheetUrl")
            or settings.GOOGLE_SHEETS_SPREADSHEET_ID
            or ""
        )
        if not raw_target:
            return True, None

        if "/d/" in raw_target:
            spreadsheet_id = raw_target.split("/d/")[1].split("/")[0]
        else:
            spreadsheet_id = raw_target.strip()

        access_token, err = await cls._get_google_access_token(conn)
        if not access_token:
            return False, err or "Missing Google OAuth token for Sheets"

        doctor_name = data.get("doctor_name", "Doctor")
        patient_name = data.get("patient_name", "Patient")
        patient_phone = data.get("patient_phone", "")
        appointment_date = str(data.get("appointment_date", ""))
        start_time = str(data.get("start_time", "09:00"))
        end_time = str(data.get("end_time", "09:15"))
        notes = data.get("notes", "Booked via Hospital Voice Agent")
        appointment_id = data.get("appointment_id", "")
        time_display = f"{cls._format_time_ampm(start_time)} - {cls._format_time_ampm(end_time)} ({start_time} - {end_time})"

        tab_name = (conn.config or {}).get("sheetTabName") or "Sheet1"

        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                headers = {
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json",
                }

                # 1. Fetch spreadsheet metadata to check/resolve actual sheet tab name
                meta_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}"
                meta_resp = await client.get(meta_url, headers=headers)
                if meta_resp.status_code == 401:
                    # Refresh token and retry
                    refresh_token = (conn.credentials or {}).get("refresh_token")
                    if refresh_token and settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET:
                        ref_res = await client.post(
                            "https://oauth2.googleapis.com/token",
                            data={
                                "client_id": settings.GOOGLE_CLIENT_ID,
                                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                                "refresh_token": refresh_token,
                                "grant_type": "refresh_token",
                            },
                        )
                        if ref_res.status_code == 200:
                            access_token = ref_res.json().get("access_token")
                            headers["Authorization"] = f"Bearer {access_token}"
                            conn.credentials = {**(conn.credentials or {}), "access_token": access_token}
                            meta_resp = await client.get(meta_url, headers=headers)

                sheet_id = 0
                if meta_resp.status_code == 200:
                    sheets_list = meta_resp.json().get("sheets", [])
                    if sheets_list:
                        all_tabs = [
                            s.get("properties", {}).get("title")
                            for s in sheets_list
                            if s.get("properties", {}).get("title")
                        ]
                        target_sheet = next(
                            (s for s in sheets_list if s.get("properties", {}).get("title") == tab_name),
                            sheets_list[0],
                        )
                        sheet_id = target_sheet.get("properties", {}).get("sheetId", 0)
                        if tab_name not in all_tabs and all_tabs:
                            tab_name = all_tabs[0]

                # 2. Check if Header row exists
                chk_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!A1:H1"
                chk_resp = await client.get(chk_url, headers=headers)
                has_headers = False
                if chk_resp.status_code == 200:
                    vals = chk_resp.json().get("values", [])
                    if vals and len(vals[0]) > 0:
                        has_headers = True

                # 3. If headers don't exist, create columns & apply executive styling automatically
                if not has_headers:
                    header_columns = [
                        "Appointment ID",
                        "Patient Name",
                        "Contact Number",
                        "Doctor Name to Meet",
                        "Date",
                        "Time",
                        "Status",
                        "Reason / Notes",
                    ]
                    put_hdr_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!A1:H1?valueInputOption=USER_ENTERED"
                    await client.put(
                        put_hdr_url,
                        json={"range": f"{tab_name}!A1:H1", "majorDimension": "ROWS", "values": [header_columns]},
                        headers=headers,
                    )
                    # Apply professional formatting: colors, freeze header, and column widths
                    await cls._style_google_sheet(client, spreadsheet_id, sheet_id, headers)
                    logger.info("Auto-created and styled Google Sheet %s (%s)", spreadsheet_id, tab_name)

                # 4. Sync appointment row(s) based on action:
                #    - cancelled: mark latest active row for appointment_id as CANCELLED
                #    - rescheduled: mark previous active row as CANCELLED, then append new CONFIRMED row
                #    - created/default: update existing active row if present, else append
                action = str(data.get("action") or "created").lower()
                row_values = [
                    appointment_id,
                    patient_name,
                    patient_phone or "Not provided",
                    f"Dr. {doctor_name}",
                    appointment_date,
                    time_display,
                    "CANCELLED" if action == "cancelled" else str(data.get("status", "CONFIRMED")).upper(),
                    notes,
                ]

                existing_row_num = None
                if appointment_id:
                    col_ag_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!A:G"
                    col_ag_resp = await client.get(col_ag_url, headers=headers)
                    if col_ag_resp.status_code == 200:
                        col_vals = col_ag_resp.json().get("values", [])
                        for idx, row in enumerate(col_vals):
                            if idx == 0:
                                continue
                            if row and str(row[0]).strip() == str(appointment_id).strip():
                                row_status = str(row[6]).strip().upper() if len(row) > 6 else ""
                                if row_status != "CANCELLED":
                                    existing_row_num = idx + 1

                if action == "rescheduled":
                    if existing_row_num is not None:
                        cancel_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!G{existing_row_num}?valueInputOption=USER_ENTERED"
                        await client.put(
                            cancel_url,
                            json={
                                "range": f"{tab_name}!G{existing_row_num}",
                                "majorDimension": "ROWS",
                                "values": [["CANCELLED"]],
                            },
                            headers=headers,
                        )
                    append_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!A:H:append?valueInputOption=USER_ENTERED"
                    sync_resp = await client.post(
                        append_url,
                        json={
                            "range": f"{tab_name}!A:H",
                            "majorDimension": "ROWS",
                            "values": [row_values],
                        },
                        headers=headers,
                    )
                elif action == "cancelled":
                    if existing_row_num is not None:
                        cancel_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!G{existing_row_num}?valueInputOption=USER_ENTERED"
                        sync_resp = await client.put(
                            cancel_url,
                            json={
                                "range": f"{tab_name}!G{existing_row_num}",
                                "majorDimension": "ROWS",
                                "values": [["CANCELLED"]],
                            },
                            headers=headers,
                        )
                    else:
                        append_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!A:H:append?valueInputOption=USER_ENTERED"
                        sync_resp = await client.post(
                            append_url,
                            json={
                                "range": f"{tab_name}!A:H",
                                "majorDimension": "ROWS",
                                "values": [row_values],
                            },
                            headers=headers,
                        )
                elif existing_row_num is not None:
                    update_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!A{existing_row_num}:H{existing_row_num}?valueInputOption=USER_ENTERED"
                    sync_resp = await client.put(
                        update_url,
                        json={
                            "range": f"{tab_name}!A{existing_row_num}:H{existing_row_num}",
                            "majorDimension": "ROWS",
                            "values": [row_values],
                        },
                        headers=headers,
                    )
                else:
                    append_url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{tab_name}!A:H:append?valueInputOption=USER_ENTERED"
                    sync_resp = await client.post(
                        append_url,
                        json={
                            "range": f"{tab_name}!A:H",
                            "majorDimension": "ROWS",
                            "values": [row_values],
                        },
                        headers=headers,
                    )

                if sync_resp.status_code in (200, 201):
                    logger.info("Google Sheets synced (%s) successfully for appointment %s", action, appointment_id)
                    return True, None
                else:
                    return False, f"Google Sheets API HTTP {sync_resp.status_code}: {sync_resp.text[:200]}"
        except Exception as exc:
            logger.error("Exception appending row to Google Sheets: %s", exc)
            return False, str(exc)

    @classmethod
    async def _style_google_sheet(
        cls, client: httpx.AsyncClient, spreadsheet_id: str, sheet_id: int, headers: Dict[str, str]
    ) -> None:
        """Applies executive design, frozen header row, column widths, and banding to Google Sheet."""
        try:
            batch_body = {
                "requests": [
                    {
                        "repeatCell": {
                            "range": {
                                "sheetId": sheet_id,
                                "startRowIndex": 0,
                                "endRowIndex": 1,
                                "startColumnIndex": 0,
                                "endColumnIndex": 8,
                            },
                            "cell": {
                                "userEnteredFormat": {
                                    "backgroundColor": {"red": 0.08, "green": 0.12, "blue": 0.22},
                                    "textFormat": {
                                        "foregroundColor": {"red": 1.0, "green": 1.0, "blue": 1.0},
                                        "bold": True,
                                        "fontSize": 11,
                                    },
                                    "horizontalAlignment": "CENTER",
                                    "verticalAlignment": "MIDDLE",
                                    "wrapStrategy": "WRAP",
                                },
                            },
                            "fields": "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)",
                        }
                    },
                    {
                        "updateSheetProperties": {
                            "properties": {"sheetId": sheet_id, "gridProperties": {"frozenRowCount": 1}},
                            "fields": "gridProperties.frozenRowCount",
                        }
                    },
                    {
                        "updateDimensionProperties": {
                            "range": {"sheetId": sheet_id, "dimension": "ROWS", "startIndex": 0, "endIndex": 1},
                            "properties": {"pixelSize": 42},
                            "fields": "pixelSize",
                        }
                    },
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 0, "endIndex": 1}, "properties": {"pixelSize": 180}, "fields": "pixelSize"}},
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 1, "endIndex": 2}, "properties": {"pixelSize": 180}, "fields": "pixelSize"}},
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 2, "endIndex": 3}, "properties": {"pixelSize": 150}, "fields": "pixelSize"}},
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 3, "endIndex": 4}, "properties": {"pixelSize": 190}, "fields": "pixelSize"}},
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 4, "endIndex": 5}, "properties": {"pixelSize": 120}, "fields": "pixelSize"}},
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 5, "endIndex": 6}, "properties": {"pixelSize": 180}, "fields": "pixelSize"}},
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 6, "endIndex": 7}, "properties": {"pixelSize": 130}, "fields": "pixelSize"}},
                    {"updateDimensionProperties": {"range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": 7, "endIndex": 8}, "properties": {"pixelSize": 280}, "fields": "pixelSize"}},
                ]
            }
            await client.post(
                f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}:batchUpdate",
                json=batch_body,
                headers=headers,
            )

            # Add alternating row zebra banding
            band_body = {
                "requests": [
                    {
                        "addBanding": {
                            "bandedRange": {
                                "range": {
                                    "sheetId": sheet_id,
                                    "startRowIndex": 0,
                                    "endRowIndex": 500,
                                    "startColumnIndex": 0,
                                    "endColumnIndex": 8,
                                },
                                "rowProperties": {
                                    "headerColor": {"red": 0.08, "green": 0.12, "blue": 0.22},
                                    "firstBandColor": {"red": 1.0, "green": 1.0, "blue": 1.0},
                                    "secondBandColor": {"red": 0.95, "green": 0.97, "blue": 1.0},
                                },
                            }
                        }
                    }
                ]
            }
            await client.post(
                f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}:batchUpdate",
                json=band_body,
                headers=headers,
            )
        except Exception as style_err:
            logger.debug("Google Sheet styling non-blocking notice: %s", style_err)

    @classmethod
    async def _sync_google_calendar(
        cls, conn: HospitalConnector, data: Dict[str, Any]
    ) -> Tuple[bool, Optional[str]]:
        calendar_id = (conn.config or {}).get("calendarId") or "primary"
        access_token, err = await cls._get_google_access_token(conn)
        if not access_token:
            logger.warning(
                "Cannot sync Google Calendar for tenant %s: %s",
                conn.tenant_id,
                err or "Missing OAuth token",
            )
            return False, err or "Missing Google OAuth token. Please reconnect Google Calendar."

        doctor_name = data.get("doctor_name", "Doctor")
        patient_name = data.get("patient_name", "Patient")
        patient_phone = data.get("patient_phone", "")
        appointment_date = str(data.get("appointment_date", ""))
        start_time = str(data.get("start_time", "09:00"))
        end_time = str(data.get("end_time", "09:15"))
        notes = data.get("notes", "Booked via Hospital Voice Agent")
        appointment_id = data.get("appointment_id", "")

        time_display = f"{cls._format_time_ampm(start_time)} - {cls._format_time_ampm(end_time)} ({start_time} - {end_time})"

        # ISO-8601 with Asia/Kolkata (+05:30) offset
        start_dt = f"{appointment_date}T{start_time}:00+05:30"
        end_dt = f"{appointment_date}T{end_time}:00+05:30"

        event_body = {
            "summary": f"Appointment: {patient_name} with Dr. {doctor_name}",
            "description": (
                f"Patient Name : {patient_name}\n"
                f"Contact Number : {patient_phone or 'Not provided'}\n"
                f"Doctor Name to Meet : Dr. {doctor_name}\n"
                f"Time : {time_display}\n"
                f"Date : {appointment_date}\n"
                f"Status : Confirmed\n"
                f"Reason / Notes : {notes}\n"
                f"Appointment ID : {appointment_id}"
            ),
            "start": {
                "dateTime": start_dt,
                "timeZone": "Asia/Kolkata",
            },
            "end": {
                "dateTime": end_dt,
                "timeZone": "Asia/Kolkata",
            },
            "reminders": {
                "useDefault": True,
            },
            "extendedProperties": {
                "private": {
                    "appointment_id": str(appointment_id),
                }
            },
        }

        action = str(data.get("action") or "created").lower()

        async def _sync_calendar_event(
            client: httpx.AsyncClient, token: str
        ) -> httpx.Response:
            auth_headers = {
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            }
            existing_event_ids = []
            if appointment_id:
                search_url = f"https://www.googleapis.com/calendar/v3/calendars/{calendar_id}/events"
                search_resp = await client.get(
                    search_url,
                    params={"privateExtendedProperty": f"appointment_id={appointment_id}"},
                    headers=auth_headers,
                )
                if search_resp.status_code == 200:
                    items = search_resp.json().get("items", [])
                    existing_event_ids = [item.get("id") for item in items if item.get("id")]

            if action == "cancelled":
                last_resp = None
                for ev_id in existing_event_ids:
                    del_url = f"https://www.googleapis.com/calendar/v3/calendars/{calendar_id}/events/{ev_id}"
                    last_resp = await client.delete(del_url, headers=auth_headers)
                if last_resp is not None:
                    return last_resp
                # No existing event found; treat cancellation as already clean
                return httpx.Response(200, json={"status": "deleted"})

            if action == "rescheduled":
                # Remove old event(s) from Google Calendar, then create the new rescheduled event
                for ev_id in existing_event_ids:
                    del_url = f"https://www.googleapis.com/calendar/v3/calendars/{calendar_id}/events/{ev_id}"
                    await client.delete(del_url, headers=auth_headers)
                create_url = f"https://www.googleapis.com/calendar/v3/calendars/{calendar_id}/events"
                return await client.post(create_url, json=event_body, headers=auth_headers)

            if existing_event_ids:
                patch_url = f"https://www.googleapis.com/calendar/v3/calendars/{calendar_id}/events/{existing_event_ids[0]}"
                return await client.patch(patch_url, json=event_body, headers=auth_headers)

            create_url = f"https://www.googleapis.com/calendar/v3/calendars/{calendar_id}/events"
            return await client.post(create_url, json=event_body, headers=auth_headers)

        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await _sync_calendar_event(client, access_token)
                if resp.status_code in (200, 201, 204):
                    event_data = resp.json() if (resp.status_code != 204 and getattr(resp, "content", True)) else {}
                    logger.info(
                        "Google Calendar event synced (%s) successfully for appointment %s: %s",
                        action,
                        appointment_id,
                        event_data.get("htmlLink", "ok"),
                    )
                    return True, None
                elif resp.status_code == 401:
                    # Token might be expired, attempt refresh and retry once
                    refresh_token = (conn.credentials or {}).get("refresh_token")
                    if refresh_token and settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET:
                        refresh_resp = await client.post(
                            "https://oauth2.googleapis.com/token",
                            data={
                                "client_id": settings.GOOGLE_CLIENT_ID,
                                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                                "refresh_token": refresh_token,
                                "grant_type": "refresh_token",
                            },
                        )
                        if refresh_resp.status_code == 200:
                            new_token = refresh_resp.json().get("access_token")
                            if new_token:
                                conn.credentials = {
                                    **(conn.credentials or {}),
                                    "access_token": new_token,
                                }
                                retry_resp = await _sync_calendar_event(client, new_token)
                                if retry_resp.status_code in (200, 201, 204):
                                    return True, None

                    return False, f"Google Calendar API returned HTTP 401 Unauthorized: {resp.text[:200]}"
                else:
                    return False, f"Google Calendar API HTTP {resp.status_code}: {resp.text[:200]}"
        except Exception as exc:
            logger.error("Exception syncing with Google Calendar: %s", exc)
            return False, str(exc)
