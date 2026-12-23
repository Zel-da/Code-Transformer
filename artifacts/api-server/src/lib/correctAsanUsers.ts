import { pool } from "@workspace/db";
import { logger } from "./logger.js";

/**
 * 1회성 데이터 정정 (2026-12, 사용자 승인).
 * 일괄 등록 때 아산(특장) 소속 팀 계정의 공장이 "화성"으로 들어가 있어 "아산"으로 바로잡고,
 * 라인 소속은 비어 있는 공정도 채운다. app_meta 표시로 DB 마다 한 번만 실행되며,
 * 이후 관리자가 바꾼 값은 다시 덮어쓰지 않는다.
 */
export const ASAN_CORRECTION_MARKER = "asan_user_factory_correction_v1";

export const ASAN_FACTORY_SQL = `
UPDATE users SET factory = '아산', plant_cd = 'SA00'
WHERE is_active AND factory = '화성' AND dept_cd IN (
  'A4CSH22101010','A4CSH22101020','A4CSH22101030', -- 1·2·3라인
  'A4CSH22101040','A4CSH22101050','A4CSH22101060', -- 전기·제관·가공라인
  'A4CSH22101000','A4CSH22102000','A4CSH22103000', -- 생산팀(특장), 생산기술팀(아산), 자재팀(아산)
  'A4CSH23101000','A4CSH23103000',                 -- 고객지원팀(특장), 부품팀(특장)
  'A4CSH24100000','A4CSH24103000','A4CSH24104000', -- 아산연구소, 특장개발1·2팀
  'A4CSH21100000'                                  -- 특장영업부문
)
RETURNING id`;

// 팀 이름과 같은 아산 공정이 사용 중일 때만 채운다.
export const ASAN_PROCESS_SQL = `
UPDATE users u SET process_cd = p.process_cd, process_name = p.process_nm
FROM departments d, processes p
WHERE d.dept_cd = u.dept_cd AND p.plant_cd = 'SA00' AND p.process_nm = d.dept_name AND p.is_active
  AND u.is_active AND u.plant_cd = 'SA00' AND coalesce(trim(u.process_name), '') = ''
  AND u.dept_cd IN ('A4CSH22101010','A4CSH22101020','A4CSH22101030',
                    'A4CSH22101040','A4CSH22101050','A4CSH22101060')
RETURNING u.id`;

export async function correctAsanUsersOnce(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const marker = await client.query(
      "INSERT INTO app_meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING RETURNING key",
      [ASAN_CORRECTION_MARKER, new Date().toISOString()],
    );
    if (marker.rowCount) {
      const factory = await client.query(ASAN_FACTORY_SQL);
      const process = await client.query(ASAN_PROCESS_SQL);
      logger.info(
        { factoryCount: factory.rowCount, processCount: process.rowCount, userIds: factory.rows.map((r) => r.id) },
        "Asan user factory correction applied",
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    // 정정 실패로 서비스가 멈추지 않게 한다. 표시도 롤백되므로 다음 시작 때 다시 시도한다.
    logger.error({ err }, "Asan user factory correction failed");
  } finally {
    client.release();
  }
}
