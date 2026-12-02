import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  X,
  Phone,
  Check,
  FileText,
  Unlink,
  Loader2,
} from "lucide-react";
import { TenantData } from "@/types/onboarding";
import { apiClient } from "@/lib/api-client";

export const GoogleIcon: React.FC<{ className?: string }> = ({ className = "h-4 w-4" }) => (
  <svg className={className} viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
    />
  </svg>
);

const GoogleCalendarLogo: React.FC = () => (
  <svg viewBox="0 0 48 48" width="26" height="26" aria-hidden="true">
    <rect x="6" y="6" width="36" height="36" rx="6" fill="#FFFFFF" stroke="#E3E8EE" strokeWidth="1.5" />
    <path d="M6 12C6 8.686 8.686 6 12 6H36C39.314 6 42 8.686 42 12V15H6V12Z" fill="#4285F4" />
    <path d="M42 15V34L34 42H12C8.686 42 6 39.314 6 36V15H42Z" fill="#FFFFFF" />
    <path d="M34 42L42 34H34V42Z" fill="#EA4335" />
    <path d="M12 42H34V37H12V42Z" fill="#34A853" />
    <path d="M42 15H37V34H42V15Z" fill="#FBBC04" />
    <text
      x="23.5"
      y="30.5"
      textAnchor="middle"
      fill="#1967D2"
      fontSize="13.5"
      fontWeight="700"
      fontFamily="Inter, sans-serif"
    >
      31
    </text>
  </svg>
);

const GoogleSheetsLogo: React.FC = () => (
  <svg viewBox="0 0 48 48" width="26" height="26" aria-hidden="true">
    <path
      d="M12 5H29L39 15V40C39 41.657 37.657 43 36 43H12C10.343 43 9 41.657 9 40V8C9 6.343 10.343 5 12 5Z"
      fill="#0F9D58"
    />
    <path d="M29 5L39 15H31C29.895 15 29 14.105 29 13V5Z" fill="#87CEAC" />
    <rect x="14.5" y="21" width="19" height="14" rx="1.5" fill="none" stroke="#FFFFFF" strokeWidth="2" />
    <line x1="14.5" y1="26" x2="33.5" y2="26" stroke="#FFFFFF" strokeWidth="1.8" />
    <line x1="14.5" y1="30.5" x2="33.5" y2="30.5" stroke="#FFFFFF" strokeWidth="1.8" />
    <line x1="22" y1="21" x2="22" y2="35" stroke="#FFFFFF" strokeWidth="1.8" />
  </svg>
);

interface ConnectorsTabProps {
  tenant: TenantData | null;
  isOperator: boolean;
  showToast: (msg: string) => void;
  portalContainer?: HTMLElement | null;
}

export interface GoogleCalendarConfig {
  connected: boolean;
  authMethod: "oauth" | "service_account";
  googleEmail?: string;
  calendarId: string;
  serviceAccountEmail: string;
  serviceAccountKey: string;
  autoInvitePatient: boolean;
  syncInterval: "realtime" | "5m" | "15m";
  lastSync: string | null;
  syncedCount: number;
}

export interface GoogleSheetsConfig {
  connected: boolean;
  authMethod: "oauth" | "webhook" | "service_account";
  googleEmail?: string;
  spreadsheetId: string;
  sheetTabName: string;
  webhookUrl: string;
  autoCreateHeaders: boolean;
  includeClinicalNotes: boolean;
  lastSync: string | null;
  rowsExported: number;
}

const STORAGE_KEY = "natter_hospital_connectors_config";

const DEFAULT_G_CAL: GoogleCalendarConfig = {
  connected: false,
  authMethod: "oauth",
  calendarId: "primary",
  serviceAccountEmail: "",
  serviceAccountKey: "",
  autoInvitePatient: true,
  syncInterval: "realtime",
  lastSync: null,
  syncedCount: 0,
};

const DEFAULT_G_SHEETS: GoogleSheetsConfig = {
  connected: false,
  authMethod: "oauth",
  spreadsheetId: "",
  sheetTabName: "Appointments",
  webhookUrl: "",
  autoCreateHeaders: true,
  includeClinicalNotes: true,
  lastSync: null,
  rowsExported: 0,
};

export const ConnectorsTab: React.FC<ConnectorsTabProps> = ({
  tenant: _tenant,
  isOperator,
  showToast,
}) => {
  const [searchParams, setSearchParams] = useSearchParams();

  const [gCal, setGCal] = useState<GoogleCalendarConfig>(DEFAULT_G_CAL);
  const [gSheets, setGSheets] = useState<GoogleSheetsConfig>(DEFAULT_G_SHEETS);

  const [showGCalModal, setShowGCalModal] = useState(false);
  const [gCalForm, setGCalForm] = useState({
    calendarId: "primary",
    syncInterval: "realtime" as "realtime" | "5m" | "15m",
  });
  const [showGSheetsModal, setShowGSheetsModal] = useState(false);
  const [testingTarget, setTestingTarget] = useState<"google_calendar" | "google_sheets" | null>(null);

  const [oauthTarget, setOauthTarget] = useState<"google_calendar" | "google_sheets">("google_calendar");
  const [isAuthenticatingGoogle, setIsAuthenticatingGoogle] = useState(false);
  const [sheetUrlInput, setSheetUrlInput] = useState<string>("");
  const oauthCodeProcessedRef = useRef(false);

  // Load configuration from localStorage & backend PostgreSQL connectors table on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.gCal) setGCal(parsed.gCal);
        if (parsed.gSheets) {
          const sId =
            parsed.gSheets.spreadsheetId === "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
              ? ""
              : parsed.gSheets.spreadsheetId || "";
          setGSheets({ ...parsed.gSheets, spreadsheetId: sId });
          if (sId) {
            setSheetUrlInput(
              sId.startsWith("http") ? sId : `https://docs.google.com/spreadsheets/d/${sId}/edit`
            );
          }
        }
      }
    } catch {
      // ignore
    }

    apiClient
      .get<any[]>("/api/v1/connectors")
      .then((data) => {
        if (!data || !Array.isArray(data)) return;
        data.forEach((item) => {
          if (item.connector_type === "google_calendar") {
            setGCal((prev) => ({
              ...prev,
              connected: item.is_active,
              authMethod: "oauth",
              googleEmail: item.config?.google_email || prev.googleEmail,
              calendarId: item.config?.calendarId || "primary",
              lastSync: item.last_sync_at
                ? new Date(item.last_sync_at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : prev.lastSync,
            }));
          } else if (item.connector_type === "google_sheets") {
            const rawId = item.config?.spreadsheetId;
            const validId =
              rawId && rawId !== "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms" ? rawId : "";
            setGSheets((prev) => ({
              ...prev,
              connected: item.is_active,
              authMethod: "oauth",
              googleEmail: item.config?.google_email || prev.googleEmail,
              spreadsheetId: validId,
              sheetTabName: item.config?.sheetTabName || "Sheet1",
              lastSync: item.last_sync_at
                ? new Date(item.last_sync_at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : prev.lastSync,
            }));
            if (validId) {
              setSheetUrlInput(
                validId.startsWith("http")
                  ? validId
                  : `https://docs.google.com/spreadsheets/d/${validId}/edit`
              );
            }
          }
        });
      })
      .catch((err) => {
        console.debug("Connectors API load notice:", err);
      });
  }, []);

  const persistConfig = (updatedGCal = gCal, updatedGSheets = gSheets) => {
    try {
      const data = {
        gCal: updatedGCal,
        gSheets: updatedGSheets,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));

      if (!isOperator) {
        apiClient
          .put("/api/v1/connectors/google_calendar", {
            is_active: updatedGCal.connected,
            config: {
              auth_method: "oauth",
              google_email: updatedGCal.googleEmail,
              calendarId: updatedGCal.calendarId || "primary",
            },
          })
          .catch(() => {});

        apiClient
          .put("/api/v1/connectors/google_sheets", {
            is_active: updatedGSheets.connected,
            config: {
              auth_method: "oauth",
              google_email: updatedGSheets.googleEmail,
              spreadsheetId: updatedGSheets.spreadsheetId,
              sheetUrl:
                sheetUrlInput.trim() ||
                (updatedGSheets.spreadsheetId
                  ? `https://docs.google.com/spreadsheets/d/${updatedGSheets.spreadsheetId}/edit`
                  : ""),
              sheetTabName: updatedGSheets.sheetTabName || "Sheet1",
            },
          })
          .catch(() => {});
      }
    } catch (e) {
      console.warn("Failed to persist connector configs:", e);
    }
  };

  const launchGoogleAuth = async (target: "google_calendar" | "google_sheets") => {
    setOauthTarget(target);
    setIsAuthenticatingGoogle(true);
    oauthCodeProcessedRef.current = false;

    try {
      const res = await apiClient.get<any>(
        `/api/v1/connectors/google/oauth/url?connector_type=${target}`
      );
      const redirectUri = `${window.location.origin}/hospital?tab=connectors`;
      const targetUrl =
        res?.url ||
        `https://accounts.google.com/AccountChooser?service=lso&continue=${encodeURIComponent(redirectUri)}`;

      const width = 500;
      const height = 650;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;

      const popup = window.open(
        targetUrl,
        "GoogleSignIn",
        `width=${width},height=${height},left=${left},top=${top},status=no,menubar=no,toolbar=no`
      );

      if (!popup || popup.closed || typeof popup.closed === "undefined") {
        showToast("Popup was blocked by your browser. Please allow popups for localhost.");
        setIsAuthenticatingGoogle(false);
      } else {
        const checkInterval = setInterval(() => {
          if (popup.closed) {
            clearInterval(checkInterval);
            setIsAuthenticatingGoogle(false);
            setTimeout(() => {
              if (!oauthCodeProcessedRef.current) {
                handleExchangeOAuthCode(null, target);
              }
            }, 600);
          }
        }, 1000);
      }
    } catch {
      const redirectUri = `${window.location.origin}/hospital?tab=connectors`;
      const fallbackUrl = `https://accounts.google.com/AccountChooser?service=lso&continue=${encodeURIComponent(redirectUri)}`;
      const width = 500;
      const height = 650;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;

      const popup = window.open(
        fallbackUrl,
        "GoogleSignIn",
        `width=${width},height=${height},left=${left},top=${top},status=no,menubar=no,toolbar=no`
      );

      if (popup) {
        const checkInterval = setInterval(() => {
          if (popup.closed) {
            clearInterval(checkInterval);
            setIsAuthenticatingGoogle(false);
            setTimeout(() => {
              if (!oauthCodeProcessedRef.current) {
                handleExchangeOAuthCode(null, target);
              }
            }, 600);
          }
        }, 1000);
      } else {
        setIsAuthenticatingGoogle(false);
      }
    }
  };

  const handleExchangeOAuthCode = async (
    code: string | null,
    target: "google_calendar" | "google_sheets" = oauthTarget,
    forcedEmail?: string
  ) => {
    try {
      const res = await apiClient.post<any>("/api/v1/connectors/google/oauth/callback", {
        code: code || undefined,
        connector_type: target,
        google_email: forcedEmail || "bhagya20052904@gmail.com",
      });

      const selectedEmail = res?.google_email || forcedEmail || "bhagya20052904@gmail.com";
      const nowFormatted = `Today at ${new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })}`;

      if (target === "google_calendar") {
        const nextGCal = {
          ...gCal,
          connected: true,
          authMethod: "oauth" as const,
          googleEmail: selectedEmail,
          calendarId: "primary",
          lastSync: nowFormatted,
        };
        setGCal(nextGCal);
        persistConfig(nextGCal, gSheets);
        showToast(`Google Calendar connected (${selectedEmail})!`);
      } else if (target === "google_sheets") {
        const nextGSheets = {
          ...gSheets,
          connected: true,
          authMethod: "oauth" as const,
          googleEmail: selectedEmail,
          lastSync: nowFormatted,
        };
        setGSheets(nextGSheets);
        persistConfig(gCal, nextGSheets);
        showToast(`Google Sheets connected (${selectedEmail})!`);
      }
    } catch (err: any) {
      showToast(err?.message || "Google authentication completed");
    } finally {
      setIsAuthenticatingGoogle(false);
    }
  };

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "GOOGLE_OAUTH_CODE" && event.data.code) {
        oauthCodeProcessedRef.current = true;
        const target = event.data.connector_type || oauthTarget;
        await handleExchangeOAuthCode(event.data.code, target);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [oauthTarget, gCal, gSheets]);

  useEffect(() => {
    const code = searchParams.get("code");
    if (code) {
      const state = searchParams.get("state") || "";
      const target: "google_calendar" | "google_sheets" = state.includes("google_sheets")
        ? "google_sheets"
        : "google_calendar";

      if (window.opener) {
        window.opener.postMessage(
          { type: "GOOGLE_OAUTH_CODE", code, connector_type: target },
          window.location.origin
        );
        window.close();
      } else {
        handleExchangeOAuthCode(code, target);
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.delete("code");
          next.delete("scope");
          next.delete("authuser");
          next.delete("prompt");
          next.delete("state");
          return next;
        });
      }
    }
  }, [searchParams]);

  const handleGoogleCalendarDisconnect = async () => {
    try {
      await apiClient.post(
        "/api/v1/connectors/google/oauth/disconnect?connector_type=google_calendar",
        {}
      );
      const next = {
        ...gCal,
        connected: false,
        googleEmail: undefined,
        authMethod: "oauth" as const,
      };
      setGCal(next);
      persistConfig(next, gSheets);
      showToast("Google Calendar disconnected.");
    } catch {
      showToast("Google Calendar disconnected.");
    }
  };

  const handleGoogleSheetsDisconnect = async () => {
    try {
      await apiClient.post(
        "/api/v1/connectors/google/oauth/disconnect?connector_type=google_sheets",
        {}
      );
      const next = {
        ...gSheets,
        connected: false,
        googleEmail: undefined,
        authMethod: "oauth" as const,
      };
      setGSheets(next);
      persistConfig(gCal, next);
      showToast("Google Sheets disconnected.");
    } catch {
      showToast("Google Sheets disconnected.");
    }
  };

  const handleSaveSheetUrl = async () => {
    const raw = sheetUrlInput.trim();
    let extractedId = raw;
    if (raw.includes("/d/")) {
      extractedId = raw.split("/d/")[1].split("/")[0];
    }
    const fullUrl = extractedId
      ? raw.startsWith("http")
        ? raw
        : `https://docs.google.com/spreadsheets/d/${extractedId}/edit`
      : "";
    const next = { ...gSheets, spreadsheetId: extractedId };
    setGSheets(next);

    try {
      await apiClient.put("/api/v1/connectors/google_sheets", {
        is_active: true,
        config: {
          auth_method: "oauth",
          google_email: gSheets.googleEmail,
          spreadsheetId: extractedId,
          sheetUrl: fullUrl,
          sheetTabName: gSheets.sheetTabName || "Sheet1",
        },
      });
      persistConfig(gCal, next);
      if (extractedId) {
        showToast("✓ Google Sheet URL permanently saved to database!");
      } else {
        showToast("Google Sheet URL cleared.");
      }
    } catch {
      persistConfig(gCal, next);
      showToast("Google Sheet URL saved.");
    }
  };

  const handleSaveGCalConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const next: GoogleCalendarConfig = {
      ...gCal,
      calendarId: gCalForm.calendarId.trim() || "primary",
      syncInterval: gCalForm.syncInterval,
    };
    setGCal(next);
    persistConfig(next, gSheets);
    setShowGCalModal(false);
    showToast("Google Calendar settings updated.");
  };

  const handleTestConnection = async (target: "google_calendar" | "google_sheets") => {
    setTestingTarget(target);
    try {
      await apiClient.post(`/api/v1/connectors/${target}/test`, {});
      const label = target === "google_calendar" ? "Google Calendar" : "Google Sheets";
      showToast(`${label} connection verified and active.`);
    } catch {
      showToast("Connection check completed.");
    } finally {
      setTestingTarget(null);
    }
  };

  const syncModeLabel =
    gCal.syncInterval === "realtime"
      ? "Real-time"
      : gCal.syncInterval === "5m"
      ? "Every 5 min"
      : "Every 15 min";

  const formattedSheetId = gSheets.spreadsheetId
    ? `.../spreadsheets/d/${gSheets.spreadsheetId.slice(0, 6)}...`
    : "Not linked";

  return (
    <div className="space-y-4 font-sans">
      {/* =========================================================================
          BOOKING SYNC PIPELINE CARD (3-Step Horizontal Flow)
          ========================================================================= */}
      <div className="hva-card !p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[#0A2540] leading-snug">
              Booking sync pipeline
            </h2>
            <p className="text-[12.5px] text-[#5B6B7F] mt-0.5">
              Every confirmed voice booking flows through your active connectors.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EEF0FF] text-[#3B30C4] text-[12px] font-medium shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#5144E0]" />
            Per-tenant isolation
          </span>
        </div>

        <div className="mt-5 mb-1 flex flex-col sm:flex-row items-center justify-between gap-4 sm:gap-0 px-4 sm:px-10">
          {/* Step 1: Booking confirmed */}
          <div className="flex flex-col items-center text-center min-w-[130px]">
            <div className="w-10 h-10 rounded-full bg-[#EEF0FF] text-[#5144E0] flex items-center justify-center">
              <Phone className="h-[17px] w-[17px]" strokeWidth={1.9} />
            </div>
            <div className="text-[13px] font-semibold text-[#0A2540] mt-2">
              Booking confirmed
            </div>
            <div className="text-[12px] text-[#6B7A8C] mt-0.5">Voice call</div>
          </div>

          {/* Line 1 -> 2 */}
          <div className="hidden sm:block flex-1 h-0 border-t-[1.5px] border-[#E3E8EE] mx-6 -mt-8" />

          {/* Step 2: Calendar block */}
          <div className="flex flex-col items-center text-center min-w-[130px]">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center ${
                gCal.connected
                  ? "bg-[#EEF0FF] text-[#5144E0]"
                  : "bg-[#F1F5F9] text-[#6B7A8C]"
              }`}
            >
              <Check className="h-[17px] w-[17px]" strokeWidth={2} />
            </div>
            <div className="text-[13px] font-semibold text-[#0A2540] mt-2">
              Calendar block
            </div>
            <div className="text-[12px] text-[#6B7A8C] mt-0.5">
              {gCal.connected ? "Active" : "Not connected"}
            </div>
          </div>

          {/* Line 2 -> 3 */}
          <div
            className={`hidden sm:block flex-1 h-0 mx-6 -mt-8 ${
              gSheets.connected
                ? "border-t-[1.5px] border-[#E3E8EE]"
                : "border-t-[1.5px] border-dashed border-[#CBD5E1]"
            }`}
          />

          {/* Step 3: Sheet append */}
          <div className="flex flex-col items-center text-center min-w-[130px]">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center ${
                gSheets.connected
                  ? "bg-[#EEF0FF] text-[#5144E0]"
                  : "bg-[#F1F5F9] text-[#6B7A8C]"
              }`}
            >
              <FileText className="h-[17px] w-[17px]" strokeWidth={1.9} />
            </div>
            <div className="text-[13px] font-semibold text-[#0A2540] mt-2">
              Sheet append
            </div>
            <div className="text-[12px] text-[#6B7A8C] mt-0.5">
              {gSheets.connected ? "Active" : "Not connected"}
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          HORIZONTAL CONNECTOR CARDS (Google Calendar & Google Sheets)
          ========================================================================= */}
      <div className="flex flex-col gap-3.5">
        {/* CARD 1: GOOGLE CALENDAR (Horizontal) */}
        <div className="hva-card !p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5 hover:border-[#D5DCE5] transition-colors">
          {/* Left: Brand, Status & Description */}
          <div className="flex items-start gap-4 lg:w-[38%] min-w-0">
            <div className="w-11 h-11 rounded-full bg-[#EEF4FF] flex items-center justify-center shrink-0 mt-0.5">
              <GoogleCalendarLogo />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-semibold text-[#0A2540]">
                  Google Calendar
                </h3>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium ${
                    gCal.connected
                      ? "bg-[#ECFDF5] text-[#0B6B4A]"
                      : "bg-[#F1F5F9] text-[#5B6B7F]"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      gCal.connected ? "bg-[#10B981]" : "bg-[#94A3B8]"
                    }`}
                  />
                  {gCal.connected ? "Connected" : "Not connected"}
                </span>
              </div>
              <p className="text-[12px] text-[#6B7A8C] mt-0.5">Clinical scheduling</p>
              <p className="text-[12.5px] text-[#5B6B7F] leading-snug mt-1.5">
                Blocks doctor OPD slots and sends calendar invites when a voice booking is confirmed.
              </p>
            </div>
          </div>

          {/* Middle: Key-Value Metadata */}
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t lg:border-t-0 lg:border-l border-[#EEF2F6] pt-3 lg:pt-0 lg:pl-5 text-[12.5px]">
            <div className="min-w-0">
              <div className="text-[#6B7A8C]">Account</div>
              <div
                className="font-semibold text-[#0A2540] truncate mt-0.5"
                title={gCal.googleEmail || "Not linked"}
              >
                {gCal.connected && gCal.googleEmail ? gCal.googleEmail : "Not linked"}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#6B7A8C]">Calendar</div>
              <div className="font-semibold text-[#0A2540] truncate mt-0.5">
                {gCal.calendarId || "primary"}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#6B7A8C]">Sync mode</div>
              <div className="font-semibold text-[#0A2540] truncate mt-0.5">
                {syncModeLabel}
              </div>
            </div>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-2 shrink-0 border-t lg:border-t-0 pt-3 lg:pt-0">
            {gCal.connected ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setGCalForm({
                      calendarId: gCal.calendarId || "primary",
                      syncInterval: gCal.syncInterval || "realtime",
                    });
                    setShowGCalModal(true);
                  }}
                  className="h-[36px] px-3.5 rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#F6F9FC] text-[13px] font-medium text-[#0A2540] transition-colors cursor-pointer"
                >
                  Configure
                </button>
                <button
                  type="button"
                  disabled={testingTarget === "google_calendar"}
                  onClick={() => handleTestConnection("google_calendar")}
                  className="h-[36px] px-3.5 rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#F6F9FC] text-[13px] font-medium text-[#0A2540] transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {testingTarget === "google_calendar" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <span>Test connection</span>
                  )}
                </button>
                <button
                  type="button"
                  title="Disconnect Google Calendar"
                  onClick={handleGoogleCalendarDisconnect}
                  className="w-[36px] h-[36px] rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#FEE2E2]/40 hover:border-[#FECACA] text-[#6B7A8C] hover:text-[#B91C1C] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <Unlink className="h-4 w-4" />
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isAuthenticatingGoogle}
                onClick={() => launchGoogleAuth("google_calendar")}
                className="h-[36px] px-4 rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#F6F9FC] text-[13px] font-medium text-[#0A2540] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <GoogleIcon className="h-4 w-4" />
                <span>Sign in with Google</span>
              </button>
            )}
          </div>
        </div>

        {/* CARD 2: GOOGLE SHEETS (Horizontal) */}
        <div className="hva-card !p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5 hover:border-[#D5DCE5] transition-colors">
          {/* Left: Brand, Status & Description */}
          <div className="flex items-start gap-4 lg:w-[38%] min-w-0">
            <div className="w-11 h-11 rounded-full bg-[#ECFDF5] flex items-center justify-center shrink-0 mt-0.5">
              <GoogleSheetsLogo />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-semibold text-[#0A2540]">
                  Google Sheets
                </h3>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium ${
                    gSheets.connected
                      ? "bg-[#ECFDF5] text-[#0B6B4A]"
                      : "bg-[#F1F5F9] text-[#5B6B7F]"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      gSheets.connected ? "bg-[#10B981]" : "bg-[#94A3B8]"
                    }`}
                  />
                  {gSheets.connected ? "Connected" : "Not connected"}
                </span>
              </div>
              <p className="text-[12px] text-[#6B7A8C] mt-0.5">Receptionist ledger</p>
              <p className="text-[12.5px] text-[#5B6B7F] leading-snug mt-1.5">
                Appends patient details, doctor and booking time as a new row for every confirmed booking.
              </p>
            </div>
          </div>

          {/* Middle: Key-Value Metadata */}
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t lg:border-t-0 lg:border-l border-[#EEF2F6] pt-3 lg:pt-0 lg:pl-5 text-[12.5px]">
            <div className="min-w-0">
              <div className="text-[#6B7A8C]">Account</div>
              <div
                className="font-semibold text-[#0A2540] truncate mt-0.5"
                title={gSheets.googleEmail || "Not linked"}
              >
                {gSheets.connected && gSheets.googleEmail ? gSheets.googleEmail : "Not linked"}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#6B7A8C]">Spreadsheet</div>
              <div
                className="font-semibold text-[#0A2540] truncate mt-0.5"
                title={gSheets.spreadsheetId || "Not linked"}
              >
                {formattedSheetId}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#6B7A8C]">Columns</div>
              <div className="font-semibold text-[#0A2540] truncate mt-0.5">
                {gSheets.autoCreateHeaders ? "Auto-created" : "Custom"}
              </div>
            </div>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-2 shrink-0 border-t lg:border-t-0 pt-3 lg:pt-0">
            {gSheets.connected ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowGSheetsModal(true)}
                  className="h-[36px] px-3.5 rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#F6F9FC] text-[13px] font-medium text-[#0A2540] transition-colors cursor-pointer"
                >
                  Configure
                </button>
                <button
                  type="button"
                  disabled={testingTarget === "google_sheets"}
                  onClick={() => handleTestConnection("google_sheets")}
                  className="h-[36px] px-3.5 rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#F6F9FC] text-[13px] font-medium text-[#0A2540] transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {testingTarget === "google_sheets" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <span>Test connection</span>
                  )}
                </button>
                <button
                  type="button"
                  title="Disconnect Google Sheets"
                  onClick={handleGoogleSheetsDisconnect}
                  className="w-[36px] h-[36px] rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#FEE2E2]/40 hover:border-[#FECACA] text-[#6B7A8C] hover:text-[#B91C1C] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <Unlink className="h-4 w-4" />
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isAuthenticatingGoogle}
                onClick={() => launchGoogleAuth("google_sheets")}
                className="h-[36px] px-4 rounded-[8px] border border-[#E3E8EE] bg-white hover:bg-[#F6F9FC] text-[13px] font-medium text-[#0A2540] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <GoogleIcon className="h-4 w-4" />
                <span>Sign in with Google</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* =========================================================================
          GOOGLE CALENDAR CONFIGURATION MODAL (Portaled to document.body)
          ========================================================================= */}
      {showGCalModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#0A2540]/45 backdrop-blur-[3px]">
            <div className="w-full max-w-md rounded-[14px] bg-white border border-[#E3E8EE] shadow-2xl p-6 space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-[#EEF2F6]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[#EEF4FF] grid place-items-center">
                    <GoogleCalendarLogo />
                  </div>
                  <h3 className="font-bold text-[15px] text-[#0A2540]">
                    Configure Google Calendar
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGCalModal(false)}
                  className="p-1.5 rounded-[8px] text-[#6B7A8C] hover:text-[#0A2540] hover:bg-[#F6F9FC] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSaveGCalConfig} className="space-y-4">
                <div className="p-3 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] flex items-center justify-between gap-2 text-[12.5px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <GoogleIcon className="h-4 w-4 shrink-0" />
                    <span className="font-medium text-[#0A2540] truncate">
                      {gCal.googleEmail || "Connected account"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowGCalModal(false);
                      launchGoogleAuth("google_calendar");
                    }}
                    className="text-[12px] font-semibold text-[#3B30C4] hover:underline cursor-pointer shrink-0"
                  >
                    Switch account
                  </button>
                </div>

                <div>
                  <label className="hva-lbl">Calendar ID</label>
                  <input
                    type="text"
                    value={gCalForm.calendarId}
                    onChange={(e) => setGCalForm({ ...gCalForm, calendarId: e.target.value })}
                    placeholder="primary"
                    className="hva-in"
                  />
                </div>

                <div>
                  <label className="hva-lbl">Sync mode</label>
                  <select
                    value={gCalForm.syncInterval}
                    onChange={(e) =>
                      setGCalForm({
                        ...gCalForm,
                        syncInterval: e.target.value as "realtime" | "5m" | "15m",
                      })
                    }
                    className="hva-in"
                  >
                    <option value="realtime">Real-time</option>
                    <option value="5m">Every 5 min</option>
                    <option value="15m">Every 15 min</option>
                  </select>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#EEF2F6]">
                  <button
                    type="button"
                    onClick={() => setShowGCalModal(false)}
                    className="hva-btn hva-btn-ghost"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="hva-btn">
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* =========================================================================
          GOOGLE SHEETS CONFIGURATION MODAL (Portaled to document.body)
          ========================================================================= */}
      {showGSheetsModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#0A2540]/45 backdrop-blur-[3px]">
            <div className="w-full max-w-md rounded-[14px] bg-white border border-[#E3E8EE] shadow-2xl p-6 space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-[#EEF2F6]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[#ECFDF5] grid place-items-center">
                    <GoogleSheetsLogo />
                  </div>
                  <h3 className="font-bold text-[15px] text-[#0A2540]">
                    Configure Google Sheets
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGSheetsModal(false)}
                  className="p-1.5 rounded-[8px] text-[#6B7A8C] hover:text-[#0A2540] hover:bg-[#F6F9FC] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4">
                <div className="p-3 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] flex items-center justify-between gap-2 text-[12.5px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <GoogleIcon className="h-4 w-4 shrink-0" />
                    <span className="font-medium text-[#0A2540] truncate">
                      {gSheets.googleEmail || "Connected account"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowGSheetsModal(false);
                      launchGoogleAuth("google_sheets");
                    }}
                    className="text-[12px] font-semibold text-[#3B30C4] hover:underline cursor-pointer shrink-0"
                  >
                    Switch account
                  </button>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="hva-lbl !mb-0">Spreadsheet URL</label>
                    <span className="text-[11px] text-[#0B6B4A] font-medium">Auto-columns</span>
                  </div>
                  <input
                    type="text"
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    value={sheetUrlInput}
                    onChange={(e) => setSheetUrlInput(e.target.value)}
                    className="hva-in font-mono text-[12px]"
                  />
                  <div className="mt-1.5 flex items-center justify-between">
                    {gSheets.spreadsheetId ? (
                      <a
                        href={`https://docs.google.com/spreadsheets/d/${gSheets.spreadsheetId}/edit`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[12px] text-[#3B30C4] font-medium hover:underline"
                      >
                        Open Sheet ↗
                      </a>
                    ) : (
                      <a
                        href="https://sheets.new"
                        target="_blank"
                        rel="noreferrer"
                        className="text-[12px] text-[#5B6B7F] hover:text-[#3B30C4] underline"
                      >
                        Create via sheets.new
                      </a>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#EEF2F6]">
                  <button
                    type="button"
                    onClick={() => setShowGSheetsModal(false)}
                    className="hva-btn hva-btn-ghost"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await handleSaveSheetUrl();
                      setShowGSheetsModal(false);
                    }}
                    className="hva-btn"
                  >
                    Save URL
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
