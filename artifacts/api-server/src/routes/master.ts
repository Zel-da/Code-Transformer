import { Router, type IRouter } from "express";
import {
  db,
  plantsTable,
  flawTypesTable,
  processesTable,
  dispositionsTable,
  departmentsTable,
  usersTable,
  type Process,
} from "@workspace/db";
import { eq, asc, ilike, desc, and, inArray, sql, type SQL } from "drizzle-orm";
import {
  CreateProcessBody,
  UpdateProcessBody,
  UpdateProcessParams,
  DeleteProcessParams,
  UpdateDepartmentBody,
} from "@workspace/api-zod";
import { requireAdmin } from "../middleware/requireAuth.js";
import { isPatConfigured, sendChannelNotice } from "../lib/sushantalk.js";
import { diffObjects, writeAuditLog } from "../lib/audit.js";
import { departmentSubtree } from "../lib/departmentNotification.js";
import { PROCESS_CD_RE, suggestNextProcessCode } from "../lib/processCodes.js";
import { countProcessUsage, renameUserDefaultProcess } from "../lib/processGuard.js";

const router: IRouter = Router();

router.get("/master/plants", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(plantsTable)
    .orderBy(asc(plantsTable.plantCd));
  res.json(rows);
});

router.get("/master/flaw-types", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(flawTypesTable)
    .orderBy(asc(flawTypesTable.sortIndex), asc(flawTypesTable.typeCd));
  res.json(rows);
});

// ── 공정 마스터 ──────────────────────────────────────────────
// 등록 드롭다운은 사용 중인 공정만, 관리자 화면은 includeInactive=true 로 전체 + 사용 보고서 수.

const MAX_PROCESS_NM = 50;
const MAX_LABOR_COST = 1_000_000;

function normalizeName(nm: string): string {
  return nm.trim().replace(/\s+/g, " ");
}

function validateLaborCost(v: number): string | null {
  if (!Number.isFinite(v) || v < 0 || v > MAX_LABOR_COST) {
    return `시간당 임률은 0 ~ ${MAX_LABOR_COST.toLocaleString()} 사이 숫자로 입력해주세요.`;
  }
  return null;
}

function processLabel(p: Pick<Process, "plantCd" | "processCd" | "processNm">): string {
  return `${p.plantCd} ${p.processCd} ${p.processNm}`;
}

router.get("/master/processes", async (req, res): Promise<void> => {
  const { plantCd, includeInactive } = req.query as { plantCd?: string; includeInactive?: string };
  const withInactive = includeInactive === "true";
  const conds: SQL[] = [];
  if (plantCd) conds.push(eq(processesTable.plantCd, plantCd));
  if (!withInactive) conds.push(eq(processesTable.isActive, true));
  const rows = await db
    .select()
    .from(processesTable)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(processesTable.plantCd), asc(processesTable.processCd));
  if (!withInactive) {
    res.json(rows);
    return;
  }
  const usage = await countProcessUsage(rows);
  res.json(rows.map((p) => ({ ...p, reportCount: usage.get(`${p.plantCd}/${p.processCd}`) ?? 0 })));
});

router.post("/master/processes", requireAdmin, async (req, res): Promise<void> => {
  const body = CreateProcessBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "입력값이 올바르지 않습니다." });
    return;
  }
  const plantCd = body.data.plantCd.trim();
  const processNm = normalizeName(body.data.processNm);
  const laborCost = body.data.laborCost;

  const [plant] = await db.select().from(plantsTable).where(eq(plantsTable.plantCd, plantCd));
  if (!plant) {
    res.status(400).json({ error: "존재하지 않는 공장입니다." });
    return;
  }
  if (!processNm || processNm.length > MAX_PROCESS_NM) {
    res.status(400).json({ error: `공정명을 1~${MAX_PROCESS_NM}자로 입력해주세요.` });
    return;
  }
  const costErr = validateLaborCost(laborCost);
  if (costErr) {
    res.status(400).json({ error: costErr });
    return;
  }

  const existing = await db.select().from(processesTable).where(eq(processesTable.plantCd, plantCd));
  const processCd = (body.data.processCd ?? "").trim().toUpperCase()
    || suggestNextProcessCode(existing.map((p) => p.processCd), plantCd);
  if (!PROCESS_CD_RE.test(processCd)) {
    res.status(400).json({ error: "공정 코드는 영문 대문자·숫자 10자 이내로 입력해주세요." });
    return;
  }
  if (existing.some((p) => p.processCd === processCd)) {
    res.status(409).json({ error: `${plant.plantNm}에 이미 ${processCd} 코드가 있습니다.` });
    return;
  }
  const dupName = existing.find((p) => normalizeName(p.processNm) === processNm);
  if (dupName) {
    res.status(409).json({
      error: `${plant.plantNm}에 같은 이름의 공정(${dupName.processCd}${dupName.isActive ? "" : ", 사용 중지"})이 있습니다.`,
    });
    return;
  }

  const [created] = await db
    .insert(processesTable)
    .values({ plantCd, processCd, processNm, laborCost, isActive: true })
    .onConflictDoNothing()
    .returning();
  if (!created) {
    res.status(409).json({ error: `${plant.plantNm}에 이미 ${processCd} 코드가 있습니다.` });
    return;
  }

  await writeAuditLog({
    actorId: req.auth!.userId,
    actorName: req.auth!.username,
    action: "create_process",
    targetType: "process",
    detail: `공정 추가: ${processLabel(created)} (임률 ${created.laborCost})`,
    after: created as unknown as Record<string, unknown>,
  });
  res.status(201).json(created);
});

router.patch("/master/processes/:plantCd/:processCd", requireAdmin, async (req, res): Promise<void> => {
  const params = UpdateProcessParams.safeParse(req.params);
  const body = UpdateProcessBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "입력값이 올바르지 않습니다." });
    return;
  }
  const { plantCd, processCd } = params.data;
  const where = and(eq(processesTable.plantCd, plantCd), eq(processesTable.processCd, processCd));
  const [current] = await db.select().from(processesTable).where(where);
  if (!current) {
    res.status(404).json({ error: "공정을 찾을 수 없습니다." });
    return;
  }

  const updates: Partial<Pick<Process, "processNm" | "laborCost" | "isActive" | "formerNames">> = {};
  if (body.data.processNm !== undefined) {
    const nm = normalizeName(body.data.processNm);
    if (!nm || nm.length > MAX_PROCESS_NM) {
      res.status(400).json({ error: `공정명을 1~${MAX_PROCESS_NM}자로 입력해주세요.` });
      return;
    }
    if (nm !== current.processNm) {
      const siblings = await db.select().from(processesTable).where(eq(processesTable.plantCd, plantCd));
      const dup = siblings.find((p) => p.processCd !== processCd && normalizeName(p.processNm) === nm);
      if (dup) {
        res.status(409).json({ error: `같은 공장에 같은 이름의 공정(${dup.processCd})이 있습니다.` });
        return;
      }
      updates.processNm = nm;
      // 이전 이름을 남겨 두어, 이름만 저장된 예전 보고서도 계속 이 공정 사용으로 센다
      updates.formerNames = [...new Set([...(current.formerNames ?? []), current.processNm])].filter((n) => n !== nm);
    }
  }
  if (body.data.laborCost !== undefined) {
    const costErr = validateLaborCost(body.data.laborCost);
    if (costErr) {
      res.status(400).json({ error: costErr });
      return;
    }
    if (body.data.laborCost !== current.laborCost) updates.laborCost = body.data.laborCost;
  }
  if (body.data.isActive !== undefined && body.data.isActive !== current.isActive) {
    updates.isActive = body.data.isActive;
  }

  if (Object.keys(updates).length === 0) {
    res.json(current);
    return;
  }

  // 이름 변경은 같은 공정이므로 그 공정을 기본 공정으로 가진 사용자도 함께 새 이름으로 맞춘다.
  // (사용 중지·삭제는 자동 변경하지 않고 관리자 화면 경고로 둔다)
  const { updated, usersRenamed } = await db.transaction(async (tx) => {
    const [row] = await tx.update(processesTable).set(updates).where(where).returning();
    const n =
      updates.processNm !== undefined
        ? await renameUserDefaultProcess(tx, {
            plantCd,
            processCd,
            oldNames: [current.processNm, ...(current.formerNames ?? [])],
            newName: updates.processNm,
          })
        : 0;
    return { updated: row, usersRenamed: n };
  });

  const changes: string[] = [];
  if (updates.processNm !== undefined) {
    changes.push(`이름 ${current.processNm} → ${updates.processNm}`);
    changes.push(`사용자 기본 공정 ${usersRenamed}명 갱신`);
  }
  if (updates.laborCost !== undefined) changes.push(`임률 ${current.laborCost} → ${updates.laborCost}`);
  if (updates.isActive !== undefined) changes.push(updates.isActive ? "다시 사용" : "사용 중지");
  const onlyToggle = Object.keys(updates).length === 1 && updates.isActive !== undefined;
  await writeAuditLog({
    actorId: req.auth!.userId,
    actorName: req.auth!.username,
    action: onlyToggle ? (updates.isActive ? "activate_process" : "deactivate_process") : "update_process",
    targetType: "process",
    detail: onlyToggle
      ? `공정 ${changes[0]}: ${processLabel(current)}`
      : `공정 수정: ${processLabel(current)} — ${changes.join(", ")}`,
    before: Object.fromEntries(Object.keys(updates).map((k) => [k, current[k as keyof Process]])),
    after: (updates.processNm !== undefined ? { ...updates, usersRenamed } : updates) as Record<string, unknown>,
  });
  res.json(updated);
});

router.delete("/master/processes/:plantCd/:processCd", requireAdmin, async (req, res): Promise<void> => {
  const params = DeleteProcessParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "입력값이 올바르지 않습니다." });
    return;
  }
  const { plantCd, processCd } = params.data;
  const where = and(eq(processesTable.plantCd, plantCd), eq(processesTable.processCd, processCd));
  const [current] = await db.select().from(processesTable).where(where);
  if (!current) {
    res.status(404).json({ error: "공정을 찾을 수 없습니다." });
    return;
  }
  const used = (await countProcessUsage([current])).get(`${plantCd}/${processCd}`) ?? 0;
  if (used > 0) {
    res.status(409).json({
      error: `보고서 ${used}건에 쓰인 공정이라 삭제할 수 없습니다. 사용 중지로 바꿔주세요.`,
    });
    return;
  }
  await db.delete(processesTable).where(where);
  await writeAuditLog({
    actorId: req.auth!.userId,
    actorName: req.auth!.username,
    action: "delete_process",
    targetType: "process",
    detail: `공정 삭제: ${processLabel(current)}`,
    before: current as unknown as Record<string, unknown>,
  });
  res.status(204).end();
});

router.get("/master/dispositions", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(dispositionsTable)
    .orderBy(asc(dispositionsTable.dispositionCd));
  res.json(rows);
});

const departmentFields = {
  deptCd: departmentsTable.deptCd,
  deptName: departmentsTable.deptName,
  isFrequent: departmentsTable.isFrequent,
  sushantalkChannelName: departmentsTable.sushantalkChannelName,
  notificationScope: departmentsTable.notificationScope,
  notificationContactIds: departmentsTable.notificationContactIds,
  parentDeptCd: departmentsTable.parentDeptCd,
};

router.get("/master/departments", async (req, res): Promise<void> => {
  const { search } = req.query as { search?: string };
  const rows = search
    ? await db
        .select(departmentFields)
        .from(departmentsTable)
        .where(ilike(departmentsTable.deptName, `%${search}%`))
        .orderBy(desc(departmentsTable.isFrequent), asc(departmentsTable.deptName))
    : await db
        .select(departmentFields)
        .from(departmentsTable)
        .orderBy(desc(departmentsTable.isFrequent), asc(departmentsTable.deptName));
  res.json(rows);
});

router.patch("/master/departments/:deptCd", requireAdmin, async (req, res): Promise<void> => {
  const deptCd = String(req.params.deptCd);
  const body = UpdateDepartmentBody.safeParse(req.body);
  if (!body.success || Object.keys(body.data).length === 0) {
    res.status(400).json({ error: "부서 알림 설정을 확인해주세요." });
    return;
  }

  const data = body.data;
  const result = await db.transaction(async (tx) => {
    // Lock before reading the tree so concurrent edits cannot introduce a cycle.
    if (data.parentDeptCd !== undefined) await tx.execute(sql`lock table ${departmentsTable} in share row exclusive mode`);
    const [current] = await tx.select(departmentFields).from(departmentsTable)
      .where(eq(departmentsTable.deptCd, deptCd)).for("update");
    if (!current) return { status: 404, error: "부서를 찾을 수 없습니다." } as const;
    const { notificationScope = current.notificationScope } = data;
    const parentDeptCd = data.parentDeptCd === undefined ? current.parentDeptCd : data.parentDeptCd?.trim() || null;
    const notificationContactIds = data.notificationContactIds === undefined
      ? current.notificationContactIds
      : [...new Set(data.notificationContactIds)].sort((a, b) => a - b);
    if (data.parentDeptCd !== undefined && parentDeptCd !== null) {
      const all = await tx.select({ deptCd: departmentsTable.deptCd, parentDeptCd: departmentsTable.parentDeptCd }).from(departmentsTable);
      if (!all.some((dept) => dept.deptCd === parentDeptCd) || departmentSubtree(deptCd, all).includes(parentDeptCd)) {
        return { status: 400, error: "상위 조직은 현재 부서 또는 산하 조직으로 설정할 수 없습니다." } as const;
      }
    }
    if ((data.notificationScope !== undefined || data.notificationContactIds !== undefined) &&
        notificationScope === "contacts" && !notificationContactIds.length) {
      return { status: 400, error: "지정 담당자를 한 명 이상 선택해주세요." } as const;
    }
    if (data.notificationContactIds !== undefined && notificationContactIds.length) {
      const contacts = await tx.select({ id: usersTable.id, email: usersTable.email, notifyLevel: usersTable.notifyLevel }).from(usersTable)
        .where(and(eq(usersTable.isActive, true), eq(usersTable.deptCd, deptCd), inArray(usersTable.id, notificationContactIds)));
      if (contacts.length !== notificationContactIds.length || contacts.some((u) => !u.email?.trim() || u.notifyLevel === "none")) {
        return { status: 400, error: "지정 담당자는 소속 부서의 이메일이 등록된 활성 알림 수신자여야 합니다." } as const;
      }
    }
    const [updated] = await tx.update(departmentsTable).set({
      sushantalkChannelName: data.sushantalkChannelName === undefined
        ? current.sushantalkChannelName : data.sushantalkChannelName?.trim() || null,
      notificationScope, notificationContactIds, parentDeptCd,
    }).where(eq(departmentsTable.deptCd, deptCd)).returning(departmentFields);
    return { status: 200, current, updated: updated! } as const;
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  const { before, after } = diffObjects(result.current, result.updated);
  if (Object.keys(after).length) {
    await writeAuditLog({
      actorId: req.auth!.userId, actorName: req.auth!.username, action: "DEPARTMENT_NOTIFICATION_UPDATED",
      targetType: "department", detail: deptCd, before, after,
    });
  }
  res.json(result.updated);
});

router.post("/master/departments/:deptCd/test-channel", requireAdmin, async (req, res): Promise<void> => {
  const deptCd = String(req.params.deptCd);

  const [dept] = await db
    .select(departmentFields)
    .from(departmentsTable)
    .where(eq(departmentsTable.deptCd, deptCd));

  if (!dept) {
    res.status(404).json({ error: "부서를 찾을 수 없습니다" });
    return;
  }
  if (!dept.sushantalkChannelName) {
    res.status(400).json({ error: "수산톡 채널명을 먼저 저장해주세요." });
    return;
  }
  if (!isPatConfigured()) {
    res.status(503).json({ error: "서버의 수산톡 API 연동 설정을 확인해주세요." });
    return;
  }

  try {
    const sent = await sendChannelNotice({
      channelName: dept.sushantalkChannelName,
      content: `[NCR 테스트] ${dept.deptName} 수산톡 API 알림 연동 테스트입니다.`,
    });
    if (!sent) {
      res.status(503).json({ error: "서버의 수산톡 API 연동 설정을 확인해주세요." });
      return;
    }
    req.log.info({ deptCd }, "Department channel test sent");
    res.status(204).end();
  } catch (err) {
    req.log.warn({ err, deptCd }, "Department channel test failed");
    res.status(502).json({ error: "수산톡 발송에 실패했습니다. 채널명과 API 토큰 권한을 확인해주세요." });
  }
});

export default router;
