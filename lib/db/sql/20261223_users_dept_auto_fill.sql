-- 2026-12-23: users.dept_cd → factory/plant_cd 자동 매핑
--
-- 배경:
--   NCR 시스템 사용자 메타는 소수산 자체 HR 체계의 dept_cd 가 유일한 외부 식별자.
--   SSO 로그인 시 email 로만 매칭하고, factory/plant_cd/process_name 은
--   별도 경로로 들어오지 않아 369명 중 355명이 factory/plant_cd 공란이었다.
--   공란이면 submit.tsx 공장별 분기 (아산/화성) 가 작동 안 함.
--
-- 매핑 규칙 (실측 기준, 2026-12-23):
--   dept_cd LIKE 'A4CSH%' → 화성 (SH00)   — 전원 화성 사업부
--   dept_cd LIKE 'A4CSA%' → 아산 (SA00)   — 아산 사업부 (현재 극소수, 향후 대비)
--   그 외 (admin 'D001', null 등)         → 수동 유지
--
-- 공정(process_cd/process_name) 은 사용자별 수동 선택 사항이라 자동 매핑하지 않음.
-- 팀명은 departments 테이블 조인(dept_cd ↔ dept_name) 으로 조회 가능.

CREATE OR REPLACE FUNCTION fn_users_dept_auto_fill() RETURNS trigger AS $$
BEGIN
  IF NEW.dept_cd IS NULL THEN RETURN NEW; END IF;

  -- COALESCE: 관리자가 수동으로 지정한 값은 덮어쓰지 않음
  IF NEW.dept_cd LIKE 'A4CSH%' THEN
    NEW.factory  := COALESCE(NEW.factory, '화성');
    NEW.plant_cd := COALESCE(NEW.plant_cd, 'SH00');
  ELSIF NEW.dept_cd LIKE 'A4CSA%' THEN
    NEW.factory  := COALESCE(NEW.factory, '아산');
    NEW.plant_cd := COALESCE(NEW.plant_cd, 'SA00');
  END IF;

  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_users_dept_auto_fill ON users;
CREATE TRIGGER trg_users_dept_auto_fill
  BEFORE INSERT OR UPDATE OF dept_cd ON users
  FOR EACH ROW
  EXECUTE FUNCTION fn_users_dept_auto_fill();

-- 1회성 백필 (idempotent, 이미 채워진 행은 건드리지 않음)
UPDATE users
SET
  factory  = CASE WHEN factory  IS NULL AND dept_cd LIKE 'A4CSH%' THEN '화성'
                  WHEN factory  IS NULL AND dept_cd LIKE 'A4CSA%' THEN '아산'
                  ELSE factory END,
  plant_cd = CASE WHEN plant_cd IS NULL AND dept_cd LIKE 'A4CSH%' THEN 'SH00'
                  WHEN plant_cd IS NULL AND dept_cd LIKE 'A4CSA%' THEN 'SA00'
                  ELSE plant_cd END
WHERE dept_cd IS NOT NULL
  AND (factory IS NULL OR plant_cd IS NULL)
  AND (dept_cd LIKE 'A4CSH%' OR dept_cd LIKE 'A4CSA%');
