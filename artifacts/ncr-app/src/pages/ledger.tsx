import { canAccessQc } from "@/lib/qc-access";
import { AttachmentGallery, getReportPhotos, getReportVideos } from "@/components/attachment-gallery";
import { Layout } from "@/components/layout";
import { CommentThread } from "@/components/comment-thread";
import {
  useListReports,
  useListDepartments,
  getListReportsQueryKey,
  useGetReport,
  useUpdateReportSyncStatus,
  useUpdateReportStatus,
  useTriggerRpa,
  getGetReportQueryKey,
  getGetReportStatsQueryKey,
  useListUserDirectory,
  useCreateReportComment,
  useGetReportSummary,
  getGetReportSummaryQueryKey,
} from "@workspace/api-client-react";
import { StatusBadge } from "@/components/status-badge";
import { format, differenceInDays } from "date-fns";
import { useState, useMemo, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/contexts/auth";
import { useLocation } from "wouter";
import {
  Search, RefreshCw, X, XCircle, ChevronLeft, ChevronRight, ImageIcon,
  Lock, ClipboardCheck, AlertTriangle, Zap, Users, Download, TrendingDown,
  Activity, CheckCircle2, BarChart3, Clock, LayoutDashboard, Printer,
} from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell, LineChart, Line, Legend,
} from "recharts";

function SlaBadge({ occurrenceDate }: { occurrenceDate?: string | null }) {
  if (!occurrenceDate) return null;
  const days = differenceInDays(new Date(), new Date(occurrenceDate));
  if (days >= 7) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold rounded-full px-2 py-0.5 bg-red-100 text-red-600 border border-red-200">
        <AlertTriangle className="h-2.5 w-2.5" />
        {days}일 경과
      </span>
    );
  }
  if (days >= 5) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold rounded-full px-2 py-0.5 bg-amber-100 text-amber-600 border border-amber-200">
        <AlertTriangle className="h-2.5 w-2.5" />
        {days}일 경과
      </span>
    );
  }
  return null;
}

const QC_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  OPEN:           { label: "접수",       cls: "bg-blue-50 text-blue-700 border border-blue-200" },
  IN_REVIEW:      { label: "검토 중",    cls: "bg-amber-50 text-amber-700 border border-amber-200" },
  PENDING_COLLAB: { label: "협업 대기",  cls: "bg-purple-50 text-purple-700 border border-purple-200" },
  RESOLVED:       { label: "조치 완료",  cls: "bg-green-50 text-green-700 border border-green-200" },
  APPROVED:       { label: "승인 완료",  cls: "bg-teal-50 text-teal-700 border border-teal-200" },
  ERP_SYNCED:     { label: "ERP 등록",   cls: "bg-[#F2F4F6] text-[#4E5968] border border-[#E5E8EB]" },
};

const SYNC_STATUSES = ["PENDING", "PROCESSING", "COMPLETED", "FAILED"];
const SYNC_STATUS_LABELS: Record<string, string> = {
  PENDING: "대기",
  PROCESSING: "처리 중",
  COMPLETED: "완료",
  FAILED: "실패",
};

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="px-0 py-3 border-b border-[#F2F4F6] flex justify-between items-start gap-4">
      <span className="text-[12px] text-[#8B95A1] font-medium shrink-0 pt-0.5">{label}</span>
      <span className="text-[13px] font-medium text-[#191F28] text-right">{value || "—"}</span>
    </div>
  );
}

type QcStatus = "OPEN" | "IN_REVIEW" | "PENDING_COLLAB" | "RESOLVED" | "APPROVED" | "ERP_SYNCED";

const TRANSITION_MATRIX: Record<QcStatus, Partial<Record<QcStatus, string[]>>> = {
  OPEN:           { IN_REVIEW: ["admin", "reviewer", "approver"] },
  IN_REVIEW:      { PENDING_COLLAB: ["admin", "reviewer"], RESOLVED: ["admin", "reviewer"], OPEN: ["admin"] },
  PENDING_COLLAB: { RESOLVED: ["admin", "reviewer"], IN_REVIEW: ["admin", "reviewer"] },
  RESOLVED:       { APPROVED: ["approver"], IN_REVIEW: ["admin", "reviewer"] },
  APPROVED:       {},
  ERP_SYNCED:     {},
};

const TRANSITION_LABELS: Partial<Record<QcStatus, string>> = {
  OPEN:           "접수로 되돌리기",
  IN_REVIEW:      "검토 시작",
  PENDING_COLLAB: "협업 요청",
  RESOLVED:       "조치 완료",
  APPROVED:       "승인",
  ERP_SYNCED:     "ERP 등록",
};

function ReportDetail({ reportId, onClose }: { reportId: number; onClose: () => void }) {
  const { data: departments = [] } = useListDepartments();
  const { data: report, isLoading } = useGetReport(reportId);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const resetRetry = useUpdateReportSyncStatus();
  const updateStatus = useUpdateReportStatus();
  const triggerRpa = useTriggerRpa();
  const createComment = useCreateReportComment();

  const [collabModalOpen, setCollabModalOpen] = useState(false);
  const [selectedCollabIds, setSelectedCollabIds] = useState<number[]>([]);
  const [collabNote, setCollabNote] = useState("");
  const { data: allUsers = [] } = useListUserDirectory();
  const collaborators = allUsers.filter((u) => u.isActive && u.id !== user?.id);

  const handleResetRetry = async () => {
    if (!report) return;
    try {
      await resetRetry.mutateAsync({ id: report.id, data: { syncStatus: "PENDING", resetRetry: true } });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListReportsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetReportStatsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetReportQueryKey(report.id) }),
      ]);
      toast({ title: "재시도 초기화 완료", description: "보고서가 PENDING으로 재설정되었습니다." });
    } catch {
      toast({ title: "오류", description: "재시도 초기화에 실패했습니다.", variant: "destructive" });
    }
  };

  const handleRpaTrigger = async () => {
    if (!report) return;
    try {
      const result = await triggerRpa.mutateAsync();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListReportsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetReportQueryKey(report.id) }),
        queryClient.invalidateQueries({ queryKey: getGetReportStatsQueryKey() }),
      ]);
      if ((result.completed ?? 0) > 0) {
        toast({ title: "RPA 등록 완료", description: "ERP 연동이 성공적으로 처리되었습니다." });
      } else {
        toast({ title: "RPA 처리 중", description: "처리 중이거나 대기 중입니다. 잠시 후 확인하세요." });
      }
    } catch {
      toast({ title: "오류", description: "RPA 트리거에 실패했습니다.", variant: "destructive" });
    }
  };

  const doTransition = async (to: QcStatus) => {
    if (!report) return;
    await updateStatus.mutateAsync({ id: report.id, data: { status: to } });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListReportsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getGetReportQueryKey(report.id) }),
    ]);
    toast({ title: "상태 변경 완료", description: `${QC_STATUS_BADGE[to]?.label ?? to}(으)로 변경되었습니다.` });
  };

  const handleTransition = async (to: QcStatus) => {
    if (!report) return;
    if (to === "PENDING_COLLAB") {
      setSelectedCollabIds([]);
      setCollabNote("");
      setCollabModalOpen(true);
      return;
    }
    try {
      await doTransition(to);
    } catch (e: unknown) {
      const msg = (e as { data?: { error?: string } | null })?.data?.error ?? "상태 변경에 실패했습니다.";
      toast({ title: "오류", description: msg, variant: "destructive" });
    }
  };

  const handleCollabConfirm = async () => {
    if (!report) return;
    try {
      if (selectedCollabIds.length > 0) {
        const names = selectedCollabIds.map((id) => allUsers.find((u) => u.id === id)?.displayName ?? "").filter(Boolean).join(", ");
        const body = collabNote.trim()
          ? `[협업 요청] ${collabNote.trim()}`
          : `[협업 요청] ${names}님의 검토를 요청합니다.`;
        await createComment.mutateAsync({
          id: report.id,
          data: { body, taggedUserIds: selectedCollabIds },
        });
      }
      await doTransition("PENDING_COLLAB");
      setCollabModalOpen(false);
    } catch (e: unknown) {
      const msg = (e as { data?: { error?: string } | null })?.data?.error ?? "처리에 실패했습니다.";
      toast({ title: "오류", description: msg, variant: "destructive" });
    }
  };

  const availableTransitions: QcStatus[] = (() => {
    if (!report || !user) return [];
    const from = (report.qcStatus ?? "OPEN") as QcStatus;
    const row = TRANSITION_MATRIX[from] ?? {};
    return (Object.entries(row) as [QcStatus, string[]][])
      .filter(([, roles]) => roles.includes(user.role))
      .map(([to]) => to);
  })();

  if (isLoading) {
    return (
      <div className="p-10 text-center flex flex-col items-center gap-3 text-[#8B95A1]">
        <RefreshCw className="h-5 w-5 animate-spin" />
        <p className="text-[13px]">불러오는 중...</p>
      </div>
    );
  }

  if (!report) {
    return <div className="p-8 text-center text-[13px] text-red-500">보고서를 찾을 수 없습니다.</div>;
  }

  return (
    <div className="py-2">
      {report.isLocked && (
        <div className="mb-3 rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 flex items-center gap-2">
          <Lock className="h-3.5 w-3.5 text-red-500 shrink-0" />
          <span className="text-[12px] font-semibold text-red-600">SLA 초과 · 수정 잠금</span>
        </div>
      )}

      {report.syncStatus === "FAILED" && (
        <div className="mb-3 rounded-xl bg-orange-50 border border-orange-200 px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <XCircle className="h-3.5 w-3.5 text-orange-500 shrink-0" />
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-orange-700">동기화 최종 실패</p>
              {report.syncLastError && (
                <p className="text-[11px] text-orange-500 truncate">{report.syncLastError}</p>
              )}
            </div>
          </div>
          <button
            onClick={handleResetRetry}
            disabled={resetRetry.isPending}
            className="shrink-0 h-7 px-3 rounded-lg bg-[#1A1A1A] text-white text-[11px] font-semibold disabled:opacity-50 flex items-center gap-1"
          >
            {resetRetry.isPending ? <RefreshCw className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
            재시도
          </button>
        </div>
      )}

      <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#F2F4F6] mb-1">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <p className="text-[11px] text-[#8B95A1]">보고서 #{report.id.toString().padStart(4, "0")}</p>
            {report.ncrNumber && (
              <span className="text-[11px] font-bold text-[#4E5968] bg-[#F2F4F6] rounded px-1.5 py-0.5">{report.ncrNumber}</span>
            )}
          </div>
          <h2 className="text-[18px] font-bold text-[#191F28]">{report.itemCode}</h2>
          <p className="text-[13px] text-[#8B95A1] mt-0.5">{report.processName}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <StatusBadge status={report.syncStatus} />
          {report.productType && (
            <span className={`text-[10px] font-semibold rounded px-1.5 py-0.5 ${report.productType === "개발" ? "bg-amber-100 text-amber-700" : "bg-[#F2F4F6] text-[#4E5968]"}`}>
              {report.productType}
            </span>
          )}
        </div>
      </div>

      <DetailRow label="접수 일시" value={format(new Date(report.reportDate), "yyyy.MM.dd HH:mm")} />
      <DetailRow label="등록자" value={report.registrantName} />
      <DetailRow label="공장" value={report.factory} />
      <DetailRow label="발행팀" value={report.issuingTeam} />
      {report.deptCd && (
        <DetailRow label="귀책부서" value={[report.deptCd, ...(report.additionalDeptCds ?? [])]
          .map((code) => departments.find((d) => d.deptCd === code)?.deptName ?? code).join(", ")} />
      )}
      <DetailRow label="부적합 구분" value={report.ncrType} />
      {report.actionDirection && (
        <DetailRow label="조치 방향" value={
          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 text-[12px] font-semibold">
            {report.actionDirection}
          </span>
        } />
      )}
      <DetailRow label="불량 유형" value={report.defectType} />
      {report.occurrenceDate && (
        <DetailRow label="발생일" value={format(new Date(report.occurrenceDate), "yyyy.MM.dd")} />
      )}
      {report.defectQty != null && (
        <DetailRow label="불량 수량" value={`${report.defectQty}개`} />
      )}
      {report.shipmentUnit && (
        <DetailRow label="출하 단위" value={report.shipmentUnit} />
      )}

      <div className="py-3 border-b border-[#F2F4F6]">
        <p className="text-[12px] text-[#8B95A1] font-medium mb-2">상세 내용</p>
        <p className="text-[13px] leading-relaxed text-[#191F28] whitespace-pre-wrap">
          {report.description || "—"}
        </p>
      </div>

      {(getReportPhotos(report).length > 0 || getReportVideos(report).length > 0) && (
        <div className="mt-3 overflow-hidden rounded-xl border border-[#F2F4F6]">
          <div className="bg-[#F8F9FA] px-3 py-2 flex items-center gap-2 border-b border-[#F2F4F6]">
            <ImageIcon className="h-3.5 w-3.5 text-[#8B95A1]" />
            <span className="text-[11px] text-[#8B95A1]">첨부 사진·동영상</span>
          </div>
          <div className="p-3 bg-white">
            <AttachmentGallery report={report} compact />
          </div>
        </div>
      )}

      {(report.qcStatus || report.qcCorrectiveResult || report.lostManHours != null || report.flawTypeCd) && (
        <div className="mt-4 rounded-xl border border-[#F2F4F6] overflow-hidden">
          <div className="bg-[#F8F9FA] px-3 py-2 flex items-center gap-2 border-b border-[#F2F4F6]">
            <ClipboardCheck className="h-3.5 w-3.5 text-[#8B95A1]" />
            <span className="text-[11px] font-semibold text-[#8B95A1]">QC 분석 결과</span>
            {report.qcStatus && (
              <span className={`ml-auto text-[10px] font-semibold rounded-full px-2 py-0.5 ${QC_STATUS_BADGE[report.qcStatus]?.cls ?? "bg-[#F2F4F6] text-[#8B95A1]"}`}>
                {QC_STATUS_BADGE[report.qcStatus]?.label ?? report.qcStatus}
              </span>
            )}
          </div>
          <div className="px-3">
            {report.flawTypeCd && <DetailRow label="불량유형" value={report.flawTypeCd} />}
            {report.lostManHours != null && <DetailRow label="손실공수" value={`${report.lostManHours}h`} />}
            {report.qcCorrectiveResult && (
              <div className="py-3 border-b border-[#F2F4F6]">
                <p className="text-[12px] text-[#8B95A1] font-medium mb-1.5">조치결과</p>
                <p className="text-[13px] leading-relaxed text-[#191F28] whitespace-pre-wrap">{report.qcCorrectiveResult}</p>
              </div>
            )}
            {report.qcSubmittedAt && (
              <DetailRow label="QC 제출일시" value={format(new Date(report.qcSubmittedAt), "yyyy.MM.dd HH:mm")} />
            )}
          </div>
        </div>
      )}

      {availableTransitions.length > 0 && (
        <div className="mt-4 rounded-xl border border-[#F2F4F6] overflow-hidden">
          <div className="bg-[#F8F9FA] px-3 py-2 border-b border-[#F2F4F6]">
            <span className="text-[11px] font-semibold text-[#8B95A1]">상태 전이</span>
          </div>
          <div className="px-3 py-3 flex flex-wrap gap-2">
            {availableTransitions.map((to) => (
              <button
                key={to}
                type="button"
                onClick={() => handleTransition(to)}
                disabled={updateStatus.isPending}
                className={`px-4 py-2 rounded-xl text-[13px] font-semibold border transition-all disabled:opacity-50 ${
                  to === "APPROVED" || to === "ERP_SYNCED"
                    ? "bg-[#1A1A1A] text-white border-[#1A1A1A]"
                    : to === "OPEN"
                    ? "bg-[#F2F4F6] text-[#4E5968] border-[#E5E8EB]"
                    : "bg-white text-[#191F28] border-[#E5E8EB] hover:border-[#1A1A1A]/30"
                }`}
              >
                {TRANSITION_LABELS[to] ?? to}
              </button>
            ))}
          </div>
        </div>
      )}

      {report.qcStatus === "APPROVED" && report.syncStatus === "PENDING" && (
        <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50 overflow-hidden">
          <div className="px-3 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Zap className="h-3.5 w-3.5 text-teal-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-[12px] font-semibold text-teal-800">ERP 자동 등록 준비 완료</p>
                <p className="text-[11px] text-teal-600">승인이 확정되었습니다. RPA를 통해 ERP에 등록하세요.</p>
              </div>
            </div>
            <button
              onClick={handleRpaTrigger}
              disabled={triggerRpa.isPending}
              className="shrink-0 h-8 px-3.5 rounded-xl bg-teal-700 text-white text-[12px] font-semibold disabled:opacity-50 flex items-center gap-1.5 transition-colors hover:bg-teal-800"
            >
              {triggerRpa.isPending ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Zap className="h-3 w-3" />}
              RPA 등록
            </button>
          </div>
        </div>
      )}

      {canAccessQc(user?.role) && (
        <div className="pt-4">
          <button
            onClick={() => { onClose(); navigate(`/qc/${report.id}`); }}
            className="w-full bg-[#1A1A1A] text-white font-semibold text-[14px] rounded-2xl py-3.5 flex items-center justify-center gap-2"
          >
            <ClipboardCheck className="h-4 w-4" />
            보고서 · QC 분석 수정
          </button>
        </div>
      )}

      <CommentThread reportId={report.id} />

      <div className="pt-3 md:hidden">
        <button
          onClick={onClose}
          className="w-full bg-[#F2F4F6] text-[#191F28] font-semibold text-[14px] rounded-2xl py-3.5"
        >
          닫기
        </button>
      </div>

      {collabModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F2F4F6] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-purple-600" />
                <h3 className="text-[16px] font-bold text-[#191F28]">협업 담당자 지정</h3>
              </div>
              <button
                onClick={() => setCollabModalOpen(false)}
                className="h-8 w-8 rounded-xl bg-[#F2F4F6] flex items-center justify-center text-[#4E5968] hover:bg-[#E5E8EB]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 py-4 max-h-[50vh] overflow-y-auto">
              <p className="text-[12px] text-[#8B95A1] mb-3">검토를 요청할 담당자를 선택하세요. 선택한 담당자에게 알림이 발송됩니다.</p>
              <div className="space-y-1.5">
                {collaborators.map((u) => {
                  const checked = selectedCollabIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() =>
                        setSelectedCollabIds((prev) =>
                          checked ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                        )
                      }
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-all ${
                        checked
                          ? "border-purple-300 bg-purple-50"
                          : "border-[#E5E8EB] bg-white hover:border-[#D0D5DD]"
                      }`}
                    >
                      <div className={`h-4 w-4 rounded border flex items-center justify-center shrink-0 ${checked ? "bg-purple-600 border-purple-600" : "border-[#D0D5DD]"}`}>
                        {checked && <svg className="h-2.5 w-2.5 text-white" viewBox="0 0 12 12" fill="none"><path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                      </div>
                      <div className="h-7 w-7 rounded-full bg-[#E5E8EB] flex items-center justify-center shrink-0">
                        <span className="text-[11px] font-bold text-[#4E5968]">{u.displayName.slice(0, 1)}</span>
                      </div>
                      <div className="text-left min-w-0">
                        <p className="text-[13px] font-semibold text-[#191F28] truncate">{u.displayName}</p>
                        <p className="text-[10px] text-[#8B95A1]">{u.role}</p>
                      </div>
                    </button>
                  );
                })}
                {collaborators.length === 0 && (
                  <p className="text-center text-[12px] text-[#BEC5CC] py-4">등록된 사용자가 없습니다.</p>
                )}
              </div>

              <div className="mt-4">
                <p className="text-[11px] font-semibold text-[#8B95A1] mb-1.5">협업 요청 메모 <span className="font-normal text-[#BEC5CC]">(선택)</span></p>
                <textarea
                  className="w-full rounded-xl bg-[#F8F9FA] px-3 py-2.5 text-[13px] text-[#191F28] outline-none focus:ring-2 focus:ring-[#1A1A1A]/10 resize-none"
                  rows={2}
                  placeholder="검토 요청 내용을 입력하세요"
                  value={collabNote}
                  onChange={(e) => setCollabNote(e.target.value)}
                />
              </div>
            </div>

            <div className="px-5 py-4 border-t border-[#F2F4F6] flex gap-2">
              <button
                onClick={() => setCollabModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-[#F2F4F6] text-[#191F28] font-semibold text-[13px]"
              >
                취소
              </button>
              <button
                onClick={handleCollabConfirm}
                disabled={updateStatus.isPending || createComment.isPending}
                className="flex-1 py-2.5 rounded-xl bg-purple-600 text-white font-semibold text-[13px] disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {(updateStatus.isPending || createComment.isPending) && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                협업 요청
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const QC_STATUS_OPTIONS = ["OPEN", "IN_REVIEW", "PENDING_COLLAB", "RESOLVED", "APPROVED", "ERP_SYNCED"] as const;

const WIP_STATUS_CARDS: { status: QcStatus; icon: React.ElementType; color: string; bg: string; border: string }[] = [
  { status: "OPEN",           icon: Activity,       color: "text-blue-700",   bg: "bg-blue-50",   border: "border-blue-200" },
  { status: "IN_REVIEW",      icon: RefreshCw,      color: "text-amber-700",  bg: "bg-amber-50",  border: "border-amber-200" },
  { status: "PENDING_COLLAB", icon: Users,           color: "text-purple-700", bg: "bg-purple-50", border: "border-purple-200" },
  { status: "RESOLVED",       icon: CheckCircle2,   color: "text-green-700",  bg: "bg-green-50",  border: "border-green-200" },
  { status: "APPROVED",       icon: CheckCircle2,   color: "text-teal-700",   bg: "bg-teal-50",   border: "border-teal-200" },
];

const CHART_COLORS = ["#3B82F6", "#F59E0B", "#10B981", "#8B5CF6", "#EF4444", "#06B6D4", "#F97316", "#84CC16"];

interface QueryParams {
  page: number;
  pageSize: number;
  syncStatus?: string;
  qcStatus?: string;
  dateFrom?: string;
  dateTo?: string;
}

export default function LedgerPage() {
  const isMobile = useIsMobile();
  const { token } = useAuth();

  const [activeTab, setActiveTab] = useState<"dashboard" | "wip" | "settled">("dashboard");

  const [syncStatus, setSyncStatus] = useState<string>("all");
  const [qcStatusFilter, setQcStatusFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [page, setPage] = useState(1);
  const [selectedReportId, setSelectedReportId] = useState<number | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const id = parseInt(params.get("reportId") ?? "", 10);
    return isNaN(id) ? null : id;
  });

  const [settledFrom, setSettledFrom] = useState<string>("");
  const [settledTo, setSettledTo] = useState<string>("");
  const [settledVendorCd, setSettledVendorCd] = useState<string>("");
  const [settledFlawTypeCd, setSettledFlawTypeCd] = useState<string>("");
  const [excludeErp, setExcludeErp] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  const queryParams = useMemo<QueryParams>(() => {
    const p: QueryParams = { page, pageSize: 20 };
    if (syncStatus !== "all") p.syncStatus = syncStatus;
    if (qcStatusFilter !== "all") p.qcStatus = qcStatusFilter;
    if (dateFrom) p.dateFrom = new Date(dateFrom).toISOString();
    if (dateTo) p.dateTo = new Date(dateTo + "T23:59:59").toISOString();
    if (excludeErp && qcStatusFilter === "all") (p as unknown as Record<string, string>).excludeErpSynced = "true";
    return p;
  }, [syncStatus, qcStatusFilter, dateFrom, dateTo, page, excludeErp]);

  const { data: reportsData, isLoading: isLoadingReports } = useListReports(
    queryParams as Parameters<typeof useListReports>[0],
    { query: { queryKey: getListReportsQueryKey(queryParams as Parameters<typeof useListReports>[0]), enabled: true } },
  );

  const wipSummaryParams = useMemo(() => ({}), []);
  const { data: wipSummary } = useGetReportSummary(wipSummaryParams, {
    query: { queryKey: getGetReportSummaryQueryKey(wipSummaryParams) },
  });

  const settledSummaryParams = useMemo(() => {
    const p: { qcStatus: string; from?: string; to?: string; vendorCd?: string; flawTypeCd?: string } = { qcStatus: "ERP_SYNCED" };
    if (settledFrom) p.from = new Date(settledFrom).toISOString();
    if (settledTo) p.to = new Date(settledTo + "T23:59:59").toISOString();
    if (settledVendorCd) p.vendorCd = settledVendorCd;
    if (settledFlawTypeCd) p.flawTypeCd = settledFlawTypeCd;
    return p;
  }, [settledFrom, settledTo, settledVendorCd, settledFlawTypeCd]);

  const { data: settledSummary, isLoading: isLoadingSettled } = useGetReportSummary(
    settledSummaryParams as Parameters<typeof useGetReportSummary>[0],
    { query: { queryKey: getGetReportSummaryQueryKey(settledSummaryParams as Parameters<typeof useGetReportSummary>[0]) } },
  );

  const reports = reportsData?.data ?? [];

  const handleReset = () => {
    setSyncStatus("all");
    setQcStatusFilter("all");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const hasFilters = syncStatus !== "all" || qcStatusFilter !== "all" || dateFrom || dateTo;

  const handleExportExcel = async (scope: "wip" | "settled") => {
    setIsExporting(true);
    try {
      const params = new URLSearchParams();
      if (scope === "wip") {
        if (dateFrom) params.set("from", new Date(dateFrom).toISOString());
        if (dateTo) params.set("to", new Date(dateTo + "T23:59:59").toISOString());
        if (syncStatus !== "all") params.set("syncStatus", syncStatus);
        if (qcStatusFilter !== "all") params.set("qcStatus", qcStatusFilter);
        if (excludeErp && qcStatusFilter === "all") params.set("excludeErpSynced", "true");
      } else {
        params.set("qcStatus", "ERP_SYNCED");
        if (settledFrom) params.set("from", new Date(settledFrom).toISOString());
        if (settledTo) params.set("to", new Date(settledTo + "T23:59:59").toISOString());
        if (settledVendorCd) params.set("vendorCd", settledVendorCd);
        if (settledFlawTypeCd) params.set("flawTypeCd", settledFlawTypeCd);
      }
      const base = import.meta.env.BASE_URL.replace(/\/$/, "");
      const res = await fetch(`${base}/api/reports/export.xlsx?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ncr-export-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      console.error("Excel export failed");
    } finally {
      setIsExporting(false);
    }
  };

  const getWipCount = (status: string) =>
    wipSummary?.byQcStatus.find((r) => r.status === status)?.count ?? 0;

  const flawChartData = (settledSummary?.byFlawType ?? [])
    .filter((r) => r.flawTypeCd)
    .slice(0, 10)
    .map((r) => ({ name: r.flawTypeCd ?? "기타", count: r.count, hours: Number(r.totalLostManHours.toFixed(1)) }));

  const vendorChartData = (settledSummary?.byVendor ?? [])
    .filter((r) => r.vendorNm)
    .slice(0, 10)
    .map((r) => ({ name: r.vendorNm ?? r.vendorCd ?? "기타", count: r.count, hours: Number(r.totalLostManHours.toFixed(1)) }));

  return (
    <Layout>
      <div className="max-w-[1400px] mx-auto px-5 py-5 pb-24">

        {/* 헤더 + 탭 */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1 mb-5">
          <div>
            <h1 className="text-[20px] font-bold text-[#191F28]">관리대장</h1>
            <p className="text-[12px] text-[#8B95A1] mt-0.5">{format(new Date(), "yyyy년 MM월 dd일 HH:mm")}</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 bg-[#F2F4F6] rounded-xl p-1">
              <button
                onClick={() => setActiveTab("dashboard")}
                className={`px-4 py-2 rounded-lg text-[13px] font-semibold transition-all ${
                  activeTab === "dashboard"
                    ? "bg-white text-[#191F28] shadow-sm"
                    : "text-[#8B95A1] hover:text-[#4E5968]"
                }`}
              >
                대시보드
              </button>
              <button
                onClick={() => setActiveTab("wip")}
                className={`px-4 py-2 rounded-lg text-[13px] font-semibold transition-all ${
                  activeTab === "wip"
                    ? "bg-white text-[#191F28] shadow-sm"
                    : "text-[#8B95A1] hover:text-[#4E5968]"
                }`}
              >
                진행 현황
              </button>
              <button
                onClick={() => setActiveTab("settled")}
                className={`px-4 py-2 rounded-lg text-[13px] font-semibold transition-all ${
                  activeTab === "settled"
                    ? "bg-white text-[#191F28] shadow-sm"
                    : "text-[#8B95A1] hover:text-[#4E5968]"
                }`}
              >
                확정 통계
              </button>
            </div>
            <button
              onClick={() => handleExportExcel(activeTab === "dashboard" ? "wip" : activeTab)}
              disabled={isExporting}
              className="h-9 px-4 rounded-xl text-[13px] font-semibold bg-[#1A1A1A] text-white flex items-center gap-1.5 hover:bg-[#333] transition-colors disabled:opacity-50"
            >
              {isExporting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              엑셀 내보내기
            </button>
          </div>
        </div>

        {/* ── 대시보드 탭 ── */}
        {activeTab === "dashboard" && (() => {
          const ds = wipSummary;
          const openCount = ds?.byQcStatus.find(r => r.status === "OPEN")?.count ?? 0;
          const inProgressCount = (ds?.byQcStatus ?? []).filter(r => ["IN_REVIEW","PENDING_COLLAB","RESOLVED"].includes(r.status ?? "")).reduce((s,r)=>s+r.count,0);
          const doneCount = (ds?.byQcStatus ?? []).filter(r => ["APPROVED","ERP_SYNCED"].includes(r.status ?? "")).reduce((s,r)=>s+r.count,0);
          const longPending = ds?.longPendingCount ?? 0;

          const processChartData = (ds?.byProcess ?? []).filter(r => r.processName).slice(0,15).map(r=>({ name: r.processName ?? "미분류", count: r.count }));
          const flawChartData2 = (ds?.byFlawType ?? []).filter(r => r.flawTypeCd).slice(0,10).map(r=>({ name: r.flawTypeCd ?? "미분류", count: r.count }));
          const deptChartData = (ds?.byDept ?? []).filter(r => r.deptName || r.deptCd).slice(0,15).map(r=>({ name: r.deptName ?? r.deptCd ?? "미분류", count: r.count }));
          const vendorWorst10 = (ds?.byVendor ?? []).filter(r => r.vendorNm).slice(0,10).map(r=>({ name: r.vendorNm ?? r.vendorCd ?? "미분류", count: r.count }));
          const monthlyData = (ds?.byMonth ?? []).map(r=>({ name: r.month, count: r.count }));
          const longPendingList = ds?.longPendingList ?? [];

          const EmptyState = ({ icon: Icon, label }: { icon: React.ElementType; label: string }) => (
            <div className="h-48 flex flex-col items-center justify-center text-[#BEC5CC] gap-2">
              <Icon className="h-8 w-8 opacity-40" />
              <p className="text-[12px]">{label}</p>
            </div>
          );

          const ChartCard = ({ title, children }: { title: string; children: React.ReactNode }) => (
            <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#F2F4F6]">
                <p className="text-[13px] font-semibold text-[#191F28]">{title}</p>
              </div>
              <div className="p-4">{children}</div>
            </div>
          );

          const baseUrl = (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");
          return (
            <>
              {/* 보고서 출력 버튼 */}
              <div className="flex items-center justify-between mb-4">
                <div>
                  <p className="text-[12px] text-[#8B95A1]">기준일: {format(new Date(), "yyyy년 MM월 dd일 HH:mm")} &nbsp;·&nbsp; 전체 기간 누계</p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={`${baseUrl}/report?type=management`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-4 rounded-xl text-[13px] font-semibold bg-[#1e3a5f] text-white flex items-center gap-1.5 hover:bg-[#2d5282] transition-colors"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    보고서 출력 (보고용)
                  </a>
                  <a
                    href={`${baseUrl}/report?type=analysis`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-4 rounded-xl text-[13px] font-semibold bg-white text-[#1e3a5f] border-2 border-[#1e3a5f] flex items-center gap-1.5 hover:bg-[#f0f4f8] transition-colors"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    보고서 출력 (분석용)
                  </a>
                </div>
              </div>

              {/* KPI 카드 */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
                {[
                  { label: "전체 건수", value: ds?.total ?? 0, icon: LayoutDashboard, bg: "bg-[#F8F9FA]", border: "border-[#E5E8EB]", color: "text-[#4E5968]" },
                  { label: "접수", value: openCount, icon: Activity, bg: "bg-blue-50", border: "border-blue-200", color: "text-blue-700" },
                  { label: "조치 중", value: inProgressCount, icon: RefreshCw, bg: "bg-amber-50", border: "border-amber-200", color: "text-amber-700" },
                  { label: "판정완료", value: doneCount, icon: CheckCircle2, bg: "bg-green-50", border: "border-green-200", color: "text-green-700" },
                  { label: "장기미결 (5일↑)", value: longPending, icon: Clock, bg: longPending > 0 ? "bg-red-50" : "bg-[#F8F9FA]", border: longPending > 0 ? "border-red-200" : "border-[#E5E8EB]", color: longPending > 0 ? "text-red-600" : "text-[#4E5968]" },
                ].map(({ label, value, icon: Icon, bg, border, color }) => (
                  <div key={label} className={`rounded-2xl border p-4 ${bg} ${border}`}>
                    <div className={`inline-flex items-center justify-center h-8 w-8 rounded-xl mb-2.5 bg-white border ${border}`}>
                      <Icon className={`h-4 w-4 ${color}`} />
                    </div>
                    <p className="text-[22px] font-bold text-[#191F28] leading-none mb-1">{value}</p>
                    <p className="text-[11px] text-[#8B95A1]">{label}</p>
                  </div>
                ))}
              </div>

              {/* 처리상태별 현황 + 라인별 불량 건수 */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
                <ChartCard title="처리상태별 현황">
                  <div className="flex flex-col gap-2">
                    {[
                      { label: "접수", count: openCount, total: ds?.total ?? 1, cls: "bg-blue-500" },
                      { label: "조치 중", count: inProgressCount, total: ds?.total ?? 1, cls: "bg-amber-500" },
                      { label: "판정완료", count: doneCount, total: ds?.total ?? 1, cls: "bg-green-500" },
                    ].map(({ label, count, total, cls }) => (
                      <div key={label}>
                        <div className="flex justify-between mb-1.5">
                          <span className="text-[12px] font-semibold text-[#4E5968]">{label}</span>
                          <span className="text-[12px] font-bold text-[#191F28]">{count}건</span>
                        </div>
                        <div className="h-2 bg-[#F2F4F6] rounded-full overflow-hidden">
                          <div className={`h-full ${cls} rounded-full transition-all`} style={{ width: `${total > 0 ? Math.round((count/total)*100) : 0}%` }} />
                        </div>
                        <p className="text-[11px] text-[#8B95A1] mt-0.5 text-right">{total > 0 ? ((count/total)*100).toFixed(1) : 0}%</p>
                      </div>
                    ))}
                  </div>
                </ChartCard>

                <ChartCard title="라인별 불량 건수">
                  {processChartData.length === 0
                    ? <EmptyState icon={BarChart3} label="데이터가 없습니다" />
                    : (
                      <ResponsiveContainer width="100%" height={220}>
                        <BarChart data={processChartData} layout="vertical" margin={{ top: 0, right: 20, bottom: 0, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" horizontal={false} />
                          <XAxis type="number" tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                          <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: "#8B95A1" }} axisLine={false} tickLine={false} width={80} />
                          <Tooltip contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }} cursor={{ fill: "#F8F9FA" }} />
                          <Bar dataKey="count" name="건수" radius={[0,6,6,0]} maxBarSize={20} fill="#3B82F6" />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                </ChartCard>
              </div>

              {/* 유형별 불량 현황 + 귀책부서별 현황 */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
                <ChartCard title="유형별 불량 현황">
                  {flawChartData2.length === 0
                    ? <EmptyState icon={BarChart3} label="데이터가 없습니다" />
                    : (
                      <ResponsiveContainer width="100%" height={220}>
                        <BarChart data={flawChartData2} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" vertical={false} />
                          <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                          <Tooltip contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }} cursor={{ fill: "#F8F9FA" }} />
                          <Bar dataKey="count" name="건수" radius={[6,6,0,0]} maxBarSize={40}>
                            {flawChartData2.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                </ChartCard>

                <ChartCard title="귀책부서별 현황">
                  {deptChartData.length === 0
                    ? <EmptyState icon={Users} label="데이터가 없습니다" />
                    : (
                      <ResponsiveContainer width="100%" height={220}>
                        <BarChart data={deptChartData} layout="vertical" margin={{ top: 0, right: 20, bottom: 0, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" horizontal={false} />
                          <XAxis type="number" tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                          <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: "#8B95A1" }} axisLine={false} tickLine={false} width={90} />
                          <Tooltip contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }} cursor={{ fill: "#F8F9FA" }} />
                          <Bar dataKey="count" name="건수" radius={[0,6,6,0]} maxBarSize={20} fill="#10B981" />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                </ChartCard>
              </div>

              {/* 업체 WORST 10 */}
              <div className="mb-5">
                <ChartCard title="업체 WORST 10 (불량 건수 기준)">
                  {vendorWorst10.length === 0
                    ? <EmptyState icon={Users} label="거래처 데이터가 없습니다" />
                    : (
                      <ResponsiveContainer width="100%" height={240}>
                        <BarChart data={vendorWorst10} layout="vertical" margin={{ top: 0, right: 30, bottom: 0, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" horizontal={false} />
                          <XAxis type="number" tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                          <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: "#8B95A1" }} axisLine={false} tickLine={false} width={100} />
                          <Tooltip contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }} cursor={{ fill: "#F8F9FA" }} />
                          <Bar dataKey="count" name="건수" radius={[0,6,6,0]} maxBarSize={22}>
                            {vendorWorst10.map((_, i) => <Cell key={i} fill={i < 3 ? "#EF4444" : i < 6 ? "#F59E0B" : "#3B82F6"} />)}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                </ChartCard>
              </div>

              {/* 월별 발생 추이 */}
              <div className="mb-5">
                <ChartCard title="월별 발생 추이 (최근 12개월)">
                  {monthlyData.length === 0
                    ? <EmptyState icon={TrendingDown} label="데이터가 없습니다" />
                    : (
                      <ResponsiveContainer width="100%" height={220}>
                        <LineChart data={monthlyData} margin={{ top: 4, right: 16, bottom: 4, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" vertical={false} />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                          <Tooltip contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }} cursor={{ stroke: "#E5E8EB" }} />
                          <Line type="monotone" dataKey="count" name="불량 건수" stroke="#3B82F6" strokeWidth={2.5} dot={{ fill: "#3B82F6", r: 4 }} activeDot={{ r: 6 }} />
                        </LineChart>
                      </ResponsiveContainer>
                    )}
                </ChartCard>
              </div>

              {/* 장기미결현황 (5일 이상) */}
              <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden mb-5">
                <div className="px-5 py-3.5 border-b border-[#F2F4F6] flex items-center gap-2">
                  <Clock className="h-4 w-4 text-red-500" />
                  <p className="text-[13px] font-semibold text-[#191F28]">장기미결현황 (5일 이상)</p>
                  {longPendingList.length > 0 && (
                    <span className="ml-auto bg-red-100 text-red-600 text-[11px] font-bold rounded-full px-2 py-0.5 border border-red-200">
                      {longPendingList.length}건
                    </span>
                  )}
                </div>
                {longPendingList.length === 0 ? (
                  <div className="h-32 flex flex-col items-center justify-center text-[#BEC5CC] gap-2">
                    <CheckCircle2 className="h-8 w-8 opacity-40" />
                    <p className="text-[12px]">장기미결 건이 없습니다 🎉</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-[#F8F9FA] hover:bg-[#F8F9FA]">
                          <TableHead className="h-10 text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">NCR번호</TableHead>
                          <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">품목코드</TableHead>
                          <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">공정명</TableHead>
                          <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide text-center">처리상태</TableHead>
                          <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide text-right">경과일</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {longPendingList.map((r) => (
                          <TableRow
                            key={r.id}
                            className="cursor-pointer hover:bg-[#F8F9FA] border-[#F2F4F6]"
                            onClick={() => { setSelectedReportId(r.id); setActiveTab("wip"); }}
                          >
                            <TableCell className="font-mono text-[12px] text-[#4E5968]">{r.ncrNumber ?? `#${r.id}`}</TableCell>
                            <TableCell className="font-semibold text-[13px] text-[#191F28]">{r.itemCode}</TableCell>
                            <TableCell className="text-[13px] text-[#8B95A1]">{r.processName}</TableCell>
                            <TableCell className="text-center">
                              {r.qcStatus && (
                                <span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 ${QC_STATUS_BADGE[r.qcStatus]?.cls ?? "bg-[#F2F4F6] text-[#8B95A1]"}`}>
                                  {QC_STATUS_BADGE[r.qcStatus]?.label ?? r.qcStatus}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <span className={`text-[12px] font-bold ${r.daysElapsed >= 7 ? "text-red-600" : "text-amber-600"}`}>
                                {r.daysElapsed}일
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </>
          );
        })()}

        {/* ── 진행 현황 탭 ── */}
        {activeTab === "wip" && (
          <>
            {/* 상태별 카드 */}
            <div data-tour="ledger-stats" className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
              {WIP_STATUS_CARDS.map(({ status, icon: Icon, color, bg, border }) => (
                <button
                  key={status}
                  onClick={() => { setQcStatusFilter(qcStatusFilter === status ? "all" : status); setPage(1); }}
                  className={`rounded-2xl border p-4 text-left transition-all hover:shadow-sm ${
                    qcStatusFilter === status ? `${bg} ${border}` : "bg-white border-[#F2F4F6] hover:border-[#E5E8EB]"
                  }`}
                >
                  <div className={`inline-flex items-center justify-center h-8 w-8 rounded-xl mb-2.5 ${bg} ${border} border`}>
                    <Icon className={`h-4 w-4 ${color}`} />
                  </div>
                  <p className="text-[22px] font-bold text-[#191F28] leading-none mb-1">{getWipCount(status)}</p>
                  <p className="text-[11px] text-[#8B95A1]">{QC_STATUS_BADGE[status]?.label}</p>
                </button>
              ))}
            </div>

            {/* SLA 경과 경고 */}
            {(() => {
              const overdue = reports.filter((r) => {
                if (!r.occurrenceDate) return false;
                if (r.qcStatus === "ERP_SYNCED" || r.qcStatus === "APPROVED") return false;
                return differenceInDays(new Date(), new Date(r.occurrenceDate)) >= 7;
              });
              if (overdue.length === 0) return null;
              return (
                <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3 mb-5 flex items-start gap-3">
                  <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-red-700 mb-1">SLA 7일 초과 미처리 {overdue.length}건</p>
                    <div className="flex flex-wrap gap-1.5">
                      {overdue.slice(0, 8).map((r) => (
                        <button
                          key={r.id}
                          onClick={() => setSelectedReportId(r.id)}
                          className="text-[11px] font-mono font-semibold bg-white text-red-700 border border-red-200 rounded-lg px-2 py-0.5 hover:bg-red-100 transition-colors"
                        >
                          {r.ncrNumber ?? `#${r.id}`}
                        </button>
                      ))}
                      {overdue.length > 8 && (
                        <span className="text-[11px] text-red-500 py-0.5">외 {overdue.length - 8}건</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* 필터 */}
            <div data-tour="ledger-filter" className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden mb-5">
              <div className="p-4 grid gap-3 grid-cols-1 md:grid-cols-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">동기화 상태</p>
                  <Select value={syncStatus} onValueChange={(val) => { setSyncStatus(val); setPage(1); }}>
                    <SelectTrigger className="h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 focus:ring-0">
                      <SelectValue placeholder="전체" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl">
                      <SelectItem value="all">전체</SelectItem>
                      {SYNC_STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>{SYNC_STATUS_LABELS[s] ?? s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">QC 처리 상태</p>
                  <Select value={qcStatusFilter} onValueChange={(val) => { setQcStatusFilter(val); setPage(1); }}>
                    <SelectTrigger className="h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 focus:ring-0">
                      <SelectValue placeholder="전체" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl">
                      <SelectItem value="all">전체</SelectItem>
                      {QC_STATUS_OPTIONS.map((s) => (
                        <SelectItem key={s} value={s}>{QC_STATUS_BADGE[s]?.label ?? s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">시작일</p>
                  <input
                    type="date"
                    className="w-full h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 px-3 outline-none text-[#191F28]"
                    value={dateFrom}
                    onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">종료일</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      className="flex-1 h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 px-3 outline-none text-[#191F28]"
                      value={dateTo}
                      onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
                    />
                    {hasFilters && (
                      <button
                        onClick={handleReset}
                        className="h-9 px-3 rounded-xl text-[12px] text-[#8B95A1] bg-[#F2F4F6] hover:text-[#191F28] hover:bg-[#E5E8EB] flex items-center gap-1 transition-colors shrink-0"
                      >
                        <X className="w-3 h-3" /> 초기화
                      </button>
                    )}
                  </div>
                </div>
                <div className="col-span-full flex items-center gap-2 pt-0.5">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={excludeErp}
                      onChange={(e) => { setExcludeErp(e.target.checked); setPage(1); }}
                      className="h-3.5 w-3.5 rounded accent-[#191F28]"
                    />
                    <span className="text-[12px] text-[#4E5968]">ERP 등록 건 제외 (진행 중만 표시)</span>
                  </label>
                </div>
              </div>
            </div>

            {/* 목록 + 상세 분할 레이아웃 */}
            <div className="md:flex md:gap-5 md:items-start">
              <div className="flex-1 min-w-0">
                <div data-tour="ledger-table" className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#F2F4F6] flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#191F28]">보고서 목록</span>
                    {reportsData?.total !== undefined && (
                      <span className="text-[12px] text-[#8B95A1]">총 {reportsData.total}건</span>
                    )}
                  </div>

                  {isLoadingReports ? (
                    <div className="h-56 flex flex-col items-center justify-center text-[#8B95A1] gap-3">
                      <RefreshCw className="h-5 w-5 animate-spin" />
                      <p className="text-[13px]">불러오는 중...</p>
                    </div>
                  ) : reports.length === 0 ? (
                    <div className="h-56 flex flex-col items-center justify-center text-[#BEC5CC] gap-3">
                      <Search className="h-8 w-8 opacity-40" />
                      <p className="text-[13px]">조건에 맞는 보고서가 없습니다.</p>
                    </div>
                  ) : isMobile ? (
                    <div className="divide-y divide-[#F2F4F6]">
                      {reports.map((report) => (
                        <div
                          key={report.id}
                          className="px-5 py-4 cursor-pointer active:bg-[#F8F9FA] transition-colors"
                          onClick={() => setSelectedReportId(report.id)}
                        >
                          <div className="flex justify-between items-start mb-1.5">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-[14px] text-[#191F28]">{report.itemCode}</span>
                                {report.ncrNumber && (
                                  <span className="text-[10px] font-bold text-[#4E5968] bg-[#F2F4F6] rounded px-1 py-0.5">{report.ncrNumber}</span>
                                )}
                              </div>
                              <span className="text-[12px] text-[#8B95A1]">{report.processName}</span>
                            </div>
                            <StatusBadge status={report.syncStatus} />
                          </div>
                          <div className="flex justify-between items-center">
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-medium text-[#191F28]">{report.defectType}</span>
                              <SlaBadge occurrenceDate={report.occurrenceDate} />
                            </div>
                            <span className="text-[11px] text-[#8B95A1]">{format(new Date(report.reportDate), "yyyy.MM.dd HH:mm")}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-[#F8F9FA] hover:bg-[#F8F9FA]">
                            <TableHead className="h-10 text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide w-[130px]">NCR 번호</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide w-[130px]">접수 일시</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide w-[110px]">품목코드</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">공정명</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide hidden lg:table-cell">SLA</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide text-center w-[110px]">상태</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {reports.map((report) => (
                            <TableRow
                              key={report.id}
                              className={`cursor-pointer transition-colors border-[#F2F4F6] ${
                                selectedReportId === report.id
                                  ? "bg-[#F2F4F6] hover:bg-[#F2F4F6]"
                                  : "hover:bg-[#F8F9FA]"
                              }`}
                              onClick={() => setSelectedReportId(report.id)}
                            >
                              <TableCell className="font-mono font-semibold text-[12px] text-[#4E5968]">
                                {report.ncrNumber ?? "—"}
                              </TableCell>
                              <TableCell className="text-[12px] text-[#8B95A1]">
                                {format(new Date(report.reportDate), "yyyy.MM.dd HH:mm")}
                              </TableCell>
                              <TableCell className="font-semibold text-[13px] text-[#191F28]">{report.itemCode}</TableCell>
                              <TableCell className="text-[13px] text-[#8B95A1]">{report.processName}</TableCell>
                              <TableCell className="hidden lg:table-cell">
                                <SlaBadge occurrenceDate={report.occurrenceDate} />
                              </TableCell>
                              <TableCell className="text-center">
                                <div className="flex flex-col items-center gap-1">
                                  <StatusBadge status={report.syncStatus} />
                                  {report.qcStatus && (
                                    <span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 ${QC_STATUS_BADGE[report.qcStatus]?.cls ?? "bg-[#F2F4F6] text-[#8B95A1]"}`}>
                                      {QC_STATUS_BADGE[report.qcStatus]?.label ?? report.qcStatus}
                                    </span>
                                  )}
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

              {selectedReportId && (
                <div className="hidden md:flex flex-col w-[400px] xl:w-[440px] shrink-0 sticky top-[78px] bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden max-h-[calc(100vh-100px)]">
                  <div className="px-5 py-3.5 border-b border-[#F2F4F6] flex items-center justify-between shrink-0">
                    <h2 className="font-bold text-[17px] text-[#191F28]">보고서 상세</h2>
                    <button
                      onClick={() => setSelectedReportId(null)}
                      className="h-8 w-8 rounded-xl bg-[#F2F4F6] flex items-center justify-center text-[#4E5968] hover:bg-[#E5E8EB] transition-colors"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto px-5 py-2">
                    <ReportDetail reportId={selectedReportId} onClose={() => setSelectedReportId(null)} />
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* ── 확정 통계 탭 ── */}
        {activeTab === "settled" && (
          <>
            {/* 필터 */}
            <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden mb-5">
              <div className="p-4 grid gap-3 grid-cols-1 md:grid-cols-3">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">시작일</p>
                  <input
                    type="date"
                    className="w-full h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 px-3 outline-none text-[#191F28]"
                    value={settledFrom}
                    onChange={(e) => setSettledFrom(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">종료일</p>
                  <input
                    type="date"
                    className="w-full h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 px-3 outline-none text-[#191F28]"
                    value={settledTo}
                    onChange={(e) => setSettledTo(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">거래처코드</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      className="flex-1 h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 px-3 outline-none text-[#191F28]"
                      placeholder="거래처코드 입력"
                      value={settledVendorCd}
                      onChange={(e) => setSettledVendorCd(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">불량유형코드</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      className="flex-1 h-9 rounded-xl text-[13px] bg-[#F8F9FA] border-0 px-3 outline-none text-[#191F28]"
                      placeholder="불량유형코드 입력"
                      value={settledFlawTypeCd}
                      onChange={(e) => setSettledFlawTypeCd(e.target.value)}
                    />
                    {(settledFrom || settledTo || settledVendorCd || settledFlawTypeCd) && (
                      <button
                        onClick={() => { setSettledFrom(""); setSettledTo(""); setSettledVendorCd(""); setSettledFlawTypeCd(""); }}
                        className="h-9 px-3 rounded-xl text-[12px] text-[#8B95A1] bg-[#F2F4F6] hover:text-[#191F28] hover:bg-[#E5E8EB] flex items-center gap-1 transition-colors shrink-0"
                      >
                        <X className="w-3 h-3" /> 초기화
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {isLoadingSettled ? (
              <div className="h-56 flex flex-col items-center justify-center text-[#8B95A1] gap-3">
                <RefreshCw className="h-5 w-5 animate-spin" />
                <p className="text-[13px]">통계 집계 중...</p>
              </div>
            ) : (
              <>
                {/* 요약 카드 */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] p-4">
                    <div className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-[#F8F9FA] border border-[#F2F4F6] mb-2.5">
                      <CheckCircle2 className="h-4 w-4 text-[#4E5968]" />
                    </div>
                    <p className="text-[22px] font-bold text-[#191F28] leading-none mb-1">{settledSummary?.total ?? 0}</p>
                    <p className="text-[11px] text-[#8B95A1]">ERP 등록 완료</p>
                  </div>
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] p-4">
                    <div className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-amber-50 border border-amber-200 mb-2.5">
                      <TrendingDown className="h-4 w-4 text-amber-700" />
                    </div>
                    <p className="text-[22px] font-bold text-[#191F28] leading-none mb-1">
                      {settledSummary?.totalLostManHours != null
                        ? Number(settledSummary.totalLostManHours).toFixed(1)
                        : "0"}
                    </p>
                    <p className="text-[11px] text-[#8B95A1]">누적 손실공수 (h)</p>
                  </div>
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] p-4">
                    <div className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-blue-50 border border-blue-200 mb-2.5">
                      <BarChart3 className="h-4 w-4 text-blue-700" />
                    </div>
                    <p className="text-[22px] font-bold text-[#191F28] leading-none mb-1">
                      {settledSummary?.byFlawType.filter((r) => r.flawTypeCd).length ?? 0}
                    </p>
                    <p className="text-[11px] text-[#8B95A1]">불량유형 종류</p>
                  </div>
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] p-4">
                    <div className="inline-flex items-center justify-center h-8 w-8 rounded-xl bg-purple-50 border border-purple-200 mb-2.5">
                      <Users className="h-4 w-4 text-purple-700" />
                    </div>
                    <p className="text-[22px] font-bold text-[#191F28] leading-none mb-1">
                      {settledSummary?.byVendor.filter((r) => r.vendorCd).length ?? 0}
                    </p>
                    <p className="text-[11px] text-[#8B95A1]">거래처 수</p>
                  </div>
                </div>

                {/* 차트 그리드 */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
                  {/* 불량유형별 건수 */}
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-[#F2F4F6]">
                      <p className="text-[13px] font-semibold text-[#191F28]">불량유형별 건수</p>
                    </div>
                    <div className="p-4">
                      {flawChartData.length === 0 ? (
                        <div className="h-48 flex flex-col items-center justify-center text-[#BEC5CC] gap-2">
                          <BarChart3 className="h-8 w-8 opacity-40" />
                          <p className="text-[12px]">데이터가 없습니다</p>
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height={220}>
                          <BarChart data={flawChartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" vertical={false} />
                            <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <Tooltip
                              contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }}
                              cursor={{ fill: "#F8F9FA" }}
                            />
                            <Bar dataKey="count" name="건수" radius={[6, 6, 0, 0]} maxBarSize={40}>
                              {flawChartData.map((_, i) => (
                                <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* 불량유형별 손실공수 */}
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-[#F2F4F6]">
                      <p className="text-[13px] font-semibold text-[#191F28]">불량유형별 손실공수 (h)</p>
                    </div>
                    <div className="p-4">
                      {flawChartData.length === 0 ? (
                        <div className="h-48 flex flex-col items-center justify-center text-[#BEC5CC] gap-2">
                          <TrendingDown className="h-8 w-8 opacity-40" />
                          <p className="text-[12px]">데이터가 없습니다</p>
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height={220}>
                          <BarChart data={flawChartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" vertical={false} />
                            <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <Tooltip
                              contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }}
                              cursor={{ fill: "#F8F9FA" }}
                            />
                            <Bar dataKey="hours" name="손실공수(h)" fill="#F59E0B" radius={[6, 6, 0, 0]} maxBarSize={40} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* 거래처별 건수 */}
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-[#F2F4F6]">
                      <p className="text-[13px] font-semibold text-[#191F28]">거래처별 건수 (Top 10)</p>
                    </div>
                    <div className="p-4">
                      {vendorChartData.length === 0 ? (
                        <div className="h-48 flex flex-col items-center justify-center text-[#BEC5CC] gap-2">
                          <Users className="h-8 w-8 opacity-40" />
                          <p className="text-[12px]">데이터가 없습니다</p>
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height={220}>
                          <BarChart data={vendorChartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" vertical={false} />
                            <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <Tooltip
                              contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }}
                              cursor={{ fill: "#F8F9FA" }}
                            />
                            <Bar dataKey="count" name="건수" fill="#3B82F6" radius={[6, 6, 0, 0]} maxBarSize={40} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* 거래처별 손실공수 */}
                  <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-[#F2F4F6]">
                      <p className="text-[13px] font-semibold text-[#191F28]">거래처별 손실공수 (h, Top 10)</p>
                    </div>
                    <div className="p-4">
                      {vendorChartData.length === 0 ? (
                        <div className="h-48 flex flex-col items-center justify-center text-[#BEC5CC] gap-2">
                          <TrendingDown className="h-8 w-8 opacity-40" />
                          <p className="text-[12px]">데이터가 없습니다</p>
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height={220}>
                          <BarChart data={vendorChartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F6" vertical={false} />
                            <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 11, fill: "#8B95A1" }} axisLine={false} tickLine={false} />
                            <Tooltip
                              contentStyle={{ borderRadius: "12px", border: "1px solid #F2F4F6", fontSize: "12px" }}
                              cursor={{ fill: "#F8F9FA" }}
                            />
                            <Bar dataKey="hours" name="손실공수(h)" fill="#8B5CF6" radius={[6, 6, 0, 0]} maxBarSize={40} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>
                </div>

                {/* 상세 집계표 */}
                <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#F2F4F6]">
                    <p className="text-[13px] font-semibold text-[#191F28]">불량유형 상세 집계</p>
                  </div>
                  {(settledSummary?.byFlawType ?? []).length === 0 ? (
                    <div className="h-32 flex flex-col items-center justify-center text-[#BEC5CC] gap-2">
                      <Search className="h-6 w-6 opacity-40" />
                      <p className="text-[12px]">데이터가 없습니다</p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-[#F8F9FA] hover:bg-[#F8F9FA]">
                            <TableHead className="h-10 text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide">불량유형</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide text-right">건수</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide text-right">손실공수 (h)</TableHead>
                            <TableHead className="text-[11px] font-semibold text-[#8B95A1] uppercase tracking-wide text-right">비율</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(settledSummary?.byFlawType ?? []).map((r, i) => (
                            <TableRow key={i} className="border-[#F2F4F6] hover:bg-[#F8F9FA]">
                              <TableCell className="text-[13px] font-medium text-[#191F28]">{r.flawTypeCd ?? "미분류"}</TableCell>
                              <TableCell className="text-[13px] text-[#4E5968] text-right font-semibold">{r.count}</TableCell>
                              <TableCell className="text-[13px] text-[#4E5968] text-right">{Number(r.totalLostManHours).toFixed(1)}</TableCell>
                              <TableCell className="text-[12px] text-[#8B95A1] text-right">
                                {settledSummary && settledSummary.total > 0
                                  ? `${((r.count / settledSummary.total) * 100).toFixed(1)}%`
                                  : "—"}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* 모바일 Drawer */}
      <Drawer open={selectedReportId !== null && isMobile} onOpenChange={(open) => !open && setSelectedReportId(null)}>
        <DrawerContent className="bg-white rounded-t-3xl">
          <div className="mx-auto w-full max-w-sm px-5 pt-3 pb-10 max-h-[85vh] overflow-y-auto">
            <div className="w-10 h-1 bg-[#E5E8EB] rounded-full mx-auto mb-4"></div>
            <DrawerHeader className="px-0 text-left pb-3 mb-1">
              <DrawerTitle className="font-bold text-[17px] text-[#191F28]">보고서 상세</DrawerTitle>
            </DrawerHeader>
            {selectedReportId && <ReportDetail reportId={selectedReportId} onClose={() => setSelectedReportId(null)} />}
          </div>
        </DrawerContent>
      </Drawer>
    </Layout>
  );
}
