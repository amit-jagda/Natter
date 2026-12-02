import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  PhoneCall,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

export interface TwilioTenantConfigResponse {
  tenant_id: string;
  hospital_name: string;
  configured: boolean;
  account_sid: string | null;
  auth_token_set: boolean;
  auth_token_preview: string | null;
  phone_number: string | null;
  to_phone_number: string | null;
  webhook_url: string | null;
  call_url: string | null;
  tts_voice: string;
  language: string;
  speech_timeout: string;
  default_country_code: string;
}

export interface TwilioConnectPageProps {
  portalContainer?: HTMLElement | null;
  onBack?: () => void;
  showToast?: (msg: string) => void;
  isOperator?: boolean;
  onConfigUpdated?: (cfg: TwilioTenantConfigResponse) => void;
}

const VOICE_OPTIONS = [
  { value: "Google.en-IN-Neural2-A", label: "Google Indian English Neural2-A (Female)" },
  { value: "Google.en-IN-Neural2-B", label: "Google Indian English Neural2-B (Male)" },
  { value: "Google.hi-IN-Neural2-A", label: "Google Hindi Neural2-A (Female)" },
  { value: "Google.hi-IN-Neural2-B", label: "Google Hindi Neural2-B (Male)" },
  { value: "Polly.Kajal-Neural", label: "Amazon Polly Kajal Neural (Indian English / Hindi)" },
  { value: "Polly.Aditi", label: "Amazon Polly Aditi (Indian English / Hindi)" },
  { value: "Polly.Joanna-Neural", label: "Amazon Polly Joanna Neural (US English)" },
  { value: "Polly.Matthew-Neural", label: "Amazon Polly Matthew Neural (US Male)" },
];

const LANGUAGE_OPTIONS = [
  { value: "en-IN", label: "English (India) — en-IN" },
  { value: "hi-IN", label: "Hindi (India) — hi-IN" },
  { value: "en-US", label: "English (US) — en-US" },
];

const SPEECH_TIMEOUT_OPTIONS = [
  { value: "auto", label: "Auto (Adaptive)" },
  { value: "2", label: "2 seconds" },
  { value: "3", label: "3 seconds" },
  { value: "5", label: "5 seconds" },
];

export const TwilioConnectPage: React.FC<TwilioConnectPageProps> = ({
  portalContainer,
  onBack,
  showToast,
  isOperator = false,
  onConfigUpdated,
}) => {
  const { tenant, user } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTestingCall, setIsTestingCall] = useState(false);
  const [showAuthToken, setShowAuthToken] = useState(false);

  // Form fields
  const [accountSid, setAccountSid] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [authTokenSet, setAuthTokenSet] = useState(false);
  const [authTokenPreview, setAuthTokenPreview] = useState<string | null>(null);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [toPhoneNumber, setToPhoneNumber] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [callUrl, setCallUrl] = useState("");
  const [ttsVoice, setTtsVoice] = useState("Google.en-IN-Neural2-A");
  const [language, setLanguage] = useState("en-IN");
  const [speechTimeout, setSpeechTimeout] = useState("auto");
  const [defaultCountryCode, setDefaultCountryCode] = useState("+91");

  const [dbConfigured, setDbConfigured] = useState(false);
  const [tenantIdLabel, setTenantIdLabel] = useState<string>(tenant?.id || user?.tenant_id || "");
  const [hospitalName, setHospitalName] = useState<string>(tenant?.name || "Hospital");

  const [testTargetPhone, setTestTargetPhone] = useState("");
  const [saveFeedback, setSaveFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [testResult, setTestResult] = useState<any>(null);

  const applyConfig = useCallback((cfg: TwilioTenantConfigResponse) => {
    setTenantIdLabel(cfg.tenant_id);
    setHospitalName(cfg.hospital_name);
    setDbConfigured(Boolean(cfg.configured));
    setAccountSid(cfg.account_sid || "");
    setAuthTokenSet(Boolean(cfg.auth_token_set));
    setAuthTokenPreview(cfg.auth_token_preview);
    setAuthToken("");
    setPhoneNumber(cfg.phone_number || "");
    setToPhoneNumber(cfg.to_phone_number || "");
    setTestTargetPhone((prev) => prev || cfg.to_phone_number || "");
    setWebhookUrl(cfg.webhook_url || "");
    setCallUrl(cfg.call_url || "");
    setTtsVoice(cfg.tts_voice || "Google.en-IN-Neural2-A");
    setLanguage(cfg.language || "en-IN");
    setSpeechTimeout(cfg.speech_timeout || "auto");
    setDefaultCountryCode(cfg.default_country_code || "+91");
  }, []);

  const fetchConfig = useCallback(async () => {
    setIsLoading(true);
    try {
      const cfg = await apiClient.get<TwilioTenantConfigResponse>("/api/v1/tenants/me/twilio-config");
      applyConfig(cfg);
    } catch (err: any) {
      setSaveFeedback({
        type: "error",
        text: err?.response?.data?.detail || err?.message || "Failed to load Twilio tenant configuration.",
      });
    } finally {
      setIsLoading(false);
    }
  }, [applyConfig]);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const buildPayload = () => ({
    account_sid: accountSid.trim() || null,
    auth_token: authToken.trim() || null,
    phone_number: phoneNumber.trim() || null,
    to_phone_number: toPhoneNumber.trim() || null,
    webhook_url: webhookUrl.trim() || null,
    call_url: callUrl.trim() || null,
    tts_voice: ttsVoice.trim() || "Google.en-IN-Neural2-A",
    language: language.trim() || "en-IN",
    speech_timeout: speechTimeout.trim() || "auto",
    default_country_code: defaultCountryCode.trim() || "+91",
  });

  const handleSave = async (): Promise<TwilioTenantConfigResponse | null> => {
    setSaveFeedback(null);
    setIsSaving(true);
    try {
      const saved = await apiClient.put<TwilioTenantConfigResponse>(
        "/api/v1/tenants/me/twilio-config",
        buildPayload()
      );
      applyConfig(saved);
      onConfigUpdated?.(saved);
      setSaveFeedback({
        type: "success",
        text: `Twilio settings saved in PostgreSQL for ${saved.hospital_name}.`,
      });
      showToast?.("Twilio settings saved for this hospital tenant.");
      return saved;
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || "Failed to save Twilio configuration.";
      setSaveFeedback({ type: "error", text: msg });
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestCall = async () => {
    setTestResult(null);
    setSaveFeedback(null);

    if (!isOperator) {
      const saved = await handleSave();
      if (!saved) return;
    }

    setIsTestingCall(true);
    try {
      const target = testTargetPhone.trim() || toPhoneNumber.trim() || undefined;
      const res = await apiClient.post<any>("/api/v1/telephony/twilio/test-call", {
        to_phone: target,
        patient_name: "Patient",
      });
      setTestResult(res);
      if (res.status === "queued") {
        showToast?.(`Test call dispatched to ${res.patient_phone}`);
      }
    } catch (err: any) {
      setTestResult({
        status: "failed",
        error: err?.response?.data?.detail || err?.message || "Failed to trigger test call",
      });
    } finally {
      setIsTestingCall(false);
    }
  };

  const portalTarget =
    portalContainer ||
    (typeof document !== "undefined" ? document.getElementById("header-actions-portal") : null);

  const headerControls = (
    <div className="flex items-center gap-2 flex-wrap">
      <span className={dbConfigured ? "hva-tag" : "hva-tag hva-tag-w"}>
        Tenant DB · {dbConfigured ? "active" : "not configured"}
      </span>
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="hva-btn hva-btn-ghost"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Voice AI Studio</span>
        </button>
      )}
    </div>
  );

  const inputClass = "hva-in";

  const labelClass = "hva-lbl";

  return (
    <div className="w-full space-y-4 font-sans">
      {portalTarget ? createPortal(headerControls, portalTarget) : <div className="flex justify-end">{headerControls}</div>}

      {isLoading ? (
        <div className="hva-card py-12 flex flex-col items-center justify-center gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-[#5144E0]" />
          <p className="text-[13px] font-medium text-[#5B6B7F]">
            Loading tenant Twilio settings...
          </p>
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row gap-[14px] items-start">
          {/* Left Column (flex: 1.6): Tenant DB Configuration Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
            className="w-full lg:flex-[1.6] hva-card flex flex-col gap-[14px]"
          >
            {/* Step Pills */}
            <div className="flex flex-wrap gap-2">
              <span className="hva-tag hva-tag-v">1 Credentials</span>
              <span className="hva-tag hva-tag-n">2 Routing</span>
              <span className="hva-tag hva-tag-n">3 Voice</span>
            </div>

            {saveFeedback && (
              <div
                className={`p-3 rounded-[8px] border text-[12.5px] flex items-center gap-2 ${
                  saveFeedback.type === "success"
                    ? "bg-[#E3F6EE] border-[#B7EAD3] text-[#0B6B4A]"
                    : "bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]"
                }`}
              >
                {saveFeedback.type === "success" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                )}
                <span>{saveFeedback.text}</span>
              </div>
            )}

            <div className="text-[14px] font-semibold text-[#0A2540]">Twilio credentials</div>

            {/* Section 1: Credentials & Phone Numbers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Account SID</label>
                <input
                  type="text"
                  value={accountSid}
                  onChange={(e) => setAccountSid(e.target.value)}
                  disabled={isOperator}
                  placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div>
                <label className={labelClass}>
                  Auth token{" "}
                  {authTokenSet && (
                    <span className="font-medium text-[#0B6B4A] ml-1">
                      · saved {authTokenPreview}
                    </span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showAuthToken ? "text" : "password"}
                    value={authToken}
                    onChange={(e) => setAuthToken(e.target.value)}
                    disabled={isOperator}
                    placeholder={
                      authTokenSet
                        ? "•••••••••••••••• (leave blank to keep)"
                        : "Enter Twilio Auth Token"
                    }
                    className={`${inputClass} font-mono pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowAuthToken((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7A8C] hover:text-[#0A2540] cursor-pointer"
                    title={showAuthToken ? "Hide token" : "Show token"}
                  >
                    {showAuthToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className={labelClass}>From number (caller ID)</label>
                <input
                  type="text"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  disabled={isOperator}
                  placeholder="+17372508034"
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div>
                <label className={labelClass}>Default test number</label>
                <input
                  type="text"
                  value={toPhoneNumber}
                  onChange={(e) => {
                    setToPhoneNumber(e.target.value);
                    setTestTargetPhone(e.target.value);
                  }}
                  disabled={isOperator}
                  placeholder="+919328291692"
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>

            {/* Section 2: Routing */}
            <div className="pt-[14px] border-t border-[#E3E8EE] flex flex-col gap-3">
              <div className="text-[14px] font-semibold text-[#0A2540]">Routing</div>

              <div>
                <label className={labelClass}>Public webhook base URL</label>
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  disabled={isOperator}
                  placeholder="https://your-tunnel-or-domain.com"
                  className={`${inputClass} font-mono text-[12.5px]`}
                />
                <p className="mt-1 text-[11.5px] text-[#5B6B7F]">
                  Twilio fetches{" "}
                  <span className="font-mono">/api/v1/telephony/twilio/twiml</span> and{" "}
                  <span className="font-mono">/turn</span> from this URL.
                </p>
              </div>

              <div>
                <label className={labelClass}>Custom TwiML Call URL (optional)</label>
                <input
                  type="text"
                  value={callUrl}
                  onChange={(e) => setCallUrl(e.target.value)}
                  disabled={isOperator}
                  placeholder="Leave empty to use Hospital Voice AI Agent automatically"
                  className={`${inputClass} font-mono text-[12.5px]`}
                />
              </div>
            </div>

            {/* Section 3: Voice */}
            <div className="pt-[14px] border-t border-[#E3E8EE] flex flex-col gap-3">
              <div className="text-[14px] font-semibold text-[#0A2540]">Voice</div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-6">
                  <label className={labelClass}>TTS voice</label>
                  <select
                    value={VOICE_OPTIONS.some((v) => v.value === ttsVoice) ? ttsVoice : "__custom"}
                    onChange={(e) => {
                      if (e.target.value !== "__custom") setTtsVoice(e.target.value);
                    }}
                    disabled={isOperator}
                    className={inputClass}
                  >
                    {VOICE_OPTIONS.map((v) => (
                      <option key={v.value} value={v.value}>
                        {v.label} ({v.value})
                      </option>
                    ))}
                    <option value="__custom">Custom Twilio Voice ID</option>
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <label className={labelClass}>Locale</label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    disabled={isOperator}
                    className={inputClass}
                  >
                    {LANGUAGE_OPTIONS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className={labelClass}>Code</label>
                  <input
                    type="text"
                    value={defaultCountryCode}
                    onChange={(e) => setDefaultCountryCode(e.target.value)}
                    disabled={isOperator}
                    placeholder="+91"
                    className={`${inputClass} font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Speech timeout</label>
                  <select
                    value={speechTimeout}
                    onChange={(e) => setSpeechTimeout(e.target.value)}
                    disabled={isOperator}
                    className={inputClass}
                  >
                    {SPEECH_TIMEOUT_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end">
                  <div className="w-full h-[38px] px-3 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] flex items-center justify-between text-[12px] text-[#5B6B7F]">
                    <span>Tenant</span>
                    <span className="font-semibold text-[#0A2540] truncate ml-2">
                      {hospitalName} ({tenantIdLabel.slice(0, 8)})
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {!isOperator && (
              <div className="pt-1 flex flex-wrap items-center gap-[10px]">
                <button
                  type="submit"
                  disabled={isSaving || isTestingCall}
                  className="hva-btn hva-btn-ghost"
                >
                  {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{isSaving ? "Saving..." : "Save configuration"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleTestCall}
                  disabled={isSaving || isTestingCall}
                  className="hva-btn"
                >
                  {isTestingCall && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{isTestingCall ? "Placing Call..." : "Save & test call"}</span>
                </button>
              </div>
            )}
          </form>

          {/* Right Column (flex: 1): Test Live Call & Language Mode */}
          <div className="w-full lg:flex-1 flex flex-col gap-[14px]">
            <div className="hva-card space-y-3">
              <div className="text-[14px] font-semibold text-[#0A2540]">Test live call</div>
              <p className="text-[12.5px] text-[#5B6B7F] -mt-1">
                Uses this tenant&apos;s DB credentials — not .env
              </p>

              <div>
                <label className={labelClass}>Number to dial</label>
                <input
                  type="text"
                  value={testTargetPhone}
                  onChange={(e) => setTestTargetPhone(e.target.value)}
                  placeholder="+919328291692"
                  className={`${inputClass} font-mono`}
                />
              </div>

              {/* Audio preview waveform matching UI Redesign */}
              <div className="h-[64px] rounded-[10px] bg-[#F6F9FC] border border-[#E3E8EE] flex items-center justify-center px-4">
                <svg
                  width="100%"
                  height="40"
                  viewBox="0 0 260 40"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <g fill="#B9B3F5">
                    <rect x="6" y="16" width="5" height="8" rx="2.5" />
                    <rect x="18" y="11" width="5" height="18" rx="2.5" />
                    <rect x="30" y="6" width="5" height="28" rx="2.5" />
                    <rect x="42" y="13" width="5" height="14" rx="2.5" />
                    <rect x="54" y="4" width="5" height="32" rx="2.5" />
                    <rect x="66" y="10" width="5" height="20" rx="2.5" />
                    <rect x="78" y="14" width="5" height="12" rx="2.5" />
                    <rect x="90" y="7" width="5" height="26" rx="2.5" />
                    <rect x="102" y="3" width="5" height="34" rx="2.5" />
                    <rect x="114" y="12" width="5" height="16" rx="2.5" />
                    <rect x="126" y="9" width="5" height="22" rx="2.5" />
                    <rect x="138" y="5" width="5" height="30" rx="2.5" />
                    <rect x="150" y="13" width="5" height="14" rx="2.5" />
                    <rect x="162" y="8" width="5" height="24" rx="2.5" />
                    <rect x="174" y="15" width="5" height="10" rx="2.5" />
                    <rect x="186" y="10" width="5" height="20" rx="2.5" />
                    <rect x="198" y="6" width="5" height="28" rx="2.5" />
                    <rect x="210" y="12" width="5" height="16" rx="2.5" />
                    <rect x="222" y="15" width="5" height="10" rx="2.5" />
                    <rect x="234" y="17" width="5" height="6" rx="2.5" />
                  </g>
                </svg>
              </div>

              <button
                type="button"
                onClick={handleTestCall}
                disabled={isTestingCall || isSaving}
                className="hva-btn w-full justify-center"
              >
                {isTestingCall ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <PhoneCall className="h-4 w-4" />
                )}
                <span>{isTestingCall ? "Dispatching Call..." : "Place test call"}</span>
              </button>

              {testResult && (
                <div
                  className={`p-3 rounded-[8px] border text-[12.5px] space-y-1 ${
                    testResult.status === "queued"
                      ? "bg-[#E3F6EE] border-[#B7EAD3] text-[#0B6B4A]"
                      : "bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]"
                  }`}
                >
                  {testResult.status === "queued" ? (
                    <>
                      <div className="flex items-center gap-1.5 font-semibold">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>Call queued successfully</span>
                      </div>
                      <p>
                        Dialing <span className="font-mono font-semibold">{testResult.patient_phone}</span> from{" "}
                        <span className="font-mono font-semibold">{testResult.twilio_from}</span>
                      </p>
                      <p className="text-[11px] font-mono opacity-80 break-all">
                        SID: {testResult.twilio_sid}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>Could not place test call</span>
                      </div>
                      <p className="leading-relaxed">{testResult.error || testResult.message}</p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Language Mode Card */}
            <div className="hva-card space-y-3">
              <div className="text-[14px] font-semibold text-[#0A2540]">Language mode</div>
              <div className="flex flex-wrap gap-2">
                <span className="hva-tag hva-tag-v">Auto mirror</span>
                <span className="hva-tag hva-tag-n">English</span>
                <span className="hva-tag hva-tag-n">Hindi / Hinglish</span>
                <span className="hva-tag hva-tag-n">ગુજરાતી</span>
              </div>
              <div className="pt-2 border-t border-[#EEF2F6] space-y-1.5 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#5B6B7F]">Caller ID</span>
                  <span className="font-mono font-semibold text-[#0A2540]">{phoneNumber || "Not set"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#5B6B7F]">Voice</span>
                  <span className="font-mono text-[#3B30C4] font-medium truncate ml-2">{ttsVoice}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
