import React, { useState, useEffect, useCallback } from "react";
import {
  Settings,
  Lock,
  Unlock,
  ShieldCheck,
  PhoneForwarded,
  AlertTriangle,
  Save,
  RotateCcw,
  Eye,
  Edit3,
  Copy,
  Check,
  Loader2,
  UserPlus,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Timer,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";

interface StaticPromptPart {
  key: string;
  title: string;
  content: string;
}

interface PromptPartsConfig {
  persona_and_greeting: string;
  spoken_delivery: string;
  doctor_list_presentation: string;
  patient_registration_and_booking: string;
  custom_instructions: string;
}

interface AgentConfigResponse {
  override_calling_number: string | null;
  override_calling_number_enabled: boolean;
  silent_new_patient_registration: boolean;
  inactivity_timeout_seconds: number;
  prompt_parts: PromptPartsConfig;
  static_parts: StaticPromptPart[];
  full_assembled_prompt: string;
  hospital_name: string;
}

interface AgentConfigTabProps {
  isOperator?: boolean;
}

const PROMPT_PART_META: Array<{
  key: keyof PromptPartsConfig;
  label: string;
  description: string;
  rows: number;
}> = [
  {
    key: "persona_and_greeting",
    label: "1. Persona & Greeting",
    description: "Receptionist tone, role framing, and language mirroring behavior.",
    rows: 3,
  },
  {
    key: "spoken_delivery",
    label: "2. Spoken Delivery Rules",
    description: "Response length, voice-friendly formatting, and how dates/times are spoken.",
    rows: 4,
  },
  {
    key: "doctor_list_presentation",
    label: "3. Doctor List Presentation",
    description: "How available doctors and their specialties are summarized in speech.",
    rows: 3,
  },
  {
    key: "patient_registration_and_booking",
    label: "4. Patient Registration & Booking Flow",
    description: "Name/phone repeat-back confirmation, pre-booking check, and call closing rules.",
    rows: 4,
  },
  {
    key: "custom_instructions",
    label: "5. Hospital-Specific Instructions (Optional)",
    description: "Extra clinic notes, OPD directions, or hospital policies appended to the prompt.",
    rows: 3,
  },
];

export const AgentConfigTab: React.FC<AgentConfigTabProps> = ({ isOperator = false }) => {
  const [config, setConfig] = useState<AgentConfigResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Editable form state
  const [overrideNumber, setOverrideNumber] = useState<string>("");
  const [overrideEnabled, setOverrideEnabled] = useState<boolean>(false);
  const [silentRegistration, setSilentRegistration] = useState<boolean>(true);
  const [inactivityTimeoutSec, setInactivityTimeoutSec] = useState<number>(30);
  const [promptParts, setPromptParts] = useState<PromptPartsConfig>({
    persona_and_greeting: "",
    spoken_delivery: "",
    doctor_list_presentation: "",
    patient_registration_and_booking: "",
    custom_instructions: "",
  });

  // UI precautions & preview state
  const [isNumberUnlocked, setIsNumberUnlocked] = useState<boolean>(false);
  const [showSaveConfirmModal, setShowSaveConfirmModal] = useState<boolean>(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState<boolean>(false);
  const [activeView, setActiveView] = useState<"edit" | "full_prompt">("edit");
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);

  const applyResponse = useCallback((data: AgentConfigResponse) => {
    setConfig(data);
    setOverrideNumber(data.override_calling_number || "");
    setOverrideEnabled(Boolean(data.override_calling_number_enabled));
    setSilentRegistration(Boolean(data.silent_new_patient_registration));
    setInactivityTimeoutSec(
      typeof data.inactivity_timeout_seconds === "number" ? data.inactivity_timeout_seconds : 30
    );
    setPromptParts(data.prompt_parts);
    setIsNumberUnlocked(false);
  }, []);

  const fetchConfig = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await apiClient.get<AgentConfigResponse>("/api/v1/tenants/me/agent-config");
      applyResponse(data);
    } catch (err: any) {
      setError(err?.message || "Failed to load agent configuration.");
    } finally {
      setIsLoading(false);
    }
  }, [applyResponse]);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const validateBeforeConfirm = (): string | null => {
    const cleanedNumber = overrideNumber.replace(/[\s\-().]/g, "");
    if (overrideEnabled && !cleanedNumber) {
      return "Please enter a valid 10–15 digit override calling number before enabling priority override.";
    }
    if (cleanedNumber && !/^\+?[0-9]{10,15}$/.test(cleanedNumber)) {
      return "Override calling number must contain 10 to 15 digits (optional leading +).";
    }
    if (!Number.isFinite(inactivityTimeoutSec) || inactivityTimeoutSec < 10 || inactivityTimeoutSec > 300) {
      return "Inactivity auto-hangup timeout must be between 10 and 300 seconds.";
    }
    for (const meta of PROMPT_PART_META) {
      if (meta.key !== "custom_instructions" && promptParts[meta.key].trim().length < 10) {
        return `${meta.label} must be at least 10 characters.`;
      }
    }
    return null;
  };

  const handleRequestSave = () => {
    setError(null);
    setSuccessMsg(null);
    const validationErr = validateBeforeConfirm();
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setShowSaveConfirmModal(true);
  };

  const handleConfirmSave = async () => {
    setIsSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const cleanedNumber = overrideNumber.replace(/[\s\-().]/g, "").trim();
      const updated = await apiClient.put<AgentConfigResponse>("/api/v1/tenants/me/agent-config", {
        override_calling_number: cleanedNumber || null,
        override_calling_number_enabled: overrideEnabled,
        silent_new_patient_registration: silentRegistration,
        inactivity_timeout_seconds: Math.round(inactivityTimeoutSec),
        prompt_parts: promptParts,
      });
      applyResponse(updated);
      setShowSaveConfirmModal(false);
      setSuccessMsg("Agent configuration saved and live prompt updated.");
    } catch (err: any) {
      setShowSaveConfirmModal(false);
      setError(err?.message || "Failed to save agent configuration.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmReset = async () => {
    setIsSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const resetData = await apiClient.post<AgentConfigResponse>("/api/v1/tenants/me/agent-config/reset", {});
      applyResponse(resetData);
      setShowResetConfirmModal(false);
      setSuccessMsg("Configuration reset to system defaults.");
    } catch (err: any) {
      setShowResetConfirmModal(false);
      setError(err?.message || "Failed to reset configuration.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyPrompt = async () => {
    if (!config?.full_assembled_prompt) return;
    try {
      await navigator.clipboard.writeText(config.full_assembled_prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-slate-500">
        <Loader2 className="h-8 w-8 animate-spin text-teal-600 mb-3" />
        <p className="text-sm font-medium">Loading Agent Configuration...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
            <Settings className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Voice AI Configuration {config?.hospital_name ? `— ${config.hospital_name}` : ""}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure priority calling number, registration mode, and the 5 editable LLM prompt sections.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
            <button
              type="button"
              onClick={() => setActiveView("edit")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                activeView === "edit" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Sections
            </button>
            <button
              type="button"
              onClick={() => setActiveView("full_prompt")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                activeView === "full_prompt" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              Full LLM Prompt
            </button>
          </div>

          {!isOperator && (
            <>
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(true)}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Defaults
              </button>
              <button
                type="button"
                onClick={handleRequestSave}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
              >
                {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save Changes
              </button>
            </>
          )}
        </div>
      </div>

      {/* Alerts */}
      {error && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}
      {overrideEnabled && overrideNumber && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
          <div>
            <span className="font-semibold">Priority Calling Override Active:</span> Backend calls will prioritize{" "}
            <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">{overrideNumber}</code> over the
            patient&apos;s actual number.
          </div>
        </div>
      )}

      {activeView === "full_prompt" ? (
        /* Full Prompt View */
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-teal-600" />
                Complete Assembled LLM System Prompt
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Exact combined prompt sent to Gemini (4 locked universal guardrails + 5 saved hospital sections + runtime hospital context). Save edits first to refresh this preview.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
            >
              {copiedPrompt ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedPrompt ? "Copied!" : "Copy Prompt"}
            </button>
          </div>

          <pre className="w-full overflow-x-auto whitespace-pre-wrap rounded-xl bg-slate-950 text-slate-100 p-5 text-xs leading-relaxed font-mono border border-slate-800 max-h-[650px] overflow-y-auto">
            {config?.full_assembled_prompt || ""}
          </pre>
        </div>
      ) : (
        /* Editable Sections View */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Call Routing & Registration Controls + Editable Prompt Parts */}
          <div className="lg:col-span-8 space-y-6">
            {/* Priority Override Calling Number (with Lock Precaution) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-amber-50 text-amber-700 border border-amber-100">
                    <PhoneForwarded className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Priority Override Calling Number</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      When enabled, this single number takes first priority over the patient&apos;s actual phone number.
                    </p>
                  </div>
                </div>

                {!isOperator && (
                  <button
                    type="button"
                    onClick={() => setIsNumberUnlocked((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                      isNumberUnlocked
                        ? "bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100"
                        : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {isNumberUnlocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                    {isNumberUnlocked ? "Lock Number" : "Unlock to Edit"}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Override Phone Number
                  </label>
                  <input
                    type="tel"
                    value={overrideNumber}
                    onChange={(e) => setOverrideNumber(e.target.value)}
                    disabled={!isNumberUnlocked || isOperator}
                    placeholder="e.g. +919876543210"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono bg-slate-50 disabled:text-slate-500 enabled:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    {isNumberUnlocked
                      ? "Unlocked: 10–15 digits allowed. Save Changes will require confirmation."
                      : "Protected against accidental edits. Click 'Unlock to Edit' to modify."}
                  </p>
                </div>

                <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">Use Override First Priority</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Route backend calls to this number first
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={overrideEnabled}
                    disabled={!isNumberUnlocked || isOperator}
                    onClick={() => setOverrideEnabled((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${
                      overrideEnabled ? "bg-amber-500" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        overrideEnabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>

            {/* Silent New Patient Registration Mode */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
                  <UserPlus className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Silent New Patient Registration</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    When ON, new patients who provide a valid name and 10-digit number are registered silently without asking permission first (still repeating back their name &amp; number).
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={silentRegistration}
                disabled={isOperator}
                onClick={() => setSilentRegistration((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${
                  silentRegistration ? "bg-teal-600" : "bg-slate-300"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                    silentRegistration ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            {/* Inactivity Auto-Hangup Timeout */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-100">
                  <Timer className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Caller Silence Auto-Hangup Timeout</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Nudges halfway through and automatically ends the call if the caller stays silent for this total duration (10–300 sec, default 30 sec).
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min={10}
                  max={300}
                  step={5}
                  disabled={isOperator}
                  value={inactivityTimeoutSec}
                  onChange={(e) => setInactivityTimeoutSec(Number(e.target.value))}
                  className="w-24 px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-center bg-white disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                />
                <span className="text-xs font-semibold text-slate-500">sec</span>
              </div>
            </div>

            {/* 5 Editable Prompt Sections */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Configurable Prompt Sections (5 Parts)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Customize how the AI speaks, lists doctors, and manages patient onboarding for this hospital.
                </p>
              </div>

              {PROMPT_PART_META.map((meta) => (
                <div key={meta.key} className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">{meta.label}</label>
                  <p className="text-[11px] text-slate-500">{meta.description}</p>
                  <textarea
                    rows={meta.rows}
                    disabled={isOperator}
                    value={promptParts[meta.key]}
                    onChange={(e) =>
                      setPromptParts((prev) => ({
                        ...prev,
                        [meta.key]: e.target.value,
                      }))
                    }
                    placeholder={
                      meta.key === "custom_instructions"
                        ? "Optional: e.g. 'OPD Block B is on the 2nd floor. Please arrive 15 minutes early.'"
                        : ""
                    }
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 disabled:bg-slate-50"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Right Column: 4 Universal Static Guardrails (Read-Only) */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4 sticky top-6">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-xl bg-slate-200/80 text-slate-700">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Universal Guardrails (4 Locked Parts)</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Static across all hospitals for clinical safety, emergency escalation, and privacy compliance.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {(config?.static_parts || []).map((part) => (
                  <div
                    key={part.key}
                    className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">{part.title}</span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-semibold text-slate-600">
                        <Lock className="h-2.5 w-2.5" />
                        Locked
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 whitespace-pre-wrap leading-relaxed">
                      {part.content}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Save Confirmation Modal */}
      {showSaveConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-50 text-amber-700 border border-amber-100">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Confirm Configuration Changes</h3>
                <p className="text-xs text-slate-500 mt-1">
                  These changes take effect immediately for live voice calls at {config?.hospital_name || "your hospital"}.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5 text-slate-700">
              <div>
                <span className="font-semibold">Priority Override Number:</span>{" "}
                {overrideEnabled && overrideNumber ? (
                  <span className="font-mono text-amber-700 font-semibold">{overrideNumber} (ACTIVE)</span>
                ) : (
                  <span className="text-slate-500">Disabled (uses patient number)</span>
                )}
              </div>
              <div>
                <span className="font-semibold">New Patient Registration:</span>{" "}
                {silentRegistration ? "Silent (automatic after name + 10-digit phone)" : "Confirm first"}
              </div>
              <div>
                <span className="font-semibold">Silence Auto-Hangup:</span>{" "}
                {inactivityTimeoutSec} seconds
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSaveConfirmModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold"
              >
                {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm &amp; Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Confirmation Modal */}
      {showResetConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Reset to Default Configuration?</h3>
            <p className="text-xs text-slate-600">
              This will restore all 5 editable prompt sections to their default templates, enable silent registration,
              and disable any priority override calling number.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Reset Configuration
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
