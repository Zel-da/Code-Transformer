import express from "express";
import request from "supertest";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, usersTable, plantsTable, processesTable, auditLogsTable } from "@workspace/db";
import router from "../src/routes/master";
import { signToken } from "../src/middleware/requireAuth";

// 공정 이름 변경 시 사용자 기본 공정 자동 반영 검증. 임시 공장·공정·사용자만 만들고 지운다.
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.log = { info: () => {} } as any; next(); });
app.use("/api", router);

const tag = randomBytes(4).toString("hex");
const prefix = `proc-rename-${tag}`;
const plantCd = `T${tag}`.slice(0, 8).toUpperCase();
const otherPlantCd = `U${tag}`.slice(0, 8).toUpperCase();
const plantNm = `테스트${tag}공장`;
const plantShort = `테스트${tag}`;
const userIds: number[] = [];
let adminToken = "";

async function user(values: Partial<typeof usersTable.$inferInsert>) {
  const [u] = await db.insert(usersTable).values({
    username: `${prefix}-${userIds.length}`, displayName: prefix, passwordHash: "not-a-login-hash",
    role: "worker", isActive: true, notifyLevel: "none", ...values,
  }).returning();
  userIds.push(u.id);
  return u;
}
const reload = async (id: number) => (await db.select().from(usersTable).where(eq(usersTable.id, id)))[0];
const patch = (cd: string, data: Record<string, unknown>, plant = plantCd) =>
  request(app).patch(`/api/master/processes/${plant}/${cd}`).auth(adminToken, { type: "bearer" }).send(data);

beforeAll(async () => {
  await db.insert(plantsTable).values([
    { plantCd, plantNm },
    { plantCd: otherPlantCd, plantNm: `다른${tag}공장` },
  ]);
  await db.insert(processesTable).values([
    { plantCd, processCd: "P1", processNm: "절단", laborCost: 1 },
    { plantCd, processCd: "P2", processNm: "용접", laborCost: 1 },
    { plantCd, processCd: "P3", processNm: "도장", laborCost: 1 },
    { plantCd: otherPlantCd, processCd: "P1", processNm: "절단", laborCost: 1 },
  ]);
  const admin = await user({ role: "admin" });
  adminToken = signToken({ userId: admin.id, username: admin.username, role: "admin", authMethod: "internal" });
});

afterAll(async () => {
  await db.delete(processesTable).where(inArray(processesTable.plantCd, [plantCd, otherPlantCd]));
  await db.delete(plantsTable).where(inArray(plantsTable.plantCd, [plantCd, otherPlantCd]));
  if (userIds.length) {
    await db.delete(auditLogsTable).where(inArray(auditLogsTable.actorId, userIds));
    await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  }
});

describe("공정 이름 변경 → 사용자 기본 공정 반영", () => {
  it("같은 공장·같은 공정(코드 또는 예전 이름) 사용자만 새 이름으로 바꾸고 감사 로그에 인원 수를 남긴다", async () => {
    const byCode = await user({ plantCd, processName: "절단", processCd: "P1" });
    const byFactoryNameOnly = await user({ factory: plantShort, processName: "절단" });
    const otherProcess = await user({ plantCd, processName: "용접", processCd: "P2" });
    const otherPlant = await user({ plantCd: otherPlantCd, processName: "절단", processCd: "P1" });
    const otherPlantNameOnly = await user({ plantCd: otherPlantCd, processName: "절단" });

    const res = await patch("P1", { processNm: "레이저 절단" }).expect(200);
    expect(res.body.processNm).toBe("레이저 절단");

    expect(await reload(byCode.id)).toMatchObject({ processName: "레이저 절단", processCd: "P1" });
    expect(await reload(byFactoryNameOnly.id)).toMatchObject({ processName: "레이저 절단", processCd: "P1" });
    expect(await reload(otherProcess.id)).toMatchObject({ processName: "용접", processCd: "P2" });
    expect(await reload(otherPlant.id)).toMatchObject({ processName: "절단", processCd: "P1" });
    expect(await reload(otherPlantNameOnly.id)).toMatchObject({ processName: "절단", processCd: null });

    const [log] = await db.select().from(auditLogsTable)
      .where(and(eq(auditLogsTable.actorId, userIds[0]), eq(auditLogsTable.action, "update_process")));
    expect(log.detail).toContain("사용자 기본 공정 2명 갱신");
    expect(log.afterVal).toMatchObject({ processNm: "레이저 절단", usersRenamed: 2 });
  });

  it("이전 이름이 지금 다른 공정 이름이면 이름만 저장된 사용자는 그 공정 것으로 보고 건드리지 않는다", async () => {
    // P2(용접)를 예전 P1 이름 "절단"으로 바꾼 뒤, P1을 다시 바꾼다.
    await patch("P2", { processNm: "절단" }).expect(200);
    const nameOnly = await user({ plantCd, processName: "절단" });
    await patch("P1", { processNm: "정밀 절단" }).expect(200);
    expect(await reload(nameOnly.id)).toMatchObject({ processName: "절단", processCd: null });
  });

  it("사용 중지는 사용자 기본 공정을 자동으로 바꾸지 않는다", async () => {
    const u = await user({ plantCd, processName: "도장", processCd: "P3" });
    await patch("P3", { isActive: false }).expect(200);
    expect(await reload(u.id)).toMatchObject({ processName: "도장", processCd: "P3" });
  });
});
