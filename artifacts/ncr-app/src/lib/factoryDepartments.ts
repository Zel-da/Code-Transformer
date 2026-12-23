// 공장별로 고를 수 있는 귀책부서 (회의 결정: 연구소·자재/구매·생산·영업).
const FACTORY_DEPT_CDS: Record<string, string[]> = {
  // 아산
  SA00: [
    "A4CSH24100000", // 아산연구소
    "A4CSH24103000", // 특장개발1팀
    "A4CSH24104000", // 특장개발2팀
    "A4CSH24101000", // 천공기개발1팀
    "A4CSH24105000", // 제어1팀
    "A4CSH24106000", // 제어2팀
    "A4CSH24108000", // 선행기술팀
    "A4CSH25101000", // 구조해석팀
    "A4CSH22103000", // 자재팀(아산)
    "A4CSH22101000", // 생산팀(특장)
    "A4CSH22102000", // 생산기술팀(아산)
    "A4CSH21101000", // 국내영업1팀(드릴)
    "A4CSH21103000", // 해외영업팀
    "A4CSH21104000", // 코마츠영업팀
  ],
  // 화성
  SH00: [
    "A4CSH11410000", // BR개발팀
    "A4CSH11450000", // SA개발팀
    "A4CSH11230000", // 구매팀
    "A4CSH11231200", // 외주구매팀
    "A4CSH11210400", // BR자재팀
    "A4CSH11220000", // CR생산팀
    "A4CSH11210000", // BR생산팀
    "A4CSH11110000", // BR영업팀
  ],
};

/** 공장에 해당하는 부서만 정해진 순서로 돌려준다. 아산·화성이 아니면 전체를 돌려준다. */
export function departmentsForFactory<T extends { deptCd: string }>(
  departments: T[],
  plantCd: string | null | undefined,
  factory: string | null | undefined,
): T[] {
  const key = plantCd || (factory?.startsWith("아산") ? "SA00" : factory?.startsWith("화성") ? "SH00" : "");
  const codes = FACTORY_DEPT_CDS[key];
  if (!codes) return departments;
  return codes.flatMap((code) => departments.filter((dept) => dept.deptCd === code));
}
