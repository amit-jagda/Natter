import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/api-client";

interface UnresolvedCallsTabProps {
  showToast: (msg: string) => void;
  portalContainer?: HTMLElement | null;
}

interface UnresolvedCallItem {
  id: string;
  session_id: string;
  caller_phone: string | null;
  patient_name?: string | null;
  channel: string;
  duration_seconds: number;
  started_at: string;
  status: string;
  analysis_status: "pending" | "completed" | "failed";
  unresolved_reason: "time_exceeded" | "ai_not_understood" | "escalated" | "incomplete" | string;
  unresolved_reason_label: string;
  user_queries: string[];
  last_user_query?: string | null;
  summary?: string | null;
  resolution_status?: string | null;
  primary_intent?: string | null;
  language?: string | null;
  staff_resolved: boolean;
  staff_note?: string | null;
}

interface UnresolvedCallListResponse {
  items: UnresolvedCallItem[];
  total: number;
  page: number;
  size: number;
  total_pages: number;
  reason_counts: Record<string, number>;
}

interface CallDetailResponse {
  session: {
    id: string;
    session_id: string;
    caller_phone: string | null;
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
    sentiment: string;
    resolution_status: string;
    agent_score: number;
    language: string;
    issues: Array<{
      category: string;
      severity: string;
      description: string;
      evidence?: string;
      recommendation?: string;
    }>;
    improvements: string[];
  } | null;
  requests: Array<{
    id: string;
    request_type: string;
    requested_doctor_name?: string | null;
    requested_date?: string | null;
    requested_time_slot?: string | null;
    fulfilled: boolean;
    failure_reason?: string | null;
  }>;
}

const REASON_FILTERS = [
  { id: "all", label: "All Unresolved" },
  { id: "time_exceeded", label: "Time Exceeded / Dropped" },
  { id: "ai_not_understood", label: "AI Could Not Understand" },
  { id: "escalated", label: "Escalated" },
  { id: "incomplete", label: "Incomplete Query" },
];

const reasonBadgeStyle = (reason: string) => {
  switch (reason) {
    case "time_exceeded":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "ai_not_understood":
      return "bg-rose-50 text-rose-700 border-rose-200";
    case "escalated":
      return "bg-violet-50 text-violet-700 border-violet-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
};

const formatDuration = (sec: number) => {
  if (!sec || sec <= 0) return "0s";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
};

const formatDateTime = (iso: string) => {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
};

const parseTranscriptLines = (transcript: string) => {
  if (!transcript) return [];
  return transcript
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(":");
      if (idx > 0 && idx < 20) {
        const speaker = line.slice(0, idx).trim();
        const text = line.slice(idx + 1).trim();
        const isCaller = ["caller", "patient", "user"].includes(speaker.toLowerCase());
        return { speaker, text, isCaller };
      }
      return { speaker: "Note", text: line, isCaller: false };
    });
};

export const UnresolvedCallsTab: React.FC<UnresolvedCallsTabProps> = ({
  showToast,
  portalContainer,
}) => {
  const [items, setItems] = useState<UnresolvedCallItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [totalPages, setTotalPages] = useState(1);
  const [reasonCounts, setReasonCounts] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(true);

  // Backend filter states
  const [reasonFilter, setReasonFilter] = useState("all");
  const [reviewStatus, setReviewStatus] = useState<"all" | "open" | "reviewed">("open");
  const [timeRange, setTimeRange] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Detail modal state
  const [selectedCall, setSelectedCall] = useState<UnresolvedCallItem | null>(null);
  const [callDetail, setCallDetail] = useState<CallDetailResponse | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isUpdatingResolve, setIsUpdatingResolve] = useState(false);
  const [staffNote, setStaffNote] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchUnresolvedCalls = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        size: String(size),
        reason: reasonFilter,
        review_status: reviewStatus,
        time_range: timeRange,
      });
      if (debouncedSearch) {
        params.set("search", debouncedSearch);
      }
      const data = await apiClient.get<UnresolvedCallListResponse>(
        `/api/v1/analytics/unresolved-calls?${params.toString()}`
      );
      setItems(data.items || []);
      setTotal(data.total || 0);
      setTotalPages(data.total_pages || 1);
      setReasonCounts(data.reason_counts || {});
    } catch (err) {
      console.error("Failed to fetch unresolved calls", err);
      showToast("Failed to load unresolved calls");
    } finally {
      setIsLoading(false);
    }
  }, [page, size, reasonFilter, reviewStatus, timeRange, debouncedSearch, showToast]);

  useEffect(() => {
    fetchUnresolvedCalls();
  }, [fetchUnresolvedCalls]);

  const openCallDetail = async (call: UnresolvedCallItem) => {
    setSelectedCall(call);
    setStaffNote(call.staff_note || "");
    setCallDetail(null);
    setIsLoadingDetail(true);
    try {
      const detail = await apiClient.get<CallDetailResponse>(`/api/v1/analytics/calls/${call.id}`);
      setCallDetail(detail);
    } catch (err) {
      console.error("Failed to load call detail", err);
      showToast("Failed to load call conversation");
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleRunAnalysis = async () => {
    if (!selectedCall) return;
    setIsAnalyzing(true);
    try {
      const detail = await apiClient.post<CallDetailResponse>(
        `/api/v1/analytics/analyze/${selectedCall.id}`,
        {}
      );
      setCallDetail(detail);
      showToast("AI call analysis completed");
      fetchUnresolvedCalls();
    } catch {
      showToast("Could not analyze call right now");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleToggleResolve = async (
    resolved: boolean,
    targetCall?: UnresolvedCallItem,
    closeModalOnSuccess = true
  ) => {
    const callObj = targetCall || selectedCall;
    if (!callObj) return;
    setIsUpdatingResolve(true);
    try {
      await apiClient.post(`/api/v1/analytics/unresolved-calls/${callObj.id}/resolve`, {
        resolved,
        staff_note: targetCall ? callObj.staff_note || "" : staffNote,
      });
      showToast(resolved ? "Marked as resolved by staff" : "Re-opened for follow-up");
      if (closeModalOnSuccess && selectedCall?.id === callObj.id) {
        setSelectedCall(null);
      } else if (selectedCall?.id === callObj.id) {
        setSelectedCall((prev) =>
          prev ? { ...prev, staff_resolved: resolved, staff_note: staffNote } : null
        );
      }
      await fetchUnresolvedCalls();
    } catch (err) {
      console.error("Failed to update resolution status", err);
      showToast("Failed to update resolution status");
    } finally {
      setIsUpdatingResolve(false);
    }
  };

  const headerActions = (
    <button
      type="button"
      onClick={fetchUnresolvedCalls}
      disabled={isLoading}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-[#E3E8EE] bg-white text-[13px] font-medium text-[#0A2540] hover:bg-[#F7F9FC] transition-colors disabled:opacity-60"
    >
      <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
      Refresh
    </button>
  );

  const transcriptLines = parseTranscriptLines(callDetail?.session?.transcript || "");

  return (
    <div className="space-y-4">
      {portalContainer && createPortal(headerActions, portalContainer)}

      <div className="bg-white rounded-[12px] border border-[#E3E8EE] overflow-hidden">
        {/* Clean Filter Bar matching Doctors Table */}
        <div className="p-4 border-b border-[#E3E8EE] grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
          <div className="relative sm:col-span-5">
            <Search className="w-4 h-4 text-[#8792A2] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search patient number, name, or query..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-[8px] border border-[#E3E8EE] bg-[#F6F9FC] text-[#0A2540] focus:outline-none focus:bg-white focus:border-[#635BFF]"
            />
          </div>

          <div className="sm:col-span-3">
            <select
              value={reasonFilter}
              onChange={(e) => {
                setReasonFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-xs rounded-[8px] border border-[#E3E8EE] bg-white text-[#0A2540]"
            >
              {REASON_FILTERS.map((rf) => (
                <option key={rf.id} value={rf.id}>
                  {rf.label} ({reasonCounts[rf.id] ?? 0})
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <select
              value={reviewStatus}
              onChange={(e) => {
                setReviewStatus(e.target.value as "all" | "open" | "reviewed");
                setPage(1);
              }}
              className="w-full px-3 py-2 text-xs rounded-[8px] border border-[#E3E8EE] bg-white text-[#0A2540]"
            >
              <option value="open">Open ({reasonCounts.open ?? 0})</option>
              <option value="reviewed">Resolved ({reasonCounts.reviewed ?? 0})</option>
              <option value="all">All Status</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <select
              value={timeRange}
              onChange={(e) => {
                setTimeRange(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 text-xs rounded-[8px] border border-[#E3E8EE] bg-white text-[#0A2540]"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>
          </div>
        </div>

        {/* Simple Doctors-Style Table */}
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center text-[#5B6B7F] gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-[#635BFF]" />
            <span className="text-xs">Loading unresolved calls...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center p-8 space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <h3 className="text-sm font-bold text-[#0A2540]">No unresolved calls found</h3>
            <p className="text-xs text-[#5B6B7F] max-w-md mx-auto">
              Calls that timed out, dropped mid-conversation, or could not be understood will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F9FC] border-b border-[#E3E8EE] text-[#5B6B7F] uppercase font-semibold text-[11px] tracking-wider">
                <tr>
                  <th className="py-3.5 px-5">Patient Number &amp; Name</th>
                  <th className="py-3.5 px-4">Reason</th>
                  <th className="py-3.5 px-4">What User Asked</th>
                  <th className="py-3.5 px-4">Duration &amp; Time</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F6]">
                {items.map((item) => {
                  const initial = (item.patient_name || "P").charAt(0).toUpperCase();
                  return (
                    <tr
                      key={item.id}
                      onClick={() => openCallDetail(item)}
                      className="hover:bg-[#F6F9FC] cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-[9px] bg-[#EEF0FF] text-[#3B30C4] font-bold grid place-items-center text-xs shrink-0">
                            {initial}
                          </div>
                          <div>
                            <div className="font-semibold text-[#0A2540]">
                              {item.caller_phone || "No phone number"}
                            </div>
                            <div className="text-[11px] text-[#5B6B7F]">
                              {item.patient_name || "Unknown Patient"}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-[#0A2540] font-medium">
                        {item.unresolved_reason_label}
                      </td>

                      <td className="py-3.5 px-4 max-w-[320px] text-[#425466]">
                        <p className="line-clamp-2 m-0">
                          {item.last_user_query || item.summary || "No speech captured"}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-medium text-[#0A2540]">
                          {formatDuration(item.duration_seconds)}
                        </div>
                        <div className="text-[11px] text-[#5B6B7F]">
                          {formatDateTime(item.started_at)}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="hva-tag">
                          {item.staff_resolved ? "Resolved" : "Open"}
                        </span>
                      </td>

                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          {!item.staff_resolved && (
                            <button
                              type="button"
                              disabled={isUpdatingResolve}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleResolve(true, item, false);
                              }}
                              className="px-2.5 py-1 rounded-[6px] border border-[#E3E8EE] bg-white text-[#0A2540] font-medium hover:bg-[#F6F9FC] disabled:opacity-50"
                            >
                              Mark Resolved
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openCallDetail(item);
                            }}
                            className="px-2.5 py-1 rounded-[6px] text-[#635BFF] font-medium hover:bg-[#EEF0FF]"
                          >
                            View
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Backend Pagination Footer */}
        <div className="px-5 py-3 border-t border-[#E3E8EE] bg-[#F6F9FC] flex flex-wrap items-center justify-between gap-3 text-xs text-[#5B6B7F]">
          <div className="flex items-center gap-2">
            <span>
              Page <strong className="text-[#0A2540]">{page}</strong> of{" "}
              <strong className="text-[#0A2540]">{totalPages}</strong> ({total} calls)
            </span>
            <select
              value={size}
              onChange={(e) => {
                setSize(Number(e.target.value));
                setPage(1);
              }}
              className="px-2 py-1 rounded border border-[#E3E8EE] bg-white text-xs text-[#0A2540]"
            >
              <option value={10}>10 / page</option>
              <option value={20}>20 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[#E3E8EE] bg-white text-[#0A2540] disabled:opacity-40 hover:bg-[#EEF2F6]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages || isLoading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[#E3E8EE] bg-white text-[#0A2540] disabled:opacity-40 hover:bg-[#EEF2F6]"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Detail Modal */}
      {selectedCall &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-[#0A2540]/40 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => setSelectedCall(null)}
          >
            <div
              className="bg-white rounded-[14px] border border-[#E3E8EE] shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-[#E3E8EE] flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-[16px] font-bold text-[#0A2540] m-0">
                      {selectedCall.caller_phone || "No phone number"}
                    </h3>
                    <span className="text-[13px] font-medium text-[#425466]">
                      ({selectedCall.patient_name || "Unknown Patient"})
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${reasonBadgeStyle(
                        selectedCall.unresolved_reason
                      )}`}
                    >
                      {selectedCall.unresolved_reason_label}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-[#697386] mt-1 mb-0">
                    {formatDateTime(selectedCall.started_at)} •{" "}
                    {formatDuration(selectedCall.duration_seconds)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCall(null)}
                  className="p-1.5 rounded-lg text-[#697386] hover:bg-[#F7F9FC]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-5 flex-1">
                {/* Caller Queries Summary */}
                <div className="bg-amber-50/70 border border-amber-200 rounded-[10px] p-3.5">
                  <div className="text-[12px] font-semibold text-amber-800 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5" />
                    What the Caller Talked About / Asked
                  </div>
                  {selectedCall.user_queries.length > 0 ? (
                    <ul className="space-y-1.5 m-0 pl-4 text-[13px] text-[#0A2540]">
                      {selectedCall.user_queries.map((q, idx) => (
                        <li key={idx}>{q}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[13px] text-[#697386] m-0">
                      No caller speech was captured before the call ended.
                    </p>
                  )}
                </div>

                {/* Full Conversation Transcript */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-[13px] font-semibold text-[#0A2540] m-0">
                      Full Call Conversation
                    </h4>
                    {callDetail?.session.analysis_status === "pending" && (
                      <button
                        type="button"
                        onClick={handleRunAnalysis}
                        disabled={isAnalyzing}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-[12px] font-medium bg-[#635BFF]/10 text-[#635BFF] hover:bg-[#635BFF]/20 disabled:opacity-50"
                      >
                        {isAnalyzing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        Run AI Analysis
                      </button>
                    )}
                  </div>

                  {isLoadingDetail ? (
                    <div className="py-8 flex justify-center">
                      <Loader2 className="w-5 h-5 animate-spin text-[#635BFF]" />
                    </div>
                  ) : transcriptLines.length === 0 ? (
                    <div className="p-4 rounded-[10px] bg-[#F7F9FC] text-[13px] text-[#697386]">
                      No transcript recorded for this call.
                    </div>
                  ) : (
                    <div className="space-y-2.5 bg-[#F7F9FC] rounded-[10px] p-3.5 border border-[#E3E8EE] max-h-[280px] overflow-y-auto">
                      {transcriptLines.map((line, i) => (
                        <div
                          key={i}
                          className={`flex flex-col ${line.isCaller ? "items-end" : "items-start"}`}
                        >
                          <span className="text-[10.5px] font-semibold text-[#697386] mb-0.5 px-1">
                            {line.speaker}
                          </span>
                          <div
                            className={`px-3 py-2 rounded-[10px] text-[13px] max-w-[85%] ${
                              line.isCaller
                                ? "bg-[#0A2540] text-white"
                                : "bg-white text-[#0A2540] border border-[#E3E8EE]"
                            }`}
                          >
                            {line.text}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* AI Analysis Findings */}
                {callDetail?.analysis && (
                  <div className="bg-[#F7F9FC] border border-[#E3E8EE] rounded-[10px] p-3.5 space-y-2">
                    <div className="text-[12px] font-semibold text-[#0A2540]">
                      AI Analysis Summary ({callDetail.analysis.resolution_status})
                    </div>
                    <p className="text-[13px] text-[#425466] m-0">
                      {callDetail.analysis.summary}
                    </p>
                    {callDetail.analysis.issues?.length > 0 && (
                      <div className="pt-1 space-y-1">
                        {callDetail.analysis.issues.map((iss, idx) => (
                          <div
                            key={idx}
                            className="text-[12px] text-rose-700 bg-rose-50 px-2.5 py-1.5 rounded border border-rose-200"
                          >
                            <strong>{iss.category}:</strong> {iss.description}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Staff Follow-up Action */}
                <div className="border-t border-[#E3E8EE] pt-4 space-y-2.5">
                  <label className="block text-[12.5px] font-semibold text-[#0A2540]">
                    Staff Follow-up Note
                  </label>
                  <textarea
                    rows={2}
                    value={staffNote}
                    onChange={(e) => setStaffNote(e.target.value)}
                    placeholder="Add note (e.g., Called patient back and booked 4 PM slot)..."
                    className="w-full px-3 py-2 text-[13px] rounded-[8px] border border-[#E3E8EE] bg-white text-[#0A2540] focus:outline-none focus:border-[#635BFF]"
                  />
                  <div className="flex items-center justify-end gap-2">
                    {selectedCall.staff_resolved ? (
                      <button
                        type="button"
                        disabled={isUpdatingResolve}
                        onClick={() => handleToggleResolve(false)}
                        className="px-3.5 py-2 rounded-[8px] border border-[#E3E8EE] text-[13px] font-medium text-[#0A2540] hover:bg-[#F7F9FC] disabled:opacity-50"
                      >
                        Re-open Call
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isUpdatingResolve}
                        onClick={() => handleToggleResolve(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-emerald-600 text-white text-[13px] font-medium hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isUpdatingResolve ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        Mark as Resolved
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
