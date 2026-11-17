// 공정 코드 규칙: 공장별 접두 영문 + 숫자 (아산 A01~, 화성 H01~).

export const PROCESS_CD_RE = /^[A-Z0-9_-]{1,10}$/;

/**
 * 공장의 기존 코드에서 다음 코드를 제안한다. 가장 많이 쓰인 접두어와 자릿수를 따른다.
 * 기존 코드가 없으면 공장 코드 첫 글자 + "01".
 */
export function suggestNextProcessCode(existing: string[], plantCd: string): string {
  const parsed = existing
    .map((c) => /^([A-Z_-]*)(\d+)$/.exec(c))
    .filter((m): m is RegExpExecArray => !!m);
  if (parsed.length === 0) {
    const prefix = (plantCd.match(/[A-Z]/g) ?? ["P"])[1] ?? plantCd.charAt(0) ?? "P";
    return `${prefix}01`;
  }
  const byPrefix = new Map<string, number>();
  for (const m of parsed) byPrefix.set(m[1]!, (byPrefix.get(m[1]!) ?? 0) + 1);
  const prefix = [...byPrefix.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const same = parsed.filter((m) => m[1] === prefix);
  const width = Math.max(...same.map((m) => m[2]!.length));
  const taken = new Set(existing);
  let n = Math.max(...same.map((m) => Number(m[2]))) + 1;
  let code = `${prefix}${String(n).padStart(width, "0")}`;
  while (taken.has(code)) {
    n += 1;
    code = `${prefix}${String(n).padStart(width, "0")}`;
  }
  return code;
}
