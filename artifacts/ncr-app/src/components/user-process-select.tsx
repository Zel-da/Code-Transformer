// 사용자 기본 공정 선택 (관리자 화면 사용자 추가·수정·빠른 수정).
// 기본 공정은 소속 공장의 "사용 중" 공정 목록에서만 고른다. 예전에 자유 입력으로 들어간 값이나
// 이후 사용 중지·삭제된 공정은 그대로 보존하되 경고로 보여 관리자가 고칠 수 있게 한다.
// 이름 변경은 서버가 사용자 기본 공정도 함께 바꾸므로, "renamed" 경고는 그 이전에 남은 값에만 뜬다.
import { useMemo } from "react";
import { useListProcesses, getListProcessesQueryKey } from "@workspace/api-client-react";
import type { ProcessItem } from "@workspace/api-client-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle } from "lucide-react";

export type UserProcessStatus =
  | { kind: "none" }
  | { kind: "ok" }
  | { kind: "noPlant" }
  | { kind: "inactive" }
  | { kind: "renamed"; currentName: string }
  | { kind: "missing" }
  | { kind: "codeMismatch" };

const ALL_PROCESSES_PARAMS = { includeInactive: "true" as const };

/** 전체 공장의 공정 목록(사용 중지 포함). 공정 관리 탭과 같은 캐시 접두어를 써서 수정 시 함께 갱신된다. */
export function useProcessCatalog(): ProcessItem[] | undefined {
  const { data } = useListProcesses(ALL_PROCESSES_PARAMS, {
    query: { queryKey: getListProcessesQueryKey(ALL_PROCESSES_PARAMS) },
  });
  return data;
}

export function getUserProcessStatus(
  catalog: ProcessItem[] | undefined,
  plantCd: string | null | undefined,
  processName: string | null | undefined,
  processCd?: string | null,
): UserProcessStatus | null {
  const name = processName?.trim();
  if (!name) return { kind: "none" };
  if (!plantCd) return { kind: "noPlant" };
  if (!catalog) return null; // 불러오는 중 — 경고를 깜빡이지 않도록 판단 보류
  const list = catalog.filter((p) => p.plantCd === plantCd);

  if (processCd) {
    const byCode = list.find((p) => p.processCd === processCd);
    if (byCode) {
      if (!byCode.isActive) return { kind: "inactive" };
      if (byCode.processNm !== name) return { kind: "renamed", currentName: byCode.processNm };
      return { kind: "ok" };
    }
    // 저장된 공정 코드가 이 공장에 없다 — 다른 공장 코드가 남았거나 삭제된 공정.
    const sameName = list.find((p) => p.processNm === name);
    if (sameName) return sameName.isActive ? { kind: "codeMismatch" } : { kind: "inactive" };
    return { kind: "missing" };
  }
  const byName = list.filter((p) => p.processNm === name);
  if (byName.some((p) => p.isActive)) return { kind: "ok" };
  if (byName.length > 0) return { kind: "inactive" };
  const former = list.find((p) => p.formerNames?.includes(name));
  if (former) return former.isActive ? { kind: "renamed", currentName: former.processNm } : { kind: "inactive" };
  return { kind: "missing" };
}

export function userProcessWarning(status: UserProcessStatus | null): string | null {
  if (!status) return null;
  switch (status.kind) {
    case "inactive": return "사용 중지된 공정";
    case "renamed": return `이름 변경됨 → ${status.currentName}`;
    case "missing": return "공정 목록에 없음 (삭제·오타)";
    case "noPlant": return "공장 미지정";
    case "codeMismatch": return "공정 코드가 공장과 맞지 않음";
    default: return null;
  }
}

/** 공장이 바뀌었을 때 기존 기본 공정을 유지할지: 새 공장의 사용 중 공정이면 유지, 아니면 비운다. */
export function keepProcessForPlant(catalog: ProcessItem[] | undefined, plantCd: string | null | undefined, processName: string): string {
  if (!processName || !plantCd || !catalog) return "";
  return catalog.some((p) => p.plantCd === plantCd && p.isActive && p.processNm === processName) ? processName : "";
}

const NONE = "__none__";

interface Props {
  catalog: ProcessItem[] | undefined;
  plantCd: string | null | undefined;
  value: string;
  /** 처음 열었을 때 저장돼 있던 값 — 목록에 없어도 선택지로 남겨 보존한다. */
  originalValue?: string;
  originalProcessCd?: string | null;
  onChange: (value: string) => void;
  variant: "dialog" | "inline";
}

export function UserProcessSelect({ catalog, plantCd, value, originalValue, originalProcessCd, onChange, variant }: Props) {
  const active = useMemo(
    () => (catalog ?? []).filter((p) => p.plantCd === plantCd && p.isActive),
    [catalog, plantCd],
  );
  const preserved = originalValue?.trim() && !active.some((p) => p.processNm === originalValue) ? originalValue : null;
  const status = value === originalValue
    ? getUserProcessStatus(catalog, plantCd, value, originalProcessCd)
    : getUserProcessStatus(catalog, plantCd, value);
  const warning = userProcessWarning(status);
  const disabled = !plantCd && !value;
  const placeholder = !plantCd ? "공장을 먼저 선택" : !catalog ? "불러오는 중..." : "선택 안 함";

  const warningLine = warning && (
    <p className="flex items-center gap-1 text-[11px] text-amber-600">
      <AlertTriangle className="h-3 w-3 shrink-0" />
      {warning} — 목록에서 다시 선택하세요
    </p>
  );

  if (variant === "inline") {
    return (
      <>
        <select
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full h-8 rounded-lg text-[12px] text-[#191F28] bg-[#F8F9FA] border px-2 outline-none focus:border-[#1A1A1A] transition-colors disabled:opacity-60 ${warning ? "border-amber-400" : "border-[#E5E8EB]"}`}
        >
          <option value="">{placeholder}</option>
          {preserved && <option value={preserved}>{preserved} (확인 필요)</option>}
          {active.map((p) => (
            <option key={p.processCd} value={p.processNm}>{p.processNm}</option>
          ))}
        </select>
        {warningLine}
      </>
    );
  }

  return (
    <>
      <Select value={value || NONE} disabled={disabled} onValueChange={(v) => onChange(v === NONE ? "" : v)}>
        <SelectTrigger className={`h-9 rounded-xl text-[13px] text-[#191F28] bg-[#F8F9FA] border focus:ring-0 ${warning ? "border-amber-400" : "border-[#E5E8EB]"}`}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className="rounded-xl">
          <SelectItem value={NONE}>{placeholder}</SelectItem>
          {preserved && <SelectItem value={preserved}>{preserved} (확인 필요)</SelectItem>}
          {active.map((p) => (
            <SelectItem key={p.processCd} value={p.processNm}>{p.processNm}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {warningLine}
    </>
  );
}
