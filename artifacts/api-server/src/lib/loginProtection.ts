// 로그인 보호: 무차별 대입 제한 + 알려진 기본 비밀번호 차단.

// 소스코드·저장소에 노출된 적이 있는 기본 비밀번호. 내부 비밀번호로는 로그인할 수 없다.
// (그룹웨어 비밀번호 인증은 영향 없음)
const KNOWN_DEFAULT_PASSWORDS = new Set(["admin1234", "soosan2024!"]);

export function isKnownDefaultPassword(password: string): boolean {
  return KNOWN_DEFAULT_PASSWORDS.has(password);
}

// 실패 횟수 제한 (서버 인스턴스별 메모리). 공장은 여러 사람이 같은 공인 IP를 쓰므로
// 계정 기준을 촘촘히, IP 기준은 넉넉하게 둔다.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_ACCOUNT = 8;
const MAX_FAILURES_PER_IP = 60;

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

function bucket(key: string, now: number): Bucket {
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, b);
  }
  return b;
}

function keys(identifier: string, ip: string): [string, string] {
  return [`acct:${identifier.trim().toLowerCase()}`, `ip:${ip}`];
}

/** 차단 중이면 남은 초를 반환, 아니면 0. */
export function loginBlockedSeconds(identifier: string, ip: string, now = Date.now()): number {
  const [acct, addr] = keys(identifier, ip);
  const a = bucket(acct, now);
  const i = bucket(addr, now);
  if (a.count >= MAX_FAILURES_PER_ACCOUNT) return Math.ceil((a.resetAt - now) / 1000);
  if (i.count >= MAX_FAILURES_PER_IP) return Math.ceil((i.resetAt - now) / 1000);
  return 0;
}

export function recordLoginFailure(identifier: string, ip: string, now = Date.now()): void {
  const [acct, addr] = keys(identifier, ip);
  bucket(acct, now).count += 1;
  bucket(addr, now).count += 1;
  if (buckets.size > 20000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
}

export function clearLoginFailures(identifier: string): void {
  buckets.delete(keys(identifier, "")[0]);
}
