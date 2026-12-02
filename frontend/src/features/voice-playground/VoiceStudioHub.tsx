import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Mic,
  PhoneCall,
  ArrowRight,
  Database,
  Sparkles,
  ShieldCheck,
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
    <div className="w-full space-y-4 font-sans">
      {/* Two Clean Option Cards matching Design System */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        {/* Card 1: Local Test */}
        <button
          type="button"
          onClick={() => handleSelectMode("local")}
          className="group relative text-left flex flex-col justify-between p-6 rounded-[12px] bg-white border border-[#E3E8EE] hover:border-[#5144E0] shadow-[0_1px_2px_rgba(10,37,64,0.03)] hover:shadow-[0_6px_20px_-6px_rgba(81,68,224,0.16)] transition-all duration-150 cursor-pointer"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="w-11 h-11 rounded-[10px] bg-[#5144E0] text-white flex items-center justify-center shadow-[0_1px_2px_rgba(81,68,224,0.4)]">
                <Mic className="h-5 w-5" strokeWidth={1.8} />
              </div>

              <span className="hva-tag hva-tag-v">
                Browser voice lab
              </span>
            </div>

            <div className="space-y-1.5">
              <h2 className="text-[18px] font-bold text-[#0A2540] tracking-[-0.015em]">
                Local Test
              </h2>
              <p className="text-[13.5px] text-[#425466] leading-relaxed">
                Launch the interactive browser simulator to test your AI receptionist with real-time mic audio, hands-free barge-in interruption, and live transcript telemetry.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div className="px-3 py-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE]">
                <div className="text-[12px] font-semibold text-[#0A2540] flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#5144E0]" />
                  <span>Auto Mirror</span>
                </div>
                <p className="text-[11.5px] text-[#5B6B7F] mt-0.5">En / Hi / Gu</p>
              </div>
              <div className="px-3 py-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE]">
                <div className="text-[12px] font-semibold text-[#0A2540] flex items-center gap-1.5">
                  <Mic className="h-3.5 w-3.5 text-[#5144E0]" />
                  <span>Instant Mic</span>
                </div>
                <p className="text-[11.5px] text-[#5B6B7F] mt-0.5">Zero carrier fee</p>
              </div>
              <div className="px-3 py-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE]">
                <div className="text-[12px] font-semibold text-[#0A2540] flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-[#5144E0]" />
                  <span>Full Tools</span>
                </div>
                <p className="text-[11.5px] text-[#5B6B7F] mt-0.5">Booking &amp; shifts</p>
              </div>
            </div>
          </div>

          <div className="pt-4 mt-5 border-t border-[#EEF2F6] flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[#5B6B7F]">
              Existing local simulator workspace
            </span>
            <span className="hva-btn group-hover:bg-[#4338CA]">
              <span>Open Local Test</span>
              <ArrowRight className="h-4 w-4" />
            </span>
          </div>
        </button>

        {/* Card 2: Connect with Twilio */}
        <button
          type="button"
          onClick={() => handleSelectMode("twilio")}
          className="group relative text-left flex flex-col justify-between p-6 rounded-[12px] bg-white border border-[#E3E8EE] hover:border-[#5144E0] shadow-[0_1px_2px_rgba(10,37,64,0.03)] hover:shadow-[0_6px_20px_-6px_rgba(81,68,224,0.16)] transition-all duration-150 cursor-pointer"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="w-11 h-11 rounded-[10px] bg-[#0B6B4A] text-white flex items-center justify-center shadow-[0_1px_2px_rgba(11,107,74,0.35)]">
                <PhoneCall className="h-5 w-5" strokeWidth={1.8} />
              </div>

              <span className={twilioStatus?.configured ? "hva-tag" : "hva-tag hva-tag-n"}>
                {twilioStatus?.configured ? "DB Configured" : "Tenant DB Setup"}
              </span>
            </div>

            <div className="space-y-1.5">
              <h2 className="text-[18px] font-bold text-[#0A2540] tracking-[-0.015em]">
                Connect with Twilio
              </h2>
              <p className="text-[13.5px] text-[#425466] leading-relaxed">
                Configure your hospital&apos;s Twilio credentials, webhook URL, and neural voice directly into PostgreSQL per tenant, then place real cellular test calls.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div className="px-3 py-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE]">
                <div className="text-[12px] font-semibold text-[#0A2540] flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5 text-[#0B6B4A]" />
                  <span>Per-Tenant DB</span>
                </div>
                <p className="text-[11.5px] text-[#5B6B7F] mt-0.5">No .env needed</p>
              </div>
              <div className="px-3 py-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE]">
                <div className="text-[12px] font-semibold text-[#0A2540] flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#0B6B4A]" />
                  <span>Full Pipeline</span>
                </div>
                <p className="text-[11.5px] text-[#5B6B7F] mt-0.5">Triage &amp; booking</p>
              </div>
              <div className="px-3 py-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE]">
                <div className="text-[12px] font-semibold text-[#0A2540] flex items-center gap-1.5">
                  <PhoneCall className="h-3.5 w-3.5 text-[#0B6B4A]" />
                  <span>Live Test Call</span>
                </div>
                <p className="text-[11.5px] text-[#5B6B7F] mt-0.5 truncate">
                  {twilioStatus?.phone_number || "Instant dial"}
                </p>
              </div>
            </div>
          </div>

          <div className="pt-4 mt-5 border-t border-[#EEF2F6] flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[#5B6B7F]">
              {twilioStatus?.configured
                ? `Active caller ID: ${twilioStatus.phone_number}`
                : "Enter credentials, save & test call"}
            </span>
            <span className="hva-btn">
              <span>Connect with Twilio</span>
              <ArrowRight className="h-4 w-4" />
            </span>
          </div>
        </button>
      </div>
    </div>
  );
};
