import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Lock,
  Unlock,
  AlertTriangle,
  RotateCcw,
  Eye,
  Edit3,
  Copy,
  Check,
  Loader2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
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
  portalContainer?: HTMLElement | null;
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

export const AgentConfigTab: React.FC<AgentConfigTabProps> = ({
  isOperator = false,
  portalContainer,
}) => {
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
  const [expandedPromptKey, setExpandedPromptKey] = useState<keyof PromptPartsConfig | null>(null);
  const [expandedGuardrailKey, setExpandedGuardrailKey] = useState<string | null>(null);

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

  const portalTarget =
    portalContainer ||
    (typeof document !== "undefined" ? document.getElementById("header-actions-portal") : null);

  const headerActionsContent = (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="inline-flex rounded-[8px] bg-[#F6F9FC] p-0.5 border border-[#E3E8EE]">
        <button
          type="button"
          onClick={() => setActiveView("edit")}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] text-[12.5px] font-medium transition-colors cursor-pointer ${
            activeView === "edit"
              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)]"
              : "text-[#5B6B7F] hover:text-[#0A2540]"
          }`}
        >
          <Edit3 className="h-3.5 w-3.5" />
          <span>Edit sections</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveView("full_prompt")}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] text-[12.5px] font-medium transition-colors cursor-pointer ${
            activeView === "full_prompt"
              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)]"
              : "text-[#5B6B7F] hover:text-[#0A2540]"
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          <span>Full LLM prompt</span>
        </button>
      </div>

      {!isOperator && (
        <>
          <button
            type="button"
            onClick={() => setShowResetConfirmModal(true)}
            disabled={isSaving}
            className="hva-btn hva-btn-ghost"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset defaults</span>
          </button>
          <button
            type="button"
            onClick={handleRequestSave}
            disabled={isSaving}
            className="hva-btn"
          >
            {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Save changes</span>
          </button>
        </>
      )}
    </div>
  );

  if (isLoading) {
    return (
      <div className="hva-card py-16 flex flex-col items-center justify-center text-[#5B6B7F]">
        <Loader2 className="h-7 w-7 animate-spin text-[#5144E0] mb-3" />
        <p className="text-[13px] font-medium">Loading Agent Configuration...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 font-sans">
      {/* Header Actions Portaled into Main Page Header */}
      {portalTarget ? (
        createPortal(headerActionsContent, portalTarget)
      ) : (
        <div className="flex justify-end">{headerActionsContent}</div>
      )}

      {/* Alerts */}
      {error && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-[10px] bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] text-[13px]">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-[10px] bg-[#E3F6EE] border border-[#B7EAD3] text-[#0B6B4A] text-[13px]">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}
      {overrideEnabled && overrideNumber && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-[10px] bg-[#FFF3E0] border border-[#FCD34D] text-[#9A5200] text-[13px]">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <div>
            <span className="font-semibold">Priority Calling Override Active:</span> Backend calls will prioritize{" "}
            <code className="px-1.5 py-0.5 rounded bg-white/70 font-mono text-[12px]">{overrideNumber}</code> over the
            patient&apos;s actual number.
          </div>
        </div>
      )}

      {activeView === "full_prompt" ? (
        /* Full Prompt View */
        <div className="hva-card space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-[14px] font-semibold text-[#0A2540] flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#5144E0]" />
                <span>Complete Assembled LLM System Prompt</span>
              </h3>
              <p className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                Exact combined prompt sent to Gemini (4 locked universal guardrails + 5 saved hospital sections + runtime hospital context). Save edits first to refresh this preview.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="hva-btn hva-btn-ghost"
            >
              {copiedPrompt ? <Check className="h-3.5 w-3.5 text-[#0B6B4A]" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedPrompt ? "Copied" : "Copy prompt"}</span>
            </button>
          </div>

          <pre className="w-full overflow-x-auto whitespace-pre-wrap rounded-[10px] bg-[#0A2540] text-[#F6F9FC] p-5 text-[12px] leading-relaxed font-mono border border-[#E3E8EE] max-h-[650px] overflow-y-auto">
            {config?.full_assembled_prompt || ""}
          </pre>
        </div>
      ) : (
        /* Editable Sections View — 2 Column Split (flex 1.6 left, flex 1 right) */
        <div className="flex flex-col lg:flex-row gap-[14px] items-start">
          {/* Left Stack: Call behaviour + Prompt sections */}
          <div className="w-full lg:flex-[1.6] flex flex-col gap-[14px]">
            {/* Call Behaviour Card */}
            <div className="hva-card flex flex-col gap-3">
              <div className="text-[14px] font-semibold text-[#0A2540]">Call behaviour</div>

              {/* Row 1: Priority override calling number */}
              <div className="pt-3 border-t border-[#EEF2F6] space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13.5px] font-semibold text-[#0A2540]">
                      Priority override calling number
                    </div>
                    <div className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                      Route calls to one number first · Locked until unlocked
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {!isOperator && (
                      <button
                        type="button"
                        onClick={() => setIsNumberUnlocked((prev) => !prev)}
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-[#5B6B7F] hover:text-[#3B30C4] transition-colors cursor-pointer"
                      >
                        {isNumberUnlocked ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                        <span>{isNumberUnlocked ? "Lock" : "Unlock"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={overrideEnabled}
                      disabled={!isNumberUnlocked || isOperator}
                      onClick={() => setOverrideEnabled((prev) => !prev)}
                      className={`relative w-[40px] h-[22px] rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                        overrideEnabled ? "bg-[#5144E0]" : "bg-[#CBD3DD]"
                      }`}
                      title={
                        isNumberUnlocked
                          ? "Toggle priority override calling number"
                          : "Click Unlock first to modify"
                      }
                    >
                      <span
                        className={`block w-[16px] h-[16px] rounded-full bg-white shadow-xs transition-transform ${
                          overrideEnabled ? "translate-x-[21px]" : "translate-x-[3px]"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {(isNumberUnlocked || overrideNumber) && (
                  <div className="flex items-center gap-2 pt-0.5">
                    <input
                      type="tel"
                      value={overrideNumber}
                      onChange={(e) => setOverrideNumber(e.target.value)}
                      disabled={!isNumberUnlocked || isOperator}
                      placeholder="e.g. +919876543210 (10–15 digits)"
                      className="hva-in font-mono max-w-[260px] disabled:bg-[#F6F9FC] disabled:text-[#5B6B7F]"
                    />
                    <span className="text-[11.5px] text-[#6B7A8C]">
                      {isNumberUnlocked
                        ? "Confirmation required on Save"
                        : "Protected against accidental edits"}
                    </span>
                  </div>
                )}
              </div>

              {/* Row 2: Silent new patient registration */}
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#EEF2F6]">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0A2540]">
                    Silent new patient registration
                  </div>
                  <div className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                    Register automatically after valid name and 10-digit number
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={silentRegistration}
                  disabled={isOperator}
                  onClick={() => setSilentRegistration((prev) => !prev)}
                  className={`relative w-[40px] h-[22px] rounded-full shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                    silentRegistration ? "bg-[#5144E0]" : "bg-[#CBD3DD]"
                  }`}
                >
                  <span
                    className={`block w-[16px] h-[16px] rounded-full bg-white shadow-xs transition-transform ${
                      silentRegistration ? "translate-x-[21px]" : "translate-x-[3px]"
                    }`}
                  />
                </button>
              </div>

              {/* Row 3: Caller silence auto-hangup */}
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#EEF2F6]">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0A2540]">
                    Caller silence auto-hangup
                  </div>
                  <div className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                    Nudges halfway, ends call after limit (10–300 sec)
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="number"
                    min={10}
                    max={300}
                    step={5}
                    disabled={isOperator}
                    value={inactivityTimeoutSec}
                    onChange={(e) => setInactivityTimeoutSec(Number(e.target.value))}
                    className="hva-in !w-[76px] text-center font-mono"
                  />
                  <span className="text-[12.5px] font-medium text-[#5B6B7F]">sec</span>
                </div>
              </div>
            </div>

            {/* Prompt Sections Card */}
            <div className="hva-card">
              <div className="text-[14px] font-semibold text-[#0A2540] mb-3">
                Prompt sections
              </div>

              <div>
                {PROMPT_PART_META.map((meta, idx) => {
                  const isExpanded = expandedPromptKey === meta.key;
                  const cleanTitle = meta.label.replace(/^\d+\.\s*/, "");
                  return (
                    <div
                      key={meta.key}
                      className={`py-3 ${idx === 0 ? "border-t border-[#EEF2F6]" : "border-t border-[#EEF2F6]"}`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-[#0A2540]">
                            {idx + 1} · {cleanTitle}
                          </div>
                          <div className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                            {meta.description}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPromptKey((prev) => (prev === meta.key ? null : meta.key))
                          }
                          className={`hva-tag shrink-0 cursor-pointer ${
                            isExpanded ? "hva-tag-v" : "hva-tag-n hover:bg-[#E3E8EE]"
                          }`}
                        >
                          {isExpanded ? "Done" : isOperator ? "View" : "Edit"}
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="mt-3">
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
                            className="w-full rounded-[8px] border border-[#D5DCE5] bg-white px-3 py-2 text-[13px] leading-relaxed text-[#0A2540] focus:outline-none focus:border-[#5144E0] disabled:bg-[#F6F9FC]"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Column: Universal Guardrails Card (#FBFAFF) */}
          <div className="w-full lg:flex-1">
            <div className="hva-card !bg-[#FBFAFF] sticky top-4">
              <div className="flex items-center gap-2.5 mb-3">
                <Lock className="h-4 w-4 text-[#3B30C4] shrink-0" strokeWidth={1.8} />
                <div>
                  <div className="text-[14px] font-semibold text-[#0A2540]">
                    Universal guardrails
                  </div>
                  <div className="text-[12.5px] text-[#5B6B7F]">
                    4 locked parts · Clinical safety
                  </div>
                </div>
              </div>

              <div>
                {(config?.static_parts || []).map((part) => {
                  const isOpen = expandedGuardrailKey === part.key;
                  const firstLine = part.content.split("\n")[0]?.slice(0, 72) || "Static safety policy";
                  return (
                    <div
                      key={part.key}
                      className="border-t border-[#EEF2F6] py-3"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGuardrailKey((prev) => (prev === part.key ? null : part.key))
                        }
                        className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[#0A2540]">
                            {part.title}
                          </div>
                          <div className="text-[12px] text-[#5B6B7F] truncate mt-0.5">
                            {firstLine}
                          </div>
                        </div>
                        <span className="hva-tag hva-tag-v shrink-0">Locked</span>
                      </button>

                      {isOpen && (
                        <p className="mt-2.5 p-2.5 rounded-[8px] bg-white border border-[#E3E8EE] text-[12px] text-[#425466] whitespace-pre-wrap leading-relaxed">
                          {part.content}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Save Confirmation Modal */}
      {showSaveConfirmModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0A2540]/45 backdrop-blur-[3px] p-4">
          <div className="bg-white rounded-[14px] max-w-md w-full p-6 shadow-2xl border border-[#E3E8EE] space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[9px] bg-[#FFF3E0] text-[#9A5200] grid place-items-center shrink-0">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-[15px] font-bold text-[#0A2540]">Confirm Configuration Changes</h3>
                <p className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                  These changes take effect immediately for live voice calls at {config?.hospital_name || "your hospital"}.
                </p>
              </div>
            </div>

            <div className="rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] p-3.5 text-[12.5px] space-y-1.5 text-[#425466]">
              <div>
                <span className="font-semibold text-[#0A2540]">Priority Override Number:</span>{" "}
                {overrideEnabled && overrideNumber ? (
                  <span className="font-mono text-[#9A5200] font-semibold">{overrideNumber} (ACTIVE)</span>
                ) : (
                  <span className="text-[#5B6B7F]">Disabled (uses patient number)</span>
                )}
              </div>
              <div>
                <span className="font-semibold text-[#0A2540]">New Patient Registration:</span>{" "}
                {silentRegistration ? "Silent (automatic after name + 10-digit phone)" : "Confirm first"}
              </div>
              <div>
                <span className="font-semibold text-[#0A2540]">Silence Auto-Hangup:</span>{" "}
                {inactivityTimeoutSec} seconds
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EEF2F6]">
              <button
                type="button"
                onClick={() => setShowSaveConfirmModal(false)}
                className="hva-btn hva-btn-ghost"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={isSaving}
                className="hva-btn"
              >
                {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Confirm &amp; Save</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Reset Confirmation Modal */}
      {showResetConfirmModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0A2540]/45 backdrop-blur-[3px] p-4">
          <div className="bg-white rounded-[14px] max-w-md w-full p-6 shadow-2xl border border-[#E3E8EE] space-y-4">
            <h3 className="text-[15px] font-bold text-[#0A2540]">Reset to Default Configuration?</h3>
            <p className="text-[12.5px] text-[#5B6B7F]">
              This will restore all 5 editable prompt sections to their default templates, enable silent registration,
              and disable any priority override calling number.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EEF2F6]">
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="hva-btn hva-btn-ghost"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                disabled={isSaving}
                className="hva-btn !bg-[#DC2626] hover:!bg-[#B91C1C]"
              >
                {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Reset Configuration</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
