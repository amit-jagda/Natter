import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  Clock,
  Phone,
  UserCheck,
  RefreshCw,
  Search,
  X,
  FileText,
  Award,
  Loader2,
  Stethoscope,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  Calendar,
} from "lucide-react";
import { TenantData } from "@/types/onboarding";
import { apiClient } from "@/lib/api-client";

interface AnalyticsTabProps {
  tenant: TenantData | null;
  isOperator: boolean;
  showToast: (msg: string) => void;
  portalContainer?: HTMLElement | null;
}

interface DoctorDemand {
  name: string;
  specialty?: string;
  requests: number;
  fulfilled_count: number;
  fulfillment_rate: number;
  weekly_capacity: number;
  utilization_rate: number;
}

interface SlotDemand {
  slot: string;
  count: number;
}

interface TopIssue {
  category: string;
  severity: string;
  description: string;
  count: number;
}

interface DistributionItem {
  name: string;
  count: number;
  percentage: number;
}

interface DashboardMetrics {
  total_calls: number;
  completed_analyses: number;
  pending_analyses: number;
  resolution_rate: number;
  avg_agent_score: number;
  avg_duration_seconds: number;
  executive_summary?: string;
  summary_points?: string[];
  summary_highlights?: string[];
  date_range_label?: string;
  top_doctors: DoctorDemand[];
  slot_demands: SlotDemand[];
  agent_quality_scores: {
    correctness?: number;
    intent_understanding?: number;
    communication?: number;
    tool_usage?: number;
    policy_compliance?: number;
    overall?: number;
    [key: string]: number | undefined;
  };
  top_issues: TopIssue[];
  top_improvements: string[];
  language_distribution: DistributionItem[];
  sentiment_distribution: DistributionItem[];
}

interface CallListItem {
  id: string;
  session_id: string;
  caller_phone: string | null;
  patient_name?: string | null;
  channel: string;
  duration_seconds: number;
  started_at: string;
  status: string;
  analysis_status: "pending" | "completed" | "failed";
  transcript_preview: string;
  language?: string | null;
  sentiment?: string | null;
  resolution_status?: string | null;
  agent_score?: number | null;
  primary_intent?: string | null;
}

interface CallDetail {
  session: {
    id: string;
    session_id: string;
    caller_phone: string | null;
    dialed_number: string | null;
    channel: string;
    started_at: string;
    duration_seconds: number;
    status: string;
    analysis_status: string;
    transcript: string;
  };
  analysis?: {
    summary: string;
    primary_intent: string;
    secondary_intents: string[];
    sentiment: string;
    resolution_status: string;
    agent_score: number;
    scores: Record<string, number>;
    customer_satisfaction: number;
    language: string;
    escalation_required: boolean;
    issues: Array<{
      category: string;
      severity: string;
      description: string;
      evidence?: string;
      recommendation?: string;
    }>;
    improvements: string[];
    analyzed_at: string;
  };
  requests: Array<{
    id: string;
    request_type: string;
    requested_doctor_name?: string | null;
    requested_department?: string | null;
    requested_date?: string | null;
    requested_time_slot?: string | null;
    fulfilled: boolean;
    failure_reason?: string | null;
  }>;
}

// Compact SVG Donut Chart Component
const DonutPieChart: React.FC<{
  data: DistributionItem[];
  colors: string[];
  centerLabel: string;
}> = ({ data, colors, centerLabel }) => {
  const radius = 34;
  const circumference = 2 * Math.PI * radius; // ~213.63

  let cumulativeOffset = 0;
  const validData = data.filter((d) => d.count > 0);

  if (validData.length === 0) {
    return (
      <div className="flex items-center justify-center h-20 text-[12.5px] text-[#5B6B7F] bg-[#F6F9FC] rounded-[8px] border border-[#E3E8EE]">
        No data for selected time range
      </div>
    );
  }

  return (
    <div className="flex items-center gap-4">
      <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="transparent"
            stroke="#EEF2F6"
            strokeWidth="14"
          />
          {validData.map((item, idx) => {
            const strokeDash = (item.percentage / 100) * circumference;
            const strokeOffset = -cumulativeOffset;
            cumulativeOffset += strokeDash;
            const color = colors[idx % colors.length];

            return (
              <circle
                key={idx}
                cx="50"
                cy="50"
                r={radius}
                fill="transparent"
                stroke={color}
                strokeWidth="14"
                strokeDasharray={`${strokeDash} ${circumference}`}
                strokeDashoffset={strokeOffset}
                className="transition-all duration-500"
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center">
          <span className="text-[10px] font-semibold text-[#0A2540] leading-none">
            {centerLabel}
          </span>
        </div>
      </div>

      <div className="flex-1 space-y-1">
        {validData.map((item, idx) => {
          const color = colors[idx % colors.length];
          return (
            <div key={idx} className="flex items-center justify-between text-[12.5px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span className="truncate text-[#0A2540] font-medium">
                  {item.name}
                </span>
              </div>
              <span className="text-[11.5px] font-semibold text-[#5B6B7F] shrink-0 ml-1">
                {item.percentage}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const AnalyticsTab: React.FC<AnalyticsTabProps> = ({
  tenant: _tenant,
  isOperator: _isOperator,
  showToast,
  portalContainer,
}) => {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [calls, setCalls] = useState<CallListItem[]>([]);
  const [totalCalls, setTotalCalls] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMetrics, setLoadingMetrics] = useState(true);
  const [loadingCalls, setLoadingCalls] = useState(true);
  const [analyzingPending, setAnalyzingPending] = useState(false);

  // Time Range Filter: 'all', 'today', '7d', '30d', 'custom'
  const [timeRange, setTimeRange] = useState<string>("all");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [showCustomRangePicker, setShowCustomRangePicker] = useState<boolean>(false);

  // Search with backend debouncing
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Table filters & Pagination
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Selected Call Modal
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [callDetail, setCallDetail] = useState<CallDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Point-wise summary items
  const summaryPoints = React.useMemo(() => {
    if (metrics?.summary_points && metrics.summary_points.length > 0) {
      return metrics.summary_points;
    }
    if (metrics?.executive_summary) {
      const lines = metrics.executive_summary
        .split(/\n[•\-*]\s*|\n/)
        .map((s) => s.trim().replace(/^[•\-*]\s*/, ""))
        .filter((s) => s.length > 5);
      if (lines.length > 0) return lines;
      return [metrics.executive_summary];
    }
    return [
      "No call sessions have been analyzed yet for this period.",
      "Click 'Analyze Pending Calls' to generate point-wise intelligence.",
    ];
  }, [metrics]);

  // 350ms Debounce effect for backend search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchMetrics = useCallback(async () => {
    try {
      setLoadingMetrics(true);
      const params = new URLSearchParams();
      if (timeRange === "custom" && (startDate || endDate)) {
        if (startDate) params.set("start_date", startDate);
        if (endDate) params.set("end_date", endDate);
      } else {
        params.set("time_range", timeRange);
      }
      const res = await apiClient.get<DashboardMetrics>(
        `/api/v1/analytics/dashboard?${params.toString()}`
      );
      setMetrics(res);
    } catch (err: any) {
      console.error("Failed to load analytics metrics:", err);
      showToast("Unable to load analytics data.");
    } finally {
      setLoadingMetrics(false);
    }
  }, [timeRange, startDate, endDate, showToast]);

  const fetchCalls = useCallback(async () => {
    try {
      setLoadingCalls(true);
      const queryParams = new URLSearchParams({
        page: String(page),
        size: String(pageSize),
        analysis_status: statusFilter,
      });
      if (timeRange === "custom" && (startDate || endDate)) {
        if (startDate) queryParams.set("start_date", startDate);
        if (endDate) queryParams.set("end_date", endDate);
      } else {
        queryParams.set("time_range", timeRange);
      }
      if (debouncedSearch) {
        queryParams.set("search", debouncedSearch);
      }
      const res = await apiClient.get<{
        items: CallListItem[];
        total: number;
        total_pages?: number;
      }>(`/api/v1/analytics/calls?${queryParams.toString()}`);

      setCalls(res.items || []);
      setTotalCalls(res.total || 0);
      setTotalPages(res.total_pages || Math.max(1, Math.ceil((res.total || 0) / pageSize)));
    } catch (err: any) {
      console.error("Failed to fetch calls:", err);
    } finally {
      setLoadingCalls(false);
    }
  }, [page, pageSize, statusFilter, debouncedSearch, timeRange, startDate, endDate]);

  useEffect(() => {
    fetchMetrics();
  }, [fetchMetrics]);

  useEffect(() => {
    fetchCalls();
  }, [fetchCalls]);

  const handleAnalyzePending = async () => {
    try {
      setAnalyzingPending(true);
      const res = await apiClient.post<{
        total_pending_found: number;
        analyzed_count: number;
        failed_count: number;
        status?: string;
        message: string;
      }>("/api/v1/analytics/analyze-pending?limit=50");
      showToast(res.message);

      // Refresh immediately
      await Promise.all([fetchMetrics(), fetchCalls()]);

      // If background task is running, poll every 2.5s to stream updates until all are completed
      if (res.status === "processing" && res.total_pending_found > 0) {
        let attempts = 0;
        const interval = setInterval(async () => {
          attempts += 1;
          await Promise.all([fetchMetrics(), fetchCalls()]);
          if (attempts >= 6) {
            clearInterval(interval);
            setAnalyzingPending(false);
          }
        }, 2500);
      } else {
        setAnalyzingPending(false);
      }
    } catch (err: any) {
      console.error("Failed to analyze pending calls:", err);
      showToast("Failed to run analysis on pending calls.");
      setAnalyzingPending(false);
    }
  };

  const handleOpenDetail = async (callId: string) => {
    setSelectedCallId(callId);
    setLoadingDetail(true);
    setCallDetail(null);
    try {
      const res = await apiClient.get<CallDetail>(`/api/v1/analytics/calls/${callId}`);
      setCallDetail(res);
    } catch (err: any) {
      console.error("Failed to fetch call detail:", err);
      showToast("Failed to load call details.");
    } finally {
      setLoadingDetail(false);
    }
  };

  const scoreCategories = [
    { key: "correctness", label: "Medical & Factual Accuracy" },
    { key: "intent_understanding", label: "Intent Understanding" },
    { key: "communication", label: "Communication & Tone" },
    { key: "tool_usage", label: "Healthcare Tool Calling" },
    { key: "policy_compliance", label: "Policy Compliance" },
    { key: "overall", label: "Overall Quality Rating" },
  ];

  const pendingCount = metrics?.pending_analyses ?? 0;
  const hasAnalyses = (metrics?.completed_analyses ?? 0) > 0;

  // Single Global Header Control Bar mounted in the main page top header
  const headerActionsNode = (
    <div className="flex items-center gap-2 flex-wrap">
      {/* Time Range Selector */}
      <div className="inline-flex items-center bg-[#F6F9FC] p-0.5 rounded-[8px] border border-[#E3E8EE] text-[12.5px] relative">
        <button
          type="button"
          onClick={() => {
            setTimeRange("all");
            setStartDate("");
            setEndDate("");
            setShowCustomRangePicker(false);
            setPage(1);
          }}
          className={`px-2.5 py-1 rounded-[6px] font-medium transition cursor-pointer ${
            timeRange === "all"
              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)] font-semibold"
              : "text-[#5B6B7F] hover:text-[#0A2540]"
          }`}
        >
          All Time
        </button>
        <button
          type="button"
          onClick={() => {
            setTimeRange("today");
            setStartDate("");
            setEndDate("");
            setShowCustomRangePicker(false);
            setPage(1);
          }}
          className={`px-2.5 py-1 rounded-[6px] font-medium transition cursor-pointer ${
            timeRange === "today"
              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)] font-semibold"
              : "text-[#5B6B7F] hover:text-[#0A2540]"
          }`}
        >
          Today
        </button>
        <button
          type="button"
          onClick={() => {
            setTimeRange("7d");
            setStartDate("");
            setEndDate("");
            setShowCustomRangePicker(false);
            setPage(1);
          }}
          className={`px-2.5 py-1 rounded-[6px] font-medium transition cursor-pointer ${
            timeRange === "7d"
              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)] font-semibold"
              : "text-[#5B6B7F] hover:text-[#0A2540]"
          }`}
        >
          7 Days
        </button>
        <button
          type="button"
          onClick={() => {
            setTimeRange("30d");
            setStartDate("");
            setEndDate("");
            setShowCustomRangePicker(false);
            setPage(1);
          }}
          className={`px-2.5 py-1 rounded-[6px] font-medium transition cursor-pointer ${
            timeRange === "30d"
              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)] font-semibold"
              : "text-[#5B6B7F] hover:text-[#0A2540]"
          }`}
        >
          30 Days
        </button>
        <button
          type="button"
          onClick={() => setShowCustomRangePicker(!showCustomRangePicker)}
          className={`px-2.5 py-1 rounded-[6px] font-medium transition cursor-pointer inline-flex items-center gap-1 ${
            timeRange === "custom"
              ? "bg-white text-[#3B30C4] shadow-[0_1px_2px_rgba(10,37,64,0.06)] font-semibold"
              : "text-[#5B6B7F] hover:text-[#0A2540]"
          }`}
          title="Filter by custom date range"
        >
          <Calendar className="h-3 w-3" />
          <span>{timeRange === "custom" && startDate && endDate ? `${startDate} ~ ${endDate}` : "Custom"}</span>
        </button>

        {/* Custom Date Range Popover */}
        {showCustomRangePicker && (
          <div className="absolute right-0 top-full mt-2 z-50 bg-white border border-[#E3E8EE] rounded-[12px] p-3.5 shadow-xl w-72 space-y-2.5 text-[12.5px]">
            <div className="flex items-center justify-between pb-1.5 border-b border-[#EEF2F6]">
              <span className="font-semibold text-[#0A2540]">Filter by Custom Dates</span>
              <button
                type="button"
                onClick={() => setShowCustomRangePicker(false)}
                className="text-[#6B7A8C] hover:text-[#0A2540] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-2">
              <div>
                <label className="text-[11px] font-semibold text-[#5B6B7F] block mb-1">
                  Start Date (From)
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="hva-in !h-[34px] text-[12.5px]"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#5B6B7F] block mb-1">
                  End Date (To)
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="hva-in !h-[34px] text-[12.5px]"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setStartDate("");
                  setEndDate("");
                  setTimeRange("all");
                  setShowCustomRangePicker(false);
                  setPage(1);
                }}
                className="hva-btn hva-btn-ghost !h-[30px] !px-2.5 !text-[12px]"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  if (startDate || endDate) {
                    setTimeRange("custom");
                    setShowCustomRangePicker(false);
                    setPage(1);
                  }
                }}
                disabled={!startDate && !endDate}
                className="hva-btn !h-[30px] !px-3 !text-[12px]"
              >
                Apply Range
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Refresh Button */}
      <button
        type="button"
        onClick={() => {
          fetchMetrics();
          fetchCalls();
        }}
        disabled={loadingMetrics || loadingCalls}
        className="hva-btn hva-btn-ghost"
        title="Refresh data"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${loadingMetrics ? "animate-spin text-[#5144E0]" : ""}`} />
        <span>Refresh</span>
      </button>

      {/* Single Batch Analyze Pending Button */}
      <button
        type="button"
        onClick={handleAnalyzePending}
        disabled={analyzingPending || pendingCount === 0}
        className={pendingCount > 0 ? "hva-btn" : "hva-btn hva-btn-ghost"}
      >
        {analyzingPending ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Analyzing...</span>
          </>
        ) : pendingCount > 0 ? (
          <>
            <FileText className="h-3.5 w-3.5" />
            <span>Analyze Pending ({pendingCount})</span>
          </>
        ) : (
          <>
            <CheckCircle2 className="h-3.5 w-3.5 text-[#0B6B4A]" />
            <span>All Analyzed</span>
          </>
        )}
      </button>
    </div>
  );

  return (
    <div className="space-y-4 pb-4 font-sans">
      {/* Portaled Header Buttons into main page header */}
      {portalContainer ? createPortal(headerActionsNode, portalContainer) : (
        <div className="flex justify-end">{headerActionsNode}</div>
      )}

      {/* =========================================================================
          KPI TILES (Top Row — Matches Overview visual rhythm)
          ========================================================================= */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="hva-card">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#5B6B7F]">
            <span>Total calls</span>
            <Phone className="h-4 w-4 text-[#5144E0]" strokeWidth={1.8} />
          </div>
          <div className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] mt-1.5 leading-tight">
            {loadingMetrics ? "—" : metrics?.total_calls ?? 0}
          </div>
          <div className="mt-2">
            <span className="hva-tag hva-tag-v py-[1px] px-[7px]">
              {metrics?.completed_analyses ?? 0} analyzed · {metrics?.pending_analyses ?? 0} pending
            </span>
          </div>
        </div>

        <div className="hva-card">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#5B6B7F]">
            <span>Resolution rate</span>
            <UserCheck className="h-4 w-4 text-[#0B6B4A]" strokeWidth={1.8} />
          </div>
          <div className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] mt-1.5 leading-tight">
            {loadingMetrics ? "—" : hasAnalyses ? `${metrics?.resolution_rate}%` : "—"}
          </div>
          <div className="mt-2">
            <span className={`hva-tag ${hasAnalyses ? "" : "hva-tag-n"} py-[1px] px-[7px]`}>
              Resolved autonomously
            </span>
          </div>
        </div>

        <div className="hva-card">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#5B6B7F]">
            <span>Quality rating</span>
            <Award className="h-4 w-4 text-[#9A5200]" strokeWidth={1.8} />
          </div>
          <div className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] mt-1.5 leading-tight flex items-baseline gap-1">
            <span>{loadingMetrics ? "—" : hasAnalyses ? `${metrics?.avg_agent_score}` : "—"}</span>
            {hasAnalyses && <span className="text-[14px] font-semibold text-[#5B6B7F]">/ 10</span>}
          </div>
          <div className="mt-2">
            <span className="hva-tag hva-tag-w py-[1px] px-[7px]">
              Average evaluation score
            </span>
          </div>
        </div>

        <div className="hva-card">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#5B6B7F]">
            <span>Avg. duration</span>
            <Clock className="h-4 w-4 text-[#0891B2]" strokeWidth={1.8} />
          </div>
          <div className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] mt-1.5 leading-tight">
            {loadingMetrics ? "—" : `${metrics?.avg_duration_seconds ?? 0}s`}
          </div>
          <div className="mt-2">
            <span className="hva-tag hva-tag-n py-[1px] px-[7px]">
              Call turnaround time
            </span>
          </div>
        </div>
      </div>

      {/* =========================================================================
          EXECUTIVE CALL INTELLIGENCE SUMMARY CARD (Pure White, Clean Brief)
          ========================================================================= */}
      <div className="hva-card space-y-3.5">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#EEF2F6]">
          <div className="border-l-[3px] border-[#5144E0] pl-3">
            <h2 className="text-[14px] font-semibold text-[#0A2540] leading-tight">
              Executive call intelligence &amp; summary
            </h2>
            <p className="text-[12.5px] text-[#5B6B7F] mt-0.5">
              Operational findings across analyzed voice agent conversations
            </p>
          </div>
          <span className="hva-tag hva-tag-v shrink-0">
            {metrics?.date_range_label || "All Time"}
          </span>
        </div>

        {loadingMetrics ? (
          <div className="py-3 flex items-center gap-2 text-[13px] text-[#5B6B7F]">
            <Loader2 className="h-4 w-4 animate-spin text-[#5144E0]" />
            <span>Synthesizing executive intelligence across call records...</span>
          </div>
        ) : (
          <div
            className={`grid gap-2.5 ${
              summaryPoints.length > 1 ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
            }`}
          >
            {summaryPoints.map((point, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2.5 p-3 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] text-[13px] text-[#0A2540]"
              >
                <span className="inline-flex items-center justify-center w-[22px] h-[22px] rounded-[6px] bg-[#EEF0FF] text-[#3B30C4] text-[11px] font-semibold shrink-0 mt-0.5">
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <span className="leading-relaxed text-[#425466]">{point}</span>
              </div>
            ))}
          </div>
        )}

        {metrics?.summary_highlights && metrics.summary_highlights.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#EEF2F6]">
            <span className="text-[11.5px] font-semibold text-[#6B7A8C] mr-1">
              Highlights
            </span>
            {metrics.summary_highlights.map((highlight, idx) => (
              <span key={idx} className="hva-tag hva-tag-n">
                {highlight}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* =========================================================================
          3-CARD INSIGHT GRID
          ========================================================================= */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Doctor Inquiries & Capacity */}
        <div className="hva-card flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Stethoscope className="h-4 w-4 text-[#5144E0]" strokeWidth={1.8} />
                <h3 className="text-[14px] font-semibold text-[#0A2540]">
                  Doctor inquiries &amp; capacity
                </h3>
              </div>
              <span className="text-[12px] text-[#6B7A8C]">Roster</span>
            </div>

            {metrics?.top_doctors && metrics.top_doctors.length > 0 ? (
              <div className="space-y-2">
                {metrics.top_doctors.slice(0, 4).map((doc, idx) => (
                  <div key={idx} className="p-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE]">
                    <div className="flex items-center justify-between text-[13px]">
                      <div className="min-w-0 pr-2">
                        <span className="font-semibold text-[#0A2540] block truncate">
                          {doc.name}
                        </span>
                        <span className="text-[11.5px] text-[#5B6B7F] block truncate">
                          {doc.specialty || "Specialist"} · {doc.weekly_capacity} shifts/wk
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-[12px] font-semibold text-[#3B30C4] block">
                          {doc.requests} {doc.requests === 1 ? "call" : "calls"}
                        </span>
                        <span className="text-[11px] text-[#0B6B4A] font-medium">
                          {doc.fulfillment_rate}% fulfilled
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-[13px] text-[#5B6B7F]">
                No doctor inquiries recorded yet.
              </div>
            )}
          </div>
        </div>

        {/* Card 2: Call Breakdown (Pie Charts) */}
        <div className="hva-card flex flex-col justify-between">
          <div>
            <h3 className="text-[14px] font-semibold text-[#0A2540] mb-3">
              Call breakdown
            </h3>

            <div className="space-y-3">
              <div>
                <span className="text-[12px] font-semibold text-[#5B6B7F] block mb-1">
                  Languages
                </span>
                <DonutPieChart
                  data={metrics?.language_distribution || []}
                  colors={["#5144E0", "#F59E0B", "#0B6B4A", "#0891B2"]}
                  centerLabel="Lang"
                />
              </div>

              <div className="pt-2.5 border-t border-[#EEF2F6]">
                <span className="text-[12px] font-semibold text-[#5B6B7F] block mb-1">
                  Caller sentiment
                </span>
                <DonutPieChart
                  data={metrics?.sentiment_distribution || []}
                  colors={["#0B6B4A", "#5144E0", "#B91C1C", "#F59E0B"]}
                  centerLabel="Mood"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Card 3: Quality Scorecard */}
        <div className="hva-card flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-3">
              <Award className="h-4 w-4 text-[#5144E0]" strokeWidth={1.8} />
              <h3 className="text-[14px] font-semibold text-[#0A2540]">
                Quality scorecard
              </h3>
            </div>

            {hasAnalyses ? (
              <div className="space-y-2.5">
                {scoreCategories.map((cat) => {
                  const score = metrics?.agent_quality_scores?.[cat.key] ?? 0;
                  const pct = Math.min(score * 10, 100);
                  const color =
                    score >= 9.0 ? "bg-[#0B6B4A]" : score >= 7.5 ? "bg-[#5144E0]" : "bg-[#F59E0B]";

                  return (
                    <div key={cat.key} className="space-y-1">
                      <div className="flex items-center justify-between text-[12.5px]">
                        <span className="text-[#425466] truncate">{cat.label}</span>
                        <span className="font-semibold text-[#0A2540] shrink-0 ml-2">
                          {score > 0 ? `${score.toFixed(1)}/10` : "—"}
                        </span>
                      </div>
                      <div className="w-full bg-[#EEF2F6] rounded-full h-[6px] overflow-hidden">
                        <div className={`${color} h-[6px] rounded-full`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-8 text-center text-[13px] text-[#5B6B7F]">
                Quality ratings will appear once calls are analyzed.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* =========================================================================
          CALLS HISTORY TABLE CARD (.hva-card + .th / .tr clean styling)
          ========================================================================= */}
      <div className="hva-card !p-0 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-[18px] py-3.5 border-b border-[#E3E8EE]">
          <div>
            <h3 className="text-[14px] font-semibold text-[#0A2540]">
              Call history ({totalCalls})
            </h3>
            <p className="text-[12.5px] text-[#5B6B7F]">
              Click any call to inspect dialogue transcript and evaluation details.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 h-[36px] px-3 rounded-[8px] border border-[#D5DCE5] bg-white w-full sm:w-[220px] focus-within:border-[#5144E0]">
              <Search className="h-3.5 w-3.5 text-[#6B7A8C] shrink-0" />
              <input
                type="text"
                placeholder="Search phone, ID, transcript..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="flex-1 min-w-0 bg-transparent text-[13px] text-[#0A2540] placeholder-[#6B7A8C] focus:outline-none"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="hva-in !w-auto !h-[36px] text-[13px] cursor-pointer"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="completed">Completed</option>
            </select>

            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="hva-in !w-auto !h-[36px] text-[13px] cursor-pointer"
            >
              <option value={10}>10 / page</option>
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>
        </div>

        <div className="px-[18px] py-2 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[740px]">
            <thead>
              <tr className="h-[36px] text-[12px] font-semibold text-[#6B7A8C] bg-[#F6F9FC]">
                <th className="pl-3 rounded-l-[8px]">Patient</th>
                <th>Phone</th>
                <th>Session ID</th>
                <th>Duration</th>
                <th>Language</th>
                <th>Score</th>
                <th>Status</th>
                <th className="pr-3 text-right rounded-r-[8px]">Details</th>
              </tr>
            </thead>
            <tbody>
              {loadingCalls ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[13px] text-[#5B6B7F]">
                    <Loader2 className="h-4 w-4 animate-spin mx-auto mb-1.5 text-[#5144E0]" />
                    Searching call records...
                  </td>
                </tr>
              ) : calls.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[13px] text-[#5B6B7F]">
                    No calls match current filters.
                  </td>
                </tr>
              ) : (
                calls.map((call) => (
                  <tr
                    key={call.id}
                    onClick={() => handleOpenDetail(call.id)}
                    className="h-[52px] border-t border-[#EEF2F6] text-[13.5px] hover:bg-[#F6F9FC]/70 cursor-pointer transition-colors"
                  >
                    <td className="pl-3 font-semibold text-[#0A2540]">
                      <div className="flex items-center gap-2">
                        <span className="w-[28px] h-[28px] rounded-full bg-[#EEF0FF] text-[#3B30C4] flex items-center justify-center text-[12px] font-semibold shrink-0">
                          {(call.patient_name || "P").charAt(0).toUpperCase()}
                        </span>
                        <span className="truncate max-w-[140px]">{call.patient_name || "Patient"}</span>
                      </div>
                    </td>
                    <td className="font-mono text-[12.5px] text-[#0A2540]">
                      {call.caller_phone || "—"}
                    </td>
                    <td className="font-mono text-[12px] text-[#5B6B7F] truncate max-w-[130px]">
                      {call.session_id}
                    </td>
                    <td className="text-[#425466]">
                      {call.duration_seconds}s
                    </td>
                    <td>
                      {call.language ? (
                        <span className="hva-tag hva-tag-v">{call.language}</span>
                      ) : (
                        <span className="text-[#6B7A8C]">—</span>
                      )}
                    </td>
                    <td className="font-semibold text-[#0A2540]">
                      {call.agent_score ? (
                        <span className="text-[#0B6B4A]">
                          {call.agent_score.toFixed(1)}
                        </span>
                      ) : (
                        <span className="text-[#6B7A8C]">—</span>
                      )}
                    </td>
                    <td>
                      {call.analysis_status === "completed" ? (
                        <span className="hva-tag">Completed</span>
                      ) : (
                        <span className="hva-tag hva-tag-w">Pending</span>
                      )}
                    </td>
                    <td className="pr-3 text-right">
                      <span className="text-[12.5px] text-[#3B30C4] font-medium inline-flex items-center gap-0.5">
                        Inspect
                        <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Full Pagination Bar */}
        <div className="flex items-center justify-between border-t border-[#EEF2F6] px-[18px] py-3">
          <span className="text-[12.5px] text-[#5B6B7F]">
            Showing {totalCalls > 0 ? (page - 1) * pageSize + 1 : 0} –{" "}
            {Math.min(page * pageSize, totalCalls)} of {totalCalls} calls
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="hva-btn hva-btn-ghost !h-[30px] !px-2.5 !text-[12px]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>
            <span className="text-[12.5px] font-medium text-[#0A2540] px-1">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="hva-btn hva-btn-ghost !h-[30px] !px-2.5 !text-[12px]"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* =========================================================================
          CALL DETAIL MODAL
          ========================================================================= */}
      {selectedCallId &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-[#0A2540]/45 backdrop-blur-[3px] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E3E8EE] rounded-[14px] w-full max-w-xl max-h-[85vh] overflow-hidden flex flex-col shadow-2xl">
            <div className="px-5 py-4 border-b border-[#EEF2F6] flex items-center justify-between">
              <div>
                <h3 className="font-bold text-[15px] text-[#0A2540]">
                  Call Inspection &amp; Transcript
                </h3>
                <p className="text-[12px] text-[#5B6B7F] mt-0.5 font-mono">
                  {callDetail?.session.session_id} · {callDetail?.session.duration_seconds}s
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedCallId(null)}
                className="p-1.5 rounded-[8px] hover:bg-[#F6F9FC] text-[#6B7A8C] hover:text-[#0A2540] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {loadingDetail ? (
                <div className="py-8 text-center text-[13px] text-[#5B6B7F]">
                  <Loader2 className="h-4 w-4 animate-spin mx-auto mb-1.5 text-[#5144E0]" />
                  Loading details...
                </div>
              ) : callDetail ? (
                <>
                  {callDetail.analysis && (
                    <div className="p-3.5 rounded-[10px] bg-[#EEF0FF] border border-[#D4D0FA] space-y-1.5">
                      <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#3B30C4]">
                        <span>SUMMARY</span>
                        <span>Language: {callDetail.analysis.language}</span>
                      </div>
                      <p className="text-[13px] text-[#0A2540] leading-relaxed">
                        {callDetail.analysis.summary}
                      </p>
                      <div className="flex items-center gap-2 text-[12px] text-[#425466] pt-0.5">
                        <span>Score: {callDetail.analysis.agent_score}/10</span>
                        <span>·</span>
                        <span className="capitalize">{callDetail.analysis.resolution_status}</span>
                        <span>·</span>
                        <span className="capitalize">{callDetail.analysis.sentiment}</span>
                      </div>
                    </div>
                  )}

                  {callDetail.requests && callDetail.requests.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="hva-lbl">Patient inquiries</span>
                      {callDetail.requests.map((req, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] text-[13px] flex items-center justify-between"
                        >
                          <div>
                            <span className="font-semibold text-[#0A2540]">
                              {req.requested_doctor_name || "Doctor Consultation"}
                            </span>
                            <span className="text-[12px] text-[#5B6B7F] ml-2">
                              {req.requested_time_slot || "Not specified"}
                            </span>
                          </div>
                          <span className={`hva-tag ${req.fulfilled ? "" : "hva-tag-r"}`}>
                            {req.fulfilled ? "Fulfilled" : "Unfulfilled"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {callDetail.analysis?.issues && callDetail.analysis.issues.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="hva-lbl flex items-center gap-1.5 text-[#9A5200]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>Feedback / Issue</span>
                      </span>
                      {callDetail.analysis.issues.map((iss, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-[8px] bg-[#FFF3E0] border border-[#FCD34D] text-[12.5px] space-y-1"
                        >
                          <p className="font-medium text-[#0A2540]">{iss.description}</p>
                          {iss.evidence && (
                            <div className="font-mono text-[11px] text-[#5B6B7F] italic">
                              &quot;{iss.evidence}&quot;
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <span className="hva-lbl flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5 text-[#5144E0]" />
                      <span>Dialogue transcript</span>
                    </span>
                    <div className="p-3.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] font-mono text-[12px] whitespace-pre-wrap leading-relaxed text-[#0A2540] max-h-48 overflow-y-auto">
                      {callDetail.session.transcript || "No dialogue recorded."}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
