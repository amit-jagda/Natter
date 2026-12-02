import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Mic,
  PhoneCall,
  ArrowRight,
  Database,
  Sparkles,
  Radio,
  ShieldCheck,
  CheckCircle2,
  Sliders,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { VoicePlayground } from "./VoicePlayground";
import { TwilioConnectPage, TwilioTenantConfigResponse } from "./TwilioConnectPage";

export type VoiceStudioMode = "select" | "local" | "twilio";

export interface VoiceStudioHubProps {
  portalContainer?: HTMLElement | null;
  showToast?: (msg: string) => void;
  isOperator?: boolean;
}

export const VoiceStudioHub: React.FC<VoiceStudioHubProps> = ({
  portalContainer,
  showToast,
  isOperator = false,
}) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawMode = searchParams.get("mode");
  const initialMode: VoiceStudioMode =
    rawMode === "local" || rawMode === "twilio" ? rawMode : "select";

  const [mode, setMode] = useState<VoiceStudioMode>(initialMode);
  const [twilioStatus, setTwilioStatus] = useState<TwilioTenantConfigResponse | null>(null);

  useEffect(() => {
    const paramMode = searchParams.get("mode");
    if (paramMode === "local" || paramMode === "twilio") {
      setMode(paramMode);
    } else if (!paramMode) {
      setMode("select");
    }
  }, [searchParams]);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get<TwilioTenantConfigResponse>("/api/v1/tenants/me/twilio-config")
      .then((cfg) => {
        if (!cancelled) setTwilioStatus(cfg);
      })
      .catch(() => {
        // Ignore silently when unauthenticated (e.g., standalone /playground route)
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectMode = (nextMode: VoiceStudioMode) => {
    setMode(nextMode);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextMode === "select") {
        next.delete("mode");
      } else {
        next.set("mode", nextMode);
      }
      return next;
    });
  };

  if (mode === "local") {
    return (
      <VoicePlayground
        portalContainer={portalContainer}
        onBack={() => handleSelectMode("select")}
      />
    );
  }

  if (mode === "twilio") {
    return (
      <TwilioConnectPage
        portalContainer={portalContainer}
        onBack={() => handleSelectMode("select")}
        showToast={showToast}
        isOperator={isOperator}
        onConfigUpdated={(cfg) => setTwilioStatus(cfg)}
      />
    );
  }

  return (
    <div className="w-full space-y-6 font-['Figtree',system-ui,sans-serif]">
      {/* Two Large Luxury Option Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Card 1: Local Test */}
        <button
          type="button"
          onClick={() => handleSelectMode("local")}
          className="group relative text-left flex flex-col justify-between p-7 sm:p-9 rounded-[28px] bg-white dark:bg-[#14111b] border border-[#e6e0f5] dark:border-[#2c253d] hover:border-[#7c3aed]/60 dark:hover:border-purple-400/50 shadow-[0_18px_45px_-22px_rgba(21,15,38,0.18)] dark:shadow-[0_24px_56px_-24px_rgba(0,0,0,0.85)] hover:-translate-y-1 transition-all duration-200 cursor-pointer overflow-hidden"
        >
          <div className="pointer-events-none absolute -top-24 -right-24 w-56 h-56 rounded-full bg-purple-500/10 dark:bg-purple-500/10 blur-3xl transition-opacity group-hover:opacity-100 opacity-60" />

          <div className="space-y-5 relative z-10">
            <div className="flex items-center justify-between gap-3">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#6d28d9] to-[#9333ea] text-white flex items-center justify-center shadow-lg shadow-purple-600/25 group-hover:scale-105 transition-transform">
                <Mic className="h-7 w-7" />
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-purple-50 dark:bg-purple-950/60 text-[#7c3aed] dark:text-purple-300 border border-purple-200/80 dark:border-purple-800/70">
                <Radio className="h-3 w-3" />
                <span>Browser Voice Lab</span>
              </span>
            </div>

            <div className="space-y-2">
              <h2 className="font-['Bricolage_Grotesque',sans-serif] text-2xl sm:text-[28px] font-bold text-[#150f26] dark:text-white tracking-tight">
                Local Test
              </h2>
              <p className="text-sm text-[#625b7e] dark:text-[#a29bc2] leading-relaxed">
                Launch the interactive browser simulator to test your AI receptionist with real-time mic audio, hands-free barge-in interruption, and live transcript telemetry.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#f7f5fc] dark:bg-white/[0.04] border border-[#ebe6f7] dark:border-white/10">
                <div className="text-[11px] font-bold text-[#150f26] dark:text-white flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#7c3aed]" />
                  <span>Auto Mirror</span>
                </div>
                <p className="text-[11px] text-[#625b7e] dark:text-[#9a93b8] mt-0.5">En / Hi / Gu</p>
              </div>
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#f7f5fc] dark:bg-white/[0.04] border border-[#ebe6f7] dark:border-white/10">
                <div className="text-[11px] font-bold text-[#150f26] dark:text-white flex items-center gap-1.5">
                  <Mic className="h-3.5 w-3.5 text-[#7c3aed]" />
                  <span>Instant Mic</span>
                </div>
                <p className="text-[11px] text-[#625b7e] dark:text-[#9a93b8] mt-0.5">Zero carrier fee</p>
              </div>
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#f7f5fc] dark:bg-white/[0.04] border border-[#ebe6f7] dark:border-white/10">
                <div className="text-[11px] font-bold text-[#150f26] dark:text-white flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-[#7c3aed]" />
                  <span>Full Tools</span>
                </div>
                <p className="text-[11px] text-[#625b7e] dark:text-[#9a93b8] mt-0.5">Booking &amp; shifts</p>
              </div>
            </div>
          </div>

          <div className="pt-7 mt-6 border-t border-[#ebe6f7] dark:border-white/10 flex items-center justify-between relative z-10">
            <span className="text-xs font-semibold text-[#625b7e] dark:text-[#a29bc2]">
              Existing local simulator workspace
            </span>
            <span className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#6d28d9] to-[#9333ea] text-white font-bold text-xs shadow-md shadow-purple-600/25 group-hover:translate-x-0.5 transition-transform">
              <span>Open Local Test</span>
              <ArrowRight className="h-4 w-4" />
            </span>
          </div>
        </button>

        {/* Card 2: Connect with Twilio */}
        <button
          type="button"
          onClick={() => handleSelectMode("twilio")}
          className="group relative text-left flex flex-col justify-between p-7 sm:p-9 rounded-[28px] bg-white dark:bg-[#131716] border border-[#e6e0f5] dark:border-[#23332e] hover:border-emerald-500/70 dark:hover:border-emerald-400/50 shadow-[0_18px_45px_-22px_rgba(16,185,129,0.18)] dark:shadow-[0_24px_56px_-24px_rgba(0,0,0,0.85)] hover:-translate-y-1 transition-all duration-200 cursor-pointer overflow-hidden"
        >
          <div className="pointer-events-none absolute -top-24 -right-24 w-56 h-56 rounded-full bg-emerald-500/10 dark:bg-emerald-500/10 blur-3xl transition-opacity group-hover:opacity-100 opacity-60" />

          <div className="space-y-5 relative z-10">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/25 group-hover:scale-105 transition-transform">
                <PhoneCall className="h-7 w-7" />
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
                    twilioStatus?.configured
                      ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70"
                      : "bg-slate-100 dark:bg-white/5 text-[#625b7e] dark:text-[#a29bc2] border-[#e6e0f5] dark:border-white/10"
                  }`}
                >
                  {twilioStatus?.configured ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      <span>DB Configured</span>
                    </>
                  ) : (
                    <>
                      <Database className="h-3 w-3" />
                      <span>Tenant DB Setup</span>
                    </>
                  )}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="font-['Bricolage_Grotesque',sans-serif] text-2xl sm:text-[28px] font-bold text-[#150f26] dark:text-white tracking-tight">
                Connect with Twilio
              </h2>
              <p className="text-sm text-[#625b7e] dark:text-[#a29bc2] leading-relaxed">
                Configure your hospital&apos;s Twilio credentials, webhook URL, and neural voice directly into PostgreSQL per tenant, then place real cellular test calls.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#f5fbf9] dark:bg-white/[0.04] border border-emerald-100 dark:border-white/10">
                <div className="text-[11px] font-bold text-[#150f26] dark:text-white flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Per-Tenant DB</span>
                </div>
                <p className="text-[11px] text-[#625b7e] dark:text-[#9a93b8] mt-0.5">No .env needed</p>
              </div>
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#f5fbf9] dark:bg-white/[0.04] border border-emerald-100 dark:border-white/10">
                <div className="text-[11px] font-bold text-[#150f26] dark:text-white flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Full Pipeline</span>
                </div>
                <p className="text-[11px] text-[#625b7e] dark:text-[#9a93b8] mt-0.5">Triage &amp; booking</p>
              </div>
              <div className="px-3.5 py-2.5 rounded-2xl bg-[#f5fbf9] dark:bg-white/[0.04] border border-emerald-100 dark:border-white/10">
                <div className="text-[11px] font-bold text-[#150f26] dark:text-white flex items-center gap-1.5">
                  <PhoneCall className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Live Test Call</span>
                </div>
                <p className="text-[11px] text-[#625b7e] dark:text-[#9a93b8] mt-0.5">
                  {twilioStatus?.phone_number || "Instant dial"}
                </p>
              </div>
            </div>
          </div>

          <div className="pt-7 mt-6 border-t border-[#ebe6f7] dark:border-white/10 flex items-center justify-between relative z-10">
            <span className="text-xs font-semibold text-[#625b7e] dark:text-[#a29bc2]">
              {twilioStatus?.configured
                ? `Active caller ID: ${twilioStatus.phone_number}`
                : "Enter credentials, save & test call"}
            </span>
            <span className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold text-xs shadow-md shadow-emerald-600/25 group-hover:translate-x-0.5 transition-transform">
              <span>Connect with Twilio</span>
              <ArrowRight className="h-4 w-4" />
            </span>
          </div>
        </button>
      </div>
    </div>
  );
};
