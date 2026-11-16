import type { Request, Response, NextFunction } from "express";
import { timingSafeEqual } from "node:crypto";
import { requireAuth } from "./requireAuth.js";

// 기본 차단(default deny): /api 아래 모든 엔드포인트는 로그인이 필요하다.
// 아래 목록만 예외로 둔다. 새 엔드포인트를 만들 때 실수로 공개되는 일을 막기 위함.
const PUBLIC_ROUTES: Array<{ method: string; path: RegExp }> = [
  { method: "GET", path: /^\/healthz$/ },
  { method: "POST", path: /^\/auth\/email-login$/ },
  { method: "POST", path: /^\/auth\/logout$/ },
  // 임시 비밀번호 전환은 자체 미들웨어(requireTemporaryPasswordSetup)로 보호된다.
  { method: "POST", path: /^\/auth\/complete-temp-login$/ },
  { method: "GET", path: /^\/auth\/sso\/(config|login|callback)$/ },
  { method: "POST", path: /^\/auth\/sso\/logout$/ },
  // 수산톡 버튼 콜백 — HMAC 서명으로 검증한다.
  { method: "POST", path: /^\/webhooks\/ncr-action$/ },
  // 첨부 사진은 <img> 태그로 불러오므로 헤더 인증을 붙일 수 없다.
  // 경로가 추측 불가능한 무작위 ID라 링크를 아는 사람만 열 수 있다.
  { method: "GET", path: /^\/storage\/(objects|public-objects)\/.+/ },
];

// 사내 RPA(API 방식)가 쓰는 엔드포인트 — X-RPA-Secret 공유 비밀 또는 로그인 사용자.
const RPA_ROUTES: Array<{ method: string; path: RegExp }> = [
  { method: "GET", path: /^\/reports\/pending$/ },
  { method: "PATCH", path: /^\/reports\/\d+\/sync-status$/ },
];

function matches(list: typeof PUBLIC_ROUTES, req: Request): boolean {
  const method = req.method === "HEAD" ? "GET" : req.method;
  return list.some((r) => r.method === method && r.path.test(req.path));
}

export function hasValidRpaSecret(req: Request): boolean {
  const expected = process.env.NCR_API_SECRET ?? "";
  const provided = req.get("x-rpa-secret") ?? "";
  if (expected.length < 16 || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function apiAccessGate(req: Request, res: Response, next: NextFunction): void {
  if (req.method === "OPTIONS" || matches(PUBLIC_ROUTES, req)) {
    next();
    return;
  }
  if (matches(RPA_ROUTES, req) && hasValidRpaSecret(req)) {
    next();
    return;
  }
  requireAuth(req, res, next);
}
