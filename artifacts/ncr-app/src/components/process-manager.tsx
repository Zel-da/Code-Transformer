// 관리자 화면 "공정 관리" 탭.
// 2026-11-12 화성 미팅: 공정 추가를 개발자 없이 관리자가 직접 하도록.
// 사용 중지한 공정은 등록 드롭다운(웹·모바일)에서만 사라지고, 기존 보고서·이력에는 그대로 남는다.
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListPlants,
  useListProcesses,
  useCreateProcess,
  useUpdateProcess,
  useDeleteProcess,
  getListProcessesQueryKey,
} from "@workspace/api-client-react";
import type { ProcessItem } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { Factory, Pencil, Plus, Trash2 } from "lucide-react";

const BTN_BASE = "rounded-xl font-semibold text-[14px] px-4 py-2.5 transition-all disabled:opacity-50";
const BTN_DARK = `${BTN_BASE} bg-[#1A1A1A] text-white`;
const BTN_GHOST = `${BTN_BASE} bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]`;
const INP = "h-10 rounded-xl text-[14px] text-[#191F28] bg-[#F8F9FA] border border-[#E5E8EB] focus-visible:ring-0 focus-visible:outline-none placeholder:text-[#BEC5CC]";

// 공정 목록이 쓰이는 모든 화면(등록·QC·관리) 캐시를 한 번에 새로 고친다
const PROCESS_QUERY_PREFIX = [getListProcessesQueryKey()[0]];

/** 서버와 같은 규칙: 가장 많이 쓰인 접두어 + 가장 큰 번호 + 1 (자릿수 유지). */
function suggestNextCode(codes: string[], plantCd: string): string {
  const parsed = codes
    .map((c) => /^([A-Z_-]*)(\d+)$/.exec(c))
    .filter((m): m is RegExpExecArray => !!m);
  if (parsed.length === 0) {
    const letters = plantCd.match(/[A-Z]/g) ?? [];
    return `${letters[1] ?? letters[0] ?? "P"}01`;
  }
  const freq = new Map<string, number>();
  for (const m of parsed) freq.set(m[1]!, (freq.get(m[1]!) ?? 0) + 1);
  const prefix = [...freq.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const same = parsed.filter((m) => m[1] === prefix);
  const width = Math.max(...same.map((m) => m[2]!.length));
  const taken = new Set(codes);
  let n = Math.max(...same.map((m) => Number(m[2]))) + 1;
  while (taken.has(`${prefix}${String(n).padStart(width, "0")}`)) n += 1;
  return `${prefix}${String(n).padStart(width, "0")}`;
}

/** 공장에서 가장 많이 쓰는 임률 (새 공정 기본값). */
function commonLaborCost(list: ProcessItem[]): number {
  const freq = new Map<number, number>();
  for (const p of list) freq.set(p.laborCost, (freq.get(p.laborCost) ?? 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

function errorMessage(e: unknown, fallback: string): string {
  return (e as { data?: { error?: string } | null })?.data?.error ?? fallback;
}

type FormState = { processCd: string; processNm: string; laborCost: string };

/** onProcessRenamed: 이름 변경 시 서버가 사용자 기본 공정도 함께 바꾸므로, 사용자 목록을 다시 불러오게 알린다. */
export function ProcessManager({ onProcessRenamed }: { onProcessRenamed?: () => void } = {}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: plants = [] } = useListPlants();
  const [plantCd, setPlantCd] = useState("SH00");
  const listParams = { plantCd, includeInactive: "true" as const };
  const { data: processes = [], isLoading } = useListProcesses(listParams, {
    query: { enabled: !!plantCd, queryKey: getListProcessesQueryKey(listParams) },
  });

  const createProcess = useCreateProcess();
  const updateProcess = useUpdateProcess();
  const deleteProcess = useDeleteProcess();

  const [dialogMode, setDialogMode] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<ProcessItem | null>(null);
  const [form, setForm] = useState<FormState>({ processCd: "", processNm: "", laborCost: "" });
  const [deleting, setDeleting] = useState<ProcessItem | null>(null);
  const [togglingCd, setTogglingCd] = useState<string | null>(null);

  const plantName = plants.find((p) => p.plantCd === plantCd)?.plantNm ?? plantCd;
  const activeCount = processes.filter((p) => p.isActive).length;
  const suggestedCode = useMemo(
    () => suggestNextCode(processes.map((p) => p.processCd), plantCd),
    [processes, plantCd],
  );

  const refresh = () => queryClient.invalidateQueries({ queryKey: PROCESS_QUERY_PREFIX });

  const openCreate = () => {
    setEditing(null);
    setForm({ processCd: suggestedCode, processNm: "", laborCost: String(commonLaborCost(processes)) });
    setDialogMode("create");
  };

  const openEdit = (p: ProcessItem) => {
    setEditing(p);
    setForm({ processCd: p.processCd, processNm: p.processNm, laborCost: String(p.laborCost) });
    setDialogMode("edit");
  };

  const closeDialog = () => {
    setDialogMode(null);
    setEditing(null);
  };

  const laborCostNum = Number(form.laborCost);
  const formError =
    !form.processNm.trim()
      ? "공정명을 입력해주세요"
      : form.laborCost.trim() === "" || !Number.isFinite(laborCostNum) || laborCostNum < 0
        ? "시간당 임률을 0 이상 숫자로 입력해주세요"
        : dialogMode === "create" && !/^[A-Za-z0-9_-]{0,10}$/.test(form.processCd.trim())
          ? "공정 코드는 영문·숫자 10자 이내"
          : null;

  const saving = createProcess.isPending || updateProcess.isPending;

  const handleSave = async () => {
    if (formError) return;
    try {
      if (dialogMode === "create") {
        const created = await createProcess.mutateAsync({
          data: {
            plantCd,
            processCd: form.processCd.trim().toUpperCase() || undefined,
            processNm: form.processNm.trim(),
            laborCost: laborCostNum,
          },
        });
        toast({ title: `${created.processCd} ${created.processNm} 공정을 추가했습니다`, description: "등록 화면 공정 목록에 바로 표시됩니다." });
      } else if (editing) {
        await updateProcess.mutateAsync({
          plantCd: editing.plantCd,
          processCd: editing.processCd,
          data: { processNm: form.processNm.trim(), laborCost: laborCostNum },
        });
        const renamed = form.processNm.trim().replace(/\s+/g, " ") !== editing.processNm;
        toast({
          title: "공정 정보를 수정했습니다",
          description: renamed ? "이 공정을 기본 공정으로 쓰는 사용자도 새 이름으로 바뀌었습니다." : undefined,
        });
        if (renamed) onProcessRenamed?.();
      }
      closeDialog();
      refresh();
    } catch (e) {
      toast({ title: "저장 실패", description: errorMessage(e, "잠시 후 다시 시도해주세요"), variant: "destructive" });
    }
  };

  const handleToggle = async (p: ProcessItem) => {
    setTogglingCd(p.processCd);
    try {
      await updateProcess.mutateAsync({
        plantCd: p.plantCd,
        processCd: p.processCd,
        data: { isActive: !p.isActive },
      });
      toast({
        title: p.isActive ? `${p.processNm} 사용 중지` : `${p.processNm} 다시 사용`,
        description: p.isActive
          ? "등록 화면 목록에서 빠집니다. 기존 보고서에는 그대로 표시됩니다."
          : "등록 화면 목록에 다시 표시됩니다.",
      });
      refresh();
    } catch (e) {
      toast({ title: "상태 변경 실패", description: errorMessage(e, "잠시 후 다시 시도해주세요"), variant: "destructive" });
    } finally {
      setTogglingCd(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await deleteProcess.mutateAsync({ plantCd: deleting.plantCd, processCd: deleting.processCd });
      toast({ title: `${deleting.processNm} 공정을 삭제했습니다` });
      refresh();
    } catch (e) {
      toast({ title: "삭제 실패", description: errorMessage(e, "잠시 후 다시 시도해주세요"), variant: "destructive" });
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-[#F2F4F6] overflow-hidden">
        <div className="px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="p-1.5 bg-[#F2F4F6] rounded-lg">
              <Factory className="h-4 w-4 text-[#4E5968]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-semibold text-[14px] text-[#191F28]">공정 관리</h2>
              <p className="text-[12px] text-[#8B95A1]">
                등록 화면(웹·모바일) 공정 목록. 보고서에 쓰인 공정은 삭제 대신 사용 중지만 할 수 있습니다.
              </p>
            </div>
          </div>
          <button type="button" onClick={openCreate} disabled={!plantCd || isLoading} className={`${BTN_DARK} flex items-center gap-1.5 shrink-0`}>
            <Plus className="h-4 w-4" /> 공정 추가
          </button>
        </div>

        <div className="px-5 pb-4 flex flex-wrap items-center gap-2">
          {plants.map((p) => (
            <button
              key={p.plantCd}
              type="button"
              onClick={() => setPlantCd(p.plantCd)}
              className={`px-3.5 py-1.5 rounded-full text-[13px] font-semibold border transition-all ${
                plantCd === p.plantCd
                  ? "bg-[#1A1A1A] text-white border-[#1A1A1A]"
                  : "bg-white text-[#4E5968] border-[#E5E8EB] hover:border-[#BEC5CC]"
              }`}
            >
              {p.plantNm}
            </button>
          ))}
          <span className="ml-auto text-[12px] text-[#8B95A1]">
            사용 중 {activeCount}개 · 전체 {processes.length}개
          </span>
        </div>

        <div className="border-t border-[#F2F4F6] overflow-x-auto">
          {isLoading ? (
            <div className="px-5 py-8 text-center text-[13px] text-[#8B95A1]">불러오는 중...</div>
          ) : processes.length === 0 ? (
            <div className="px-5 py-8 text-center text-[13px] text-[#8B95A1]">
              {plantName}에 등록된 공정이 없습니다. "공정 추가"로 만들어 주세요.
            </div>
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold text-[#8B95A1] bg-[#F8F9FA]">
                  <th className="px-5 py-2.5 w-20">코드</th>
                  <th className="px-3 py-2.5">공정명</th>
                  <th className="px-3 py-2.5 text-right w-32">시간당 임률</th>
                  <th className="px-3 py-2.5 text-right w-24">사용 보고서</th>
                  <th className="px-3 py-2.5 w-36">등록 화면 표시</th>
                  <th className="px-5 py-2.5 text-right w-24">관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F4F6]">
                {processes.map((p) => {
                  const used = p.reportCount ?? 0;
                  return (
                    <tr key={p.processCd} className={p.isActive ? "" : "bg-[#FAFAFB]"}>
                      <td className="px-5 py-3 font-mono text-[12px] text-[#4E5968]">{p.processCd}</td>
                      <td className={`px-3 py-3 font-semibold ${p.isActive ? "text-[#191F28]" : "text-[#8B95A1]"}`}>
                        {p.processNm}
                        {!p.isActive && (
                          <span className="ml-2 text-[11px] font-bold rounded px-1.5 py-0.5 bg-[#F2F4F6] text-[#8B95A1]">사용 중지</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-[#4E5968]">{p.laborCost.toLocaleString()}원</td>
                      <td className="px-3 py-3 text-right tabular-nums text-[#8B95A1]">{used.toLocaleString()}건</td>
                      <td className="px-3 py-3">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <Switch
                            checked={p.isActive}
                            disabled={togglingCd === p.processCd}
                            onCheckedChange={() => handleToggle(p)}
                            aria-label={`${p.processNm} 등록 화면 표시`}
                          />
                          <span className="text-[12px] text-[#8B95A1]">{p.isActive ? "표시" : "숨김"}</span>
                        </label>
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="p-2 rounded-lg text-[#4E5968] hover:bg-[#F2F4F6]"
                            aria-label={`${p.processNm} 수정`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleting(p)}
                            disabled={used > 0}
                            title={used > 0 ? "보고서에 쓰인 공정은 삭제할 수 없습니다. 사용 중지를 이용하세요." : "삭제"}
                            className="p-2 rounded-lg text-red-500 hover:bg-red-50 disabled:text-[#D1D6DB] disabled:hover:bg-transparent disabled:cursor-not-allowed"
                            aria-label={`${p.processNm} 삭제`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Dialog open={dialogMode !== null} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent className="rounded-2xl max-w-md">
          <DialogHeader>
            <DialogTitle>{dialogMode === "create" ? `${plantName} 공정 추가` : "공정 수정"}</DialogTitle>
            <DialogDescription>
              {dialogMode === "create"
                ? "추가하면 등록 화면 공정 목록에 바로 표시됩니다."
                : "이름을 바꿔도 이미 등록된 보고서에는 등록 당시 공정명이 그대로 남습니다."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label className="text-[12px] text-[#4E5968]">공정 코드</Label>
              <Input
                value={form.processCd}
                onChange={(e) => setForm((f) => ({ ...f, processCd: e.target.value.toUpperCase() }))}
                disabled={dialogMode === "edit"}
                maxLength={10}
                className={`${INP} font-mono`}
                placeholder={suggestedCode}
              />
              <p className="text-[11px] text-[#8B95A1]">
                {dialogMode === "create"
                  ? `다음 코드 ${suggestedCode} 를 제안했습니다. 공장 안에서 중복될 수 없습니다.`
                  : "코드는 ERP·기존 보고서와 연결되어 바꿀 수 없습니다."}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12px] text-[#4E5968]">공정명</Label>
              <Input
                value={form.processNm}
                onChange={(e) => setForm((f) => ({ ...f, processNm: e.target.value }))}
                maxLength={50}
                className={INP}
                placeholder="예: 추가팀"
                autoFocus
              />
              {dialogMode === "edit" && editing?.formerNames && editing.formerNames.length > 0 && (
                <p className="text-[11px] text-[#8B95A1]">이전 이름: {editing.formerNames.join(", ")}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12px] text-[#4E5968]">시간당 임률 (원)</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                value={form.laborCost}
                onChange={(e) => setForm((f) => ({ ...f, laborCost: e.target.value }))}
                className={INP}
              />
              <p className="text-[11px] text-[#8B95A1]">손실공수 금액 계산에 쓰입니다.</p>
            </div>
            {formError && (form.processNm || form.laborCost) && (
              <p className="text-[12px] text-red-500">{formError}</p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <button type="button" onClick={closeDialog} className={BTN_GHOST}>취소</button>
            <button type="button" onClick={handleSave} disabled={!!formError || saving} className={BTN_DARK}>
              {saving ? "저장 중..." : dialogMode === "create" ? "추가" : "저장"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>공정을 삭제할까요?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && `${deleting.processCd} ${deleting.processNm} — 아직 어떤 보고서에도 쓰이지 않은 공정입니다. 삭제 기록은 활동 로그에 남습니다.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">취소</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="rounded-xl bg-red-500 hover:bg-red-600">삭제</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
