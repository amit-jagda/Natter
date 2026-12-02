import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  PhoneCall,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Database,
  Globe,
  Volume2,
  KeyRound,
  ShieldCheck,
  Sparkles,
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
    <div className="flex items-center gap-2.5 flex-wrap">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#e6e0f5] dark:border-[#2b2347] bg-[#f8f6fd] dark:bg-[#1a1530] hover:bg-purple-50 dark:hover:bg-[#241d3d] text-xs font-bold text-[#150f26] dark:text-white transition-all cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Voice AI Studio</span>
        </button>
      )}
      <div
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border ${
          dbConfigured
            ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70"
            : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/70"
        }`}
      >
        <Database className="h-3.5 w-3.5" />
        <span>{dbConfigured ? "Tenant DB Active" : "Not Configured in DB"}</span>
      </div>
    </div>
  );

  const inputClass =
    "w-full h-11 px-3.5 rounded-xl border border-[#e6e0f5] dark:border-[#2b2347] bg-[#f9f8fd] dark:bg-[#18132a] text-xs font-medium text-[#150f26] dark:text-white placeholder:text-[#9c94b8] dark:placeholder:text-[#665f82] focus:outline-none focus:ring-2 focus:ring-[#7c3aed]/40 focus:border-[#7c3aed] transition-all disabled:opacity-60";

  const labelClass =
    "block text-[11px] font-bold uppercase tracking-wider text-[#625b7e] dark:text-[#a29bc2] mb-1.5";

  return (
    <div className="w-full space-y-6 font-['Figtree',system-ui,sans-serif]">
      {portalTarget ? createPortal(headerControls, portalTarget) : <div className="flex justify-between items-center">{headerControls}</div>}

      {isLoading ? (
        <div className="p-12 rounded-3xl bg-white dark:bg-[#120e1f] border border-[#e6e0f5] dark:border-[#2b2347] flex flex-col items-center justify-center gap-3">
          <Loader2 className="h-7 w-7 animate-spin text-[#7c3aed]" />
          <p className="text-xs font-semibold text-[#625b7e] dark:text-[#a29bc2]">
            Loading tenant Twilio settings...
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Tenant DB Configuration Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
            className="lg:col-span-7 space-y-5 p-6 sm:p-7 rounded-3xl bg-white dark:bg-[#120e1f] border border-[#e6e0f5] dark:border-[#2b2347] shadow-[0_12px_36px_-14px_rgba(21,15,38,0.08)]"
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#e6e0f5] dark:border-[#2b2347]">
              <div>
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <KeyRound className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="font-['Bricolage_Grotesque',sans-serif] text-lg font-bold text-[#150f26] dark:text-white">
                      Twilio Cloud Credentials & Routing
                    </h2>
                    <p className="text-xs text-[#625b7e] dark:text-[#a29bc2]">
                      Stored directly in DB for{" "}
                      <span className="font-semibold text-[#150f26] dark:text-white">{hospitalName}</span>{" "}
                      <span className="font-mono text-[10px] opacity-75">({tenantIdLabel.slice(0, 8)})</span>
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {saveFeedback && (
              <div
                className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2.5 ${
                  saveFeedback.type === "success"
                    ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                    : "bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200"
                }`}
              >
                {saveFeedback.type === "success" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                )}
                <span>{saveFeedback.text}</span>
              </div>
            )}

            {/* Section 1: Credentials & Phone Numbers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Twilio Account SID</label>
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
                  Twilio Auth Token{" "}
                  {authTokenSet && (
                    <span className="normal-case font-semibold text-emerald-600 dark:text-emerald-400 ml-1">
                      (Saved {authTokenPreview})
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
                        ? "Leave blank to keep saved token"
                        : "Enter Twilio Auth Token"
                    }
                    className={`${inputClass} font-mono pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowAuthToken((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#625b7e] hover:text-[#150f26] dark:text-[#a29bc2] dark:hover:text-white cursor-pointer"
                    title={showAuthToken ? "Hide token" : "Show token"}
                  >
                    {showAuthToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className={labelClass}>Twilio From Number (Caller ID)</label>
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
                <label className={labelClass}>Default Test Recipient Number</label>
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

            {/* Section 2: Webhooks */}
            <div className="pt-2 border-t border-[#e6e0f5] dark:border-[#2b2347] space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold text-[#150f26] dark:text-white">
                <Globe className="h-4 w-4 text-[#7c3aed]" />
                <span>Webhook & Endpoint URLs</span>
              </div>

              <div className="grid grid-cols-1 gap-4">
                <div>
                  <label className={labelClass}>Public Webhook Base URL</label>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    disabled={isOperator}
                    placeholder="https://your-tunnel-or-domain.com"
                    className={`${inputClass} font-mono`}
                  />
                  <p className="mt-1 text-[11px] text-[#625b7e] dark:text-[#a29bc2]">
                    Twilio fetches{" "}
                    <span className="font-mono">/api/v1/telephony/twilio/twiml</span> and{" "}
                    <span className="font-mono">/turn</span> from this HTTPS base URL.
                  </p>
                </div>

                <div>
                  <label className={labelClass}>Custom TwiML Call URL (Optional)</label>
                  <input
                    type="text"
                    value={callUrl}
                    onChange={(e) => setCallUrl(e.target.value)}
                    disabled={isOperator}
                    placeholder="Leave empty to use Hospital Voice AI Agent automatically"
                    className={`${inputClass} font-mono`}
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Voice & Speech Recognition */}
            <div className="pt-2 border-t border-[#e6e0f5] dark:border-[#2b2347] space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold text-[#150f26] dark:text-white">
                <Volume2 className="h-4 w-4 text-[#7c3aed]" />
                <span>Voice Persona & Speech Settings</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className={labelClass}>Twilio TTS Voice</label>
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

                <div>
                  <label className={labelClass}>Language Locale</label>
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

                <div>
                  <label className={labelClass}>Speech Timeout</label>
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

                <div>
                  <label className={labelClass}>Default Country Code</label>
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
            </div>

            {!isOperator && (
              <div className="pt-3 flex flex-wrap items-center justify-end gap-3">
                <button
                  type="submit"
                  disabled={isSaving || isTestingCall}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[#e6e0f5] dark:border-[#2b2347] bg-[#f4f1fc] dark:bg-[#1a1530] hover:bg-purple-100 dark:hover:bg-[#241d3d] text-xs font-bold text-[#150f26] dark:text-white transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4 text-[#7c3aed]" />}
                  <span>{isSaving ? "Saving..." : "Save Configuration"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleTestCall}
                  disabled={isSaving || isTestingCall}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold shadow-md shadow-emerald-600/25 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isTestingCall ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneCall className="h-4 w-4" />}
                  <span>{isTestingCall ? "Placing Call..." : "Save & Test Call"}</span>
                </button>
              </div>
            )}
          </form>

          {/* Right Column: Live Test Call Launcher & Diagnostics */}
          <div className="lg:col-span-5 space-y-5">
            <div className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-[#120e1f] border border-[#e6e0f5] dark:border-[#2b2347] shadow-[0_12px_36px_-14px_rgba(21,15,38,0.08)] space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-md shadow-emerald-600/25">
                    <PhoneCall className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-['Bricolage_Grotesque',sans-serif] text-base font-bold text-[#150f26] dark:text-white">
                      Test Live Twilio Call
                    </h3>
                    <p className="text-[11px] text-[#625b7e] dark:text-[#a29bc2]">
                      Uses this tenant&apos;s DB credentials — not .env
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#f9f8fd] dark:bg-[#18132a] border border-[#e6e0f5] dark:border-[#2b2347] space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#625b7e] dark:text-[#a29bc2]">Hospital Tenant</span>
                  <span className="font-bold text-[#150f26] dark:text-white">{hospitalName}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#625b7e] dark:text-[#a29bc2]">Caller ID (From)</span>
                  <span className="font-mono font-semibold text-[#150f26] dark:text-white">
                    {phoneNumber || "Not set"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#625b7e] dark:text-[#a29bc2]">Voice / Locale</span>
                  <span className="font-mono text-[11px] font-semibold text-[#7c3aed] dark:text-purple-300">
                    {ttsVoice} ({language})
                  </span>
                </div>
              </div>

              <div>
                <label className={labelClass}>Phone Number to Dial for Test</label>
                <input
                  type="text"
                  value={testTargetPhone}
                  onChange={(e) => setTestTargetPhone(e.target.value)}
                  placeholder="+919328291692"
                  className={`${inputClass} font-mono`}
                />
              </div>

              <button
                type="button"
                onClick={handleTestCall}
                disabled={isTestingCall || isSaving}
                className="w-full h-12 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-sm flex items-center justify-center gap-2.5 shadow-lg shadow-emerald-600/25 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
              >
                {isTestingCall ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <PhoneCall className="h-5 w-5" />
                )}
                <span>{isTestingCall ? "Dispatching Call..." : "Place Test Call"}</span>
              </button>

              {testResult && (
                <div
                  className={`p-4 rounded-2xl border text-xs space-y-1.5 ${
                    testResult.status === "queued"
                      ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200"
                      : "bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200"
                  }`}
                >
                  {testResult.status === "queued" ? (
                    <>
                      <div className="flex items-center gap-2 font-bold">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>Call Queued Successfully</span>
                      </div>
                      <p>
                        Dialing <span className="font-mono font-bold">{testResult.patient_phone}</span> from{" "}
                        <span className="font-mono font-bold">{testResult.twilio_from}</span>
                      </p>
                      <p className="text-[11px] font-mono opacity-80 break-all">
                        SID: {testResult.twilio_sid}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 font-bold">
                        <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
                        <span>Could Not Place Test Call</span>
                      </div>
                      <p className="leading-relaxed">{testResult.error || testResult.message}</p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Info Card */}
            <div className="p-5 rounded-3xl bg-[#f7f5fc] dark:bg-[#161226] border border-[#e6e0f5] dark:border-[#2b2347] space-y-3 text-xs">
              <div className="flex items-center gap-2 font-bold text-[#150f26] dark:text-white">
                <ShieldCheck className="h-4 w-4 text-[#7c3aed]" />
                <span>Multi-Tenant Isolation Active</span>
              </div>
              <p className="text-[#625b7e] dark:text-[#a29bc2] leading-relaxed">
                Every hospital tenant manages its own Twilio SID, caller ID, webhook URL, and TTS voice in PostgreSQL. Outbound and inbound webhooks automatically load the matching tenant&apos;s settings without restarting Docker or editing <span className="font-mono">.env</span>.
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-[#7c3aed] dark:text-purple-300 font-semibold">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Voice AI pipeline &amp; booking tools sync automatically on call answer.</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
