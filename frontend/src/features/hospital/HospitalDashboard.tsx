import React, { useState, useEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { useSearchParams, useNavigate, Link } from "react-router-dom";
import { useAuth } from "@/lib/auth-context";
import {
  Stethoscope,
  Phone,
  MapPin,
  Clock,
  Plus,
  Trash2,
  Edit3,
  Save,
  CheckCircle2,
  Loader2,
  AlertCircle,
  X,
  LogOut,
  Search,
  Calendar,
  List,
  User,
  Check,
  ShieldAlert,
  RefreshCw,
  Menu,
  ArrowUpRight,
  Activity,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { apiClient } from "@/lib/api-client";
import {
  DoctorItem,
  DoctorCreatePayload,
  DoctorAvailabilityItem,
  OperatingHoursItem,
  TenantData,
} from "@/types/onboarding";
import { VoiceStudioHub } from "@/features/voice-playground/VoiceStudioHub";
import { PatientsTab } from "./components/PatientsTab";
import { UsersTab } from "./components/UsersTab";
import { DutyRosterDashboard } from "./components/DutyRosterDashboard";
import { ConnectorsTab } from "./components/ConnectorsTab";
import { AnalyticsTab } from "./components/AnalyticsTab";
import { UnresolvedCallsTab } from "./components/UnresolvedCallsTab";
import { AgentConfigTab } from "./components/AgentConfigTab";
import { CustomSelect } from "@/components/ui/CustomSelect";

const DAYS_OF_WEEK = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const SLOT_DURATIONS = [15, 30, 45, 60];

type TabType = "dashboard" | "doctors" | "patients" | "users" | "voice" | "profile" | "connectors" | "analytics" | "unresolved" | "settings";

export const HospitalDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const isOperator = user?.role === "operator";
  const [searchParams, setSearchParams] = useSearchParams();

  // Map legacy 'test' parameter to 'voice'
  const rawTab = searchParams.get("tab");
  const initialTab: TabType =
    rawTab === "test"
      ? "voice"
      : (rawTab as TabType) || "dashboard";

  const [activeTab, setActiveTab] = useState<TabType>(initialTab);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isQuickJumpOpen, setIsQuickJumpOpen] = useState(false);
  const [quickJumpQuery, setQuickJumpQuery] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsQuickJumpOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setIsQuickJumpOpen(false);
        setIsMobileSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "test") {
      setActiveTab("voice");
    } else if (
      tabParam &&
      ["dashboard", "doctors", "patients", "users", "voice", "profile", "connectors", "analytics", "unresolved", "settings"].includes(tabParam)
    ) {
      setActiveTab(tabParam as TabType);
    }
  }, [searchParams]);

  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    setIsMobileSidebarOpen(false);
    setIsQuickJumpOpen(false);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", tab);
      if (tab !== "doctors") {
        next.delete("view");
        next.delete("date");
      }
      if (tab !== "voice") {
        next.delete("mode");
      }
      return next;
    });
  };

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const [tenant, setTenant] = useState<TenantData | null>(null);
  const [doctors, setDoctors] = useState<DoctorItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Profile Form State
  const [phoneNumber, setPhoneNumber] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("102");
  const [address, setAddress] = useState({
    street: "",
    city: "",
    state: "",
    postal_code: "",
  });
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [operatingHours, setOperatingHours] = useState<OperatingHoursItem[]>([]);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [holidays, setHolidays] = useState<number[]>([]);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [customShiftOpen, setCustomShiftOpen] = useState("09:00");
  const [customShiftClose, setCustomShiftClose] = useState("20:00");

  // Toast State
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [headerActionsPortalNode, setHeaderActionsPortalNode] = useState<HTMLElement | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };

  // Doctor Add/Edit Modal State
  const [showDoctorModal, setShowDoctorModal] = useState(false);
  const [editingDoctorId, setEditingDoctorId] = useState<string | null>(null);
  const [isSavingDoctor, setIsSavingDoctor] = useState(false);
  const [doctorFormError, setDoctorFormError] = useState<string | null>(null);
  const [doctorFormData, setDoctorFormData] = useState<{
    full_name: string;
    specialization: string;
    consultation_fee: number;
    slot_duration: number;
    availabilities: {
      day_of_week: number;
      start_time: string;
      end_time: string;
      is_active: boolean;
    }[];
  }>({
    full_name: "",
    specialization: "General Physician",
    consultation_fee: 500,
    slot_duration: 15,
    availabilities: Array.from({ length: 7 }, (_, i) => ({
      day_of_week: i,
      start_time: "09:00",
      end_time: "18:00",
      is_active: i < 6, // Mon to Sat active
    })),
  });

  // Helper to format Date as YYYY-MM-DD
  const formatDateToYMD = (d: Date): string => {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  };

  // Helper to parse Date from YYYY-MM-DD
  const parseYMDToDate = (ymdStr: string | null): Date => {
    if (ymdStr) {
      const parts = ymdStr.split("-").map(Number);
      if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
        return new Date(parts[0], parts[1] - 1, parts[2]);
      }
    }
    return new Date();
  };

  // Doctor Filter & View Mode State (Synced with URL search params so refresh preserves calendar/dashboard view)
  const rawView = searchParams.get("view");
  const [doctorViewMode, setDoctorViewMode] = useState<"calendar" | "table">(
    rawView === "calendar" ? "calendar" : "table"
  );
  const [selectedRosterDate, setSelectedRosterDate] = useState<Date>(() =>
    parseYMDToDate(searchParams.get("date"))
  );
  const [doctorLeaves, setDoctorLeaves] = useState<{ [doctorId: string]: number[] }>(() => {
    try {
      const saved = localStorage.getItem("natter_hospital_doctor_leaves");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch (e) {
      console.error("Failed to load doctor leaves from localStorage:", e);
    }
    return {
      "doc-shah": [12, 19],
      "doc-mehta": [26],
    };
  });
  const [doctorModalLeaves, setDoctorModalLeaves] = useState<number[]>([]);
  const [selectedModalDayIndex, setSelectedModalDayIndex] = useState<number>(0);

  // Sync doctor leaves to localStorage on state changes
  useEffect(() => {
    try {
      localStorage.setItem("natter_hospital_doctor_leaves", JSON.stringify(doctorLeaves));
    } catch (e) {
      console.error("Failed to save doctor leaves to localStorage:", e);
    }
  }, [doctorLeaves]);

  // Synchronize URL search params with doctor view mode and selected date on refresh
  useEffect(() => {
    const viewParam = searchParams.get("view");
    if (viewParam === "calendar" && doctorViewMode !== "calendar") {
      setDoctorViewMode("calendar");
    } else if (viewParam === "table" && doctorViewMode !== "table") {
      setDoctorViewMode("table");
    }
    const dateParam = searchParams.get("date");
    if (dateParam) {
      const parsed = parseYMDToDate(dateParam);
      if (formatDateToYMD(parsed) !== formatDateToYMD(selectedRosterDate)) {
        setSelectedRosterDate(parsed);
      }
    }
  }, [searchParams]);

  const handleDoctorViewModeChange = (mode: "calendar" | "table") => {
    setDoctorViewMode(mode);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", "doctors");
      if (mode === "calendar") {
        next.set("view", "calendar");
        if (!next.has("date")) {
          next.set("date", formatDateToYMD(selectedRosterDate));
        }
      } else {
        next.delete("view");
        next.delete("date");
      }
      return next;
    });
  };

  const handleSelectRosterDate = (newDate: Date) => {
    setSelectedRosterDate(newDate);
    const dateStr = formatDateToYMD(newDate);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", "doctors");
      next.set("view", "calendar");
      next.set("date", dateStr);
      return next;
    });
  };

  // Robust doctor leaves lookup supporting UUID, name, and legacy slugs
  const getDoctorLeavesForDoc = useCallback(
    (docIdOrName?: string): number[] => {
      if (!docIdOrName) return [];
      // 1. Direct match on key
      if (doctorLeaves[docIdOrName]) return doctorLeaves[docIdOrName];
      // 2. Doctor item lookup
      const doc = doctors.find((d) => d.id === docIdOrName || d.full_name === docIdOrName);
      if (doc) {
        if (doctorLeaves[doc.id]) return doctorLeaves[doc.id];
        if (doctorLeaves[doc.full_name]) return doctorLeaves[doc.full_name];
        // 3. Normalized slug matching for mock/legacy keys (e.g. "doc-shah", "shah", "mehta")
        const nameClean = doc.full_name.toLowerCase().replace(/[^a-z0-9]/g, "");
        for (const [k, v] of Object.entries(doctorLeaves)) {
          const keyClean = k.toLowerCase().replace(/^doc-?/, "").replace(/[^a-z0-9]/g, "");
          if (keyClean.length >= 3 && nameClean.includes(keyClean)) {
            return v;
          }
        }
      }
      return [];
    },
    [doctorLeaves, doctors]
  );
  const [doctorSearchQuery, setDoctorSearchQuery] = useState("");
  const [selectedSpecialty, setSelectedSpecialty] = useState("");
  const [isSearchingDoctors, setIsSearchingDoctors] = useState(false);
  const [allSpecialties, setAllSpecialties] = useState<string[]>([
    "General Physician",
    "Cardiology",
    "Pediatrics",
    "Orthopedics",
    "Dentistry",
    "Neurology",
  ]);

  // Debounced backend doctor search
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setIsSearchingDoctors(true);
      try {
        const params = new URLSearchParams();
        if (doctorSearchQuery.trim()) params.append("search", doctorSearchQuery.trim());
        if (selectedSpecialty) params.append("specialization", selectedSpecialty);
        const qs = params.toString() ? `?${params.toString()}` : "";
        const res = await apiClient.get<DoctorItem[]>(`/api/v1/doctors${qs}`);
        if (active) {
          setDoctors(res);
          setAllSpecialties((prev) => {
            const set = new Set([...prev, ...res.map((d) => d.specialization)]);
            return Array.from(set);
          });
        }
      } catch (err) {
        console.error("Backend doctor search error:", err);
      } finally {
        if (active) setIsSearchingDoctors(false);
      }
    }, 350);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [doctorSearchQuery, selectedSpecialty]);

  const fetchDoctors = async (query = doctorSearchQuery, specialty = selectedSpecialty) => {
    setIsSearchingDoctors(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.append("search", query.trim());
      if (specialty) params.append("specialization", specialty);
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await apiClient.get<DoctorItem[]>(`/api/v1/doctors${qs}`);
      setDoctors(res);
      setAllSpecialties((prev) => {
        const set = new Set([...prev, ...res.map((d) => d.specialization)]);
        return Array.from(set);
      });
    } catch (err) {
      console.error("Backend doctor fetch error:", err);
    } finally {
      setIsSearchingDoctors(false);
    }
  };

  // Live Dashboard Overview State
  const [overviewStats, setOverviewStats] = useState<{
    totalCalls: number;
    appointmentsBooked: number;
    avgDurationSeconds: number;
    escalationsCount: number;
    resolutionRate: number;
    avgScore: number;
    completedAnalyses: number;
  }>({
    totalCalls: 0,
    appointmentsBooked: 0,
    avgDurationSeconds: 0,
    escalationsCount: 0,
    resolutionRate: 0,
    avgScore: 0,
    completedAnalyses: 0,
  });
  const [overviewCalls, setOverviewCalls] = useState<Array<{
    id: string;
    session_id: string;
    caller_phone: string | null;
    patient_name?: string | null;
    duration_seconds: number;
    started_at: string;
    analysis_status: string;
    language?: string | null;
    agent_score?: number | null;
  }>>([]);
  const [patientsCount, setPatientsCount] = useState<number>(0);
  const [overviewChartType, setOverviewChartType] = useState<"area" | "bar">("area");
  const [twilioOverview, setTwilioOverview] = useState<{
    configured: boolean;
    phone_number: string | null;
    tts_voice: string;
  } | null>(null);
  const [connectorOverview, setConnectorOverview] = useState<{
    google_calendar: boolean;
    google_sheets: boolean;
  }>({
    google_calendar: false,
    google_sheets: false,
  });

  // Fetch Tenant, Doctors, Operating Hours & Overview telemetry on Mount
  useEffect(() => {
    let isMounted = true;

    async function loadData() {
      setIsLoading(true);
      try {
        const [
          tenantRes,
          doctorsRes,
          hoursRes,
          analyticsRes,
          twilioRes,
          connectorsRes,
          callsRes,
          patientsRes,
        ] = await Promise.allSettled([
          apiClient.get<TenantData>("/api/v1/tenants/me"),
          apiClient.get<DoctorItem[]>("/api/v1/doctors"),
          apiClient.get<OperatingHoursItem[]>("/api/v1/tenants/me/operating-hours"),
          apiClient.get<any>("/api/v1/analytics/dashboard?time_range=all"),
          apiClient.get<any>("/api/v1/tenants/me/twilio-config"),
          apiClient.get<any[]>("/api/v1/connectors"),
          apiClient.get<any>("/api/v1/analytics/calls?page=1&size=50&analysis_status=all"),
          apiClient.get<any>("/api/v1/patients"),
        ]);

        if (isMounted) {
          if (tenantRes.status === "fulfilled") {
            const t = tenantRes.value;
            setTenant(t);
            setPhoneNumber(t.phone_number || "");
            setEmergencyContact(t.emergency_contact || "102");
            setAddress({
              street: t.address?.street || "",
              city: t.address?.city || "",
              state: t.address?.state || "",
              postal_code: t.address?.postal_code || "",
            });
            setTimezone(t.timezone || "Asia/Kolkata");
          }

          if (doctorsRes.status === "fulfilled") {
            setDoctors(doctorsRes.value);
          }

          if (hoursRes.status === "fulfilled" && hoursRes.value.length > 0) {
            setOperatingHours(hoursRes.value);
          } else {
            // Default 7-day schedule (Mon-Sat 09:00 - 20:00, Sun closed)
            const defaults: OperatingHoursItem[] = Array.from({ length: 7 }, (_, i) => ({
              day_of_week: i,
              open_time: i === 6 ? null : "09:00",
              close_time: i === 6 ? null : "20:00",
              is_closed: i === 6,
            }));
            setOperatingHours(defaults);
          }

          if (analyticsRes.status === "fulfilled" && analyticsRes.value) {
            const a = analyticsRes.value;
            const total = Number(a.total_calls || 0);
            const fulfilled = Array.isArray(a.top_doctors)
              ? a.top_doctors.reduce((sum: number, d: any) => sum + Number(d.fulfilled_count || 0), 0)
              : 0;
            const escalations = Array.isArray(a.top_issues)
              ? a.top_issues.reduce(
                  (sum: number, iss: any) =>
                    String(iss.severity || "").toLowerCase() === "high" ||
                    String(iss.category || "").toLowerCase().includes("emerg")
                      ? sum + Number(iss.count || 0)
                      : sum,
                  0
                )
              : 0;
            setOverviewStats({
              totalCalls: total,
              appointmentsBooked: fulfilled,
              avgDurationSeconds: Math.round(Number(a.avg_duration_seconds || 0)),
              escalationsCount: escalations,
              resolutionRate: Number(a.resolution_rate || 0),
              avgScore: Number(a.avg_agent_score || 0),
              completedAnalyses: Number(a.completed_analyses || 0),
            });
          }

          if (callsRes.status === "fulfilled" && Array.isArray(callsRes.value?.items)) {
            setOverviewCalls(callsRes.value.items);
          }

          if (patientsRes.status === "fulfilled" && patientsRes.value) {
            const totalPat = Number(
              patientsRes.value.total ?? patientsRes.value.patients?.length ?? 0
            );
            setPatientsCount(totalPat);
          }

          if (twilioRes.status === "fulfilled" && twilioRes.value) {
            setTwilioOverview({
              configured: Boolean(twilioRes.value.configured),
              phone_number: twilioRes.value.phone_number || null,
              tts_voice: twilioRes.value.tts_voice || "Google.en-IN-Neural2-A",
            });
          }

          if (connectorsRes.status === "fulfilled" && Array.isArray(connectorsRes.value)) {
            const map = { google_calendar: false, google_sheets: false };
            connectorsRes.value.forEach((item: any) => {
              if (item.connector_type === "google_calendar") map.google_calendar = Boolean(item.is_active);
              if (item.connector_type === "google_sheets") map.google_sheets = Boolean(item.is_active);
            });
            setConnectorOverview(map);
          }
        }
      } catch (err) {
        console.error("Failed to load hospital data:", err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    loadData();
    return () => {
      isMounted = false;
    };
  }, []);

  const calculateShiftMinutes = (start: string, end: string): number => {
    if (!start || !end) return 0;
    const [h1, m1] = start.split(":").map(Number);
    const [h2, m2] = end.split(":").map(Number);
    let diff = h2 * 60 + m2 - (h1 * 60 + m1);
    if (diff <= 0) diff += 24 * 60;
    return diff;
  };

  const applyDoctorShiftPreset = (preset: "weekdays" | "mon-sat" | "all-week" | "clear") => {
    setDoctorFormData((prev) => ({
      ...prev,
      availabilities: prev.availabilities.map((a) => {
        if (preset === "clear") {
          return { ...a, is_active: false };
        }
        if (preset === "weekdays") {
          return {
            ...a,
            is_active: a.day_of_week < 5,
            start_time: "09:00",
            end_time: "17:00",
          };
        }
        if (preset === "mon-sat") {
          return {
            ...a,
            is_active: a.day_of_week < 6,
            start_time: "09:00",
            end_time: "18:00",
          };
        }
        return {
          ...a,
          is_active: true,
          start_time: "09:00",
          end_time: "18:00",
        };
      }),
    }));
  };

  const totalDoctorWeeklyHours = useMemo(() => {
    let totalMin = 0;
    doctorFormData.availabilities.forEach((a) => {
      if (a.is_active && a.start_time && a.end_time) {
        totalMin += calculateShiftMinutes(a.start_time, a.end_time);
      }
    });
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (mins === 0) return `${hours} hrs / wk`;
    return `${hours}h ${mins}m / wk`;
  }, [doctorFormData.availabilities]);

  const handleSetDayTimes = (dayIndex: number, start: string, end: string) => {
    setDoctorFormData((prev) => ({
      ...prev,
      availabilities: prev.availabilities.map((a) =>
        a.day_of_week === dayIndex ? { ...a, start_time: start, end_time: end, is_active: true } : a
      ),
    }));
  };

  const handleApplyDayPreset = (
    dayIndex: number,
    preset: "morning" | "afternoon" | "evening" | "fullday" | "night" | "off"
  ) => {
    if (preset === "off") {
      setDoctorFormData((prev) => ({
        ...prev,
        availabilities: prev.availabilities.map((a) =>
          a.day_of_week === dayIndex ? { ...a, is_active: false } : a
        ),
      }));
      return;
    }
    const presetMap: Record<string, [string, string]> = {
      morning: ["09:00", "13:00"],
      afternoon: ["13:00", "17:00"],
      evening: ["17:00", "21:00"],
      fullday: ["09:00", "18:00"],
      night: ["20:00", "08:00"],
    };
    const [start, end] = presetMap[preset] || ["09:00", "18:00"];
    handleSetDayTimes(dayIndex, start, end);
  };

  const handleCopyDayToAllDays = (sourceDayIndex: number) => {
    const source = doctorFormData.availabilities.find((a) => a.day_of_week === sourceDayIndex);
    if (!source) return;
    setDoctorFormData((prev) => ({
      ...prev,
      availabilities: prev.availabilities.map((a) =>
        a.is_active ? { ...a, start_time: source.start_time, end_time: source.end_time } : a
      ),
    }));
    showToast(`Copied ${WEEKDAYS[sourceDayIndex].label} shift timings (${source.start_time} - ${source.end_time}) to all active days`);
  };

  // Open Modal for New Doctor
  const handleOpenAddDoctorModal = () => {
    setEditingDoctorId(null);
    setDoctorModalLeaves([]);
    setSelectedModalDayIndex(0);
    setDoctorFormData({
      full_name: "",
      specialization: "General Physician",
      consultation_fee: 500,
      slot_duration: 15,
      availabilities: Array.from({ length: 7 }, (_, i) => ({
        day_of_week: i,
        start_time: "09:00",
        end_time: "18:00",
        is_active: i < 6,
      })),
    });
    setDoctorFormError(null);
    setShowDoctorModal(true);
  };

  // Open Modal for Edit Doctor
  const handleOpenEditDoctorModal = (doc: DoctorItem) => {
    setEditingDoctorId(doc.id);
    const existingLeaves = getDoctorLeavesForDoc(doc.id);
    setDoctorModalLeaves(existingLeaves);
    setSelectedModalDayIndex(0);
    const existingAvailMap = new Map<number, DoctorAvailabilityItem>();
    if (doc.availabilities) {
      doc.availabilities.forEach((a) => existingAvailMap.set(a.day_of_week, a));
    }

    const availabilities = Array.from({ length: 7 }, (_, i) => {
      const existing = existingAvailMap.get(i);
      return {
        day_of_week: i,
        start_time: existing ? existing.start_time.slice(0, 5) : "09:00",
        end_time: existing ? existing.end_time.slice(0, 5) : "18:00",
        is_active: !!existing,
      };
    });

    setDoctorFormData({
      full_name: doc.full_name,
      specialization: doc.specialization,
      consultation_fee: doc.consultation_fee ?? 500,
      slot_duration: doc.slot_duration_minutes ?? 15,
      availabilities,
    });
    setDoctorFormError(null);
    setShowDoctorModal(true);
  };

  // Save Doctor (Create or Update)
  const handleSaveDoctor = async () => {
    if (!doctorFormData.full_name.trim()) {
      setDoctorFormError("Please enter the doctor's full name.");
      return;
    }
    if (!doctorFormData.specialization.trim()) {
      setDoctorFormError("Please specify a medical specialization.");
      return;
    }

    setIsSavingDoctor(true);
    setDoctorFormError(null);

    const activeAvails: DoctorAvailabilityItem[] = doctorFormData.availabilities
      .filter((a) => a.is_active)
      .map((a) => ({
        day_of_week: a.day_of_week,
        start_time: a.start_time,
        end_time: a.end_time,
        is_available: true,
      }));

    const cleanEmail = `${doctorFormData.full_name.toLowerCase().replace(/[^a-z0-9]/g, "") || "doctor"}@hospital.org`;

    const payload: DoctorCreatePayload = {
      full_name: doctorFormData.full_name.trim(),
      email: cleanEmail,
      specialization: doctorFormData.specialization.trim(),
      consultation_fee: Number(doctorFormData.consultation_fee) || 0,
      slot_duration_minutes: Number(doctorFormData.slot_duration) || 15,
      availabilities: activeAvails,
    };

    try {
      if (editingDoctorId) {
        const updated = await apiClient.patch<DoctorItem>(
          `/api/v1/doctors/${editingDoctorId}`,
          payload
        );
        setDoctors((prev) => prev.map((d) => (d.id === editingDoctorId ? updated : d)));
        setDoctorLeaves((prev) => {
          const next = {
            ...prev,
            [editingDoctorId]: doctorModalLeaves,
            [updated.full_name]: doctorModalLeaves,
          };
          try {
            localStorage.setItem("natter_hospital_doctor_leaves", JSON.stringify(next));
          } catch (e) {
            console.error("Failed to save leaves to localStorage:", e);
          }
          return next;
        });
        showToast("Doctor details updated");
      } else {
        const created = await apiClient.post<DoctorItem>("/api/v1/doctors", payload);
        setDoctors((prev) => [...prev, created]);
        setDoctorLeaves((prev) => {
          const next = {
            ...prev,
            [created.id]: doctorModalLeaves,
            [created.full_name]: doctorModalLeaves,
          };
          try {
            localStorage.setItem("natter_hospital_doctor_leaves", JSON.stringify(next));
          } catch (e) {
            console.error("Failed to save leaves to localStorage:", e);
          }
          return next;
        });
        showToast("Doctor added to roster");
      }
      setShowDoctorModal(false);
    } catch (err: unknown) {
      if (err instanceof Error) {
        setDoctorFormError(err.message);
      } else {
        setDoctorFormError("Failed to save doctor. Please check required fields.");
      }
    } finally {
      setIsSavingDoctor(false);
    }
  };

  // Doctor Delete Modal State
  const [doctorToDelete, setDoctorToDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeletingDoctor, setIsDeletingDoctor] = useState(false);

  // Delete Doctor
  const handleRequestDeleteDoctor = (id: string, name: string) => {
    setDoctorToDelete({ id, name });
  };

  const handleConfirmDeleteDoctor = async () => {
    if (!doctorToDelete) return;
    setIsDeletingDoctor(true);
    try {
      await apiClient.delete(`/api/v1/doctors/${doctorToDelete.id}`);
      setDoctors((prev) => prev.filter((d) => d.id !== doctorToDelete.id));
      showToast(`${doctorToDelete.name} removed from roster`);
      setDoctorToDelete(null);
    } catch (err) {
      console.error("Failed to delete doctor:", err);
      showToast("Failed to delete doctor");
    } finally {
      setIsDeletingDoctor(false);
    }
  };

  // Toggle Operating Day Status
  const handleToggleOperatingDay = (dayIndex: number) => {
    setOperatingHours((prev) =>
      prev.map((h) => {
        if (h.day_of_week === dayIndex) {
          const willClose = !h.is_closed;
          return {
            ...h,
            is_closed: willClose,
            open_time: willClose ? null : (customShiftOpen || "09:00"),
            close_time: willClose ? null : (customShiftClose || "20:00"),
          };
        }
        return h;
      })
    );
  };

  // Save Hospital Profile & Operating Hours
  const handleSaveProfileAndHours = async () => {
    setIsSavingProfile(true);

    try {
      const profilePromise = apiClient.patch<TenantData>("/api/v1/tenants/me", {
        phone_number: phoneNumber.trim() || null,
        emergency_contact: emergencyContact.trim() || null,
        address: {
          street: address.street.trim() || undefined,
          city: address.city.trim() || undefined,
          state: address.state.trim() || undefined,
          postal_code: address.postal_code.trim() || undefined,
        },
        timezone: timezone,
      });

      const hoursPayload = operatingHours.map((h) => ({
        day_of_week: h.day_of_week,
        open_time: h.is_closed ? null : h.open_time ? h.open_time.slice(0, 5) : null,
        close_time: h.is_closed ? null : h.close_time ? h.close_time.slice(0, 5) : null,
        is_closed: h.is_closed,
      }));

      const hoursPromise = apiClient.patch<OperatingHoursItem[]>(
        "/api/v1/tenants/me/operating-hours",
        hoursPayload
      );

      const [updatedTenant, updatedHours] = await Promise.all([profilePromise, hoursPromise]);
      setTenant(updatedTenant);
      setOperatingHours(updatedHours);
      showToast("Profile and hours saved successfully");
    } catch (err: unknown) {
      console.error("Failed to save profile:", err);
      showToast("Failed to save profile and hours");
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Calendar-specific helpers & presets
  const now = useMemo(() => new Date(), []);
  const calendarYear = now.getFullYear();
  const calendarMonth = now.getMonth();
  const currentMonthLabel = now.toLocaleString("en-US", { month: "long", year: "numeric" });
  const totalDaysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();
  const firstDayOfMonth = new Date(calendarYear, calendarMonth, 1);
  const startOffset = (firstDayOfMonth.getDay() + 6) % 7;
  const todayDate = now.getDate();

  const handleToggleHoliday = (dayNum: number) => {
    setHolidays((prev) =>
      prev.includes(dayNum) ? prev.filter((d) => d !== dayNum) : [...prev, dayNum]
    );
  };

  const formatHourShort = (timeStr: string | null | undefined): string => {
    if (!timeStr) return "";
    const [hStr] = timeStr.split(":");
    let h = parseInt(hStr, 10);
    if (isNaN(h)) return "";
    const ampm = h >= 12 ? "p" : "a";
    h = h % 12;
    if (h === 0) h = 12;
    return `${h}${ampm}`;
  };

  const formatShortRange = (
    open: string | null | undefined,
    close: string | null | undefined,
    isClosed?: boolean
  ): string => {
    if (isClosed || !open || !close) return "Off";
    return `${formatHourShort(open)}-${formatHourShort(close)}`;
  };

  const formatLegendHours = (open: string | null | undefined, close: string | null | undefined): string => {
    if (!open || !close) return "Open 9 AM – 8 PM";
    const formatAmPm = (t: string) => {
      const [hStr, mStr] = t.split(":");
      let h = parseInt(hStr, 10);
      const ampm = h >= 12 ? "PM" : "AM";
      h = h % 12;
      if (h === 0) h = 12;
      const m = mStr && mStr !== "00" ? `:${mStr}` : "";
      return `${h}${m} ${ampm}`;
    };
    return `Open ${formatAmPm(open)} – ${formatAmPm(close)}`;
  };

  const WEEKDAYS = [
    { index: 0, label: "Mon" },
    { index: 1, label: "Tue" },
    { index: 2, label: "Wed" },
    { index: 3, label: "Thu" },
    { index: 4, label: "Fri" },
    { index: 5, label: "Sat" },
    { index: 6, label: "Sun" },
  ];

  const firstOpenDay = operatingHours.find((h) => !h.is_closed);
  const legendOpenText =
    firstOpenDay && firstOpenDay.open_time && firstOpenDay.close_time
      ? formatLegendHours(firstOpenDay.open_time, firstOpenDay.close_time)
      : "Open 9 AM – 8 PM";

  const applyWeekdaysPreset = () => {
    setOperatingHours((prev) =>
      prev.map((h) => ({
        ...h,
        is_closed: h.day_of_week >= 5,
        open_time: h.day_of_week >= 5 ? null : "09:00",
        close_time: h.day_of_week >= 5 ? null : "17:00",
      }))
    );
    showToast("Weekdays (Mon-Fri 9am-5pm) applied");
  };

  const applyStandardPreset = () => {
    setOperatingHours((prev) =>
      prev.map((h) => ({
        ...h,
        is_closed: h.day_of_week === 6,
        open_time: h.day_of_week === 6 ? null : "09:00",
        close_time: h.day_of_week === 6 ? null : "20:00",
      }))
    );
    showToast("Standard Preset (Mon-Sat 9a-8p, Sun Off) applied");
  };

  const applyAllWeekPreset = () => {
    setOperatingHours((prev) =>
      prev.map((h) => ({
        ...h,
        is_closed: false,
        open_time: "09:00",
        close_time: "20:00",
      }))
    );
    showToast("All 7 days marked Open (9am-8pm)");
  };

  const applyClearAllPreset = () => {
    setOperatingHours((prev) =>
      prev.map((h) => ({
        ...h,
        is_closed: true,
        open_time: null,
        close_time: null,
      }))
    );
    showToast("All days marked off duty");
  };

  const applyCustomShift = (open: string, close: string) => {
    setCustomShiftOpen(open);
    setCustomShiftClose(close);
    setOperatingHours((prev) =>
      prev.map((h) => {
        if (h.is_closed) return h;
        return { ...h, open_time: open, close_time: close };
      })
    );
    showToast(`Shift updated to ${formatLegendHours(open, close)}`);
    setShowShiftModal(false);
  };

  const totalWeeklyOperatingHours = useMemo(() => {
    let totalMin = 0;
    operatingHours.forEach((h) => {
      if (!h.is_closed && h.open_time && h.close_time) {
        const [h1, m1] = h.open_time.split(":").map(Number);
        const [h2, m2] = h.close_time.split(":").map(Number);
        let diff = h2 * 60 + m2 - (h1 * 60 + m1);
        if (diff > 0) totalMin += diff;
      }
    });
    return Math.round(totalMin / 60);
  }, [operatingHours]);

  const openDaysCount = useMemo(() => {
    let count = 0;
    for (let day = 1; day <= totalDaysInMonth; day++) {
      const dayOfWeek = (startOffset + day - 1) % 7;
      const h = operatingHours.find((item) => item.day_of_week === dayOfWeek);
      const isRegularClosed = h ? h.is_closed : dayOfWeek === 6;
      const isHoliday = holidays.includes(day);
      if (!isRegularClosed && !isHoliday) {
        count++;
      }
    }
    return count;
  }, [totalDaysInMonth, startOffset, operatingHours, holidays]);



  const handleToggleDoctorModalLeave = (dayNum: number) => {
    setDoctorModalLeaves((prev) =>
      prev.includes(dayNum) ? prev.filter((d) => d !== dayNum) : [...prev, dayNum]
    );
  };

  const handleToggleDoctorLeaveOnDate = (doctorId: string, dateNum: number) => {
    const doc = doctors.find((d) => d.id === doctorId || d.full_name === doctorId);
    const docId = doc?.id || doctorId;
    const docName = doc?.full_name || doctorId;
    const currentLeaves = getDoctorLeavesForDoc(docId);
    const isCurrentlyOnLeave = currentLeaves.includes(dateNum);
    const updatedLeaves = isCurrentlyOnLeave
      ? currentLeaves.filter((d: number) => d !== dateNum)
      : [...currentLeaves, dateNum];

    setDoctorLeaves((prev) => {
      const next = {
        ...prev,
        [docId]: updatedLeaves,
        [docName]: updatedLeaves,
      };
      // Keep legacy mock keys (e.g. doc-shah, doc-mehta) in sync
      for (const k of Object.keys(prev)) {
        const keyClean = k.toLowerCase().replace(/^doc-?/, "").replace(/[^a-z0-9]/g, "");
        if (keyClean.length >= 3 && docName.toLowerCase().includes(keyClean)) {
          next[k] = updatedLeaves;
        }
      }
      try {
        localStorage.setItem("natter_hospital_doctor_leaves", JSON.stringify(next));
      } catch (e) {
        console.error("Failed to save doctor leaves to localStorage:", e);
      }
      return next;
    });

    showToast(
      isCurrentlyOnLeave
        ? `Cancelled leave for ${docName} on ${dateNum} November`
        : `Marked ${docName} on leave on ${dateNum} November`
    );
  };

  const handleToggleDoctorModalDay = (dayIndex: number) => {
    setDoctorFormData((prev) => ({
      ...prev,
      availabilities: prev.availabilities.map((a) =>
        a.day_of_week === dayIndex ? { ...a, is_active: !a.is_active } : a
      ),
    }));
  };

  const doctorModalActiveDaysCount = doctorFormData.availabilities.filter((a) => a.is_active).length;

  const doctorModalOpenDaysCount = useMemo(() => {
    let count = 0;
    for (let day = 1; day <= totalDaysInMonth; day++) {
      const dayOfWeek = (startOffset + day - 1) % 7;
      const a = doctorFormData.availabilities.find((item) => item.day_of_week === dayOfWeek);
      const isClosed = !a || !a.is_active;
      const isLeave = doctorModalLeaves.includes(day);
      if (!isClosed && !isLeave) {
        count++;
      }
    }
    return count;
  }, [totalDaysInMonth, startOffset, doctorFormData.availabilities, doctorModalLeaves]);



  // Build real 14-day call & completed series from backend calls for Recharts
  // NOTE: Must be declared before any early conditional return to satisfy React Rules of Hooks.
  const overviewChartSeries = useMemo(() => {
    const today = new Date();
    const bucketMap = new Map<string, { label: string; calls: number; analyzed: number }>();

    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")}`;
      const label =
        i === 0
          ? "Today"
          : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      bucketMap.set(key, { label, calls: 0, analyzed: 0 });
    }

    overviewCalls.forEach((call) => {
      if (!call.started_at) return;
      const d = new Date(call.started_at);
      if (Number.isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")}`;
      const existing = bucketMap.get(key);
      if (existing) {
        existing.calls += 1;
        if (call.analysis_status === "completed") {
          existing.analyzed += 1;
        }
      }
    });

    return Array.from(bucketMap.values());
  }, [overviewCalls]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F9FC] text-[#0A2540] font-sans antialiased">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-[#5144E0]" />
          <p className="text-[13px] font-medium text-[#5B6B7F]">
            Loading Clinical Workspace...
          </p>
        </div>
      </div>
    );
  }

  const renderNavIcon = (id: TabType) => {
    const props = {
      width: 16,
      height: 16,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.8,
      strokeLinecap: "round" as const,
      strokeLinejoin: "round" as const,
      className: "shrink-0",
      "aria-hidden": true,
    };
    switch (id) {
      case "dashboard":
        return (
          <svg {...props}>
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z" />
          </svg>
        );
      case "analytics":
        return (
          <svg {...props}>
            <path d="M3 3v18h18M7 15v3M12 9v9M17 5v13" />
          </svg>
        );
      case "unresolved":
        return (
          <svg {...props}>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
        );
      case "doctors":
        return (
          <svg {...props}>
            <path d="M6 3v6a4 4 0 0 0 8 0V3M10 13v2a5 5 0 0 0 10 0v-2M20 10a2 2 0 1 0 0 4" />
          </svg>
        );
      case "patients":
        return (
          <svg {...props}>
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />
          </svg>
        );
      case "voice":
        return (
          <svg {...props}>
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3" />
          </svg>
        );
      case "users":
        return (
          <svg {...props}>
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />
          </svg>
        );
      case "profile":
        return (
          <svg {...props}>
            <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4" />
          </svg>
        );
      case "connectors":
        return (
          <svg {...props}>
            <path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4" />
          </svg>
        );
      case "settings":
        return (
          <svg {...props}>
            <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M14 4v4M8 10v4M16 16v4" />
          </svg>
        );
    }
  };

  const NAV_GROUPS: {
    group: string;
    items: { id: TabType; label: string }[];
  }[] = [
    {
      group: "Overview",
      items: [
        { id: "dashboard", label: "Dashboard" },
        { id: "analytics", label: "Performance" },
        { id: "unresolved", label: "Unresolved calls" },
      ],
    },
    {
      group: "Operations",
      items: [
        { id: "doctors", label: "Doctors & shifts" },
        { id: "patients", label: "Patient details" },
        { id: "voice", label: "Voice AI studio" },
      ],
    },
    {
      group: "Workspace",
      items: [
        { id: "users", label: "User allocation" },
        { id: "profile", label: "Hospital profile" },
        { id: "connectors", label: "Connectors" },
        { id: "settings", label: "Configuration" },
      ],
    },
  ];

  const TAB_TITLES: Record<TabType, string> = {
    dashboard: "Dashboard",
    analytics: "Performance",
    unresolved: "Unresolved calls",
    doctors: "Doctors & shifts",
    patients: "Patient details",
    voice: "Voice AI studio",
    users: "User allocation",
    profile: "Hospital profile",
    connectors: "Connectors",
    settings: "Configuration",
  };

  const userInitial = (user?.full_name || tenant?.name || "B").charAt(0).toUpperCase();
  const hasAnalyticsData = overviewStats.totalCalls > 0;
  const formattedAvgDuration =
    overviewStats.avgDurationSeconds > 0
      ? `${Math.floor(overviewStats.avgDurationSeconds / 60)}m ${overviewStats.avgDurationSeconds % 60}s`
      : "—";

  const sidebarContent = (
    <aside className="w-[232px] h-full flex-none px-3 py-4 flex flex-col gap-[2px] border-r border-[#E3E8EE] bg-white select-none">
      {/* Workspace Header */}
      <Link
        to="/"
        className="flex items-center gap-[10px] px-2 pt-[6px] pb-[14px] hover:opacity-90 transition-opacity"
      >
        <div className="w-8 h-8 rounded-[9px] bg-[#5144E0] flex items-center justify-center shadow-[0_1px_2px_rgba(81,68,224,0.4)] shrink-0">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#fff"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />
          </svg>
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-[14px] text-[#0A2540] leading-tight truncate">
            Hospital Voice
          </div>
          <div className="text-[12px] text-[#5B6B7F] truncate">
            {tenant?.name || "xyz"} · Workspace
          </div>
        </div>
      </Link>

      {/* Grouped Navigation */}
      <nav className="flex flex-col flex-1 overflow-y-auto">
        {NAV_GROUPS.map((section) => (
          <React.Fragment key={section.group}>
            <div className="text-[11px] font-semibold text-[#6B7A8C] px-[10px] pt-[14px] pb-[6px] tracking-[0.02em]">
              {section.group}
            </div>
            <div className="flex flex-col gap-[2px]">
              {section.items.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleTabChange(item.id)}
                    className={`flex items-center gap-[10px] px-[10px] h-[34px] rounded-[8px] text-[13.5px] transition-colors cursor-pointer text-left ${
                      isActive
                        ? "bg-[#EEF0FF] text-[#3B30C4] font-semibold"
                        : "text-[#425466] font-medium hover:bg-[#F6F9FC] hover:text-[#0A2540]"
                    }`}
                  >
                    {renderNavIcon(item.id)}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </React.Fragment>
        ))}

        <div className="flex-1" />
      </nav>

      {/* Bottom User Row */}
      <div className="flex items-center justify-between gap-[10px] px-2 py-[10px] border-t border-[#E3E8EE]">
        <div className="flex items-center gap-[10px] min-w-0">
          <div className="w-[30px] h-[30px] rounded-full bg-[#EEF0FF] text-[#3B30C4] font-semibold text-[12px] flex items-center justify-center shrink-0">
            {userInitial}
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-[13px] text-[#0A2540] truncate leading-tight">
              {user?.full_name || "Admin Staff"}
            </div>
            <div className="text-[12px] text-[#5B6B7F] truncate">
              {isOperator ? "Operator" : "Admin"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          title="Sign Out"
          className="text-[#6B7A8C] hover:text-[#B91C1C] p-1.5 rounded-[7px] hover:bg-[#FEE2E2]/60 transition-colors cursor-pointer shrink-0"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );

  return (
    <div className="flex h-screen w-full bg-[#F6F9FC] text-[#0A2540] font-sans antialiased overflow-hidden">
      {/* Desktop Sidebar (Fixed 232px Stripe-clean Rail) */}
      <div className="hidden lg:flex h-full shrink-0">{sidebarContent}</div>

      {/* Mobile Drawer Sidebar */}
      {isMobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-[#0A2540]/40 backdrop-blur-[2px]"
          onClick={() => setIsMobileSidebarOpen(false)}
        >
          <div
            className="h-full bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Top Bar (56px) */}
        <header className="h-[56px] flex-none flex items-center justify-between px-4 sm:px-7 bg-white border-b border-[#E3E8EE]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-[8px] border border-[#E3E8EE] text-[#425466] hover:bg-[#F6F9FC]"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            {isOperator && (
              <span className="hva-tag hva-tag-w hidden sm:inline-flex">
                Operator · Read-Only
              </span>
            )}
          </div>

          <div className="flex items-center gap-[14px]">
            <button
              type="button"
              onClick={() => {
                setQuickJumpQuery("");
                setIsQuickJumpOpen(true);
              }}
              className="hidden sm:flex items-center gap-2 w-[260px] md:w-[300px] h-[36px] border border-[#E3E8EE] rounded-[8px] px-2.5 text-[13px] text-[#6B7A8C] bg-[#F6F9FC] hover:border-[#D5DCE5] transition-colors cursor-pointer"
            >
              <Search className="h-[14px] w-[14px] text-[#6B7A8C] shrink-0" />
              <span className="truncate">Search or jump to…</span>
              <span className="ml-auto text-[11px] border border-[#E3E8EE] rounded-[5px] px-[5px] py-[1px] bg-white text-[#6B7A8C]">
                ⌘K
              </span>
            </button>

            <div className="w-[30px] h-[30px] rounded-full bg-[#EEF0FF] text-[#3B30C4] font-semibold text-[12px] flex items-center justify-center shrink-0">
              {userInitial}
            </div>
          </div>
        </header>

        {/* Scrollable Page Body */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-7 py-6 flex flex-col gap-4 min-h-0">
          {/* Page Header (.hd) */}
          <div className="flex flex-wrap justify-between items-end gap-3">
            <div>
              <h1 className="text-[24px] font-bold tracking-[-0.02em] text-[#0A2540] m-0 leading-tight">
                {activeTab === "dashboard" && "Overview"}
                {activeTab === "doctors" && "Doctors & shifts"}
                {activeTab === "patients" && "Patient details"}
                {activeTab === "users" && "User allocation"}
                {activeTab === "voice" && "Voice AI studio"}
                {activeTab === "profile" && "Hospital profile"}
                {activeTab === "connectors" && "Connectors"}
                {activeTab === "analytics" && "Performance"}
                {activeTab === "unresolved" && "Unresolved calls"}
                {activeTab === "settings" && "Configuration"}
              </h1>
              {activeTab !== "connectors" && (
                <p className="text-[14px] text-[#425466] mt-1 mb-0">
                  {activeTab === "dashboard" && "How your voice agent is performing"}
                  {activeTab === "doctors" && "Manage doctors, fees and weekly availability"}
                  {activeTab === "patients" && "Directory, Excel bulk import/export, and call dispatch"}
                  {activeTab === "users" && "Invite team members and manage staff operator permissions"}
                  {activeTab === "voice" && "Local simulator & Twilio cloud calling setup"}
                  {activeTab === "profile" && "Contact lines, location and clinic operating hours"}
                  {activeTab === "analytics" && "Call intelligence, quality scores, and operational insights"}
                  {activeTab === "unresolved" && "Calls where caller queries timed out, dropped, or were not understood by AI"}
                  {activeTab === "settings" && "Prompt sections, registration mode and calling number"}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {activeTab === "dashboard" && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("voice");
                    setSearchParams((prev) => {
                      const next = new URLSearchParams(prev);
                      next.set("tab", "voice");
                      next.set("mode", "twilio");
                      return next;
                    });
                  }}
                  className="hva-btn"
                >
                  <Phone className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  <span>Place test call</span>
                </button>
              )}

              {activeTab === "doctors" && (
                <>
                  <button
                    type="button"
                    onClick={() => fetchDoctors(doctorSearchQuery, selectedSpecialty)}
                    disabled={isSearchingDoctors}
                    className="hva-btn-ghost px-2.5"
                    title="Refresh Doctors List"
                  >
                    <RefreshCw
                      className={`h-4 w-4 text-[#425466] ${isSearchingDoctors ? "animate-spin" : ""}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleDoctorViewModeChange(doctorViewMode === "table" ? "calendar" : "table")
                    }
                    className="hva-btn-ghost"
                  >
                    {doctorViewMode === "table" ? (
                      <>
                        <Calendar className="h-4 w-4 text-[#425466]" />
                        <span>View duty calendar</span>
                      </>
                    ) : (
                      <>
                        <List className="h-4 w-4 text-[#425466]" />
                        <span>View doctor table</span>
                      </>
                    )}
                  </button>
                  {!isOperator && (
                    <button
                      type="button"
                      onClick={handleOpenAddDoctorModal}
                      className="hva-btn"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Add doctor</span>
                    </button>
                  )}
                </>
              )}

              {(activeTab === "patients" ||
                activeTab === "users" ||
                activeTab === "voice" ||
                activeTab === "analytics" ||
                activeTab === "unresolved" ||
                activeTab === "settings") && (
                <div
                  ref={setHeaderActionsPortalNode}
                  id="header-actions-portal"
                  className="flex items-center gap-2 flex-wrap"
                />
              )}

              {activeTab === "profile" &&
                (isOperator ? (
                  <span className="hva-tag hva-tag-w">Operator (Read-Only)</span>
                ) : (
                  <button
                    type="button"
                    disabled={isSavingProfile}
                    onClick={handleSaveProfileAndHours}
                    className="hva-btn"
                  >
                    {isSavingProfile ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    <span>Save profile &amp; hours</span>
                  </button>
                ))}
            </div>
          </div>

          {/* =========================================================================
              VIEW 1: DASHBOARD (Interactive Product Command Center with Recharts)
              ========================================================================= */}
          {activeTab === "dashboard" && (
            <div className="flex flex-col gap-4">
              {/* Row 1: 4 Metric KPI Cards with Interactive Recharts Sparklines */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* KPI 1: Total Voice Calls */}
                <div className="hva-card flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#5B6B7F]">Voice calls</span>
                    <div className="w-7 h-7 rounded-[7px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center">
                      <Phone className="h-3.5 w-3.5" strokeWidth={1.9} />
                    </div>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] leading-tight">
                      {overviewStats.totalCalls}
                    </span>
                    <span className={`hva-tag ${hasAnalyticsData ? "hva-tag-v" : "hva-tag-n"} py-[1px] px-[7px]`}>
                      {hasAnalyticsData ? `${overviewStats.completedAnalyses} analyzed` : "ready"}
                    </span>
                  </div>
                  <div className="h-[38px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overviewChartSeries} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                        <defs>
                          <linearGradient id="kpiCallsFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#5144E0" stopOpacity={0.22} />
                            <stop offset="95%" stopColor="#5144E0" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <Area
                          type="monotone"
                          dataKey="calls"
                          stroke="#5144E0"
                          strokeWidth={1.8}
                          fill="url(#kpiCallsFill)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* KPI 2: Resolution Rate & Booked */}
                <div className="hva-card flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#5B6B7F]">Resolution rate</span>
                    <div className="w-7 h-7 rounded-[7px] bg-[#E3F6EE] text-[#0B6B4A] grid place-items-center">
                      <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                    </div>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] leading-tight">
                      {overviewStats.completedAnalyses > 0 ? `${overviewStats.resolutionRate}%` : `${overviewStats.appointmentsBooked}`}
                    </span>
                    <span className={`hva-tag ${overviewStats.completedAnalyses > 0 ? "" : "hva-tag-n"} py-[1px] px-[7px]`}>
                      {overviewStats.completedAnalyses > 0
                        ? `${overviewStats.appointmentsBooked} booked`
                        : "bookings"}
                    </span>
                  </div>
                  <div className="h-[38px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overviewChartSeries} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                        <defs>
                          <linearGradient id="kpiBookedFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0B6B4A" stopOpacity={0.22} />
                            <stop offset="95%" stopColor="#0B6B4A" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <Area
                          type="monotone"
                          dataKey="analyzed"
                          stroke="#0B6B4A"
                          strokeWidth={1.8}
                          fill="url(#kpiBookedFill)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* KPI 3: Active Roster & Directory */}
                <div className="hva-card flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#5B6B7F]">Active doctors</span>
                    <div className="w-7 h-7 rounded-[7px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center">
                      <Stethoscope className="h-3.5 w-3.5" strokeWidth={1.9} />
                    </div>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] leading-tight">
                      {doctors.length}
                    </span>
                    <span className="hva-tag hva-tag-v py-[1px] px-[7px]">
                      {patientsCount} patients
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#EEF2F6] flex items-center justify-between text-[12px] text-[#5B6B7F]">
                    <span>{openDaysCount} open days / mo</span>
                    <button
                      type="button"
                      onClick={() => handleTabChange("doctors")}
                      className="text-[#3B30C4] font-medium hover:underline cursor-pointer"
                    >
                      Roster →
                    </button>
                  </div>
                </div>

                {/* KPI 4: Avg Duration & Quality Score */}
                <div className="hva-card flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#5B6B7F]">Avg. call duration</span>
                    <div className="w-7 h-7 rounded-[7px] bg-[#E0F2FE] text-[#0369A1] grid place-items-center">
                      <Activity className="h-3.5 w-3.5" strokeWidth={1.9} />
                    </div>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[28px] font-bold tracking-[-0.03em] text-[#0A2540] leading-tight">
                      {formattedAvgDuration}
                    </span>
                    <span
                      className={`hva-tag ${
                        overviewStats.escalationsCount > 0 ? "hva-tag-w" : "hva-tag-n"
                      } py-[1px] px-[7px]`}
                    >
                      {overviewStats.escalationsCount} escalations
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[#EEF2F6] flex items-center justify-between text-[12px] text-[#5B6B7F]">
                    <span>
                      Quality score:{" "}
                      <b className="text-[#0A2540] font-semibold">
                        {overviewStats.avgScore > 0 ? `${overviewStats.avgScore.toFixed(1)}/10` : "—"}
                      </b>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleTabChange("analytics")}
                      className="text-[#3B30C4] font-medium hover:underline cursor-pointer"
                    >
                      Metrics →
                    </button>
                  </div>
                </div>
              </div>

              {/* Row 2: Main Interactive Recharts Chart (8 Cols) + Right Status Stack (4 Cols) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                {/* Main Interactive 14-Day Call & Analysis Chart */}
                <div className="lg:col-span-8 hva-card flex flex-col justify-between gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#0A2540]">
                        Call volume &amp; resolution activity
                      </h3>
                      <p className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                        {hasAnalyticsData
                          ? `${overviewStats.totalCalls} total voice sessions · Daily inbound/outbound telemetry (last 14 days)`
                          : "Live daily telemetry over the last 14 days — place a test call to stream traffic"}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="inline-flex p-0.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] text-[12px]">
                        <button
                          type="button"
                          onClick={() => setOverviewChartType("area")}
                          className={`px-2.5 py-1 rounded-[6px] font-medium transition-colors cursor-pointer ${
                            overviewChartType === "area"
                              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)] font-semibold"
                              : "text-[#5B6B7F] hover:text-[#0A2540]"
                          }`}
                        >
                          Area
                        </button>
                        <button
                          type="button"
                          onClick={() => setOverviewChartType("bar")}
                          className={`px-2.5 py-1 rounded-[6px] font-medium transition-colors cursor-pointer ${
                            overviewChartType === "bar"
                              ? "bg-white text-[#0A2540] shadow-[0_1px_2px_rgba(10,37,64,0.06)] font-semibold"
                              : "text-[#5B6B7F] hover:text-[#0A2540]"
                          }`}
                        >
                          Bar
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleTabChange("analytics")}
                        className="hva-btn hva-btn-ghost !h-[30px] !px-2.5 !text-[12px]"
                      >
                        <span>Full report</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Real Interactive Recharts Canvas */}
                  <div className="h-[235px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {overviewChartType === "area" ? (
                        <AreaChart
                          data={overviewChartSeries}
                          margin={{ top: 10, right: 12, left: -18, bottom: 0 }}
                        >
                          <defs>
                            <linearGradient id="overviewCallsArea" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#5144E0" stopOpacity={0.22} />
                              <stop offset="95%" stopColor="#5144E0" stopOpacity={0.01} />
                            </linearGradient>
                            <linearGradient id="overviewAnalyzedArea" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#0B6B4A" stopOpacity={0.18} />
                              <stop offset="95%" stopColor="#0B6B4A" stopOpacity={0.01} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#EEF2F6" />
                          <XAxis
                            dataKey="label"
                            tick={{ fontSize: 11, fill: "#6B7A8C" }}
                            axisLine={{ stroke: "#E3E8EE" }}
                            tickLine={false}
                            interval={2}
                          />
                          <YAxis
                            allowDecimals={false}
                            tick={{ fontSize: 11, fill: "#6B7A8C" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#ffffff",
                              border: "1px solid #E3E8EE",
                              borderRadius: "8px",
                              fontSize: "12px",
                              color: "#0A2540",
                              boxShadow: "0 4px 14px rgba(10,37,64,0.08)",
                            }}
                          />
                          <Area
                            type="monotone"
                            dataKey="calls"
                            name="Total calls"
                            stroke="#5144E0"
                            strokeWidth={2}
                            fillOpacity={1}
                            fill="url(#overviewCallsArea)"
                            activeDot={{ r: 4, fill: "#5144E0", stroke: "#ffffff", strokeWidth: 2 }}
                          />
                          <Area
                            type="monotone"
                            dataKey="analyzed"
                            name="Analyzed"
                            stroke="#0B6B4A"
                            strokeWidth={2}
                            fillOpacity={1}
                            fill="url(#overviewAnalyzedArea)"
                            activeDot={{ r: 4, fill: "#0B6B4A", stroke: "#ffffff", strokeWidth: 2 }}
                          />
                        </AreaChart>
                      ) : (
                        <BarChart
                          data={overviewChartSeries}
                          margin={{ top: 10, right: 12, left: -18, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#EEF2F6" />
                          <XAxis
                            dataKey="label"
                            tick={{ fontSize: 11, fill: "#6B7A8C" }}
                            axisLine={{ stroke: "#E3E8EE" }}
                            tickLine={false}
                            interval={2}
                          />
                          <YAxis
                            allowDecimals={false}
                            tick={{ fontSize: 11, fill: "#6B7A8C" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            cursor={{ fill: "#F6F9FC" }}
                            contentStyle={{
                              backgroundColor: "#ffffff",
                              border: "1px solid #E3E8EE",
                              borderRadius: "8px",
                              fontSize: "12px",
                              color: "#0A2540",
                              boxShadow: "0 4px 14px rgba(10,37,64,0.08)",
                            }}
                          />
                          <Bar
                            dataKey="calls"
                            name="Total calls"
                            fill="#5144E0"
                            radius={[4, 4, 0, 0]}
                            maxBarSize={24}
                          />
                          <Bar
                            dataKey="analyzed"
                            name="Analyzed"
                            fill="#0B6B4A"
                            radius={[4, 4, 0, 0]}
                            maxBarSize={24}
                          />
                        </BarChart>
                      )}
                    </ResponsiveContainer>
                  </div>

                  {/* Chart Legend & Quick Launch */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#EEF2F6] text-[12px] text-[#5B6B7F]">
                    <div className="flex items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#5144E0]" />
                        <span>Total calls</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#0B6B4A]" />
                        <span>Analyzed &amp; scored</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleTabChange("voice")}
                      className="text-[#3B30C4] font-medium hover:underline cursor-pointer"
                    >
                      Launch test call →
                    </button>
                  </div>
                </div>

                {/* Right Column (4 Cols): Voice Agent + Connectors */}
                <div className="lg:col-span-4 flex flex-col gap-4">
                  {/* Voice agent summary card */}
                  <div
                    onClick={() => handleTabChange("voice")}
                    className="hva-card cursor-pointer hover:border-[#5144E0]/60 transition-colors flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-[14px] font-semibold text-[#0A2540] m-0">Voice agent</p>
                      <span className={`hva-tag ${twilioOverview?.configured ? "" : "hva-tag-n"}`}>
                        {twilioOverview?.configured ? "Live" : "Setup"}
                      </span>
                    </div>
                    <div className="mt-3 space-y-2 text-[12.5px]">
                      <div className="flex items-center justify-between text-[#5B6B7F]">
                        <span>Caller ID</span>
                        <span className="font-mono font-semibold text-[#0A2540]">
                          {twilioOverview?.phone_number || tenant?.phone_number || "Not configured"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#5B6B7F]">
                        <span>TTS Voice</span>
                        <span className="font-medium text-[#0A2540] truncate ml-2">
                          {(twilioOverview?.tts_voice || "Google.en-IN-Neural2-A").replace(/\./g, " ")}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#5B6B7F]">
                        <span>Languages</span>
                        <span className="font-medium text-[#3B30C4]">En · Hi · Gu</span>
                      </div>
                    </div>
                  </div>

                  {/* Integrations summary card */}
                  <div
                    onClick={() => handleTabChange("connectors")}
                    className="hva-card flex-1 cursor-pointer hover:border-[#5144E0]/60 transition-colors"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-[14px] font-semibold text-[#0A2540] m-0">Integrations</p>
                      <span className="text-[12px] font-medium text-[#3B30C4]">Configure →</span>
                    </div>
                    <div className="flex items-center h-[40px] text-[13px]">
                      <span className="flex-1 font-medium text-[#0A2540]">Google Calendar</span>
                      <span className={`hva-tag ${connectorOverview.google_calendar ? "" : "hva-tag-n"}`}>
                        {connectorOverview.google_calendar ? "Connected" : "Disconnected"}
                      </span>
                    </div>
                    <div className="flex items-center h-[40px] border-t border-[#EEF2F6] text-[13px]">
                      <span className="flex-1 font-medium text-[#0A2540]">Google Sheets</span>
                      <span className={`hva-tag ${connectorOverview.google_sheets ? "" : "hva-tag-n"}`}>
                        {connectorOverview.google_sheets ? "Connected" : "Disconnected"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 3: Two Live Operational Feed Cards (Doctor Roster + Recent Voice Calls) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Active Doctor Roster Snapshot */}
                <div className="hva-card flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between pb-2.5 border-b border-[#EEF2F6]">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#0A2540]">Doctor roster</h3>
                      <p className="text-[12px] text-[#5B6B7F]">
                        Available consultants and shift coverage
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleTabChange("doctors")}
                      className="text-[12px] font-medium text-[#3B30C4] hover:underline cursor-pointer"
                    >
                      All {doctors.length} →
                    </button>
                  </div>

                  {doctors.length === 0 ? (
                    <div className="py-6 text-center text-[13px] text-[#5B6B7F]">
                      No doctors registered yet. Click &ldquo;Doctors &amp; shifts&rdquo; to add consultants.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EEF2F6]">
                      {doctors.slice(0, 4).map((doc) => {
                        const shifts = doc.availabilities?.filter((a) => a.is_available).length || 0;
                        const initial =
                          doc.full_name.replace(/^Dr\.?\s*/i, "").charAt(0).toUpperCase() || "D";
                        return (
                          <div key={doc.id} className="py-2.5 flex items-center justify-between gap-3 text-[13px]">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="w-[30px] h-[30px] rounded-[8px] bg-[#EEF0FF] text-[#3B30C4] font-semibold text-[12px] grid place-items-center shrink-0">
                                {initial}
                              </span>
                              <div className="min-w-0">
                                <div className="font-semibold text-[#0A2540] truncate">{doc.full_name}</div>
                                <div className="text-[11.5px] text-[#5B6B7F] truncate">
                                  {doc.specialization} · ₹{doc.consultation_fee ?? 500}
                                </div>
                              </div>
                            </div>
                            <span className="hva-tag hva-tag-n shrink-0">{shifts}d / wk</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Recent Voice Sessions Snapshot */}
                <div className="hva-card flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between pb-2.5 border-b border-[#EEF2F6]">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#0A2540]">Recent voice sessions</h3>
                      <p className="text-[12px] text-[#5B6B7F]">
                        Latest inbound and outbound patient calls
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleTabChange("analytics")}
                      className="text-[12px] font-medium text-[#3B30C4] hover:underline cursor-pointer"
                    >
                      Inspect logs →
                    </button>
                  </div>

                  {overviewCalls.length === 0 ? (
                    <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
                      <p className="text-[13px] text-[#5B6B7F]">
                        No voice sessions recorded yet.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleTabChange("voice")}
                        className="hva-btn hva-btn-ghost !h-[32px] !text-[12px]"
                      >
                        <Phone className="h-3.5 w-3.5 text-[#5144E0]" />
                        <span>Start a test call</span>
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EEF2F6]">
                      {overviewCalls.slice(0, 4).map((c) => (
                        <div key={c.id} className="py-2.5 flex items-center justify-between gap-3 text-[13px]">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-[30px] h-[30px] rounded-[8px] bg-[#E3F6EE] text-[#0B6B4A] font-semibold text-[12px] grid place-items-center shrink-0">
                              {(c.patient_name || "P").charAt(0).toUpperCase()}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0A2540] truncate">
                                {c.patient_name || "Patient"}{" "}
                                <span className="font-mono text-[11.5px] font-normal text-[#5B6B7F]">
                                  {c.caller_phone || ""}
                                </span>
                              </div>
                              <div className="text-[11.5px] text-[#5B6B7F]">
                                {c.duration_seconds}s{c.language ? ` · ${c.language}` : ""}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`hva-tag shrink-0 ${
                              c.analysis_status === "completed" ? "" : "hva-tag-w"
                            }`}
                          >
                            {c.analysis_status === "completed"
                              ? c.agent_score
                                ? `${c.agent_score.toFixed(1)}/10`
                                : "Done"
                              : "Pending"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* =========================================================================
              VIEW 2: DOCTORS & SHIFTS (UI Redesign Table Card)
              ========================================================================= */}
          {activeTab === "doctors" && (
            <div className="flex flex-col gap-4 flex-1 min-h-0">
              {isOperator && (
                <div className="hva-card py-3 px-4 bg-[#FFF3E0]/50 border-[#FDE68A] text-[#9A5200] flex items-center gap-2.5 text-[13px]">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>
                    <strong className="font-semibold">Operator View Only:</strong> You have read-only access to doctor schedules, fees, and shifts.
                  </span>
                </div>
              )}

              {doctorViewMode === "calendar" ? (
                <DutyRosterDashboard
                  doctors={doctors}
                  selectedDate={selectedRosterDate}
                  onSelectDate={handleSelectRosterDate}
                  doctorLeaves={doctorLeaves}
                  onToggleLeave={handleToggleDoctorLeaveOnDate}
                  onOpenEditDoctor={handleOpenEditDoctorModal}
                  onOpenAddDoctor={handleOpenAddDoctorModal}
                  onSwitchToTable={() => handleDoctorViewModeChange("table")}
                  isOperator={isOperator}
                  operatingHours={operatingHours}
                  showToast={showToast}
                />
              ) : (
                <div className="p-6 rounded-[12px] bg-white border border-[#E3E8EE] shadow-sm space-y-6">
                  {/* Filter Strip (Matches Patient details) */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-8 relative">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6B7A8C]" />
                      <input
                        type="text"
                        value={doctorSearchQuery}
                        onChange={(e) => setDoctorSearchQuery(e.target.value)}
                        placeholder="Search doctors by name or specialization..."
                        className="w-full pl-10 pr-4 py-2.5 rounded-[10px] bg-[#F6F9FC] border border-[#E3E8EE] text-xs sm:text-sm text-[#0A2540] placeholder:text-[#6B7A8C] focus:outline-none focus:border-[#5144E0] transition-colors"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <CustomSelect
                        value={selectedSpecialty}
                        onChange={(val) => setSelectedSpecialty(val)}
                        options={[
                          { value: "", label: "All specializations" },
                          ...allSpecialties.map((spec) => ({ value: spec, label: spec })),
                        ]}
                      />
                    </div>
                  </div>

                  {/* Doctors Table (Exact Patient Details Table UI) */}
                  {doctors.length === 0 ? (
                    <div className="py-16 text-center border-2 border-dashed border-[#E3E8EE] rounded-[12px] p-8 space-y-3">
                      <div className="w-12 h-12 rounded-[12px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center mx-auto">
                        <Stethoscope className="h-6 w-6" />
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-[#0A2540]">No doctors found</h3>
                        <p className="text-xs text-[#5B6B7F] mt-1 max-w-md mx-auto">
                          No doctors matched your filter criteria. Try adjusting the search or add a new doctor.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#F6F9FC] border-b border-[#E3E8EE] text-[#5B6B7F] uppercase font-semibold text-[11px] tracking-wider">
                          <tr>
                            <th className="py-3.5 px-5">Doctor Name</th>
                            <th className="py-3.5 px-4">Specialization</th>
                            <th className="py-3.5 px-4">Fee &amp; Slot</th>
                            <th className="py-3.5 px-4">Weekly Schedule</th>
                            <th className="py-3.5 px-4">Status</th>
                            {!isOperator && <th className="py-3.5 px-5 text-right">Actions</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF2F6]">
                          {doctors.map((doc) => {
                            const activeShiftsCount =
                              doc.availabilities?.filter((a) => a.is_available).length || 0;
                            const initial =
                              doc.full_name.replace(/^Dr\.?\s*/i, "").charAt(0).toUpperCase() || "D";

                            return (
                              <tr
                                key={doc.id}
                                className="hover:bg-[#F6F9FC] transition-colors"
                              >
                                {/* Name & Avatar */}
                                <td className="py-3.5 px-5 whitespace-nowrap">
                                  <div className="flex items-center gap-3">
                                    <div className="w-8 h-8 rounded-[9px] bg-[#EEF0FF] text-[#3B30C4] font-bold grid place-items-center text-xs shrink-0">
                                      {initial}
                                    </div>
                                    <div>
                                      <div className="font-semibold text-[#0A2540]">
                                        {doc.full_name}
                                      </div>
                                      <div className="text-[11px] text-[#5B6B7F]">
                                        {doc.email || "OPD Consultant"}
                                      </div>
                                    </div>
                                  </div>
                                </td>

                                {/* Specialization Badge */}
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#EEF0FF] text-[#3B30C4] font-medium">
                                    {doc.specialization}
                                  </span>
                                </td>

                                {/* Consultation Fee & Slot */}
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#E3F6EE] text-[#0B6B4A] font-mono font-medium">
                                    ₹{doc.consultation_fee ?? 500} · {doc.slot_duration_minutes || 15}m
                                  </span>
                                </td>

                                {/* Weekly Schedule */}
                                <td className="py-3.5 px-4 whitespace-nowrap text-[#5B6B7F]">
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#EEF2F6] text-[#425466]">
                                    <Clock className="h-3 w-3 text-[#5144E0]" />
                                    <span>{activeShiftsCount} days / week</span>
                                  </span>
                                </td>

                                {/* Status */}
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <span className="hva-tag">Active</span>
                                </td>

                                {/* Actions */}
                                {!isOperator && (
                                  <td className="py-3.5 px-5 text-right whitespace-nowrap">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEditDoctorModal(doc)}
                                        className="p-1.5 rounded-[8px] text-[#5B6B7F] hover:text-[#3B30C4] hover:bg-[#EEF0FF] transition-colors cursor-pointer"
                                        title="Edit Doctor & Shift Schedule"
                                      >
                                        <Edit3 className="h-4 w-4" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRequestDeleteDoctor(doc.id, doc.full_name)}
                                        className="p-1.5 rounded-[8px] text-[#5B6B7F] hover:text-[#B91C1C] hover:bg-[#FEE2E2] transition-colors cursor-pointer"
                                        title="Remove Doctor"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    </div>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* =========================================================================
              VIEW 3: PATIENT DETAILS (Excel Bulk Import/Export & Form CRUDL with PATCH)
              ========================================================================= */}
          {activeTab === "patients" && (
            <PatientsTab
              isOperator={isOperator}
              showToast={showToast}
              hospitalName={tenant?.name}
              hospitalPhoneNumber={tenant?.phone_number || phoneNumber}
              onNavigateToProfile={() => handleTabChange("profile")}
              portalContainer={headerActionsPortalNode}
            />
          )}

          {/* =========================================================================
              VIEW 4: USER ALLOCATION & STAFF MANAGEMENT (Invite Operators & Credentials)
              ========================================================================= */}
          {activeTab === "users" && (
            <UsersTab
              isOperator={isOperator}
              currentUserId={user?.id}
              showToast={showToast}
              hospitalName={tenant?.name}
              portalContainer={headerActionsPortalNode}
            />
          )}

          {/* =========================================================================
              VIEW 5: VOICE AI STUDIO (Continuous Telephone Call Simulation)
              ========================================================================= */}
          {activeTab === "voice" && (
            <div className="space-y-6">
              <VoiceStudioHub
                portalContainer={headerActionsPortalNode}
                showToast={showToast}
                isOperator={isOperator}
              />
            </div>
          )}

          {/* =========================================================================
              VIEW 5: HOSPITAL PROFILE & WEEKLY OPERATING CALENDAR (2-Column Grid: Location & Contacts on Left, Weekly Schedule on Right)
              ========================================================================= */}
          {activeTab === "profile" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left Column: Clinic Location (Top) & Contact Lines (Bottom) */}
              <div className="lg:col-span-5 space-y-4 min-w-0">
                {/* Card 1: Clinic Location & Regional Settings */}
                <div className="hva-card space-y-4">
                  <h3 className="text-[14px] font-semibold text-[#0A2540] flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-[#5144E0]" strokeWidth={1.8} />
                    <span>Clinic location &amp; timezone</span>
                  </h3>

                  {/* Street Address */}
                  <div className="min-w-0">
                    <label className="hva-lbl">Physical clinic address</label>
                    <div className="flex items-center gap-2.5 px-3 h-[38px] rounded-[8px] border border-[#D5DCE5] bg-white focus-within:border-[#5144E0]">
                      <MapPin className="h-4 w-4 text-[#6B7A8C] shrink-0" />
                      <input
                        type="text"
                        placeholder="Street address, wing, floor..."
                        value={address.street}
                        onChange={(e) => setAddress((prev) => ({ ...prev, street: e.target.value }))}
                        className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[#0A2540] placeholder-[#6B7A8C] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* City, State, PIN */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="min-w-0">
                      <label className="hva-lbl">City</label>
                      <input
                        type="text"
                        placeholder="City"
                        value={address.city}
                        onChange={(e) => setAddress((prev) => ({ ...prev, city: e.target.value }))}
                        className="hva-in"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="hva-lbl">State</label>
                      <input
                        type="text"
                        placeholder="State"
                        value={address.state}
                        onChange={(e) => setAddress((prev) => ({ ...prev, state: e.target.value }))}
                        className="hva-in"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="hva-lbl">PIN Code</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={6}
                        placeholder="PIN (6 digits)"
                        value={address.postal_code}
                        onChange={(e) =>
                          setAddress((prev) => ({
                            ...prev,
                            postal_code: e.target.value.replace(/\D/g, "").slice(0, 6),
                          }))
                        }
                        className="hva-in"
                      />
                    </div>
                  </div>

                  {/* Timezone */}
                  <div className="min-w-0">
                    <label className="hva-lbl">Regional schedule timezone</label>
                    <CustomSelect
                      value={timezone}
                      onChange={setTimezone}
                      icon={<Clock className="h-4 w-4" />}
                      options={[
                        { value: "Asia/Kolkata", label: "Asia/Kolkata (IST · UTC+5:30)" },
                        { value: "Asia/Dubai", label: "Asia/Dubai (GST · UTC+4:00)" },
                        { value: "Europe/London", label: "Europe/London (GMT/BST)" },
                        { value: "America/New_York", label: "America/New_York (EST · UTC-5)" },
                        { value: "America/Los_Angeles", label: "America/Los_Angeles (PST · UTC-8)" },
                      ]}
                    />
                  </div>
                </div>

                {/* Card 2: Contact Lines & Direct Portal */}
                <div className="hva-card space-y-4">
                  <h3 className="text-[14px] font-semibold text-[#0A2540] flex items-center gap-2">
                    <Phone className="h-4 w-4 text-[#5144E0]" strokeWidth={1.8} />
                    <span>Contact lines &amp; portal</span>
                  </h3>

                  {/* Main Phone */}
                  <div className="min-w-0">
                    <label className="hva-lbl">Hospital main phone</label>
                    <div className="flex items-center gap-2.5 px-3 h-[38px] rounded-[8px] border border-[#D5DCE5] bg-white focus-within:border-[#5144E0]">
                      <Phone className="h-4 w-4 text-[#6B7A8C] shrink-0" />
                      <input
                        type="tel"
                        inputMode="tel"
                        placeholder="+91 98765 43210"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value.replace(/[^0-9+\s-]/g, ""))}
                        className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[#0A2540] placeholder-[#6B7A8C] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Emergency Helpline */}
                  <div className="min-w-0">
                    <label className="hva-lbl">Emergency helpline</label>
                    <div className="flex items-center gap-2.5 px-3 h-[38px] rounded-[8px] border border-[#D5DCE5] bg-white focus-within:border-[#5144E0]">
                      <AlertCircle className="h-4 w-4 text-[#6B7A8C] shrink-0" />
                      <input
                        type="tel"
                        inputMode="tel"
                        placeholder="102 or 011-26567890"
                        value={emergencyContact}
                        onChange={(e) => setEmergencyContact(e.target.value.replace(/[^0-9+\s-]/g, ""))}
                        className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[#0A2540] placeholder-[#6B7A8C] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Weekly Operating Schedule */}
              <div className="lg:col-span-7 min-w-0">
                <div className="hva-card">
                  {/* Header: Title, Subtitle & Month Badge */}
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-[8px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center shrink-0 mt-0.5">
                        <Calendar className="h-4 w-4" strokeWidth={1.8} />
                      </div>
                      <div>
                        <h3 className="text-[14px] font-semibold text-[#0A2540] leading-tight">
                          Weekly operating schedule
                        </h3>
                        <p className="text-[13px] text-[#5B6B7F] mt-0.5 leading-relaxed">
                          Tap a weekday to open or close it every week. Tap any date to mark a one-off holiday.
                        </p>
                      </div>
                    </div>

                    <div className="px-3 py-1 rounded-full bg-[#EEF0FF] text-[12px] font-medium text-[#3B30C4] shrink-0 whitespace-nowrap">
                      {currentMonthLabel}
                    </div>
                  </div>

                  {/* Top Weekday Buttons (Mon to Sun) */}
                  <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                    {WEEKDAYS.map((day) => {
                      const h = operatingHours.find((item) => item.day_of_week === day.index);
                      const isOpen = h ? !h.is_closed : day.index !== 6;
                      const timeText = isOpen
                        ? formatShortRange(h?.open_time || "09:00", h?.close_time || "20:00", false)
                        : "Off";

                      return (
                        <button
                          key={day.index}
                          type="button"
                          onClick={() => handleToggleOperatingDay(day.index)}
                          title={`Click to ${isOpen ? "close" : "open"} ${day.label}`}
                          className={`py-2 px-1 rounded-[8px] text-center transition-all cursor-pointer flex flex-col items-center justify-center select-none ${
                            isOpen
                              ? "bg-[#5144E0] text-white hover:bg-[#4338CA] shadow-[0_1px_2px_rgba(81,68,224,0.3)]"
                              : "bg-white border border-[#E3E8EE] text-[#0A2540] hover:border-[#5144E0]"
                          }`}
                        >
                          <span className="font-semibold text-[12px] leading-tight">{day.label}</span>
                          <span
                            className={`text-[10.5px] font-medium leading-tight mt-0.5 ${
                              isOpen ? "text-[#E0E7FF]" : "text-[#6B7A8C]"
                            }`}
                          >
                            {timeText}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* 7-Column Calendar Grid */}
                  <div className="grid grid-cols-7 gap-1.5 sm:gap-2 mt-3">
                    {/* Spacers for days before the 1st */}
                    {Array.from({ length: startOffset }).map((_, i) => (
                      <div key={`spacer-${i}`} className="min-h-[54px] sm:min-h-[60px]" />
                    ))}

                    {/* Days 1 through totalDaysInMonth */}
                    {Array.from({ length: totalDaysInMonth }, (_, i) => i + 1).map((dayNum) => {
                      const dayOfWeek = (startOffset + dayNum - 1) % 7;
                      const h = operatingHours.find((item) => item.day_of_week === dayOfWeek);
                      const isRegularClosed = h ? h.is_closed : dayOfWeek === 6;
                      const isHoliday = holidays.includes(dayNum);
                      const isToday = dayNum === todayDate;
                      const timeText = isRegularClosed
                        ? "Off"
                        : formatShortRange(h?.open_time || "09:00", h?.close_time || "20:00", false);

                      return (
                        <button
                          key={dayNum}
                          type="button"
                          onClick={() => handleToggleHoliday(dayNum)}
                          title={
                            isHoliday
                              ? `Day ${dayNum}: Holiday (Click to remove)`
                              : isRegularClosed
                              ? `Day ${dayNum}: Off duty (Click to mark Holiday)`
                              : `Day ${dayNum}: Open ${timeText} (Click to mark Holiday)`
                          }
                          className={`relative rounded-[10px] p-2 flex flex-col justify-between min-h-[54px] sm:min-h-[60px] transition-all cursor-pointer select-none text-left ${
                            isHoliday
                              ? "bg-[#FFF3E0] border border-[#F59E0B]"
                              : isRegularClosed
                              ? "calendar-off-striped border border-[#E3E8EE]"
                              : "bg-[#F6F9FC] border border-[#E3E8EE] hover:border-[#5144E0]"
                          } ${
                            isToday
                              ? "ring-2 ring-[#5144E0] border-[#5144E0]"
                              : ""
                          }`}
                        >
                          <span
                            className={`font-semibold text-[12px] leading-none ${
                              isHoliday
                                ? "text-[#9A5200]"
                                : isRegularClosed
                                ? "text-[#6B7A8C]"
                                : "text-[#0A2540]"
                            }`}
                          >
                            {dayNum}
                          </span>
                          <span
                            className={`text-[10.5px] font-medium leading-none ${
                              isHoliday
                                ? "text-[#9A5200] font-semibold"
                                : isRegularClosed
                                ? "text-[#6B7A8C]"
                                : "text-[#5B6B7F]"
                            }`}
                          >
                            {isHoliday ? "Holiday" : timeText}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Bottom Footer: Legend & Summary */}
                  <div className="flex items-center justify-between flex-wrap gap-3 pt-3.5 border-t border-[#EEF2F6] mt-4">
                    {/* Left: Legend items */}
                    <div className="flex items-center gap-4 text-[12px] text-[#5B6B7F] flex-wrap">
                      {/* Open Timing */}
                      <div className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-[#5144E0] shrink-0" />
                        <span className="font-medium text-[#0A2540]">
                          {legendOpenText}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowShiftModal(true)}
                          className="p-1 rounded-[6px] hover:bg-[#EEF0FF] text-[#3B30C4] transition-colors cursor-pointer"
                          title="Customize Shift Timings & Presets"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Off Duty */}
                      <div className="flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-[4px] border border-[#E3E8EE] calendar-off-striped shrink-0" />
                        <span className="font-medium">Off duty</span>
                      </div>

                      {/* Holiday */}
                      <div className="flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-[4px] border border-[#F59E0B] bg-[#FFF3E0] shrink-0" />
                        <span className="font-medium">Holiday</span>
                      </div>
                    </div>

                    {/* Right: Summary Stats */}
                    <div className="text-[12px] text-[#5B6B7F]">
                      <span className="text-[#0A2540] font-semibold">{openDaysCount}</span> open days this month ·{" "}
                      <span className="text-[#0A2540] font-semibold">{totalWeeklyOperatingHours} hrs / wk</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =========================================================================
              VIEW 6: EXTERNAL CONNECTORS & SYNC (Google Calendar, Google Sheets, Radicale)
              ========================================================================= */}
          {activeTab === "connectors" && (
            <ConnectorsTab
              tenant={tenant}
              isOperator={isOperator}
              showToast={showToast}
              portalContainer={headerActionsPortalNode}
            />
          )}

          {/* =========================================================================
              VIEW 7: VOICE AI PERFORMANCE & BUSINESS INTELLIGENCE ANALYTICS
              ========================================================================= */}
          {activeTab === "analytics" && (
            <AnalyticsTab
              tenant={tenant}
              isOperator={isOperator}
              showToast={showToast}
              portalContainer={headerActionsPortalNode}
            />
          )}

          {activeTab === "unresolved" && (
            <UnresolvedCallsTab
              showToast={showToast}
              portalContainer={headerActionsPortalNode}
            />
          )}

          {/* =========================================================================
              VIEW 8: VOICE AI CONFIGURATION & PROMPT SETTINGS
              ========================================================================= */}
          {activeTab === "settings" && (
            <AgentConfigTab
              isOperator={isOperator}
              portalContainer={headerActionsPortalNode}
            />
          )}
        </main>
      </div>

      {/* =========================================================================
          REGISTER / EDIT PHYSICIAN MODAL POPUP
          ========================================================================= */}
      {showDoctorModal &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#0A2540]/45 backdrop-blur-[3px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-in fade-in duration-150"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowDoctorModal(false);
            }}
          >
            <div className="relative w-full max-w-[1280px] max-h-[92vh] flex flex-col rounded-[14px] bg-white border border-[#E3E8EE] shadow-[0_24px_60px_-12px_rgba(10,37,64,0.28)] overflow-hidden animate-in zoom-in-95 duration-150">
              {/* Modal Header */}
              <div className="px-6 py-4 border-b border-[#E3E8EE] flex items-center justify-between shrink-0 bg-white">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-[9px] bg-[#5144E0] text-white grid place-items-center shadow-[0_1px_2px_rgba(81,68,224,0.35)]">
                    <Stethoscope className="h-[18px] w-[18px]" strokeWidth={1.8} />
                  </div>
                  <div>
                    <h2 className="text-[16px] font-bold text-[#0A2540] leading-tight">
                      {editingDoctorId ? "Edit doctor details & shift schedule" : "Register new doctor"}
                    </h2>
                    <p className="text-[12.5px] text-[#5B6B7F] mt-0.5">
                      Set doctor credentials, consultation fees, weekly shifts, and duty calendar.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowDoctorModal(false)}
                  className="w-8 h-8 rounded-[8px] border border-[#E3E8EE] bg-white text-[#5B6B7F] hover:text-[#0A2540] hover:bg-[#F6F9FC] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Modal Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSaveDoctor();
                }}
                noValidate
                className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#F6F9FC]"
              >
                {/* Scrollable Form Body */}
                <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
                  {doctorFormError && (
                    <div className="p-3 rounded-[8px] bg-[#FEE2E2] border border-[#FECACA] text-[12.5px] text-[#991B1B] font-medium flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{doctorFormError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                    {/* LEFT COLUMN */}
                    <div className="lg:col-span-7 space-y-4">
                      {/* SECTION 1 */}
                      <div className="hva-card space-y-4">
                        <div className="flex items-center gap-2.5 pb-2.5 border-b border-[#EEF2F6]">
                          <div className="w-7 h-7 rounded-[7px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center">
                            <User className="h-4 w-4" strokeWidth={1.8} />
                          </div>
                          <div>
                            <h4 className="text-[13.5px] font-semibold text-[#0A2540] leading-tight">
                              Basic Details &amp; Consultation Fees
                            </h4>
                            <p className="text-[12px] text-[#5B6B7F]">
                              Doctor's name, specialization, consultation fee, and slot duration.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="sm:col-span-2">
                            <div className="flex items-center justify-between mb-1.5">
                              <label className="text-[12.5px] font-semibold text-[#425466]">Full name</label>
                              <span className="text-[#3B30C4] text-[11px] font-medium">Required</span>
                            </div>
                            <div className="relative">
                              <User className="absolute left-3 top-[11px] h-4 w-4 text-[#6B7A8C]" />
                              <input
                                type="text"
                                placeholder="Dr. Anita Sharma"
                                value={doctorFormData.full_name}
                                onChange={(e) =>
                                  setDoctorFormData((prev) => ({ ...prev, full_name: e.target.value }))
                                }
                                className="hva-in !pl-9"
                              />
                            </div>
                          </div>

                          <div className="sm:col-span-2">
                            <div className="flex items-center justify-between mb-1.5">
                              <label className="text-[12.5px] font-semibold text-[#425466]">Specialization</label>
                              <span className="text-[#3B30C4] text-[11px] font-medium">Required</span>
                            </div>
                            <div className="relative">
                              <Stethoscope className="absolute left-3 top-[11px] h-4 w-4 text-[#6B7A8C]" />
                              <input
                                type="text"
                                placeholder="General Physician"
                                value={doctorFormData.specialization}
                                onChange={(e) =>
                                  setDoctorFormData((prev) => ({ ...prev, specialization: e.target.value }))
                                }
                                className="hva-in !pl-9"
                              />
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap pt-2">
                              {["General Physician", "Cardiology", "Pediatrics", "Orthopedics", "Dentistry", "Neurology"].map((spec) => {
                                const isSelected = doctorFormData.specialization === spec;
                                return (
                                  <button
                                    key={spec}
                                    type="button"
                                    onClick={() => setDoctorFormData((prev) => ({ ...prev, specialization: spec }))}
                                    className={`px-2.5 py-1 rounded-full text-[11.5px] transition-all cursor-pointer ${
                                      isSelected
                                        ? "border border-[#5144E0] text-[#3B30C4] bg-[#EEF0FF] font-semibold"
                                        : "border border-[#E3E8EE] text-[#5B6B7F] bg-white hover:border-[#5144E0] hover:text-[#3B30C4]"
                                    }`}
                                  >
                                    {spec}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div>
                            <label className="hva-lbl">Consultation fee (₹ INR)</label>
                            <div className="relative">
                              <span className="absolute left-3 top-[9px] text-[13px] font-semibold text-[#5B6B7F]">₹</span>
                              <input
                                type="number"
                                placeholder="500"
                                value={doctorFormData.consultation_fee}
                                onChange={(e) =>
                                  setDoctorFormData((prev) => ({
                                    ...prev,
                                    consultation_fee: Number(e.target.value),
                                  }))
                                }
                                className="hva-in !pl-7"
                              />
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap pt-2">
                              {[300, 500, 800, 1000, 1500].map((fee) => {
                                const isSelected = doctorFormData.consultation_fee === fee;
                                return (
                                  <button
                                    key={fee}
                                    type="button"
                                    onClick={() => setDoctorFormData((prev) => ({ ...prev, consultation_fee: fee }))}
                                    className={`px-2.5 py-0.5 rounded-full text-[11px] transition-all cursor-pointer ${
                                      isSelected
                                        ? "border border-[#5144E0] text-[#3B30C4] bg-[#EEF0FF] font-semibold"
                                        : "border border-[#E3E8EE] text-[#5B6B7F] bg-white hover:border-[#5144E0] hover:text-[#3B30C4]"
                                    }`}
                                  >
                                    ₹{fee}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div>
                            <label className="hva-lbl">Slot duration</label>
                            <div className="grid grid-cols-4 gap-2">
                              {SLOT_DURATIONS.map((dur) => {
                                const isSelected = doctorFormData.slot_duration === dur;
                                return (
                                  <button
                                    key={dur}
                                    type="button"
                                    onClick={() => setDoctorFormData((prev) => ({ ...prev, slot_duration: dur }))}
                                    className={`h-[38px] rounded-[8px] font-semibold text-[12.5px] flex items-center justify-center transition-all cursor-pointer ${
                                      isSelected
                                        ? "bg-[#5144E0] text-white shadow-[0_1px_2px_rgba(81,68,224,0.3)]"
                                        : "border border-[#E3E8EE] bg-white text-[#0A2540] hover:border-[#5144E0]"
                                    }`}
                                  >
                                    {dur}m
                                  </button>
                                );
                              })}
                            </div>
                            <p className="text-[11px] text-[#6B7A8C] pt-1.5">
                              Voice AI allocates {doctorFormData.slot_duration} minutes per appointment slot.
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* SECTION 2 */}
                      <div className="hva-card space-y-4">
                        <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 border-b border-[#EEF2F6]">
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-[7px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center">
                              <Clock className="h-4 w-4" strokeWidth={1.8} />
                            </div>
                            <div>
                              <h4 className="text-[13.5px] font-semibold text-[#0A2540] leading-tight">
                                Consultation Shift Schedule
                              </h4>
                              <p className="text-[12px] text-[#5B6B7F]">
                                Select any weekday to customize start and end consultation hours.
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => applyDoctorShiftPreset("all-week")}
                              className="px-2.5 py-1 rounded-[7px] text-[11px] font-medium bg-[#F6F9FC] border border-[#E3E8EE] text-[#425466] hover:text-[#3B30C4] hover:border-[#5144E0] transition-colors cursor-pointer"
                            >
                              All 7 days
                            </button>
                            <button
                              type="button"
                              onClick={() => applyDoctorShiftPreset("mon-sat")}
                              className="px-2.5 py-1 rounded-[7px] text-[11px] font-medium bg-[#F6F9FC] border border-[#E3E8EE] text-[#425466] hover:text-[#3B30C4] hover:border-[#5144E0] transition-colors cursor-pointer"
                            >
                              Mon-Sat (9-6)
                            </button>
                            <button
                              type="button"
                              onClick={() => applyDoctorShiftPreset("weekdays")}
                              className="px-2.5 py-1 rounded-[7px] text-[11px] font-medium bg-[#F6F9FC] border border-[#E3E8EE] text-[#425466] hover:text-[#3B30C4] hover:border-[#5144E0] transition-colors cursor-pointer"
                            >
                              Mon-Fri (9-5)
                            </button>
                            <button
                              type="button"
                              onClick={() => applyDoctorShiftPreset("clear")}
                              className="px-2.5 py-1 rounded-[7px] text-[11px] font-medium bg-[#F6F9FC] border border-[#E3E8EE] text-[#425466] hover:text-[#B91C1C] hover:border-[#FECACA] transition-colors cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-[#6B7A8C]">
                            <span>SELECT WEEKDAY TO CONFIGURE</span>
                            <span className="text-[#3B30C4]">{totalDoctorWeeklyHours}</span>
                          </div>

                          <div className="grid grid-cols-7 gap-1.5">
                            {WEEKDAYS.map((day) => {
                              const avail = doctorFormData.availabilities.find(
                                (a) => a.day_of_week === day.index
                              );
                              const isActive = avail ? avail.is_active : false;
                              const isSelected = selectedModalDayIndex === day.index;
                              const timeText = isActive
                                ? formatShortRange(avail?.start_time, avail?.end_time, false)
                                : "Off";

                              return (
                                <button
                                  key={day.index}
                                  type="button"
                                  onClick={() => setSelectedModalDayIndex(day.index)}
                                  title={`Select ${day.label} to configure shift`}
                                  className={`py-2 px-1 rounded-[8px] text-center transition-all cursor-pointer flex flex-col items-center justify-center select-none ${
                                    isSelected
                                      ? "bg-[#5144E0] text-white shadow-[0_1px_2px_rgba(81,68,224,0.35)]"
                                      : isActive
                                      ? "bg-[#EEF0FF] border border-[#D4D0FA] text-[#3B30C4] hover:border-[#5144E0]"
                                      : "bg-white border border-[#E3E8EE] text-[#6B7A8C] hover:border-[#5144E0]"
                                  }`}
                                >
                                  <span className="font-semibold text-[11.5px] leading-tight">{day.label}</span>
                                  <span
                                    className={`text-[9.5px] font-medium leading-tight mt-0.5 ${
                                      isSelected
                                        ? "text-[#E0E7FF]"
                                        : isActive
                                        ? "text-[#3B30C4]"
                                        : "text-[#6B7A8C]"
                                    }`}
                                  >
                                    {timeText}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {(() => {
                          const currentDay = WEEKDAYS.find((d) => d.index === selectedModalDayIndex) || WEEKDAYS[0];
                          const currentAvail = doctorFormData.availabilities.find(
                            (a) => a.day_of_week === selectedModalDayIndex
                          ) || {
                            day_of_week: selectedModalDayIndex,
                            start_time: "09:00",
                            end_time: "18:00",
                            is_active: false,
                          };

                          return (
                            <div className="p-3.5 rounded-[10px] bg-[#F6F9FC] border border-[#E3E8EE] space-y-3">
                              <div className="flex items-center justify-between flex-wrap gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-[13px] text-[#0A2540]">
                                    {DAYS_OF_WEEK[currentDay.index]} Shift:
                                  </span>
                                  <span className={currentAvail.is_active ? "hva-tag" : "hva-tag hva-tag-n"}>
                                    {currentAvail.is_active ? "Active on Duty" : "Off Duty"}
                                  </span>
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleDoctorModalDay(selectedModalDayIndex)}
                                    className={`px-3 py-1 rounded-[7px] text-[12px] font-semibold transition-all cursor-pointer ${
                                      currentAvail.is_active
                                        ? "bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA] hover:bg-[#FECACA]"
                                        : "bg-[#5144E0] text-white hover:bg-[#4338CA]"
                                    }`}
                                  >
                                    {currentAvail.is_active ? "Set as Off Duty" : "Enable Shift"}
                                  </button>
                                  {currentAvail.is_active && (
                                    <button
                                      type="button"
                                      onClick={() => handleCopyDayToAllDays(selectedModalDayIndex)}
                                      className="px-2.5 py-1 rounded-[7px] text-[11.5px] font-medium bg-white hover:bg-[#EEF0FF] text-[#3B30C4] border border-[#E3E8EE] transition-all cursor-pointer"
                                      title="Copy these hours to all active days"
                                    >
                                      Copy to All Days
                                    </button>
                                  )}
                                </div>
                              </div>

                              {currentAvail.is_active ? (
                                <div className="space-y-2.5 pt-2 border-t border-[#E3E8EE]">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[11px] font-semibold text-[#6B7A8C] mr-1">
                                      Presets:
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleApplyDayPreset(selectedModalDayIndex, "morning")}
                                      className="px-2 py-0.5 rounded-[6px] text-[11px] font-medium bg-white border border-[#E3E8EE] hover:border-[#5144E0] hover:text-[#3B30C4] cursor-pointer"
                                    >
                                      Morning (09:00 - 13:00)
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleApplyDayPreset(selectedModalDayIndex, "afternoon")}
                                      className="px-2 py-0.5 rounded-[6px] text-[11px] font-medium bg-white border border-[#E3E8EE] hover:border-[#5144E0] hover:text-[#3B30C4] cursor-pointer"
                                    >
                                      Afternoon (13:00 - 17:00)
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleApplyDayPreset(selectedModalDayIndex, "evening")}
                                      className="px-2 py-0.5 rounded-[6px] text-[11px] font-medium bg-white border border-[#E3E8EE] hover:border-[#5144E0] hover:text-[#3B30C4] cursor-pointer"
                                    >
                                      Evening (17:00 - 21:00)
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleApplyDayPreset(selectedModalDayIndex, "fullday")}
                                      className="px-2 py-0.5 rounded-[6px] text-[11px] font-medium bg-white border border-[#E3E8EE] hover:border-[#5144E0] hover:text-[#3B30C4] cursor-pointer"
                                    >
                                      Full Day (09:00 - 18:00)
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleApplyDayPreset(selectedModalDayIndex, "night")}
                                      className="px-2 py-0.5 rounded-[6px] text-[11px] font-medium bg-white border border-[#E3E8EE] hover:border-[#5144E0] hover:text-[#3B30C4] cursor-pointer"
                                    >
                                      Night (20:00 - 08:00)
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-3 flex-wrap bg-white p-2.5 rounded-[8px] border border-[#E3E8EE]">
                                    <div className="flex items-center gap-2">
                                      <span className="text-[12px] font-medium text-[#425466]">Start time:</span>
                                      <input
                                        type="time"
                                        value={currentAvail.start_time}
                                        onChange={(e) =>
                                          handleSetDayTimes(selectedModalDayIndex, e.target.value, currentAvail.end_time)
                                        }
                                        className="h-8 px-2.5 rounded-[6px] border border-[#D5DCE5] bg-white text-[12px] font-mono font-semibold text-[#0A2540] focus:outline-none focus:border-[#5144E0]"
                                      />
                                    </div>

                                    <div className="flex items-center gap-2">
                                      <span className="text-[12px] font-medium text-[#425466]">End time:</span>
                                      <input
                                        type="time"
                                        value={currentAvail.end_time}
                                        onChange={(e) =>
                                          handleSetDayTimes(selectedModalDayIndex, currentAvail.start_time, e.target.value)
                                        }
                                        className="h-8 px-2.5 rounded-[6px] border border-[#D5DCE5] bg-white text-[12px] font-mono font-semibold text-[#0A2540] focus:outline-none focus:border-[#5144E0]"
                                      />
                                    </div>

                                    <span className="text-[12px] font-semibold text-[#3B30C4] ml-auto">
                                      {formatShortRange(currentAvail.start_time, currentAvail.end_time, true)}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <div className="text-[12px] text-[#5B6B7F] py-1">
                                  {DAYS_OF_WEEK[currentDay.index]} is marked as Off Duty. Click "Enable Shift" above to assign consultation hours for {DAYS_OF_WEEK[currentDay.index]}.
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>

                    {/* RIGHT COLUMN: Duty & Leave Calendar Preview */}
                    <div className="lg:col-span-5 hva-card space-y-4">
                      <div className="flex items-center justify-between pb-2.5 border-b border-[#EEF2F6]">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-[7px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center">
                            <Calendar className="h-4 w-4" strokeWidth={1.8} />
                          </div>
                          <div>
                            <h4 className="text-[13.5px] font-semibold text-[#0A2540] leading-tight">
                              Duty &amp; Leave Calendar ({currentMonthLabel})
                            </h4>
                            <p className="text-[12px] text-[#5B6B7F]">
                              Tap any calendar date below to toggle doctor leave.
                            </p>
                          </div>
                        </div>

                        {doctorModalLeaves.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setDoctorModalLeaves([])}
                            className="text-[11.5px] font-semibold text-[#B91C1C] hover:underline cursor-pointer"
                          >
                            Clear leaves
                          </button>
                        )}
                      </div>

                      <div className="space-y-1">
                        <div className="grid grid-cols-7 gap-1 text-center font-semibold text-[10.5px] text-[#6B7A8C] uppercase pb-1">
                          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                            <div key={d}>{d}</div>
                          ))}
                        </div>

                        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                          {Array.from({ length: startOffset }).map((_, i) => (
                            <div key={`modal-spacer-${i}`} className="min-h-[46px]" />
                          ))}

                          {Array.from({ length: totalDaysInMonth }, (_, i) => i + 1).map((dayNum) => {
                            const dayOfWeek = (startOffset + dayNum - 1) % 7;
                            const avail = doctorFormData.availabilities.find(
                              (a) => a.day_of_week === dayOfWeek
                            );
                            const isRegularActive = avail ? avail.is_active : false;
                            const isLeave = doctorModalLeaves.includes(dayNum);
                            const isToday = dayNum === todayDate;
                            const timeText = isRegularActive
                              ? formatShortRange(avail?.start_time, avail?.end_time, false)
                              : "Off";

                            return (
                              <button
                                key={dayNum}
                                type="button"
                                onClick={() => handleToggleDoctorModalLeave(dayNum)}
                                title={
                                  isLeave
                                    ? `Day ${dayNum}: On Leave (Click to remove)`
                                    : isRegularActive
                                    ? `Day ${dayNum}: Shift ${timeText} (Click to mark leave)`
                                    : `Day ${dayNum}: Off duty`
                                }
                                className={`relative rounded-[8px] p-1.5 flex flex-col justify-between min-h-[48px] transition-all cursor-pointer select-none text-left ${
                                  isLeave
                                    ? "bg-[#FFF3E0] border border-[#F59E0B]"
                                    : isRegularActive
                                    ? "bg-white border border-[#E3E8EE] hover:border-[#5144E0]"
                                    : "calendar-off-striped border border-[#E3E8EE]"
                                } ${
                                  isToday
                                    ? "ring-2 ring-[#5144E0]"
                                    : ""
                                }`}
                              >
                                <span
                                  className={`font-semibold text-[11px] leading-none ${
                                    isLeave
                                      ? "text-[#9A5200]"
                                      : isRegularActive
                                      ? "text-[#0A2540]"
                                      : "text-[#6B7A8C]"
                                  }`}
                                >
                                  {dayNum}
                                </span>
                                <span
                                  className={`text-[9px] font-medium leading-none mt-1 ${
                                    isLeave
                                      ? "text-[#9A5200] font-semibold"
                                      : isRegularActive
                                      ? "text-[#3B30C4]"
                                      : "text-[#6B7A8C]"
                                  }`}
                                >
                                  {isLeave ? "Leave" : timeText}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[#EEF2F6] space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[#6B7A8C]">
                          <span>SCHEDULED LEAVES</span>
                          <span className="text-[#9A5200]">{doctorModalLeaves.length} day{doctorModalLeaves.length === 1 ? "" : "s"}</span>
                        </div>

                        {doctorModalLeaves.length > 0 ? (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {doctorModalLeaves
                              .slice()
                              .sort((a, b) => a - b)
                              .map((leaveDay) => (
                                <span
                                  key={leaveDay}
                                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FFF3E0] text-[#9A5200]"
                                >
                                  <span>{currentMonthLabel.slice(0, 3)} {leaveDay}</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleDoctorModalLeave(leaveDay);
                                    }}
                                    className="hover:text-[#B91C1C] cursor-pointer ml-1 text-xs font-bold leading-none"
                                    title="Remove leave"
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                          </div>
                        ) : (
                          <p className="text-[12px] text-[#5B6B7F]">
                            No one-off leaves scheduled. Doctor will be on duty on all active weekdays.
                          </p>
                        )}
                      </div>

                      <div className="px-3 py-2 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] flex items-center justify-between text-[11.5px] text-[#5B6B7F]">
                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#5144E0]" />
                            <span>Shift</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-[3px] calendar-off-striped border border-[#E3E8EE]" />
                            <span>Off</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-[3px] bg-[#FFF3E0] border border-[#F59E0B]" />
                            <span>Leave</span>
                          </div>
                        </div>

                        <div>
                          <strong className="text-[#0A2540]">
                            {doctorModalActiveDaysCount} of 7 days
                          </strong>{" "}
                          active ({doctorModalOpenDaysCount} open days)
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* STICKY FOOTER */}
                <div className="shrink-0 px-6 py-3.5 border-t border-[#E3E8EE] bg-white flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[12.5px] text-[#5B6B7F]">
                    <span className="font-semibold text-[#0A2540]">
                      {doctorModalActiveDaysCount} active days
                    </span>
                    <span>·</span>
                    <span>{totalDoctorWeeklyHours}</span>
                    {doctorModalLeaves.length > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-[#9A5200] font-semibold">
                          {doctorModalLeaves.length} leave{doctorModalLeaves.length > 1 ? "s" : ""}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowDoctorModal(false)}
                      className="hva-btn hva-btn-ghost"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingDoctor}
                      className="hva-btn"
                    >
                      {isSavingDoctor ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <Check className="h-4 w-4" />
                          <span>{editingDoctorId ? "Update doctor" : "Save doctor to roster"}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            </div>
        </div>,
        document.body
      )}

      {/* =========================================================================
          DOCTOR DELETE CONFIRMATION MODAL
          ========================================================================= */}
      {doctorToDelete &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#0A2540]/45 backdrop-blur-[3px]">
            <div className="w-full max-w-md rounded-[14px] bg-white border border-[#E3E8EE] p-6 shadow-2xl relative space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-[10px] bg-[#FEE2E2] text-[#B91C1C] grid place-items-center shrink-0">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-[#0A2540]">
                    Remove Doctor from Roster?
                  </h3>
                  <p className="text-[12.5px] text-[#5B6B7F]">
                    This will remove the doctor and their weekly shift availability from {tenant?.name || "the hospital"}.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-[8px] bg-[#F6F9FC] border border-[#E3E8EE] text-[13px] space-y-1">
                <div className="font-semibold text-[#0A2540]">
                  {doctorToDelete.name}
                </div>
                <div className="text-[12px] text-[#5B6B7F]">
                  Action cannot be undone once confirmed.
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#EEF2F6]">
                <button
                  type="button"
                  onClick={() => setDoctorToDelete(null)}
                  disabled={isDeletingDoctor}
                  className="hva-btn hva-btn-ghost"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteDoctor}
                  disabled={isDeletingDoctor}
                  className="hva-btn !bg-[#DC2626] hover:!bg-[#B91C1C]"
                >
                  {isDeletingDoctor && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{isDeletingDoctor ? "Removing..." : "Yes, Remove Doctor"}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* =========================================================================
          CUSTOMIZE SHIFT HOURS & PRESETS MODAL POPUP
          ========================================================================= */}
      {showShiftModal &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#0A2540]/45 backdrop-blur-[3px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowShiftModal(false);
            }}
          >
            <div className="w-full max-w-md bg-white rounded-[14px] shadow-2xl border border-[#E3E8EE] p-6 space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-[#EEF2F6]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[15px] text-[#0A2540]">
                      Shift Hours &amp; Presets
                    </h3>
                    <p className="text-[12px] text-[#5B6B7F]">
                      Update operating shift hours or apply standard clinic schedules
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShiftModal(false)}
                  className="p-1.5 rounded-[8px] hover:bg-[#F6F9FC] text-[#6B7A8C] hover:text-[#0A2540] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <label className="hva-lbl">Quick Presets</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      applyStandardPreset();
                      setShowShiftModal(false);
                    }}
                    className="p-2.5 rounded-[8px] text-[12.5px] font-medium text-left bg-[#F6F9FC] hover:bg-[#EEF0FF] border border-[#E3E8EE] hover:border-[#5144E0] text-[#0A2540] transition-all cursor-pointer"
                  >
                    <div className="font-semibold text-[#3B30C4]">Standard</div>
                    <div className="text-[11px] text-[#5B6B7F]">Mon-Sat (9a-8p), Sun Off</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      applyWeekdaysPreset();
                      setShowShiftModal(false);
                    }}
                    className="p-2.5 rounded-[8px] text-[12.5px] font-medium text-left bg-[#F6F9FC] hover:bg-[#EEF0FF] border border-[#E3E8EE] hover:border-[#5144E0] text-[#0A2540] transition-all cursor-pointer"
                  >
                    <div className="font-semibold text-[#3B30C4]">Office Hours</div>
                    <div className="text-[11px] text-[#5B6B7F]">Mon-Fri (9a-5p), Wknd Off</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      applyAllWeekPreset();
                      setShowShiftModal(false);
                    }}
                    className="p-2.5 rounded-[8px] text-[12.5px] font-medium text-left bg-[#F6F9FC] hover:bg-[#EEF0FF] border border-[#E3E8EE] hover:border-[#5144E0] text-[#0A2540] transition-all cursor-pointer"
                  >
                    <div className="font-semibold text-[#3B30C4]">All 7 Days</div>
                    <div className="text-[11px] text-[#5B6B7F]">Daily 9am-8pm</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      applyClearAllPreset();
                      setShowShiftModal(false);
                    }}
                    className="p-2.5 rounded-[8px] text-[12.5px] font-medium text-left bg-[#F6F9FC] hover:bg-[#FEE2E2] border border-[#E3E8EE] hover:border-[#FECACA] text-[#B91C1C] transition-all cursor-pointer"
                  >
                    <div className="font-semibold">Clear All</div>
                    <div className="text-[11px] text-[#5B6B7F]">Mark all days off duty</div>
                  </button>
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-[#EEF2F6]">
                <label className="hva-lbl">Custom Shift Hours (applies to active days)</label>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11.5px] font-medium text-[#5B6B7F] block mb-1">
                      Opening Time
                    </label>
                    <input
                      type="time"
                      value={customShiftOpen}
                      onChange={(e) => setCustomShiftOpen(e.target.value)}
                      className="hva-in font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11.5px] font-medium text-[#5B6B7F] block mb-1">
                      Closing Time
                    </label>
                    <input
                      type="time"
                      value={customShiftClose}
                      onChange={(e) => setCustomShiftClose(e.target.value)}
                      className="hva-in font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#EEF2F6]">
                <button
                  type="button"
                  onClick={() => setShowShiftModal(false)}
                  className="hva-btn hva-btn-ghost"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => applyCustomShift(customShiftOpen, customShiftClose)}
                  className="hva-btn"
                >
                  Apply Hours
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* =========================================================================
          QUICK JUMP COMMAND PALETTE (⌘K)
          ========================================================================= */}
      {isQuickJumpOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[110] bg-[#0A2540]/35 backdrop-blur-[2px] flex items-start justify-center pt-[14vh] p-4"
            onClick={() => setIsQuickJumpOpen(false)}
          >
            <div
              className="w-full max-w-[460px] rounded-[12px] bg-white border border-[#E3E8EE] shadow-[0_20px_50px_-12px_rgba(10,37,64,0.28)] overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2.5 px-3.5 h-[44px] border-b border-[#E3E8EE]">
                <Search className="h-4 w-4 text-[#6B7A8C]" />
                <input
                  type="text"
                  autoFocus
                  value={quickJumpQuery}
                  onChange={(e) => setQuickJumpQuery(e.target.value)}
                  placeholder="Jump to section or view..."
                  className="flex-1 text-[13.5px] text-[#0A2540] placeholder-[#6B7A8C] focus:outline-none bg-transparent"
                />
                <button
                  type="button"
                  onClick={() => setIsQuickJumpOpen(false)}
                  className="text-[11px] px-1.5 py-0.5 rounded border border-[#E3E8EE] text-[#6B7A8C]"
                >
                  ESC
                </button>
              </div>
              <div className="max-h-[300px] overflow-y-auto p-1.5">
                {NAV_GROUPS.flatMap((g) => g.items)
                  .filter(
                    (item) =>
                      !quickJumpQuery.trim() ||
                      item.label.toLowerCase().includes(quickJumpQuery.trim().toLowerCase()) ||
                      TAB_TITLES[item.id].toLowerCase().includes(quickJumpQuery.trim().toLowerCase())
                  )
                  .map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        handleTabChange(item.id);
                        setIsQuickJumpOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-[8px] text-[13px] font-medium text-[#0A2540] hover:bg-[#EEF0FF] hover:text-[#3B30C4] transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        {renderNavIcon(item.id)}
                        <span>{item.label}</span>
                      </span>
                      <span className="text-[11.5px] text-[#6B7A8C]">{TAB_TITLES[item.id]}</span>
                    </button>
                  ))}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* =========================================================================
          TOAST NOTIFICATION
          ========================================================================= */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-[#0A2540] text-white px-4 py-2.5 rounded-[10px] font-medium shadow-xl text-[13px] z-50 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-[#10B981] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
