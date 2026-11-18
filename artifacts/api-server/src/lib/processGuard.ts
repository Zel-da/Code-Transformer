// 공정 마스터 관련 공용 로직: 사용 중지 공정 등록 차단, 공정별 사용 보고서 수.
import { db, plantsTable, processesTable, nonConformityReportsTable, type Process } from "@workspace/db";
import { and, eq, count } from "drizzle-orm";

/** 보고서 factory 컬럼("아산"/"화성")과 공장 코드를 잇는 약칭. */
export async function plantShortNames(): Promise<Map<string, string>> {
  const plants = await db.select().from(plantsTable);
  return new Map(plants.map((p) => [p.plantCd, p.plantNm.replace(/공장$/, "").trim()]));
}

export async function resolvePlantCd(plantCd?: string | null, factory?: string | null): Promise<string | null> {
  if (plantCd) return plantCd;
  if (!factory) return null;
  const names = await plantShortNames();
  for (const [cd, short] of names) if (short === factory.trim()) return cd;
  return null;
}

/**
 * 사용 중지된 공정으로 새 보고서를 등록하거나 공정을 바꾸려 하면 사용자에게 보여줄 메시지를 돌려준다.
 * 공정 코드가 있으면 코드로, 없으면 이름으로 찾는다. 마스터에 없는 공정명은 막지 않는다
 * (예전 앱·직접 입력 호환).
 */
export async function findInactiveProcessProblem(input: {
  plantCd?: string | null;
  factory?: string | null;
  processCd?: string | null;
  processName?: string | null;
}): Promise<string | null> {
  const plantCd = await resolvePlantCd(input.plantCd, input.factory);
  if (!plantCd) return null;
  const message = (nm: string) => `"${nm}" 공정은 사용 중지되었습니다. 공정을 다시 선택해주세요.`;

  if (input.processCd) {
    const [row] = await db
      .select()
      .from(processesTable)
      .where(and(eq(processesTable.plantCd, plantCd), eq(processesTable.processCd, input.processCd)));
    if (row) return row.isActive ? null : message(row.processNm);
  }
  const name = input.processName?.trim();
  if (!name) return null;
  const rows = await db
    .select()
    .from(processesTable)
    .where(and(eq(processesTable.plantCd, plantCd), eq(processesTable.processNm, name)));
  if (rows.length > 0 && !rows.some((r) => r.isActive)) return message(name);
  return null;
}

/**
 * 사용자 기본 공정 검증. 새로 지정하는 기본 공정은 소속 공장의 "사용 중" 공정 목록에 있어야 한다.
 * 맞으면 공정 코드를 함께 돌려주고, 아니면 관리자에게 보여줄 메시지를 돌려준다.
 */
export async function resolveUserDefaultProcess(input: {
  plantCd?: string | null;
  factory?: string | null;
  processName: string;
}): Promise<{ ok: true; processCd: string; processName: string } | { ok: false; error: string }> {
  const name = input.processName.trim();
  const plantCd = await resolvePlantCd(input.plantCd, input.factory);
  if (!plantCd) return { ok: false, error: "기본 공정을 지정하려면 공장을 먼저 선택해주세요" };
  const rows = await db
    .select()
    .from(processesTable)
    .where(and(eq(processesTable.plantCd, plantCd), eq(processesTable.processNm, name)));
  const active = rows.find((r) => r.isActive);
  if (active) return { ok: true, processCd: active.processCd, processName: active.processNm };
  if (rows.length > 0) return { ok: false, error: `"${name}" 공정은 사용 중지되었습니다. 사용 중인 공정을 선택해주세요.` };
  return { ok: false, error: `"${name}" 공정은 해당 공장의 공정 목록에 없습니다. 목록에서 선택해주세요.` };
}

/**
 * 공정별 사용 보고서 수. 예전 보고서는 공정 코드·공장 코드 없이 이름만 있을 수 있어
 * 코드가 같거나, 현재 이름 또는 바꾸기 전 이름(formerNames)이 같으면 사용 중으로 본다.
 * 공장 정보가 없는 보고서도 포함 — 삭제를 막는 쪽으로 보수적으로 센다.
 */
export async function countProcessUsage(processes: Process[]): Promise<Map<string, number>> {
  const rows = await db
    .select({
      plantCd: nonConformityReportsTable.plantCd,
      factory: nonConformityReportsTable.factory,
      processCd: nonConformityReportsTable.processCd,
      processName: nonConformityReportsTable.processName,
      n: count(),
    })
    .from(nonConformityReportsTable)
    .groupBy(
      nonConformityReportsTable.plantCd,
      nonConformityReportsTable.factory,
      nonConformityReportsTable.processCd,
      nonConformityReportsTable.processName,
    );
  const shortNames = await plantShortNames();
  const result = new Map<string, number>();
  for (const p of processes) {
    const short = shortNames.get(p.plantCd);
    const names = new Set([p.processNm, ...(p.formerNames ?? [])]);
    let total = 0;
    for (const r of rows) {
      const samePlant = r.plantCd ? r.plantCd === p.plantCd : !r.factory || r.factory === short;
      if (!samePlant) continue;
      if (r.processCd === p.processCd || (r.processName != null && names.has(r.processName))) {
        total += Number(r.n);
      }
    }
    result.set(`${p.plantCd}/${p.processCd}`, total);
  }
  return result;
}
