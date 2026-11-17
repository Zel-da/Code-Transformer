import {
  db,
  itemCodesTable,
  plantsTable,
  flawTypesTable,
  processesTable,
  dispositionsTable,
  departmentsTable,
  usersTable,
  nonConformityReportsTable,
  appMetaTable,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { logger } from "./logger";
import bcrypt from "bcryptjs";
import {
  ITEM_MASTER_SEED,
  PLANT_SEED,
  FLAW_TYPE_SEED,
  PROCESS_SEED,
  DISPOSITION_SEED,
  DEPT_SEED,
} from "./masterSeedData";

/**
 * Task #35: 레거시 한국어 qcStatus 값을 영문 enum으로 일회성 마이그레이션 (idempotent).
 * 이미 영문인 행은 영향 없음.
 */
async function migrateQcStatusToEnglish(): Promise<void> {
  try {
    const result = await db.execute(sql`
      UPDATE non_conformity_reports
      SET qc_status = CASE qc_status
        WHEN '접수'    THEN 'OPEN'
        WHEN '분석 중' THEN 'IN_REVIEW'
        WHEN '조치 완료' THEN 'RESOLVED'
        WHEN '종결'    THEN 'APPROVED'
        ELSE qc_status
      END
      WHERE qc_status IN ('접수', '분석 중', '조치 완료', '종결')
    `);
    const count = (result as { rowCount?: number })?.rowCount ?? 0;
    if (count > 0) {
      logger.info({ count }, "Migrated legacy Korean qcStatus values to English enum (Task #35)");
    }
    await db.execute(sql`
      ALTER TABLE non_conformity_reports
        ALTER COLUMN qc_status SET DEFAULT 'OPEN'
    `);
  } catch (err) {
    logger.error({ err }, "Failed to migrate qcStatus values");
  }
}

const PROCESS_SEED_MARKER = "processes_seeded";

/**
 * 공정은 관리자 화면(공정 관리)에서 추가·삭제하므로 기본 공정은 최초 1회만 넣는다.
 * 완료 여부는 공정 테이블 행 수가 아니라 app_meta 표시로 판단한다 — 관리자가 공정을 모두 지워도 되살아나지 않게.
 * 표시가 없더라도 이미 공정이 있는 기존 DB 는 시드를 건너뛰고 표시만 남긴다.
 */
async function seedProcessesOnce(): Promise<void> {
  const [marker] = await db.select().from(appMetaTable).where(eq(appMetaTable.key, PROCESS_SEED_MARKER));
  if (marker) return;
  const [anyProcess] = await db.select({ cd: processesTable.processCd }).from(processesTable).limit(1);
  if (!anyProcess) {
    await db.insert(processesTable).values(PROCESS_SEED).onConflictDoNothing();
  }
  await db
    .insert(appMetaTable)
    .values({ key: PROCESS_SEED_MARKER, value: new Date().toISOString() })
    .onConflictDoNothing();
}

export async function seedMasterData(): Promise<void> {
  try {
    await migrateQcStatusToEnglish();
    await db.insert(plantsTable).values(PLANT_SEED).onConflictDoNothing({ target: plantsTable.plantCd });
    await db.insert(flawTypesTable).values(FLAW_TYPE_SEED).onConflictDoNothing({ target: flawTypesTable.typeCd });
    await seedProcessesOnce();
    await db.insert(dispositionsTable).values(DISPOSITION_SEED).onConflictDoNothing({ target: dispositionsTable.dispositionCd });
    await db.insert(departmentsTable).values(DEPT_SEED).onConflictDoNothing({ target: departmentsTable.deptCd });
    const batchSize = 100;
    for (let i = 0; i < ITEM_MASTER_SEED.length; i += batchSize) {
      await db
        .insert(itemCodesTable)
        .values(ITEM_MASTER_SEED.slice(i, i + batchSize))
        .onConflictDoNothing({ target: itemCodesTable.code });
    }
    await seedDefaultAdmin();
    logger.info("Master data seeded (idempotent)");
  } catch (err) {
    logger.error({ err }, "Failed to seed master data");
  }
}

async function seedDefaultAdmin(): Promise<void> {
  // 기본 관리자(admin / 알려진 비밀번호)는 개발 환경에서만 만든다.
  // 운영에서 계정이 삭제되더라도 잘 알려진 비밀번호로 다시 생기지 않도록 한다.
  if (process.env.NODE_ENV === "production") return;
  try {
    const hash = await bcrypt.hash("admin1234", 10);
    await db
      .insert(usersTable)
      .values({
        username: "admin",
        passwordHash: hash,
        displayName: "관리자",
        role: "admin",
      })
      .onConflictDoNothing({ target: usersTable.username });
    logger.info("Default admin seeded (idempotent)");
  } catch (err) {
    logger.error({ err }, "Failed to seed default admin");
  }
}

export async function seedItemCodes(): Promise<void> {
  return seedMasterData();
}
