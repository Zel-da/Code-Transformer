import { Layout } from "@/components/layout";
import {
  useListReports,
  useUpdateReport,
  useDeleteReport,
  useTriggerRpa,
  useListItems,
  useSubmitQcAction,
  useGetReportStats,
  useListDepartments,
  useUpdateDepartment,
  getListDepartmentsQueryKey,
  getListReportsQueryKey,
  getGetReportStatsQueryKey,
  getGetReportQueryKey,
} from "@workspace/api-client-react";
import type { Report, RpaRunResult, UpdateReportBodySyncStatus, DepartmentItem } from "@workspace/api-client-react";
import { StatusBadge } from "@/components/status-badge";
import { ProcessManager } from "@/components/process-manager";
import { DepartmentNotificationSettings } from "@/components/department-notification-settings";
import { UserProcessSelect, useProcessCatalog, getUserProcessStatus, userProcessWarning, keepProcessForPlant } from "@/components/user-process-select";
import { format } from "date-fns";
import { useState, useEffect, useCallback } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth, type UserProfile } from "@/contexts/auth";
import { parseOutlookAddressBook, type AddressBookPreview } from "@/lib/outlook-address-book";
import {
  Trash2,
  Pencil,
  Play,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Bot,
  Zap,
  ChevronLeft,
  ChevronRight,
  UserPlus,
  Users,
  Lock,
  ShieldCheck,
  KeyRound,
  Power,
  History,
  BarChart3,
  FlaskConical,
  Clock,
  Save,
  Send,
  Mail,
  Upload,
  Printer,
  FileText,
  FileBarChart2,
  SlidersHorizontal,
  X,
  Check,
  AlertTriangle,
} from "lucide-react";

function StatCard({
  title,
  value,
  subtitle,
  icon: Icon,
  dot,
}: {
  title: string;
  value: number;
  subtitle?: string;
  icon: React.ElementType;
  dot?: string;
}) {
  return (
    <div className="bg-white rounded-2xl border border-[#F2F4F6] px-4 py-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-medium text-[#8B95A1]">{title}</span>
        {dot ? <span className={`w-2 h-2 rounded-full ${dot}`} /> : <Icon className="h-3.5 w-3.5 text-[#BEC5CC]" />}
      </div>
      <div className="text-[22px] font-bold text-[#191F28] tracking-tight leading-tight">{value}</div>
      {subtitle && <div className="text-[10px] text-[#8B95A1] mt-0.5">{subtitle}</div>}
    </div>
  );
}

interface AuditLog {
  id: number;
  actorId: number | null;
  actorName: string;
  action: string;
  targetType: string;
  targetId: number | null;
  detail: string | null;
  createdAt: string;
}

const ACTION_LABELS: Record<string, string> = {
  create_user: "계정 생성",
  update_user: "계정 수정",
  reset_password: "비밀번호 초기화",
  activate_user: "계정 활성화",
  deactivate_user: "계정 비활성화",
  delete_user: "계정 삭제",
  create_process: "공정 추가",
  update_process: "공정 수정",
  activate_process: "공정 다시 사용",
  deactivate_process: "공정 사용 중지",
  delete_process: "공정 삭제",
};

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const API = `${BASE}/api`;

let _onUnauthorized: (() => void) | null = null;

function authHeader(): HeadersInit {
  const token = localStorage.getItem("ncr_auth_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...authHeader() },
    ...init,
  });
  if (!res.ok) {
    if (res.status === 401 && _onUnauthorized) {
      _onUnauthorized();
    }
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as unknown as T;
  return res.json();
}

const FACTORY_OPTIONS_USER = [
  { label: "아산공장", value: "아산", plantCd: "SA00" },
  { label: "화성공장", value: "화성", plantCd: "SH00" },
];
const plantCdOfFactory = (factory: string | null | undefined): string | null =>
  FACTORY_OPTIONS_USER.find((f) => f.value === factory)?.plantCd ?? null;

const SYNC_STATUSES = ["PENDING", "PROCESSING", "COMPLETED", "FAILED"] as const;
const SYNC_STATUS_LABELS: Record<string, string> = {
  PENDING: "대기",
  PROCESSING: "처리 중",
  COMPLETED: "완료",
  FAILED: "실패",
};

const NCR_TYPES = ["공정", "출하", "AS"] as const;
const FACTORY_OPTIONS = ["아산", "화성"] as const;

interface EditForm {
  itemCode: string;
  processName: string;
  defectType: string;
  description: string;
  syncStatus: string;
  registrantName: string;
  ncrType: string;
  factory: string;
  issuingTeam: string;
  defectQty: string;
  lostManHours: string;
  occurrenceDate: string;
  shipmentUnit: string;
}

const EMPTY_EDIT_FORM: EditForm = {
  itemCode: "",
  processName: "",
  defectType: "",
  description: "",
  syncStatus: "",
  registrantName: "",
  ncrType: "",
  factory: "",
  issuingTeam: "",
  defectQty: "",
  lostManHours: "",
  occurrenceDate: "",
  shipmentUnit: "",
};

const BTN_BASE = "rounded-xl font-semibold text-[14px] px-4 py-2.5 transition-all disabled:opacity-50";
const BTN_DARK = `${BTN_BASE} bg-[#1A1A1A] text-white`;
const BTN_GHOST = `${BTN_BASE} bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]`;
const BTN_DANGER = `${BTN_BASE} bg-red-500 text-white hover:bg-red-600`;
const INP = "h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus-visible:ring-0 focus-visible:outline-none placeholder:text-[#BEC5CC]";

interface NewUserForm {
  username: string;
  displayName: string;
  email: string;
  role: "admin" | "worker" | "reviewer" | "approver" | "collaborator";
  factory: string;
  deptCd: string;
  processName: string;
  notifyLevel: "to" | "cc" | "none";
}

const ROLE_LABELS: Record<string, string> = {
  admin: "관리자",
  worker: "일반 등록자",
  reviewer: "검토자",
  approver: "승인자",
  collaborator: "협업자",
};

const NOTIFY_LEVEL_LABELS: Record<string, string> = {
  to: "수신 (To)",
  cc: "참조 (CC)",
  none: "수신 안 함",
};

const USER_PAGE_SIZE = 20;
type UserAccountFilter = "all" | "worker" | "qc" | "admin" | "inactive" | "processIssue";

const EMPTY_USER_FORM: NewUserForm = {
  username: "", displayName: "", email: "", role: "worker",
  factory: "", deptCd: "", processName: "", notifyLevel: "to",
};

export default function ManagePage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user: currentUser, logout } = useAuth();
  const { data: stats } = useGetReportStats();

  useEffect(() => {
    _onUnauthorized = logout;
    return () => { _onUnauthorized = null; };
  }, [logout]);

  const [activeTab, setActiveTab] = useState<"reports" | "users" | "processes" | "settings" | "simulator" | "print">("reports");

  const [page, setPage] = useState(1);
  const [editingReport, setEditingReport] = useState<Report | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<EditForm>(EMPTY_EDIT_FORM);
  const [originalEditForm, setOriginalEditForm] = useState<EditForm>(EMPTY_EDIT_FORM);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [rpaResult, setRpaResult] = useState<RpaRunResult | null>(null);
  const [rpaRunning, setRpaRunning] = useState(false);

  const [qcActionType, setQcActionType] = useState<"반출" | "수정" | "기타">("반출");
  const [qcActionNote, setQcActionNote] = useState("");

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [showUserDialog, setShowUserDialog] = useState(false);
  const [newUserForm, setNewUserForm] = useState<NewUserForm>(EMPTY_USER_FORM);
  const [userSaving, setUserSaving] = useState(false);
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [togglingActiveId, setTogglingActiveId] = useState<number | null>(null);
  const [issuingTempPwUser, setIssuingTempPwUser] = useState<UserProfile | null>(null);
  const [issuedTempPassword, setIssuedTempPassword] = useState<string | null>(null);
  const [tempPwSaving, setTempPwSaving] = useState(false);
  const [inlineEditingId, setInlineEditingId] = useState<number | null>(null);
  const [inlineEdits, setInlineEdits] = useState<{ role: string; factory: string; deptCd: string; processName: string }>({ role: "", factory: "", deptCd: "", processName: "" });
  const [inlineSaving, setInlineSaving] = useState(false);
  const [userAccountFilter, setUserAccountFilter] = useState<UserAccountFilter>("all");
  const [userPage, setUserPage] = useState(1);
  const [bulkImportPreview, setBulkImportPreview] = useState<AddressBookPreview | null>(null);
  const [bulkImportSaving, setBulkImportSaving] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditLogsLoading, setAuditLogsLoading] = useState(false);

  const [deptChannelEdits, setDeptChannelEdits] = useState<Record<string, string>>({});
  const [deptSaving, setDeptSaving] = useState<Record<string, boolean>>({});
  const [deptTesting, setDeptTesting] = useState<Record<string, boolean>>({});

  const [simReportId, setSimReportId] = useState("");
  const [simTargetStatus, setSimTargetStatus] = useState("");
  const [simEmail, setSimEmail] = useState("");
  const [simRunning, setSimRunning] = useState(false);
  const [simResult, setSimResult] = useState<{ ok: boolean; from: string; to: string; message: string } | null>(null);

  const departments = useListDepartments();
  const processCatalog = useProcessCatalog();
  const updateDept = useUpdateDepartment();

  const handleSaveDeptChannel = async (deptCd: string, channelName: string) => {
    setDeptSaving((prev) => ({ ...prev, [deptCd]: true }));
    try {
      const updated = await updateDept.mutateAsync({ deptCd, data: { sushantalkChannelName: channelName.trim() || null } });
      queryClient.setQueryData<DepartmentItem[]>(getListDepartmentsQueryKey(), (current) =>
        current?.map((dept) => dept.deptCd === deptCd ? updated : dept));
      void queryClient.invalidateQueries({ queryKey: getListDepartmentsQueryKey() });
      setDeptChannelEdits((prev) => {
        const next = { ...prev };
        delete next[deptCd];
        return next;
      });
      toast({ title: "수산톡 채널 설정 저장 완료" });
    } catch {
      toast({ title: "저장 실패", variant: "destructive" });
    } finally {
      setDeptSaving((prev) => ({ ...prev, [deptCd]: false }));
    }
  };

  const handleTestDeptChannel = async (deptCd: string) => {
    setDeptTesting((prev) => ({ ...prev, [deptCd]: true }));
    try {
      await apiJson(`${API}/master/departments/${encodeURIComponent(deptCd)}/test-channel`, { method: "POST" });
      toast({ title: "테스트 메시지 발송 완료", description: "저장한 수산톡 채널을 확인해주세요" });
    } catch (err: unknown) {
      toast({
        title: "발송 실패",
        description: err instanceof Error ? err.message : "알 수 없는 오류",
        variant: "destructive",
      });
    } finally {
      setDeptTesting((prev) => ({ ...prev, [deptCd]: false }));
    }
  };

  const fetchAuditLogs = useCallback(async () => {
    setAuditLogsLoading(true);
    try {
      const data = await apiJson<AuditLog[]>(`${API}/audit-logs?limit=30`);
      setAuditLogs(data);
    } catch {
      // silently ignore
    } finally {
      setAuditLogsLoading(false);
    }
  }, []);

  const fetchUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      const data = await apiJson<UserProfile[]>(`${API}/users`);
      setUsers(data);
      setUsersLoaded(true);
    } catch {
      toast({ title: "사용자 목록 불러오기 실패", variant: "destructive" });
    } finally {
      setUsersLoading(false);
    }
  }, []);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);
  useEffect(() => { fetchAuditLogs(); }, [fetchAuditLogs]);

  const handleCreateUser = async () => {
    if (!newUserForm.username || !newUserForm.displayName) {
      toast({ title: "아이디, 이름은 필수입니다", variant: "destructive" });
      return;
    }
    setUserSaving(true);
    try {
      const plantCd = FACTORY_OPTIONS_USER.find(f => f.value === newUserForm.factory)?.plantCd ?? undefined;
      if (editingUser) {
        await apiJson(`${API}/users/${editingUser.id}`, {
          method: "PUT",
          body: JSON.stringify({
            displayName: newUserForm.displayName,
            email: newUserForm.email || null,
            role: newUserForm.role,
            factory: newUserForm.factory || null,
            plantCd: plantCd ?? null,
            deptCd: newUserForm.deptCd || null,
            processName: newUserForm.processName || null,
            notifyLevel: newUserForm.notifyLevel,
          }),
        });
        toast({ title: "사용자 정보가 수정되었습니다" });
      } else {
        await apiJson(`${API}/users`, {
          method: "POST",
          body: JSON.stringify({ ...newUserForm, plantCd }),
        });
        toast({ title: "계정이 생성되었습니다" });
      }
      setShowUserDialog(false);
      setNewUserForm(EMPTY_USER_FORM);
      setEditingUser(null);
      fetchUsers();
      fetchAuditLogs();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "저장 실패", variant: "destructive" });
    } finally {
      setUserSaving(false);
    }
  };

  const handleAddressBookFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setBulkImportPreview(await parseOutlookAddressBook(file));
    } catch (err) {
      toast({
        title: "주소록 파일을 읽을 수 없습니다",
        description: err instanceof Error ? err.message : "CSV 형식을 확인해주세요",
        variant: "destructive",
      });
    }
  };

  const handleBulkImportUsers = async () => {
    if (!bulkImportPreview) return;
    setBulkImportSaving(true);
    try {
      const result = await apiJson<{ created: number; skipped: number; excluded: number }>(
        `${API}/users/bulk-import`,
        {
          method: "POST",
          body: JSON.stringify({ contacts: bulkImportPreview.contacts }),
        },
      );
      toast({
        title: `${result.created}명 계정 등록 완료`,
        description: `기존 계정 ${result.skipped}명은 건너뛰었습니다`,
      });
      setBulkImportPreview(null);
      setUserAccountFilter("worker");
      setUserPage(1);
      await Promise.all([fetchUsers(), fetchAuditLogs()]);
    } catch (err) {
      toast({
        title: "주소록 일괄 등록 실패",
        description: err instanceof Error ? err.message : "잠시 후 다시 시도해주세요",
        variant: "destructive",
      });
    } finally {
      setBulkImportSaving(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUserId) return;
    try {
      await apiJson(`${API}/users/${deletingUserId}`, { method: "DELETE" });
      toast({ title: "계정이 삭제되었습니다" });
      setDeletingUserId(null);
      fetchUsers();
      fetchAuditLogs();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "삭제 실패", variant: "destructive" });
    }
  };

  const handleIssueTempPassword = async () => {
    if (!issuingTempPwUser) return;
    setTempPwSaving(true);
    try {
      const data = await apiJson<{ tempPassword: string }>(
        `${API}/users/${issuingTempPwUser.id}/temp-password`,
        { method: "POST" }
      );
      setIssuedTempPassword(data.tempPassword);
      fetchUsers();
      fetchAuditLogs();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "발급 실패", variant: "destructive" });
    } finally {
      setTempPwSaving(false);
    }
  };

  const handleRevokeTempPassword = async (u: UserProfile) => {
    try {
      await apiJson(`${API}/users/${u.id}/temp-password`, { method: "DELETE" });
      toast({ title: `${u.displayName} 임시 비밀번호가 해제되었습니다` });
      fetchUsers();
      fetchAuditLogs();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "해제 실패", variant: "destructive" });
    }
  };

  const handleToggleActive = async (u: UserProfile) => {
    setTogglingActiveId(u.id);
    try {
      await apiJson(`${API}/users/${u.id}/active`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      toast({ title: u.isActive ? `${u.displayName} 계정이 비활성화되었습니다` : `${u.displayName} 계정이 활성화되었습니다` });
      fetchUsers();
      fetchAuditLogs();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "상태 변경 실패", variant: "destructive" });
    } finally {
      setTogglingActiveId(null);
    }
  };

  const openEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setNewUserForm({
      username: u.username,
      displayName: u.displayName,
      email: u.email ?? "",
      role: u.role,
      factory: u.factory ?? "",
      deptCd: u.deptCd ?? "",
      processName: u.processName ?? "",
      notifyLevel: u.notifyLevel ?? "to",
    });
    setShowUserDialog(true);
  };

  const openInlineEdit = (u: UserProfile) => {
    setInlineEditingId(u.id);
    setInlineEdits({
      role: u.role,
      factory: u.factory ?? "",
      deptCd: u.deptCd ?? "",
      processName: u.processName ?? "",
    });
  };

  const handleInlineSave = async (userId: number) => {
    setInlineSaving(true);
    try {
      const plantCd = FACTORY_OPTIONS_USER.find(f => f.value === inlineEdits.factory)?.plantCd ?? null;
      await apiJson(`${API}/users/${userId}`, {
        method: "PUT",
        body: JSON.stringify({
          role: inlineEdits.role || undefined,
          factory: inlineEdits.factory || null,
          plantCd,
          deptCd: inlineEdits.deptCd || null,
          processName: inlineEdits.processName || null,
        }),
      });
      toast({ title: "저장되었습니다" });
      setInlineEditingId(null);
      fetchUsers();
      fetchAuditLogs();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "저장 실패", variant: "destructive" });
    } finally {
      setInlineSaving(false);
    }
  };

  const isMobile = useIsMobile();
  const { data: items } = useListItems();
  const { data: reportsData, isLoading } = useListReports({ page, pageSize: 15 }, {
    query: { queryKey: getListReportsQueryKey({ page, pageSize: 15 }) },
  });
  const reports = reportsData?.data ?? [];

  const updateReport = useUpdateReport();
  const deleteReport = useDeleteReport();
  const triggerRpa = useTriggerRpa();
  const submitQcAction = useSubmitQcAction();

  const invalidateAll = (reportId?: number) => {
    queryClient.invalidateQueries({ queryKey: getListReportsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetReportStatsQueryKey() });
    if (reportId != null) {
      queryClient.invalidateQueries({ queryKey: getGetReportQueryKey(reportId) });
    }
  };

  const handleQcAction = async () => {
    if (!editingReport) return;
    const actionText = qcActionNote.trim()
      ? `${qcActionType} — ${qcActionNote.trim()}`
      : qcActionType;
    try {
      await submitQcAction.mutateAsync({
        id: editingReport.id,
        data: { qcAction: actionText },
      });
      invalidateAll(editingReport.id);
      closeEditDialog();
      toast({ title: "QC 조치 확정 완료", description: `${actionText}` });
    } catch (err) {
      toast({
        title: err instanceof Error ? err.message : "QC 조치 실패",
        description: "다시 시도해주세요.",
        variant: "destructive",
      });
    }
  };

  const isDirty = JSON.stringify(editForm) !== JSON.stringify(originalEditForm);

  const openEdit = (report: Report) => {
    const initial: EditForm = {
      itemCode: report.itemCode,
      processName: report.processName,
      defectType: report.defectType,
      description: report.description,
      syncStatus: report.syncStatus,
      registrantName: report.registrantName ?? "",
      ncrType: report.ncrType ?? "",
      factory: report.factory ?? "",
      issuingTeam: report.issuingTeam ?? "",
      defectQty: report.defectQty != null ? String(report.defectQty) : "",
      lostManHours: report.lostManHours != null ? String(report.lostManHours) : "",
      occurrenceDate: report.occurrenceDate ? report.occurrenceDate.slice(0, 10) : "",
      shipmentUnit: report.shipmentUnit ?? "",
    };
    setEditingReport(report);
    setOriginalEditForm(initial);
    setEditForm(initial);
    setConfirmCancel(false);
    setQcActionType("반출");
    setQcActionNote("");
  };

  const closeEditDialog = () => {
    setEditingReport(null);
    setEditForm(EMPTY_EDIT_FORM);
    setOriginalEditForm(EMPTY_EDIT_FORM);
    setConfirmCancel(false);
    setQcActionType("반출");
    setQcActionNote("");
  };

  const handleCloseDialog = () => {
    if (isDirty) setConfirmCancel(true);
    else closeEditDialog();
  };

  const handleSave = async () => {
    if (!editingReport) return;
    try {
      await updateReport.mutateAsync({
        id: editingReport.id,
        data: {
          ...editForm,
          syncStatus: editForm.syncStatus as UpdateReportBodySyncStatus,
          defectQty: editForm.defectQty !== "" ? Number(editForm.defectQty) : null,
          lostManHours: editForm.lostManHours !== "" ? Number(editForm.lostManHours) : null,
          occurrenceDate: editForm.occurrenceDate ? new Date(editForm.occurrenceDate).toISOString() : null,
          registrantName: editForm.registrantName || null,
          ncrType: editForm.ncrType || null,
          factory: editForm.factory || null,
          issuingTeam: editForm.issuingTeam || null,
          shipmentUnit: editForm.shipmentUnit || null,
        },
      });
      invalidateAll();
      closeEditDialog();
      toast({ title: "수정 완료", description: "보고서가 업데이트되었습니다." });
    } catch {
      toast({ title: "수정 실패", description: "다시 시도해주세요.", variant: "destructive" });
    }
  };

  const handleDelete = async () => {
    if (deletingId === null) return;
    try {
      await deleteReport.mutateAsync({ id: deletingId });
      invalidateAll();
      setDeletingId(null);
      toast({ title: "삭제 완료", description: "보고서가 삭제되었습니다." });
    } catch {
      toast({ title: "삭제 실패", description: "검토 중이며 잠금·ERP 처리 이력이 없는 보고서만 삭제할 수 있습니다.", variant: "destructive" });
    }
  };

  const handleRpaRun = async () => {
    setRpaRunning(true);
    setRpaResult(null);
    try {
      const result = await triggerRpa.mutateAsync();
      setRpaResult(result);
      invalidateAll();
      toast({
        title: "RPA 실행 완료",
        description: `${result.processed}건 처리 · 완료 ${result.completed}건 · 실패 ${result.failed}건`,
      });
    } catch {
      toast({ title: "RPA 실행 실패", description: "다시 시도해주세요.", variant: "destructive" });
    } finally {
      setRpaRunning(false);
    }
  };

  const handleStatusChange = async (id: number, syncStatus: string) => {
    try {
      await updateReport.mutateAsync({ id, data: { syncStatus: syncStatus as any } });
      invalidateAll();
      toast({ title: "상태 변경 완료" });
    } catch {
      toast({ title: "상태 변경 실패", variant: "destructive" });
    }
  };

  const SIM_TRANSITION_MAP: Record<string, string[]> = {
    OPEN:           ["IN_REVIEW"],
    IN_REVIEW:      ["PENDING_COLLAB", "RESOLVED", "OPEN"],
    PENDING_COLLAB: ["RESOLVED", "IN_REVIEW"],
    RESOLVED:       ["APPROVED", "IN_REVIEW"],
    APPROVED:       [],
    ERP_SYNCED:     [],
  };

  const SIM_STATUS_LABELS: Record<string, string> = {
    OPEN: "접수", IN_REVIEW: "검토 중", PENDING_COLLAB: "협업 대기",
    RESOLVED: "조치 완료", APPROVED: "승인 완료", ERP_SYNCED: "ERP 등록",
  };

  const simReport = reports.find((r) => String(r.id) === simReportId);
  const simCurrentStatus = simReport?.qcStatus ?? null;
  const simValidTargets = simCurrentStatus ? (SIM_TRANSITION_MAP[simCurrentStatus] ?? []) : [];

  const handleSimulate = async () => {
    if (!simReportId || !simTargetStatus || !simEmail) return;
    setSimRunning(true);
    setSimResult(null);
    try {
      const data = await apiJson<{ ok: boolean; from: string; to: string; message: string }>(
        `${API}/dev/simulate-ncr-button`,
        {
          method: "POST",
          body: JSON.stringify({ reportId: Number(simReportId), targetStatus: simTargetStatus, email: simEmail }),
        },
      );
      setSimResult(data);
      if (data.ok) invalidateAll(Number(simReportId));
    } catch (err) {
      setSimResult({ ok: false, from: "", to: "", message: err instanceof Error ? err.message : "오류 발생" });
    } finally {
      setSimRunning(false);
    }
  };

  const TABS = [
    { key: "reports" as const, label: "보고서" },
    { key: "users" as const, label: "사용자" },
    { key: "processes" as const, label: "공정 관리" },
    { key: "settings" as const, label: "설정" },
    { key: "simulator" as const, label: "🧪 시뮬레이터" },
    { key: "print" as const, label: "보고서 출력" },
  ];

  const userFilterOptions: Array<{ key: UserAccountFilter; label: string; count: number }> = [
    { key: "all", label: "전체", count: users.length },
    { key: "worker", label: "일반 등록자", count: users.filter((u) => u.isActive && u.role === "worker").length },
    { key: "qc", label: "QC·협업", count: users.filter((u) => u.isActive && ["reviewer", "approver", "collaborator"].includes(u.role)).length },
    { key: "admin", label: "관리자", count: users.filter((u) => u.isActive && u.role === "admin").length },
    { key: "inactive", label: "비활성", count: users.filter((u) => !u.isActive).length },
  ];
  const userProcessIssue = (u: UserProfile) =>
    userProcessWarning(getUserProcessStatus(processCatalog, u.plantCd ?? plantCdOfFactory(u.factory), u.processName, u.processCd));
  const processIssueCount = users.filter((u) => userProcessIssue(u)).length;
  if (processIssueCount > 0 || userAccountFilter === "processIssue") {
    userFilterOptions.push({ key: "processIssue", label: "기본 공정 확인 필요", count: processIssueCount });
  }
  const filteredUsers = users.filter((u) => {
    if (userAccountFilter === "processIssue") return !!userProcessIssue(u);
    if (userAccountFilter === "worker") return u.isActive && u.role === "worker";
    if (userAccountFilter === "qc") return u.isActive && ["reviewer", "approver", "collaborator"].includes(u.role);
    if (userAccountFilter === "admin") return u.isActive && u.role === "admin";
    if (userAccountFilter === "inactive") return !u.isActive;
    return true;
  });
  const userTotalPages = Math.max(1, Math.ceil(filteredUsers.length / USER_PAGE_SIZE));
  const safeUserPage = Math.min(userPage, userTotalPages);
  const paginatedUsers = filteredUsers.slice((safeUserPage - 1) * USER_PAGE_SIZE, safeUserPage * USER_PAGE_SIZE);

  return (
    <Layout>
      <div className="max-w-[1400px] mx-auto px-5 py-5 pb-24">

        {/* Header */}
        <div className="flex items-center justify-between pt-1 mb-4">
          <div>
            <h1 className="text-[20px] font-bold text-[#191F28]">관리자 패널</h1>
            <p className="text-[13px] text-[#8B95A1] mt-0.5">보고서 수정·삭제 및 RPA 동기화 실행</p>
          </div>
        </div>

        {/* Tab Nav */}
        <div data-tour="manage-tabs" className="flex gap-1 bg-[#F2F4F6] rounded-2xl p-1 mb-5 w-fit">
          {TABS.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={`px-5 py-2 rounded-xl text-[13px] font-semibold transition-all ${
                activeTab === key
                  ? "bg-[#1A1A1A] text-white shadow-sm"
                  : "text-[#8B95A1] hover:text-[#191F28]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ── 보고서 탭 ── */}
        {activeTab === "reports" && (
          <div className="space-y-5">
            {/* Stats */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <StatCard
                title="전체 보고서"
                value={stats?.total ?? 0}
                subtitle={`최근 7일 ${stats?.recentCount ?? 0}건`}
                icon={BarChart3}
              />
              <StatCard
                title="동기화 대기"
                value={stats?.bySyncStatus.find((s) => s.label === "PENDING")?.count ?? 0}
                icon={Clock}
                dot="bg-amber-400"
              />
              <StatCard
                title="동기화 실패"
                value={stats?.bySyncStatus.find((s) => s.label === "FAILED")?.count ?? 0}
                icon={XCircle}
                dot="bg-red-400"
              />
              <StatCard
                title="동기화 완료"
                value={stats?.bySyncStatus.find((s) => s.label === "COMPLETED")?.count ?? 0}
                icon={CheckCircle2}
                dot="bg-emerald-400"
              />
              <StatCard
                title="SLA 잠금"
                value={stats?.lockedCount ?? 0}
                icon={Lock}
                dot="bg-slate-400"
              />
              <StatCard
                title="연구소 대기"
                value={stats?.pendingLabCount ?? 0}
                subtitle="개발품 랩 통보 미완료"
                icon={FlaskConical}
                dot="bg-violet-400"
              />
            </div>

            {/* Reports Management */}
            <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#F2F4F6] flex items-center justify-between">
                <h2 className="font-semibold text-[13px] text-[#191F28]">보고서 관리</h2>
                {reportsData?.total !== undefined && (
                  <span className="text-[12px] text-[#8B95A1]">총 {reportsData.total}건</span>
                )}
              </div>

              {isLoading ? (
                <div className="h-48 flex items-center justify-center gap-3 text-[#8B95A1]">
                  <RefreshCw className="h-5 w-5 animate-spin" />
                  <span className="text-[13px]">불러오는 중...</span>
                </div>
              ) : reports.length === 0 ? (
                <div className="h-48 flex items-center justify-center text-[13px] text-[#8B95A1]">
                  보고서가 없습니다.
                </div>
              ) : isMobile ? (
                <div className="divide-y divide-[#F2F4F6]">
                  {reports.map((report) => (
                    <div key={report.id} className="px-5 py-3.5 flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="font-semibold text-[14px] text-[#191F28] truncate">{report.itemCode}</span>
                          <StatusBadge status={report.syncStatus} />
                        </div>
                        <p className="text-[12px] text-[#8B95A1] truncate">
                          {report.processName} · {report.defectType}
                        </p>
                        <p className="text-[11px] text-[#BEC5CC] mt-0.5">
                          {format(new Date(report.reportDate), "yyyy.MM.dd HH:mm")}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          className="h-8 w-8 rounded-xl bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center active:bg-[#E5E8EB]"
                          onClick={() => openEdit(report)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          className="h-8 w-8 rounded-xl bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center active:bg-red-50 active:text-red-400"
                          onClick={() => setDeletingId(report.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-[#F8F9FA] hover:bg-[#F8F9FA]">
                        <TableHead className="h-10 text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide w-[140px]">접수 일시</TableHead>
                        <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide w-[100px]">품목코드</TableHead>
                        <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide w-[120px]">공정명</TableHead>
                        <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">불량 유형</TableHead>
                        <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide w-[150px]">동기화 상태</TableHead>
                        <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide text-right w-[100px]">작업</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {reports.map((report) => (
                        <TableRow key={report.id} className="hover:bg-[#F8F9FA] border-[#F2F4F6] transition-colors">
                          <TableCell className="text-[12px] text-[#8B95A1]">
                            {format(new Date(report.reportDate), "yyyy.MM.dd HH:mm")}
                          </TableCell>
                          <TableCell className="font-semibold text-[13px] text-[#191F28]">{report.itemCode}</TableCell>
                          <TableCell className="text-[13px] text-[#8B95A1]">{report.processName}</TableCell>
                          <TableCell className="text-[13px] font-medium text-[#191F28]">{report.defectType}</TableCell>
                          <TableCell>
                            <Select
                              value={report.syncStatus}
                              onValueChange={(val) => handleStatusChange(report.id, val)}
                              disabled={!!report.isLocked}
                            >
                              <SelectTrigger className="h-8 text-[12px] rounded-lg bg-[#F8F9FA] border-0 w-[120px] focus:ring-0 disabled:opacity-50">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="rounded-xl">
                                {SYNC_STATUSES.map((s) => (
                                  <SelectItem key={s} value={s} className="text-[12px]">
                                    {SYNC_STATUS_LABELS[s]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell className="text-right pr-4">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                className="h-8 w-8 rounded-lg bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center hover:bg-[#E5E8EB] transition-colors"
                                onClick={() => openEdit(report)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                className="h-8 w-8 rounded-lg bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center hover:bg-red-50 hover:text-red-400 transition-colors"
                                onClick={() => setDeletingId(report.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {reportsData && reportsData.total > reportsData.pageSize && (
                <div className="border-t border-[#F2F4F6] px-5 py-3 flex items-center justify-between">
                  <span className="text-[12px] text-[#8B95A1]">
                    {page} / {Math.ceil(reportsData.total / reportsData.pageSize)} 페이지
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      className="h-8 w-8 rounded-xl bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center disabled:opacity-40"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page === 1}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      className="h-8 w-8 rounded-xl bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center disabled:opacity-40"
                      onClick={() => setPage((p) => p + 1)}
                      disabled={page >= Math.ceil(reportsData.total / reportsData.pageSize)}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── 사용자 탭 ── */}
        {activeTab === "users" && (
          <div className="space-y-5">
            {/* User Management */}
            <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
              <div className="px-5 py-4 flex items-center gap-3">
                <div className="p-1.5 bg-[#F2F4F6] rounded-lg">
                  <Users className="h-4 w-4 text-[#4E5968]" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="font-semibold text-[14px] text-[#191F28]">사용자 계정 관리</h2>
                  {!isMobile && <p className="text-[12px] text-[#8B95A1]">직원 계정을 생성하고 프로필을 설정합니다</p>}
                </div>
                <label className={`${BTN_GHOST} flex items-center gap-1.5 text-[13px] px-3 py-2 cursor-pointer`}>
                  <Upload className="h-3.5 w-3.5" />
                  {isMobile ? "CSV" : "CSV 일괄 등록"}
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(event) => {
                      void handleAddressBookFile(event.target.files?.[0]);
                      event.currentTarget.value = "";
                    }}
                  />
                </label>
                <button
                  data-tour="manage-user-add"
                  onClick={() => { setEditingUser(null); setNewUserForm(EMPTY_USER_FORM); setShowUserDialog(true); }}
                  className={`${BTN_DARK} flex items-center gap-1.5 text-[13px] px-3 py-2`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {isMobile ? "추가" : "계정 추가"}
                </button>
              </div>

              <div className="border-t border-[#F2F4F6]">
                <div className="px-5 py-3 flex gap-2 overflow-x-auto border-b border-[#F2F4F6]">
                  {userFilterOptions.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => {
                        setUserAccountFilter(option.key);
                        setUserPage(1);
                        setInlineEditingId(null);
                      }}
                      className={`shrink-0 h-8 px-3 rounded-xl text-[12px] font-semibold transition-colors ${
                        userAccountFilter === option.key
                          ? "bg-[#1A1A1A] text-white"
                          : "bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]"
                      }`}
                    >
                      {option.label}
                      <span className={`ml-1.5 ${userAccountFilter === option.key ? "text-white/60" : "text-[#8B95A1]"}`}>
                        {option.count}
                      </span>
                    </button>
                  ))}
                </div>
                {usersLoading ? (
                  <div className="px-5 py-6 text-center text-[13px] text-[#8B95A1]">불러오는 중...</div>
                ) : filteredUsers.length === 0 ? (
                  <div className="px-5 py-6 text-center text-[13px] text-[#8B95A1]">해당 구분에 등록된 계정이 없습니다</div>
                ) : (
                  <>
                  <div className="divide-y divide-[#F2F4F6]">
                    {paginatedUsers.map((u) => {
                      const isInlineEditing = inlineEditingId === u.id;
                      return (
                        <div key={u.id} className={`px-5 py-3 ${!u.isActive ? "opacity-50" : ""}`}>
                          {/* ── 메인 행 ── */}
                          <div className="flex items-center gap-3">
                            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-[12px] font-bold shrink-0 ${u.isActive ? "bg-[#F2F4F6] text-[#4E5968]" : "bg-gray-100 text-gray-400"}`}>
                              {u.displayName.charAt(0)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={`text-[14px] font-semibold ${u.isActive ? "text-[#191F28]" : "text-[#8B95A1]"}`}>{u.displayName}</span>
                                <span className={`text-[10px] font-semibold rounded px-1.5 py-0.5 ${u.role === "admin" ? "bg-[#1A1A1A] text-white" : u.role === "reviewer" ? "bg-amber-100 text-amber-700" : u.role === "approver" ? "bg-teal-100 text-teal-700" : u.role === "collaborator" ? "bg-purple-100 text-purple-700" : "bg-[#F2F4F6] text-[#4E5968]"}`}>
                                  {ROLE_LABELS[u.role] ?? u.role}
                                </span>
                                {u.notifyLevel === "cc" && (
                                  <span className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-sky-50 text-sky-600 border border-sky-200">참조</span>
                                )}
                                {u.notifyLevel === "none" && (
                                  <span className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-[#F2F4F6] text-[#BEC5CC] line-through">수신 안 함</span>
                                )}
                                {u.email ? (
                                  <span title={u.email} className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-indigo-50 text-indigo-600 border border-indigo-200 flex items-center gap-0.5">
                                    <Mail className="h-2.5 w-2.5" />DM
                                  </span>
                                ) : (
                                  <span title="이메일 미등록 — DM 수신 불가" className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-[#F2F4F6] text-[#BEC5CC] flex items-center gap-0.5">
                                    <Mail className="h-2.5 w-2.5" />미등록
                                  </span>
                                )}
                                {!u.isActive && (
                                  <span className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-red-100 text-red-500">비활성</span>
                                )}
                                {u.hasTempPassword && (
                                  <span title="임시 비밀번호 사용 중" className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-amber-100 text-amber-700 border border-amber-200 flex items-center gap-0.5">
                                    <KeyRound className="h-2.5 w-2.5" />임시비번
                                  </span>
                                )}
                              </div>
                              <div className="text-[12px] text-[#8B95A1] mt-0.5">
                                @{u.username}
                                {u.factory && <span className="ml-2">{u.factory}</span>}
                                {u.deptCd && <span className="ml-1">· {u.deptCd}</span>}
                                {u.processName && <span className="ml-1">· {u.processName}</span>}
                                {(() => {
                                  const issue = userProcessIssue(u);
                                  return issue ? (
                                    <span
                                      title="기본 공정이 공정 목록과 맞지 않습니다. 빠른 수정에서 다시 선택하세요."
                                      className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] font-semibold rounded px-1.5 py-0.5 bg-amber-50 text-amber-700 border border-amber-200"
                                    >
                                      <AlertTriangle className="h-2.5 w-2.5" />{issue}
                                    </span>
                                  ) : null;
                                })()}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => isInlineEditing ? setInlineEditingId(null) : openInlineEdit(u)}
                                title="빠른 수정 (권한·공장·팀코드·공정)"
                                className={`p-1.5 rounded-lg transition-colors ${isInlineEditing ? "bg-[#1A1A1A] text-white" : "hover:bg-[#F2F4F6] text-[#8B95A1] hover:text-[#191F28]"}`}
                              >
                                <SlidersHorizontal className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={() => openEditUser(u)}
                                title="전체 수정"
                                className="p-1.5 rounded-lg hover:bg-[#F2F4F6] text-[#8B95A1] hover:text-[#191F28] transition-colors"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              {u.hasTempPassword ? (
                                <button
                                  onClick={() => handleRevokeTempPassword(u)}
                                  title="임시 비밀번호 해제"
                                  className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500 hover:text-amber-700 transition-colors"
                                >
                                  <KeyRound className="h-3.5 w-3.5" />
                                </button>
                              ) : (
                                <button
                                  onClick={() => { setIssuingTempPwUser(u); setIssuedTempPassword(null); }}
                                  title="임시 비밀번호 발급"
                                  className="p-1.5 rounded-lg hover:bg-amber-50 text-[#8B95A1] hover:text-amber-600 transition-colors"
                                >
                                  <KeyRound className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {currentUser?.id !== u.id && (
                                <>
                                  <button
                                    onClick={() => handleToggleActive(u)}
                                    disabled={togglingActiveId === u.id}
                                    title={u.isActive ? "계정 비활성화" : "계정 활성화"}
                                    className={`p-1.5 rounded-lg transition-colors ${u.isActive ? "hover:bg-orange-50 text-[#8B95A1] hover:text-orange-500" : "hover:bg-emerald-50 text-[#8B95A1] hover:text-emerald-600"}`}
                                  >
                                    {togglingActiveId === u.id
                                      ? <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                      : <Power className="h-3.5 w-3.5" />}
                                  </button>
                                  <button
                                    onClick={() => setDeletingUserId(u.id)}
                                    title="계정 삭제"
                                    className="p-1.5 rounded-lg hover:bg-red-50 text-[#8B95A1] hover:text-red-500 transition-colors"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {/* ── 인라인 편집 패널 ── */}
                          {isInlineEditing && (
                            <div className="mt-2.5 pt-2.5 border-t border-[#F2F4F6]">
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                                {/* 권한 */}
                                <div className="space-y-1">
                                  <label className="text-[10px] font-semibold text-[#8B95A1] uppercase tracking-wide">권한</label>
                                  <select
                                    value={inlineEdits.role}
                                    onChange={(e) => setInlineEdits(prev => ({ ...prev, role: e.target.value }))}
                                    className="w-full h-8 rounded-lg text-[12px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] px-2 outline-none focus:border-[#1A1A1A] transition-colors"
                                  >
                                    {Object.entries(ROLE_LABELS).map(([val, label]) => (
                                      <option key={val} value={val}>{label}</option>
                                    ))}
                                  </select>
                                </div>
                                {/* 공장 */}
                                <div className="space-y-1">
                                  <label className="text-[10px] font-semibold text-[#8B95A1] uppercase tracking-wide">공장</label>
                                  <select
                                    value={inlineEdits.factory}
                                    onChange={(e) => {
                                      const factory = e.target.value;
                                      setInlineEdits(prev => ({
                                        ...prev,
                                        factory,
                                        processName: factory === (u.factory ?? "") ? (u.processName ?? "") : keepProcessForPlant(processCatalog, plantCdOfFactory(factory), prev.processName),
                                      }));
                                    }}
                                    className="w-full h-8 rounded-lg text-[12px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] px-2 outline-none focus:border-[#1A1A1A] transition-colors"
                                  >
                                    <option value="">미지정</option>
                                    {FACTORY_OPTIONS_USER.map((f) => (
                                      <option key={f.value} value={f.value}>{f.label}</option>
                                    ))}
                                  </select>
                                </div>
                                {/* 팀코드 */}
                                <div className="space-y-1">
                                  <label className="text-[10px] font-semibold text-[#8B95A1] uppercase tracking-wide">팀코드</label>
                                  <input
                                    type="text"
                                    value={inlineEdits.deptCd}
                                    onChange={(e) => setInlineEdits(prev => ({ ...prev, deptCd: e.target.value }))}
                                    placeholder="A4CSH..."
                                    className="w-full h-8 rounded-lg text-[12px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] px-2 outline-none focus:border-[#1A1A1A] transition-colors placeholder:text-[#BEC5CC] font-mono"
                                  />
                                </div>
                                {/* 공정명 */}
                                <div className="space-y-1">
                                  <label className="text-[10px] font-semibold text-[#8B95A1] uppercase tracking-wide">기본 공정</label>
                                  <UserProcessSelect
                                    variant="inline"
                                    catalog={processCatalog}
                                    plantCd={plantCdOfFactory(inlineEdits.factory)}
                                    value={inlineEdits.processName}
                                    originalValue={inlineEdits.factory === (u.factory ?? "") ? (u.processName ?? "") : ""}
                                    originalProcessCd={u.processCd}
                                    onChange={(processName) => setInlineEdits(prev => ({ ...prev, processName }))}
                                  />
                                </div>
                              </div>
                              <div className="flex items-center gap-2 mt-2">
                                <button
                                  onClick={() => handleInlineSave(u.id)}
                                  disabled={inlineSaving}
                                  className="flex items-center gap-1.5 h-7 px-3 rounded-lg bg-[#1A1A1A] text-white text-[12px] font-semibold disabled:opacity-50 hover:bg-[#333] transition-colors"
                                >
                                  {inlineSaving ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                                  저장
                                </button>
                                <button
                                  onClick={() => setInlineEditingId(null)}
                                  className="flex items-center gap-1.5 h-7 px-3 rounded-lg bg-[#F2F4F6] text-[#4E5968] text-[12px] font-semibold hover:bg-[#E5E8EB] transition-colors"
                                >
                                  <X className="h-3 w-3" />
                                  취소
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="px-5 py-3 border-t border-[#F2F4F6] flex items-center justify-between gap-3">
                    <p className="text-[11px] text-[#8B95A1]">
                      전체 {filteredUsers.length}명 · {(safeUserPage - 1) * USER_PAGE_SIZE + 1}–{Math.min(safeUserPage * USER_PAGE_SIZE, filteredUsers.length)}명 표시
                    </p>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-[#4E5968]">
                        {safeUserPage} / {userTotalPages}
                      </span>
                      <button
                        type="button"
                        aria-label="이전 사용자 페이지"
                        className="h-8 w-8 rounded-xl bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center disabled:opacity-40"
                        onClick={() => {
                          setUserPage((p) => Math.max(1, p - 1));
                          setInlineEditingId(null);
                        }}
                        disabled={safeUserPage === 1}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="다음 사용자 페이지"
                        className="h-8 w-8 rounded-xl bg-[#F2F4F6] text-[#4E5968] flex items-center justify-center disabled:opacity-40"
                        onClick={() => {
                          setUserPage((p) => Math.min(userTotalPages, p + 1));
                          setInlineEditingId(null);
                        }}
                        disabled={safeUserPage >= userTotalPages}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  </>
                )}
              </div>
            </div>

            {/* Audit Log */}
            <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
              <div className="px-5 py-4 flex items-center gap-3">
                <div className="p-1.5 bg-[#F2F4F6] rounded-lg">
                  <History className="h-4 w-4 text-[#4E5968]" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="font-semibold text-[14px] text-[#191F28]">최근 활동 기록</h2>
                  {!isMobile && <p className="text-[12px] text-[#8B95A1]">관리자 계정 조치 이력 (최근 30건)</p>}
                </div>
                <button
                  onClick={fetchAuditLogs}
                  disabled={auditLogsLoading}
                  className={`${BTN_GHOST} flex items-center gap-1.5 text-[13px] px-3 py-2`}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${auditLogsLoading ? "animate-spin" : ""}`} />
                  {!isMobile && "새로고침"}
                </button>
              </div>
              <div className="border-t border-[#F2F4F6]">
                {auditLogsLoading ? (
                  <div className="px-5 py-6 text-center text-[13px] text-[#8B95A1]">불러오는 중...</div>
                ) : auditLogs.length === 0 ? (
                  <div className="px-5 py-6 text-center text-[13px] text-[#8B95A1]">활동 기록이 없습니다</div>
                ) : (
                  <div className="divide-y divide-[#F2F4F6]">
                    {auditLogs.map((log) => {
                      const actionLabel = ACTION_LABELS[log.action] ?? log.action;
                      const isDestructive = /^(delete|deactivate)_/.test(log.action);
                      const isPositive = /^(create|activate)_/.test(log.action);
                      return (
                        <div key={log.id} className="flex items-start gap-3 px-5 py-3">
                          <div className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${isDestructive ? "bg-red-400" : isPositive ? "bg-emerald-400" : "bg-[#BEC5CC]"}`} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`text-[11px] font-bold rounded px-1.5 py-0.5 ${isDestructive ? "bg-red-50 text-red-500" : isPositive ? "bg-emerald-50 text-emerald-600" : "bg-[#F2F4F6] text-[#4E5968]"}`}>
                                {actionLabel}
                              </span>
                              <span className="text-[12px] font-semibold text-[#191F28]">@{log.actorName}</span>
                            </div>
                            {log.detail && (
                              <p className="text-[12px] text-[#8B95A1] mt-0.5 truncate">{log.detail}</p>
                            )}
                          </div>
                          <span className="text-[11px] text-[#BEC5CC] shrink-0 mt-0.5">
                            {format(new Date(log.createdAt), "MM.dd HH:mm")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── 설정 탭 ── */}
        {/* ── 공정 관리 탭 ── */}
        {activeTab === "processes" && <ProcessManager onProcessRenamed={fetchUsers} />}

        {activeTab === "settings" && (
          <div className="space-y-5">
            {departments.data && usersLoaded && (
              <DepartmentNotificationSettings departments={departments.data} users={users} />
            )}
            {/* 부서 채널 알림 */}
            <div data-tour="manage-dept" className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
              <div className="px-5 py-4 flex items-center gap-3">
                <div className="p-1.5 bg-[#F2F4F6] rounded-lg">
                  <Send className="h-4 w-4 text-[#4E5968]" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="font-semibold text-[14px] text-[#191F28]">귀책부서 수산톡 채널 알림</h2>
                  <p className="text-[12px] text-[#8B95A1]">DM 수신 범위가 없는 부서는 등록된 채널로 알립니다. DM만 사용하려면 채널명을 설정할 필요가 없습니다.</p>
                </div>
              </div>
              <div className="border-t border-[#F2F4F6]">
                {departments.isLoading ? (
                  <div className="px-5 py-6 text-center text-[13px] text-[#8B95A1]">불러오는 중...</div>
                ) : departments.isError ? (
                  <div className="px-5 py-6 text-center text-[13px]">부서 설정을 불러오지 못했습니다.</div>
                ) : !departments.data || departments.data.length === 0 ? (
                  <div className="px-5 py-6 text-center text-[13px] text-[#8B95A1]">등록된 부서가 없습니다</div>
                ) : (
                  <div className="divide-y divide-[#F2F4F6]">
                    {departments.data.map((dept) => {
                      const savedChannel = dept.sushantalkChannelName ?? "";
                      const channelName = deptChannelEdits[dept.deptCd] ?? savedChannel;
                      const hasChanges = channelName.trim() !== savedChannel;
                      const busy = !!(deptSaving[dept.deptCd] || deptTesting[dept.deptCd]);
                      const canTest = !!savedChannel && !hasChanges && !busy;
                      return (
                      <div key={dept.deptCd} className="px-5 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                        <div className="w-full sm:w-28 sm:shrink-0">
                          <p className="text-[13px] font-semibold text-[#191F28]">{dept.deptName}</p>
                          <p className="text-[11px] text-[#8B95A1]">{dept.deptCd}</p>
                        </div>
                        <Input
                          className="flex-1 h-9 text-[12px] font-mono"
                          aria-label={`${dept.deptName} 수산톡 채널명`}
                          placeholder="수산톡 채널명"
                          maxLength={200}
                          disabled={busy}
                          value={channelName}
                          onChange={(e) => setDeptChannelEdits((prev) => ({ ...prev, [dept.deptCd]: e.target.value }))}
                        />
                        <button
                          onClick={() => handleSaveDeptChannel(dept.deptCd, channelName)}
                          disabled={!hasChanges || busy}
                          className={`${BTN_GHOST} flex items-center gap-1 text-[12px] px-3 py-2 self-start sm:self-auto shrink-0 disabled:opacity-50`}
                        >
                          <Save className="h-3.5 w-3.5" />
                          저장
                        </button>
                        <button
                          onClick={() => handleTestDeptChannel(dept.deptCd)}
                          disabled={!canTest}
                          title={!savedChannel || hasChanges ? "채널명을 먼저 저장하세요" : "저장한 채널로 테스트 메시지 발송"}
                          className={`${BTN_GHOST} flex items-center gap-1 text-[12px] px-3 py-2 self-start sm:self-auto shrink-0 ${canTest ? "text-indigo-600 hover:bg-indigo-50" : "opacity-40 cursor-not-allowed"}`}
                        >
                          {deptTesting[dept.deptCd] ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          테스트
                        </button>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* RPA */}
            <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
              <div className="px-5 py-4 flex items-center gap-3">
                <div className="p-1.5 bg-[#F2F4F6] rounded-lg">
                  <Bot className="h-4 w-4 text-[#4E5968]" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="font-semibold text-[14px] text-[#191F28]">RPA 동기화</h2>
                  {!isMobile && (
                    <p className="text-[12px] text-[#8B95A1]">대기(PENDING) 상태 보고서를 일괄 처리합니다</p>
                  )}
                </div>
                <button
                  onClick={handleRpaRun}
                  disabled={rpaRunning}
                  className={`${BTN_DARK} flex items-center gap-1.5 text-[13px] px-3 py-2`}
                >
                  {rpaRunning ? (
                    <><RefreshCw className="h-3.5 w-3.5 animate-spin" />{!isMobile && " 실행 중..."}</>
                  ) : (
                    <><Play className="h-3.5 w-3.5" />{isMobile ? "실행" : " RPA 실행"}</>
                  )}
                </button>
              </div>

              {rpaResult ? (
                <div className="px-5 pb-5 border-t border-[#F2F4F6] pt-4">
                  <div className="flex items-center gap-2 mb-3">
                    <Zap className="h-3.5 w-3.5 text-[#4E5968]" />
                    <span className="font-semibold text-[12px] text-[#191F28]">실행 결과</span>
                  </div>
                  <div className="flex gap-2 mb-4">
                    <div className="flex-1 bg-[#F8F9FA] rounded-xl p-2.5 text-center">
                      <p className="text-[18px] font-bold text-[#191F28]">{rpaResult.processed}</p>
                      <p className="text-[10px] text-[#8B95A1]">처리</p>
                    </div>
                    <div className="flex-1 bg-emerald-50 rounded-xl p-2.5 text-center">
                      <p className="text-[18px] font-bold text-emerald-600">{rpaResult.completed}</p>
                      <p className="text-[10px] text-[#8B95A1]">완료</p>
                    </div>
                    <div className="flex-1 bg-red-50 rounded-xl p-2.5 text-center">
                      <p className="text-[18px] font-bold text-red-500">{rpaResult.failed}</p>
                      <p className="text-[10px] text-[#8B95A1]">실패</p>
                    </div>
                  </div>
                  {rpaResult.reports.length > 0 && (
                    <div className="divide-y divide-[#F2F4F6] border border-[#F2F4F6] rounded-xl overflow-hidden">
                      {rpaResult.reports.map((r: any) => (
                        <div key={r.id} className="flex items-center justify-between px-3 py-2 bg-white">
                          <div className="flex items-center gap-2">
                            {r.syncStatus === "COMPLETED" ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5 text-red-400 shrink-0" />
                            )}
                            <span className="font-medium text-[12px] text-[#191F28]">{r.itemCode}</span>
                            <span className="text-[11px] text-[#8B95A1]">{r.defectType}</span>
                          </div>
                          <StatusBadge status={r.syncStatus} />
                        </div>
                      ))}
                    </div>
                  )}
                  {rpaResult.processed === 0 && (
                    <p className="text-[12px] text-[#8B95A1] text-center py-2">처리할 대기 보고서가 없습니다.</p>
                  )}
                </div>
              ) : !isMobile ? (
                <div className="px-5 py-3 border-t border-[#F2F4F6] text-[13px] text-[#8B95A1]">
                  RPA 실행 버튼을 누르면 <span className="font-semibold text-amber-600">대기(PENDING)</span> 상태의 모든 보고서를 자동으로 ERP에 동기화합니다.
                </div>
              ) : null}
            </div>
          </div>
        )}

        {/* ── 시뮬레이터 탭 ── */}
        {activeTab === "simulator" && (
          <div className="space-y-5 max-w-xl">
            <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-start gap-2.5">
              <FlaskConical className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="text-[12px] text-amber-700 leading-relaxed">
                수산톡 버튼 클릭을 시뮬레이션합니다. 서버에서 HMAC 서명을 생성하고 실제 웹훅 핸들러를 실행하므로 감사 로그와 후속 알림이 함께 발송됩니다.
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#F2F4F6]">
                <h2 className="font-semibold text-[14px] text-[#191F28]">수산톡 버튼 시뮬레이터</h2>
                <p className="text-[12px] text-[#8B95A1] mt-0.5">보고서 선택 → 대상 상태 → 클릭 사용자 이메일</p>
              </div>

              <div className="px-5 py-4 space-y-4">
                {/* 보고서 선택 */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#8B95A1]">보고서</label>
                  <Select
                    value={simReportId}
                    onValueChange={(v) => {
                      setSimReportId(v);
                      setSimTargetStatus("");
                      setSimResult(null);
                    }}
                  >
                    <SelectTrigger className="h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus:ring-0">
                      <SelectValue placeholder="보고서를 선택하세요" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl max-h-60">
                      {isLoading ? (
                        <div className="py-3 text-center text-[12px] text-[#8B95A1]">로딩 중...</div>
                      ) : reports.length === 0 ? (
                        <div className="py-3 text-center text-[12px] text-[#8B95A1]">보고서 없음</div>
                      ) : (
                        reports.map((r) => (
                          <SelectItem key={r.id} value={String(r.id)}>
                            <span className="font-mono font-semibold text-[12px]">{r.ncrNumber ?? `#${r.id}`}</span>
                            <span className="ml-2 text-[11px] text-[#8B95A1]">
                              {SIM_STATUS_LABELS[r.qcStatus ?? ""] ?? r.qcStatus ?? "미접수"}
                            </span>
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>

                  {simReport && (
                    <div className="flex items-center gap-2 px-1">
                      <span className="text-[11px] text-[#8B95A1]">현재 상태:</span>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        simCurrentStatus === "OPEN" ? "bg-blue-50 text-blue-700" :
                        simCurrentStatus === "IN_REVIEW" ? "bg-amber-50 text-amber-700" :
                        simCurrentStatus === "PENDING_COLLAB" ? "bg-purple-50 text-purple-700" :
                        simCurrentStatus === "RESOLVED" ? "bg-emerald-50 text-emerald-700" :
                        simCurrentStatus === "APPROVED" ? "bg-teal-50 text-teal-700" :
                        "bg-[#F2F4F6] text-[#4E5968]"
                      }`}>
                        {SIM_STATUS_LABELS[simCurrentStatus ?? ""] ?? simCurrentStatus ?? "미접수"}
                      </span>
                      {simValidTargets.length === 0 && (
                        <span className="text-[11px] text-red-500">전이 가능한 상태 없음</span>
                      )}
                    </div>
                  )}
                </div>

                {/* 대상 상태 */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#8B95A1]">전이할 상태 (버튼)</label>
                  {simValidTargets.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {simValidTargets.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => { setSimTargetStatus(s); setSimResult(null); }}
                          className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold border-2 transition-all ${
                            simTargetStatus === s
                              ? "border-[#1A1A1A] bg-[#1A1A1A] text-white"
                              : "border-[#E5E8EB] text-[#4E5968] bg-[#F8F9FA] hover:border-[#BEC5CC]"
                          }`}
                        >
                          {SIM_STATUS_LABELS[s] ?? s}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="h-9 rounded-xl bg-[#F8F9FA] border border-[#E5E8EB] flex items-center px-3">
                      <span className="text-[12px] text-[#BEC5CC]">보고서를 먼저 선택하세요</span>
                    </div>
                  )}
                </div>

                {/* 사용자 이메일 */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#8B95A1]">클릭 사용자 (수산톡 이메일)</label>
                  <Select
                    value={simEmail}
                    onValueChange={(v) => { setSimEmail(v); setSimResult(null); }}
                  >
                    <SelectTrigger className="h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus:ring-0">
                      <SelectValue placeholder="이메일 선택" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl max-h-48">
                      {users
                        .filter((u) => u.email && u.isActive)
                        .map((u) => (
                          <SelectItem key={u.id} value={u.email!}>
                            <span className="font-semibold text-[12px]">{u.displayName}</span>
                            <span className="ml-1.5 text-[11px] text-[#8B95A1]">{u.email}</span>
                            <span className="ml-1.5 text-[10px] text-[#BEC5CC]">{ROLE_LABELS[u.role] ?? u.role}</span>
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* 실행 버튼 */}
                <button
                  onClick={handleSimulate}
                  disabled={!simReportId || !simTargetStatus || !simEmail || simRunning}
                  className={`w-full ${BTN_DARK} flex items-center justify-center gap-2 text-[13px]`}
                >
                  {simRunning ? (
                    <><RefreshCw className="h-4 w-4 animate-spin" />시뮬레이션 중...</>
                  ) : (
                    <><FlaskConical className="h-4 w-4" />버튼 클릭 시뮬레이션 실행</>
                  )}
                </button>

                {/* 결과 */}
                {simResult && (
                  <div className={`rounded-xl px-4 py-3 ${simResult.ok ? "bg-emerald-50 border border-emerald-200" : "bg-red-50 border border-red-200"}`}>
                    <p className={`text-[13px] font-semibold mb-1 ${simResult.ok ? "text-emerald-700" : "text-red-600"}`}>
                      {simResult.ok ? "✅ 전이 성공" : "⚠️ 전이 실패"}
                    </p>
                    <p className={`text-[12px] ${simResult.ok ? "text-emerald-600" : "text-red-500"}`}>
                      {simResult.message}
                    </p>
                    {simResult.ok && (
                      <p className="text-[11px] text-emerald-500 mt-1">
                        감사 로그 기록 완료 · 후속 알림 발송 중
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── 보고서 출력 탭 ── */}
        {activeTab === "print" && (() => {
          const base = (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");
          return (
            <div className="space-y-5">
              <div className="bg-blue-50 border border-blue-200 rounded-2xl px-4 py-3 flex items-start gap-2.5">
                <Printer className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
                <p className="text-[12px] text-blue-700 leading-relaxed">
                  보고서는 새 탭에서 열립니다. 브라우저 인쇄(Ctrl+P / ⌘P)로 PDF 저장 또는 출력하세요.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* 보고용 */}
                <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#F2F4F6] flex items-center gap-3">
                    <div className="h-9 w-9 rounded-xl bg-[#1e3a5f] flex items-center justify-center shrink-0">
                      <FileText className="h-4.5 w-4.5 text-white" style={{ width: 18, height: 18 }} />
                    </div>
                    <div>
                      <h2 className="font-semibold text-[14px] text-[#191F28]">경영진 보고용</h2>
                      <p className="text-[11px] text-[#8B95A1]">Management Report</p>
                    </div>
                  </div>
                  <div className="px-5 py-4 space-y-3">
                    <ul className="space-y-1.5">
                      {[
                        "핵심 KPI 지표 (전체·접수·조치중·판정완료·장기미결)",
                        "처리상태별 현황 (진행률 바 + 파이차트)",
                        "라인별 불량 건수 상위 10개",
                        "업체 WORST 5 (불량 건수 기준)",
                        "월별 발생 추이 (최근 12개월)",
                        "종합 의견 및 향후 조치 계획 (수기 서명란)",
                      ].map((item) => (
                        <li key={item} className="flex items-start gap-2 text-[12px] text-[#4E5968]">
                          <span className="text-[#1e3a5f] font-bold shrink-0 mt-0.5">·</span>
                          {item}
                        </li>
                      ))}
                    </ul>
                    <div className="pt-1 text-[11px] text-[#8B95A1]">A4 세로 · 3페이지</div>
                    <button
                      onClick={() => window.open(`${base}/report?type=management`, "_blank")}
                      className="w-full h-10 rounded-xl bg-[#1e3a5f] text-white text-[13px] font-semibold flex items-center justify-center gap-2 hover:bg-[#162c4a] transition-colors"
                    >
                      <Printer className="h-4 w-4" />
                      보고용 출력
                    </button>
                  </div>
                </div>

                {/* 분석용 */}
                <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#F2F4F6] flex items-center gap-3">
                    <div className="h-9 w-9 rounded-xl bg-[#6d28d9] flex items-center justify-center shrink-0">
                      <FileBarChart2 className="h-4.5 w-4.5 text-white" style={{ width: 18, height: 18 }} />
                    </div>
                    <div>
                      <h2 className="font-semibold text-[14px] text-[#191F28]">품질팀 분석용</h2>
                      <p className="text-[11px] text-[#8B95A1]">Analysis Report</p>
                    </div>
                  </div>
                  <div className="px-5 py-4 space-y-3">
                    <ul className="space-y-1.5">
                      {[
                        "핵심 KPI 지표 (전체·접수·조치중·판정완료·장기미결)",
                        "처리상태별 현황 (진행률 바 + 파이차트)",
                        "라인별 불량 건수 상위 15개",
                        "업체 WORST 10 (불량 건수 기준)",
                        "월별 발생 추이 + 전월 대비 증감 테이블",
                        "유형별 불량 현황 (바차트 + 비율 표)",
                        "귀책부서별 현황 (바차트 + 비율 표)",
                        "장기미결 현황 상세 목록 (5일↑ 전건)",
                      ].map((item) => (
                        <li key={item} className="flex items-start gap-2 text-[12px] text-[#4E5968]">
                          <span className="text-[#6d28d9] font-bold shrink-0 mt-0.5">·</span>
                          {item}
                        </li>
                      ))}
                    </ul>
                    <div className="pt-1 text-[11px] text-[#8B95A1]">A4 세로 · 4페이지</div>
                    <button
                      onClick={() => window.open(`${base}/report?type=analysis`, "_blank")}
                      className="w-full h-10 rounded-xl bg-[#6d28d9] text-white text-[13px] font-semibold flex items-center justify-center gap-2 hover:bg-[#5b21b6] transition-colors"
                    >
                      <Printer className="h-4 w-4" />
                      분석용 출력
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

      </div>

      {/* Edit Dialog */}
      <Dialog open={editingReport !== null} onOpenChange={(open) => { if (!open) handleCloseDialog(); }}>
        <DialogContent
          className="sm:max-w-lg rounded-2xl bg-white border border-[#F2F4F6] max-h-[90vh] flex flex-col"
          onEscapeKeyDown={(e) => { e.preventDefault(); handleCloseDialog(); }}
          onPointerDownOutside={(e) => { e.preventDefault(); handleCloseDialog(); }}
        >
          <DialogHeader className="shrink-0">
            <DialogTitle className="font-bold text-[16px] text-[#191F28] flex items-center gap-2">
              보고서 수정
              {editingReport?.isLocked && (
                <span className="text-[11px] font-semibold text-red-600 bg-red-50 border border-red-200 rounded-full px-2 py-0.5 flex items-center gap-1">
                  <Lock className="h-3 w-3" /> SLA 잠금
                </span>
              )}
              {!editingReport?.isLocked && isDirty && (
                <span className="text-[11px] font-semibold text-amber-600 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
                  미저장
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          <div className="overflow-y-auto flex-1 -mx-6 px-6">
            {editingReport?.isLocked && (
              <div className="mb-3 rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 flex items-center gap-2">
                <Lock className="h-3.5 w-3.5 text-red-500 shrink-0" />
                <span className="text-[12px] text-red-600">SLA 초과로 일반 필드 수정이 잠겼습니다. QC 조치만 입력 가능합니다.</span>
              </div>
            )}

            <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest mb-2 mt-1">등록 정보</p>
            <div className="space-y-3 mb-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-[#8B95A1]">등록자</Label>
                  <Input className={INP} value={editForm.registrantName} placeholder="성명" disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, registrantName: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-[#8B95A1]">발행팀</Label>
                  <Input className={INP} value={editForm.issuingTeam} placeholder="팀명" disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, issuingTeam: e.target.value }))} />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-[#8B95A1]">공장</Label>
                <div className="flex gap-2">
                  {FACTORY_OPTIONS.map((f) => (
                    <button key={f} type="button"
                      disabled={!!editingReport?.isLocked}
                      onClick={() => setEditForm((ef) => ({ ...ef, factory: f }))}
                      className={`flex-1 py-2 text-[13px] font-medium rounded-xl border-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed ${editForm.factory === f ? "border-[#1A1A1A] bg-[#1A1A1A] text-white" : "border-[#E5E8EB] text-[#4E5968] bg-[#F8F9FA]"}`}
                    >{f}공장</button>
                  ))}
                </div>
              </div>
            </div>

            <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest mb-2">부적합 기본 정보</p>
            <div className="space-y-3 mb-4">
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-[#8B95A1]">부적합 구분</Label>
                <div className="flex gap-2">
                  {NCR_TYPES.map((t) => (
                    <button key={t} type="button"
                      disabled={!!editingReport?.isLocked}
                      onClick={() => setEditForm((ef) => ({ ...ef, ncrType: t }))}
                      className={`flex-1 py-2 text-[13px] font-medium rounded-xl border-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed ${editForm.ncrType === t ? "border-[#1A1A1A] bg-[#1A1A1A] text-white" : "border-[#E5E8EB] text-[#4E5968] bg-[#F8F9FA]"}`}
                    >{t}</button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-[#8B95A1]">품목코드</Label>
                  <Select value={editForm.itemCode} disabled={!!editingReport?.isLocked} onValueChange={(v) => setEditForm((f) => ({ ...f, itemCode: v }))}>
                    <SelectTrigger className={`h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus:ring-0 focus:outline-none disabled:opacity-50`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl">
                      {items?.map((item) => (
                        <SelectItem key={item.code} value={item.code}>
                          <span className="font-semibold text-[#191F28]">{item.code}</span>
                          <span className="text-[#8B95A1] ml-1.5 text-[11px]">{item.name}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-[#8B95A1]">공정명</Label>
                  <Input className={INP} value={editForm.processName} disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, processName: e.target.value }))} />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-[#8B95A1]">불량 유형</Label>
                <Input className={INP} value={editForm.defectType} disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, defectType: e.target.value }))} />
              </div>
            </div>

            <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest mb-2">수량 및 일정</p>
            <div className="space-y-3 mb-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-[#8B95A1]">불량 수량</Label>
                  <Input className={INP} type="number" min="0" value={editForm.defectQty} placeholder="0" disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, defectQty: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-[#8B95A1]">Loss 공수 (H)</Label>
                  <Input className={INP} type="number" min="0" step="0.5" value={editForm.lostManHours} placeholder="0" disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, lostManHours: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-[#8B95A1]">출하 단위</Label>
                  <Input className={INP} value={editForm.shipmentUnit} placeholder="예: LOT" disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, shipmentUnit: e.target.value }))} />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-[#8B95A1]">발생일</Label>
                <input type="date" className={`w-full h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] px-3 outline-none disabled:opacity-50`} value={editForm.occurrenceDate} disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, occurrenceDate: e.target.value }))} />
              </div>
            </div>

            <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest mb-2">상세 내용</p>
            <div className="space-y-3 mb-4">
              <Textarea className={`${INP} resize-none`} rows={3} value={editForm.description} disabled={!!editingReport?.isLocked} onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))} />
            </div>

            <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest mb-2">시스템</p>
            <div className="space-y-1 mb-4">
              <Label className="text-[11px] font-semibold text-[#8B95A1]">동기화 상태</Label>
              <Select value={editForm.syncStatus} disabled={!!editingReport?.isLocked} onValueChange={(v) => setEditForm((f) => ({ ...f, syncStatus: v }))}>
                <SelectTrigger className="h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus:ring-0 focus:outline-none disabled:opacity-50">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {SYNC_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>{SYNC_STATUS_LABELS[s]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {currentUser?.role === "admin" && (
              <>
                <div className="border-t border-[#F2F4F6] pt-4 mb-2">
                  <div className="flex items-center gap-2 mb-3">
                    <ShieldCheck className="h-4 w-4 text-[#4E5968]" />
                    <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest">QC 조치 확정</p>
                  </div>

                  {editingReport?.qcAction ? (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-3 mb-2">
                      <p className="text-[11px] font-semibold text-emerald-700 mb-0.5">조치 완료</p>
                      <p className="text-[13px] text-emerald-800 font-medium">{editingReport.qcAction}</p>
                      {editingReport.qcActionAt && (
                        <p className="text-[11px] text-emerald-600 mt-1">
                          {format(new Date(editingReport.qcActionAt), "yyyy.MM.dd HH:mm")}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3 mb-2">
                      <div className="space-y-1.5">
                        <Label className="text-[11px] font-semibold text-[#8B95A1]">조치 유형</Label>
                        <div className="flex gap-2">
                          {(["반출", "수정", "기타"] as const).map((t) => (
                            <button key={t} type="button"
                              onClick={() => setQcActionType(t)}
                              className={`flex-1 py-2 text-[13px] font-medium rounded-xl border-2 transition-all ${qcActionType === t ? "border-[#1A1A1A] bg-[#1A1A1A] text-white" : "border-[#E5E8EB] text-[#4E5968] bg-[#F8F9FA]"}`}
                            >{t}</button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[11px] font-semibold text-[#8B95A1]">상세 내용 (선택)</Label>
                        <Textarea
                          className={`${INP} resize-none`}
                          rows={2}
                          placeholder="조치 상세 내용을 입력하세요"
                          value={qcActionNote}
                          onChange={(e) => setQcActionNote(e.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleQcAction}
                        disabled={submitQcAction.isPending}
                        className={`w-full ${BTN_DARK} text-[13px] flex items-center justify-center gap-2`}
                      >
                        {submitQcAction.isPending ? (
                          <><RefreshCw className="h-4 w-4 animate-spin" />처리 중...</>
                        ) : (
                          <><ShieldCheck className="h-4 w-4" />QC 조치 확정</>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <DialogFooter className="gap-2 flex-row items-center shrink-0 pt-3 border-t border-[#F2F4F6]">
            <button
              className={`${BTN_GHOST} mr-auto text-[13px]`}
              onClick={() => setEditForm(originalEditForm)}
              disabled={!isDirty || updateReport.isPending || !!editingReport?.isLocked}
            >
              원래대로
            </button>
            <button className={`${BTN_GHOST} text-[13px]`} onClick={handleCloseDialog} disabled={updateReport.isPending}>
              취소
            </button>
            <button
              className={`${BTN_DARK} text-[13px] flex items-center gap-2`}
              onClick={handleSave}
              disabled={updateReport.isPending || !isDirty || !!editingReport?.isLocked}
            >
              {updateReport.isPending ? <><RefreshCw className="h-4 w-4 animate-spin" />저장 중...</> : "저장"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unsaved Changes Confirmation */}
      <AlertDialog open={confirmCancel} onOpenChange={(open) => !open && setConfirmCancel(false)}>
        <AlertDialogContent className="rounded-2xl bg-white border border-[#F2F4F6]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[16px] font-bold text-[#191F28]">변경 사항을 저장하지 않겠습니까?</AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] text-[#8B95A1]">
              수정한 내용이 저장되지 않고 닫힙니다. 계속하시겠습니까?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl bg-[#F2F4F6] border-0 text-[#4E5968] hover:bg-[#E5E8EB]" onClick={() => setConfirmCancel(false)}>
              계속 수정
            </AlertDialogCancel>
            <AlertDialogAction className="rounded-xl bg-[#1A1A1A] text-white hover:bg-black" onClick={closeEditDialog}>
              저장하지 않고 닫기
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Report Confirmation */}
      <AlertDialog open={deletingId !== null} onOpenChange={(open) => !open && setDeletingId(null)}>
        <AlertDialogContent className="rounded-2xl bg-white border border-[#F2F4F6]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[16px] font-bold text-[#191F28]">보고서를 삭제할까요?</AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] text-[#8B95A1]">
              이 작업은 되돌릴 수 없습니다. 보고서와 관련된 모든 데이터가 삭제됩니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl bg-[#F2F4F6] border-0 text-[#4E5968] hover:bg-[#E5E8EB]">취소</AlertDialogCancel>
            <AlertDialogAction className="rounded-xl bg-red-500 text-white hover:bg-red-600" onClick={handleDelete}>
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Address Book Bulk Import Dialog */}
      <Dialog open={!!bulkImportPreview} onOpenChange={(open) => { if (!open && !bulkImportSaving) setBulkImportPreview(null); }}>
        <DialogContent className="sm:max-w-[520px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-[17px]">주소록 계정 일괄 등록</DialogTitle>
          </DialogHeader>
          {bulkImportPreview && (() => {
            const existingEmails = new Set(users.map((user) => user.email?.toLowerCase()).filter(Boolean));
            const existingUsernames = new Set(users.map((user) => user.username));
            const newContacts = bulkImportPreview.contacts.filter(
              (contact) => !existingEmails.has(contact.email) && !existingUsernames.has(contact.username),
            );
            const reasonCounts = bulkImportPreview.excluded.reduce<Record<string, number>>((counts, contact) => {
              counts[contact.reason] = (counts[contact.reason] ?? 0) + 1;
              return counts;
            }, {});
            return (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-emerald-50 px-3 py-3 text-center">
                    <p className="text-[20px] font-bold text-emerald-700">{newContacts.length}</p>
                    <p className="text-[11px] text-emerald-600">신규 등록</p>
                  </div>
                  <div className="rounded-xl bg-[#F2F4F6] px-3 py-3 text-center">
                    <p className="text-[20px] font-bold text-[#4E5968]">{bulkImportPreview.contacts.length - newContacts.length}</p>
                    <p className="text-[11px] text-[#8B95A1]">기존 계정</p>
                  </div>
                  <div className="rounded-xl bg-amber-50 px-3 py-3 text-center">
                    <p className="text-[20px] font-bold text-amber-700">{bulkImportPreview.excluded.length}</p>
                    <p className="text-[11px] text-amber-600">자동 제외</p>
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E8EB] p-3">
                  <p className="text-[12px] font-semibold text-[#191F28] mb-2">제외 기준</p>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(reasonCounts).map(([reason, count]) => (
                      <span key={reason} className="rounded-lg bg-[#F2F4F6] px-2 py-1 text-[11px] text-[#4E5968]">
                        {reason} {count}명
                      </span>
                    ))}
                  </div>
                </div>
                <p className="text-[12px] leading-5 text-[#8B95A1]">
                  신규 계정은 모두 <strong className="text-[#191F28]">일반 등록자(worker)</strong>로 생성됩니다.
                  기존 계정의 권한과 정보는 변경하지 않습니다.
                </p>
              </div>
            );
          })()}
          <DialogFooter>
            <button type="button" className={BTN_GHOST} onClick={() => setBulkImportPreview(null)} disabled={bulkImportSaving}>
              취소
            </button>
            <button type="button" className={`${BTN_DARK} flex items-center justify-center gap-2`} onClick={handleBulkImportUsers} disabled={bulkImportSaving}>
              {bulkImportSaving && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              등록 실행
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* User Create / Edit Dialog */}
      <Dialog open={showUserDialog} onOpenChange={(open) => { if (!open) { setShowUserDialog(false); setEditingUser(null); setNewUserForm(EMPTY_USER_FORM); } }}>
        <DialogContent className="rounded-2xl bg-white border border-[#F2F4F6] max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[16px] font-bold text-[#191F28]">
              {editingUser ? "계정 수정" : "계정 추가"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest">기본 정보</p>
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-[#8B95A1]">아이디 *</Label>
              <Input
                className={INP}
                value={newUserForm.username}
                onChange={(e) => setNewUserForm((f) => ({ ...f, username: e.target.value }))}
                placeholder="영문+숫자 조합"
                disabled={!!editingUser}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-[#8B95A1]">이름 *</Label>
              <Input
                className={INP}
                value={newUserForm.displayName}
                onChange={(e) => setNewUserForm((f) => ({ ...f, displayName: e.target.value }))}
                placeholder="실명 입력"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-[#8B95A1]">
                수산톡 이메일
                <span className="ml-1 text-[10px] text-[#BEC5CC] font-normal">— 개인 DM 수신용</span>
              </Label>
              <Input
                className={INP}
                type="email"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="gildong.hong@soosan.co.kr"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-[#8B95A1]">권한</Label>
              <Select value={newUserForm.role} onValueChange={(v) => setNewUserForm((f) => ({ ...f, role: v as "admin" | "worker" | "reviewer" | "approver" | "collaborator" }))}>
                <SelectTrigger className="h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  <SelectItem value="worker">작업자</SelectItem>
                  <SelectItem value="reviewer">검토자 (QC담당자)</SelectItem>
                  <SelectItem value="approver">승인자 (QC팀장)</SelectItem>
                  <SelectItem value="collaborator">협업자</SelectItem>
                  <SelectItem value="admin">관리자</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-[#8B95A1]">알림 수신 설정</Label>
              <Select value={newUserForm.notifyLevel} onValueChange={(v) => setNewUserForm((f) => ({ ...f, notifyLevel: v as "to" | "cc" | "none" }))}>
                <SelectTrigger className="h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  <SelectItem value="to">수신 (To) — 주요 알림 수신</SelectItem>
                  <SelectItem value="cc">참조 (CC) — 요약 알림만 수신</SelectItem>
                  <SelectItem value="none">수신 안 함 — 알림 차단</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <p className="text-[10px] font-bold text-[#8B95A1] uppercase tracking-widest pt-1">프로필 (선택)</p>
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-[#8B95A1]">공장</Label>
              <Select
                value={newUserForm.factory}
                onValueChange={(v) => setNewUserForm((f) => ({
                  ...f,
                  factory: v,
                  processName: editingUser && v === (editingUser.factory ?? "")
                    ? (editingUser.processName ?? "")
                    : keepProcessForPlant(processCatalog, plantCdOfFactory(v), f.processName),
                }))}
              >
                <SelectTrigger className="h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus:ring-0">
                  <SelectValue placeholder="공장 선택" />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {FACTORY_OPTIONS_USER.map((f) => (
                    <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-[#8B95A1]">부서코드</Label>
                <Input
                  className={INP}
                  value={newUserForm.deptCd}
                  onChange={(e) => setNewUserForm((f) => ({ ...f, deptCd: e.target.value }))}
                  placeholder="예: D001"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-[#8B95A1]">기본 공정</Label>
                <UserProcessSelect
                  variant="dialog"
                  catalog={processCatalog}
                  plantCd={plantCdOfFactory(newUserForm.factory)}
                  value={newUserForm.processName}
                  originalValue={editingUser && newUserForm.factory === (editingUser.factory ?? "") ? (editingUser.processName ?? "") : ""}
                  originalProcessCd={editingUser?.processCd}
                  onChange={(processName) => setNewUserForm((f) => ({ ...f, processName }))}
                />
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2 flex-row pt-2 border-t border-[#F2F4F6]">
            <button
              className={`${BTN_GHOST} text-[13px]`}
              onClick={() => { setShowUserDialog(false); setEditingUser(null); setNewUserForm(EMPTY_USER_FORM); }}
              disabled={userSaving}
            >
              취소
            </button>
            <button
              className={`${BTN_DARK} text-[13px] flex items-center gap-2`}
              onClick={handleCreateUser}
              disabled={userSaving}
            >
              {userSaving ? <><RefreshCw className="h-3.5 w-3.5 animate-spin" />저장 중...</> : (editingUser ? "수정 완료" : "계정 생성")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Temp Password Dialog */}
      <Dialog
        open={issuingTempPwUser !== null}
        onOpenChange={(open) => { if (!open) { setIssuingTempPwUser(null); setIssuedTempPassword(null); } }}
      >
        <DialogContent className="rounded-2xl bg-white border border-[#F2F4F6] max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[16px] font-bold text-[#191F28] flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-500" />
              임시 비밀번호 발급
            </DialogTitle>
          </DialogHeader>
          {issuedTempPassword ? (
            <div className="space-y-4 py-2">
              <p className="text-[13px] text-[#8B95A1]">
                <span className="font-semibold text-[#191F28]">{issuingTempPwUser?.displayName}</span> 계정의 임시 비밀번호가 발급되었습니다.
                <br />이 창을 닫으면 다시 확인할 수 없습니다.
              </p>
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-center">
                <p className="text-[11px] font-semibold text-amber-600 mb-1">임시 비밀번호</p>
                <p className="text-[22px] font-bold text-amber-700 tracking-widest font-mono">{issuedTempPassword}</p>
              </div>
              <p className="text-[11px] text-[#BEC5CC] leading-relaxed">
                그룹웨어 비밀번호로 로그인에 성공하면 임시 비밀번호는 자동으로 해제됩니다.
              </p>
            </div>
          ) : (
            <div className="space-y-3 py-2">
              <p className="text-[13px] text-[#8B95A1]">
                <span className="font-semibold text-[#191F28]">{issuingTempPwUser?.displayName}</span> 계정에 임시 비밀번호를 발급합니다.
                <br />그룹웨어 로그인이 되지 않을 때 일시적으로 사용합니다.
              </p>
            </div>
          )}
          <DialogFooter className="gap-2 flex-row pt-2 border-t border-[#F2F4F6]">
            <button
              className={`${BTN_GHOST} text-[13px]`}
              onClick={() => { setIssuingTempPwUser(null); setIssuedTempPassword(null); }}
            >
              {issuedTempPassword ? "닫기" : "취소"}
            </button>
            {!issuedTempPassword && (
              <button
                className={`${BTN_DARK} text-[13px] flex items-center gap-2`}
                onClick={handleIssueTempPassword}
                disabled={tempPwSaving}
              >
                {tempPwSaving ? <><RefreshCw className="h-3.5 w-3.5 animate-spin" />발급 중...</> : "발급하기"}
              </button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete User Confirmation */}
      <AlertDialog open={deletingUserId !== null} onOpenChange={(open) => !open && setDeletingUserId(null)}>
        <AlertDialogContent className="rounded-2xl bg-white border border-[#F2F4F6]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[16px] font-bold text-[#191F28]">계정을 삭제할까요?</AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] text-[#8B95A1]">
              이 작업은 되돌릴 수 없습니다. 해당 계정으로 제출된 보고서는 유지됩니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl bg-[#F2F4F6] border-0 text-[#4E5968] hover:bg-[#E5E8EB]">취소</AlertDialogCancel>
            <AlertDialogAction className="rounded-xl bg-red-500 text-white hover:bg-red-600" onClick={handleDeleteUser}>
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Layout>
  );
}
