import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  Users,
  UserPlus,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Edit3,
  Loader2,
  Key,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Copy,
  Info,
  RefreshCw,
  Filter,
} from "lucide-react";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { User, UserRole, UserInvitePayload, UserUpdatePayload } from "@/types/user";
import { apiClient } from "@/lib/api-client";

interface UsersTabProps {
  currentUserRole?: UserRole;
  isOperator?: boolean;
  currentUserId?: string;
  hospitalName?: string;
  showToast?: (msg: string) => void;
  portalContainer?: HTMLElement | null;
}

export const UsersTab: React.FC<UsersTabProps> = ({
  currentUserRole = "admin",
  isOperator: isOperatorProp,
  currentUserId,
  hospitalName = "Hospital",
  showToast,
  portalContainer,
}) => {
  const isOperator = isOperatorProp !== undefined ? isOperatorProp : currentUserRole === "operator";

  // State
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [search, setSearch] = useState<string>("");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Invite / Create Modal State
  const [isInviteModalOpen, setIsInviteModalOpen] = useState<boolean>(false);
  const [inviteForm, setInviteForm] = useState<UserInvitePayload>({
    email: "",
    full_name: "",
    role: "operator",
    password: "",
  });
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [inviteSubmitting, setInviteSubmitting] = useState<boolean>(false);
  const [inviteResult, setInviteResult] = useState<{
    success: boolean;
    user?: User;
    tempPassword?: string;
    emailSent?: boolean;
    note?: string;
  } | null>(null);

  // Edit Modal State
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editForm, setEditForm] = useState<{
    full_name: string;
    role: UserRole;
    status: "active" | "suspended" | "inactive";
    password?: string;
  }>({
    full_name: "",
    role: "operator",
    status: "active",
    password: "",
  });
  const [editShowPassword, setEditShowPassword] = useState<boolean>(false);
  const [editSubmitting, setEditSubmitting] = useState<boolean>(false);

  // Delete State
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [userToDelete, setUserToDelete] = useState<{ id: string; email: string; full_name?: string } | null>(null);

  // Helper to generate a strong random password
  const generatePassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
    let pwd = "";
    for (let i = 0; i < 10; i++) {
      pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return pwd;
  };

  // Debounced search for backend integration
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, 350);
    return () => clearTimeout(handler);
  }, [search]);

  // Fetch users with backend search and role filter
  const fetchUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (roleFilter !== "all") params.set("role", roleFilter);
      const qs = params.toString() ? `?${params.toString()}` : "";
      const data = await apiClient.get<User[]>(`/api/v1/users${qs}`);
      setUsers(data || []);
    } catch (err: unknown) {
      console.error("Failed to load users", err);
      const msg = err instanceof Error ? err.message : "Failed to fetch user list";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, [debouncedSearch, roleFilter]);

  const handleGeneratePasswordForInvite = () => {
    setInviteForm((prev) => ({ ...prev, password: generatePassword() }));
    setShowPassword(true);
  };

  const handleGeneratePasswordForEdit = () => {
    setEditForm((prev) => ({ ...prev, password: generatePassword() }));
    setEditShowPassword(true);
  };

  // Open Invite Modal
  const handleOpenInviteModal = () => {
    setInviteForm({
      email: "",
      full_name: "",
      role: "operator",
      password: generatePassword(),
    });
    setShowPassword(true);
    setInviteResult(null);
    setIsInviteModalOpen(true);
  };

  // Handle Invite / Create User Submit
  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteForm.email) return;

    setInviteSubmitting(true);
    setError(null);
    try {
      const response = await apiClient.post<any>("/api/v1/users/invite", inviteForm);
      setInviteResult({
        success: true,
        user: response.user,
        tempPassword: response.temp_password || response.temporary_password || inviteForm.password,
        emailSent: response.email_sent,
        note: response.message,
      });
      fetchUsers();
      const msg = `User ${inviteForm.email} allocated successfully!`;
      setSuccessMessage(msg);
      showToast?.(msg);
    } catch (err: unknown) {
      console.error("Invite error", err);
      const msg = err instanceof Error ? err.message : "Failed to create / invite user";
      setError(msg);
    } finally {
      setInviteSubmitting(false);
    }
  };

  // Open Edit Modal
  const handleOpenEditModal = (targetUser: User) => {
    setEditingUser(targetUser);
    setEditForm({
      full_name: targetUser.full_name || "",
      role: targetUser.role,
      status: (targetUser.status as any) || "active",
      password: "",
    });
    setEditShowPassword(false);
    setIsEditModalOpen(true);
  };

  // Handle Edit Submit (PATCH)
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;

    setEditSubmitting(true);
    setError(null);
    try {
      const payload: UserUpdatePayload = {
        full_name: editForm.full_name,
        role: editForm.role,
        status: editForm.status,
      };
      if (editForm.password && editForm.password.trim()) {
        payload.password = editForm.password.trim();
      }

      await apiClient.patch(`/api/v1/users/${editingUser.id}`, payload);
      const editMsg = `User ${editingUser.email} updated successfully!`;
      setSuccessMessage(editMsg);
      showToast?.(editMsg);
      setIsEditModalOpen(false);
      setEditingUser(null);
      fetchUsers();
    } catch (err: unknown) {
      console.error("User update error", err);
      const msg = err instanceof Error ? err.message : "Failed to update user";
      setError(msg);
    } finally {
      setEditSubmitting(false);
    }
  };

  // Handle Delete User Request (opens confirmation modal)
  const handleRequestDelete = (u: User) => {
    if (currentUserId && currentUserId === u.id) {
      const msg = "You cannot delete your own active administrator account.";
      setError(msg);
      showToast?.(msg);
      return;
    }
    setUserToDelete({ id: u.id, email: u.email, full_name: u.full_name });
  };

  // Confirm and Execute User Deletion
  const handleConfirmDelete = async () => {
    if (!userToDelete) return;
    setDeletingUserId(userToDelete.id);
    setError(null);
    try {
      await apiClient.delete(`/api/v1/users/${userToDelete.id}`);
      const delMsg = `User ${userToDelete.email} removed successfully.`;
      setSuccessMessage(delMsg);
      showToast?.(delMsg);
      setUserToDelete(null);
      fetchUsers();
    } catch (err: unknown) {
      console.error("Delete error", err);
      const msg = err instanceof Error ? err.message : "Failed to delete user";
      setError(msg);
    } finally {
      setDeletingUserId(null);
    }
  };

  // Copy helper
  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    if (showToast) {
      showToast("Credentials copied to clipboard");
    } else {
      alert("Copied to clipboard!");
    }
  };

  // Filtered users
  const filteredUsers = users.filter((u) => {
    const matchesSearch =
      u.email.toLowerCase().includes(search.toLowerCase()) ||
      (u.full_name && u.full_name.toLowerCase().includes(search.toLowerCase()));
    const matchesRole = roleFilter === "all" || u.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const portalTarget =
    portalContainer || (typeof document !== "undefined" ? document.getElementById("header-actions-portal") : null);

  const headerActionsContent = (
    <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
      <button
        type="button"
        onClick={fetchUsers}
        disabled={loading}
        className="p-2.5 rounded-xl border border-[#E3E8EE] dark:border-[#233044] bg-[#FBFAFF] dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-[#0A2540] dark:text-white text-xs font-semibold transition-all disabled:opacity-40 cursor-pointer"
        title="Refresh Staff List"
      >
        <RefreshCw className={`h-4 w-4 text-[#3B30C4] ${loading ? "animate-spin" : ""}`} />
      </button>

      {!isOperator && (
        <button
          type="button"
          onClick={handleOpenInviteModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#5144E0] to-[#5144E0] text-white hover:brightness-105 shadow-md shadow-[0_1px_2px_rgba(81,68,224,0.3)] transition-all cursor-pointer"
        >
          <UserPlus className="h-4 w-4" />
          <span>Invite / Add User</span>
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Portal render for main header actions */}
      {portalTarget && createPortal(headerActionsContent, portalTarget)}

      {/* Operator View-Only Notice Banner */}
      {isOperator && (
        <div className="p-4 rounded-[12px] bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center gap-3">
          <ShieldAlert className="h-5 w-5 shrink-0" />
          <div className="text-xs sm:text-sm">
            <span className="font-semibold">Operator View Only:</span> You have view-only access. Only administrators can invite new users, modify roles, or delete staff members.
          </div>
        </div>
      )}

      {/* Main Content Card (Matches Patient details table UI) */}
      <div className="p-6 rounded-[12px] bg-white border border-[#E3E8EE] shadow-sm space-y-6">
        {/* Error / Success Notifications */}
        {error && (
          <div className="p-3.5 rounded-[10px] bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] text-xs flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              onClick={() => setError(null)}
              className="text-xs font-semibold hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {successMessage && (
          <div className="p-3.5 rounded-[10px] bg-[#E3F6EE] border border-[#B7EAD3] text-[#0B6B4A] text-xs flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{successMessage}</span>
            </div>
            <button
              onClick={() => setSuccessMessage(null)}
              className="text-xs font-semibold hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Filter Strip (Matches Patient details) */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-8 relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6B7A8C]" />
            <input
              type="text"
              placeholder="Search staff by name or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-[10px] bg-[#F6F9FC] border border-[#E3E8EE] text-xs sm:text-sm text-[#0A2540] placeholder:text-[#6B7A8C] focus:outline-none focus:border-[#5144E0] transition-colors"
            />
          </div>

          <div className="sm:col-span-4">
            <CustomSelect
              value={roleFilter}
              onChange={setRoleFilter}
              icon={<Filter className="h-3.5 w-3.5 text-[#3B30C4]" />}
              options={[
                { value: "all", label: "All Roles" },
                { value: "admin", label: "Admin (Full Access)" },
                { value: "operator", label: "Operator (View Only)" },
              ]}
            />
          </div>
        </div>

        {/* Staff Table (Matches Patient details table) */}
        {loading && users.length === 0 ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-[#5B6B7F]">
            <Loader2 className="h-8 w-8 animate-spin text-[#3B30C4]" />
            <span className="text-xs">Loading staff members...</span>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="py-16 text-center border-2 border-dashed border-[#E3E8EE] rounded-[12px] p-8 space-y-4">
            <div className="w-12 h-12 rounded-[12px] bg-[#EEF0FF] text-[#3B30C4] grid place-items-center mx-auto">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0A2540]">
                No staff users found
              </h3>
              <p className="text-xs text-[#5B6B7F] mt-1 max-w-md mx-auto">
                {search || roleFilter !== "all"
                  ? "No staff users matched your search filters. Try adjusting the query or role filter."
                  : "No staff members allocated yet. Use the Invite button above to allocate operators."}
              </p>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F9FC] border-b border-[#E3E8EE] text-[#5B6B7F] uppercase font-semibold text-[11px] tracking-wider">
                <tr>
                  <th className="py-3.5 px-5">Staff User</th>
                  <th className="py-3.5 px-4">Role</th>
                  <th className="py-3.5 px-4">Permissions</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Joined / Created</th>
                  {!isOperator && <th className="py-3.5 px-5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F6]">
                {filteredUsers.map((u) => {
                  const isAdmin = u.role === "admin";
                  const initial = (u.full_name || u.email || "U").charAt(0).toUpperCase();

                  return (
                    <tr
                      key={u.id}
                      className="hover:bg-[#F6F9FC] transition-colors"
                    >
                      {/* Name & Avatar */}
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-8 h-8 rounded-[9px] font-bold grid place-items-center text-xs shrink-0 ${
                              isAdmin
                                ? "bg-[#EEF0FF] text-[#3B30C4]"
                                : "bg-[#E3F6EE] text-[#0B6B4A]"
                            }`}
                          >
                            {initial}
                          </div>
                          <div>
                            <div className="font-semibold text-[#0A2540]">
                              {u.full_name || "Unnamed User"}
                            </div>
                            <div className="text-[11px] text-[#5B6B7F]">
                              {u.email}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Role Badge */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] font-medium ${
                            isAdmin
                              ? "bg-[#EEF0FF] text-[#3B30C4]"
                              : "bg-[#E3F6EE] text-[#0B6B4A]"
                          }`}
                        >
                          <Shield className="h-3 w-3" />
                          <span>{isAdmin ? "Admin" : "Operator"}</span>
                        </span>
                      </td>

                      {/* Permissions Description */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {isAdmin ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-[8px] bg-[#EEF0FF] text-[#3B30C4] font-medium">
                            Full Access (CRUDL)
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-[8px] bg-[#FFF3E0] text-[#9A5200] font-medium">
                            GET-only (View Only)
                          </span>
                        )}
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={
                            u.status === "active"
                              ? "hva-tag capitalize"
                              : "hva-tag hva-tag-n capitalize"
                          }
                        >
                          {u.status || "active"}
                        </span>
                      </td>

                      {/* Created Date */}
                      <td className="py-3.5 px-4 whitespace-nowrap text-[#5B6B7F]">
                        {u.created_at ? new Date(u.created_at).toLocaleDateString() : "N/A"}
                      </td>

                      {/* Actions */}
                      {!isOperator && (
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(u)}
                              className="p-1.5 rounded-[8px] text-[#5B6B7F] hover:text-[#3B30C4] hover:bg-[#EEF0FF] transition-colors cursor-pointer"
                              title="Edit User"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRequestDelete(u)}
                              disabled={deletingUserId === u.id}
                              className="p-1.5 rounded-[8px] text-[#5B6B7F] hover:text-[#B91C1C] hover:bg-[#FEE2E2] transition-colors disabled:opacity-40 cursor-pointer"
                              title="Delete User"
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

      {/* =========================================================================
          MODAL 1: INVITE / ADD USER MODAL (PURPLE & LIGHT/DARK THEME)
          ========================================================================= */}
      {isInviteModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-fade-in">
            <div className="w-full max-w-lg rounded-[12px] bg-white dark:bg-[#0F172A] border border-[#E3E8EE] dark:border-[#233044] p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto space-y-5">
              <div className="flex items-center justify-between pb-4 border-b border-[#E3E8EE] dark:border-[#233044]">
                <div>
                  <h3 className="text-base font-bold text-[#0A2540] dark:text-white flex items-center gap-2">
                    <UserPlus className="h-4 w-4 text-[#3B30C4]" />
                    <span>Invite / Allocate New User</span>
                  </h3>
                  <p className="text-xs text-[#5B6B7F] dark:text-[#6B7A8C]">
                    New users default to the <span className="font-semibold text-[#3B30C4]">Operator</span> role with view-only permissions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsInviteModalOpen(false)}
                  className="p-1.5 rounded-xl text-[#5B6B7F] hover:text-[#0A2540] dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5"
                >
                  ✕
                </button>
              </div>

              {/* Note about direct password */}
              <div className="p-3.5 rounded-[12px] bg-[#EEF0FF] dark:bg-purple-950/30 border border-[#E3E8EE] dark:border-purple-900/30 text-xs flex items-start gap-2.5 text-[#3B30C4] dark:text-purple-300">
                <Info className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <strong>Direct Password Setup:</strong> Email dispatch is currently paused until SMTP is set in <code className="font-mono bg-[#EEF0FF] dark:bg-purple-900/50 px-1 py-0.5 rounded text-[11px]">.env</code>. You can set the password below manually or use the auto-generated password.
                </div>
              </div>

              {inviteResult && inviteResult.success ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-[12px] bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/40 text-center space-y-2">
                    <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto" />
                    <h4 className="text-sm font-bold text-[#0A2540] dark:text-white">
                      User Successfully Created!
                    </h4>
                    <p className="text-xs text-[#5B6B7F] dark:text-[#6B7A8C]">
                      The user has been allocated with role{" "}
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {inviteResult.user?.role}
                      </span>.
                    </p>
                  </div>

                  <div className="p-4 rounded-[12px] bg-[#FBFAFF] dark:bg-white/5 border border-[#E3E8EE] dark:border-[#233044] space-y-2">
                    <div className="text-xs font-semibold text-[#0A2540] dark:text-white">
                      Staff Credentials:
                    </div>
                    <div className="flex items-center justify-between text-xs bg-white dark:bg-black/30 p-2.5 rounded-xl border border-[#E3E8EE] dark:border-[#233044]">
                      <span className="text-[#5B6B7F] dark:text-[#6B7A8C]">Email:</span>
                      <span className="font-mono font-semibold text-[#0A2540] dark:text-white">
                        {inviteResult.user?.email}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs bg-white dark:bg-black/30 p-2.5 rounded-xl border border-[#E3E8EE] dark:border-[#233044]">
                      <span className="text-[#5B6B7F] dark:text-[#6B7A8C]">Password:</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {inviteResult.tempPassword}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(inviteResult.tempPassword || "")}
                          className="p-1 rounded text-[#5B6B7F] hover:text-[#3B30C4]"
                          title="Copy Password"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsInviteModalOpen(false);
                        setInviteResult(null);
                      }}
                      className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#5144E0] to-[#5144E0] text-white hover:brightness-105 shadow-md shadow-[0_1px_2px_rgba(81,68,224,0.3)]"
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleInviteSubmit} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#0A2540] dark:text-white mb-1">
                      Full Name <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Rahul Sharma"
                      value={inviteForm.full_name}
                      onChange={(e) => setInviteForm({ ...inviteForm, full_name: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#FBFAFF] dark:bg-white/5 border border-[#E3E8EE] dark:border-[#233044] text-xs sm:text-sm text-[#0A2540] dark:text-white focus:outline-none focus:border-[#5144E0]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#0A2540] dark:text-white mb-1">
                      Email Address <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="e.g. operator@hospital.com"
                      value={inviteForm.email}
                      onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#FBFAFF] dark:bg-white/5 border border-[#E3E8EE] dark:border-[#233044] text-xs sm:text-sm text-[#0A2540] dark:text-white focus:outline-none focus:border-[#5144E0]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#0A2540] dark:text-white mb-1">
                      Assigned Role
                    </label>
                    <CustomSelect
                      value={inviteForm.role || "operator"}
                      onChange={(val) => setInviteForm({ ...inviteForm, role: val as UserRole })}
                      options={[
                        { value: "operator", label: "Operator (Default - GET / View Only)" },
                        { value: "admin", label: "Admin (Full Access CRUDL)" },
                      ]}
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-[#0A2540] dark:text-white">
                        Password <span className="text-red-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleGeneratePasswordForInvite}
                        className="text-xs text-[#3B30C4] dark:text-purple-300 hover:underline flex items-center gap-1 font-semibold"
                      >
                        <Key className="h-3 w-3" /> Auto-generate
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        required
                        placeholder="Enter or generate password"
                        value={inviteForm.password || ""}
                        onChange={(e) => setInviteForm({ ...inviteForm, password: e.target.value })}
                        className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#FBFAFF] dark:bg-white/5 border border-[#E3E8EE] dark:border-[#233044] text-xs sm:text-sm text-[#0A2540] dark:text-white font-mono focus:outline-none focus:border-[#5144E0]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7A8C] hover:text-[#0A2540] dark:hover:text-white"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E3E8EE] dark:border-[#233044]">
                    <button
                      type="button"
                      onClick={() => setIsInviteModalOpen(false)}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[#5B6B7F] hover:text-[#0A2540] dark:hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={inviteSubmitting}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#5144E0] to-[#5144E0] text-white hover:brightness-105 shadow-md shadow-[0_1px_2px_rgba(81,68,224,0.3)] disabled:opacity-50"
                    >
                      {inviteSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>{inviteSubmitting ? "Allocating..." : "Create / Allocate User"}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* =========================================================================
          MODAL 2: EDIT USER MODAL (PATCH) (PURPLE & LIGHT/DARK THEME)
          ========================================================================= */}
      {isEditModalOpen &&
        editingUser &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-fade-in">
            <div className="w-full max-w-lg rounded-[12px] bg-white dark:bg-[#0F172A] border border-[#E3E8EE] dark:border-[#233044] p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto space-y-5">
              <div className="flex items-center justify-between pb-4 border-b border-[#E3E8EE] dark:border-[#233044]">
                <div>
                  <h3 className="text-base font-bold text-[#0A2540] dark:text-white flex items-center gap-2">
                    <Edit3 className="h-4 w-4 text-[#3B30C4]" />
                    <span>Edit User: {editingUser.email}</span>
                  </h3>
                  <p className="text-xs text-[#5B6B7F] dark:text-[#6B7A8C]">
                    Update name, role permissions, or reset account password.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="p-1.5 rounded-xl text-[#5B6B7F] hover:text-[#0A2540] dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleEditSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#0A2540] dark:text-white mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    placeholder="Full Name"
                    value={editForm.full_name}
                    onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FBFAFF] dark:bg-white/5 border border-[#E3E8EE] dark:border-[#233044] text-xs sm:text-sm text-[#0A2540] dark:text-white focus:outline-none focus:border-[#5144E0]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0A2540] dark:text-white mb-1">
                    Role & Permissions
                  </label>
                  <CustomSelect
                    value={editForm.role}
                    onChange={(val) => setEditForm({ ...editForm, role: val as UserRole })}
                    options={[
                      { value: "operator", label: "Operator (View Only - GET Only)" },
                      { value: "admin", label: "Admin (Full Access - CRUDL)" },
                    ]}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0A2540] dark:text-white mb-1">
                    Account Status
                  </label>
                  <CustomSelect
                    value={editForm.status}
                    onChange={(val) => setEditForm({ ...editForm, status: val as any })}
                    options={[
                      { value: "active", label: "Active" },
                      { value: "suspended", label: "Suspended" },
                      { value: "inactive", label: "Inactive" },
                    ]}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#0A2540] dark:text-white">
                      Reset Password (Optional)
                    </label>
                    <button
                      type="button"
                      onClick={handleGeneratePasswordForEdit}
                      className="text-xs text-[#3B30C4] dark:text-purple-300 hover:underline flex items-center gap-1 font-semibold"
                    >
                      <Key className="h-3 w-3" /> Auto-generate
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={editShowPassword ? "text" : "password"}
                      placeholder="Leave blank to keep existing password"
                      value={editForm.password || ""}
                      onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#FBFAFF] dark:bg-white/5 border border-[#E3E8EE] dark:border-[#233044] text-xs sm:text-sm text-[#0A2540] dark:text-white font-mono focus:outline-none focus:border-[#5144E0]"
                    />
                    <button
                      type="button"
                      onClick={() => setEditShowPassword(!editShowPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7A8C] hover:text-[#0A2540] dark:hover:text-white"
                    >
                      {editShowPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E3E8EE] dark:border-[#233044]">
                  <button
                    type="button"
                    onClick={() => setIsEditModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[#5B6B7F] hover:text-[#0A2540] dark:hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={editSubmitting}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#5144E0] to-[#5144E0] text-white hover:brightness-105 shadow-md shadow-[0_1px_2px_rgba(81,68,224,0.3)] disabled:opacity-50"
                  >
                    {editSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{editSubmitting ? "Saving..." : "Save Changes"}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* =========================================================================
          MODAL 3: DELETE CONFIRMATION MODAL
          ========================================================================= */}
      {userToDelete &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-fade-in">
            <div className="w-full max-w-md rounded-[12px] bg-white dark:bg-[#0F172A] border border-[#E3E8EE] dark:border-[#233044] p-6 shadow-2xl relative space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-[12px] bg-red-100 dark:bg-red-950/70 text-red-500 grid place-items-center shrink-0">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#0A2540] dark:text-white">
                    Remove Staff Member?
                  </h3>
                  <p className="text-xs text-[#5B6B7F] dark:text-[#6B7A8C]">
                    This user will immediately lose access to {hospitalName}.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#FBFAFF] dark:bg-white/5 border border-[#E3E8EE] dark:border-[#233044] text-xs space-y-1">
                <div className="font-semibold text-[#0A2540] dark:text-white">
                  {userToDelete.full_name || "Staff User"}
                </div>
                <div className="text-[#5B6B7F] dark:text-[#6B7A8C]">
                  {userToDelete.email}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E3E8EE] dark:border-[#233044]">
                <button
                  type="button"
                  onClick={() => setUserToDelete(null)}
                  disabled={deletingUserId !== null}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[#5B6B7F] hover:text-[#0A2540] dark:hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={deletingUserId !== null}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-700 text-white shadow-md shadow-red-600/30 disabled:opacity-50 transition-colors"
                >
                  {deletingUserId !== null && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{deletingUserId !== null ? "Removing..." : "Yes, Remove User"}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default UsersTab;
