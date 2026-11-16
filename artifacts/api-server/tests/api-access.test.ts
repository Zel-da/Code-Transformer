import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiAccessGate } from "../src/middleware/apiAccessGate";
import {
  clearLoginFailures,
  isKnownDefaultPassword,
  loginBlockedSeconds,
  recordLoginFailure,
} from "../src/lib/loginProtection";

// 접근 게이트만 검증한다: 통과하면 200 "ok", 막히면 401.
const app = express();
app.use("/api", apiAccessGate);
app.use("/api", (_req, res) => { res.status(200).send("ok"); });

const RPA_SECRET = "test-rpa-secret-0123456789abcdef";

describe("API 기본 차단 게이트", () => {
  const original = process.env.NCR_API_SECRET;
  beforeEach(() => { process.env.NCR_API_SECRET = RPA_SECRET; });
  afterEach(() => { process.env.NCR_API_SECRET = original; });

  it.each([
    ["get", "/api/reports"],
    ["post", "/api/reports"],
    ["get", "/api/reports/stats"],
    ["get", "/api/reports/1"],
    ["get", "/api/items"],
    ["get", "/api/vendors"],
    ["get", "/api/master/plants"],
    ["get", "/api/erp/input-data"],
    ["post", "/api/storage/uploads/request-url"],
    ["get", "/api/reports/pending"],
    ["patch", "/api/reports/1/sync-status"],
    ["post", "/api/dev/simulate-ncr-button"],
    ["get", "/api/unknown-new-route"],
  ])("로그인 없이 %s %s → 401", async (method, path) => {
    await (request(app) as any)[method](path).expect(401);
  });

  it.each([
    ["get", "/api/healthz"],
    ["post", "/api/auth/email-login"],
    ["post", "/api/auth/logout"],
    ["get", "/api/auth/sso/config"],
    ["post", "/api/webhooks/ncr-action"],
    ["get", "/api/storage/objects/uploads/abc"],
  ])("공개 경로 %s %s 는 통과", async (method, path) => {
    await (request(app) as any)[method](path).expect(200);
  });

  it("RPA 공유 비밀이 맞으면 RPA 경로만 통과", async () => {
    await request(app).get("/api/reports/pending").set("X-RPA-Secret", RPA_SECRET).expect(200);
    await request(app).patch("/api/reports/7/sync-status").set("X-RPA-Secret", RPA_SECRET).expect(200);
    // 다른 경로에는 RPA 비밀이 통하지 않는다.
    await request(app).get("/api/reports").set("X-RPA-Secret", RPA_SECRET).expect(401);
    await request(app).get("/api/reports/pending").set("X-RPA-Secret", "wrong").expect(401);
  });

  it("서버에 RPA 비밀이 없거나 너무 짧으면 차단(fail closed)", async () => {
    delete process.env.NCR_API_SECRET;
    await request(app).get("/api/reports/pending").set("X-RPA-Secret", "").expect(401);
    process.env.NCR_API_SECRET = "short";
    await request(app).get("/api/reports/pending").set("X-RPA-Secret", "short").expect(401);
  });
});

describe("로그인 보호", () => {
  it("노출된 기본 비밀번호를 식별", () => {
    expect(isKnownDefaultPassword("admin1234")).toBe(true);
    expect(isKnownDefaultPassword("soosan2024!")).toBe(true);
    expect(isKnownDefaultPassword("something-else")).toBe(false);
  });

  it("같은 계정 실패 8회 후 차단, 성공 시 해제", () => {
    const id = `rate-test-${Date.now()}@example.invalid`;
    for (let i = 0; i < 7; i++) recordLoginFailure(id, "10.0.0.1");
    expect(loginBlockedSeconds(id, "10.0.0.1")).toBe(0);
    recordLoginFailure(id, "10.0.0.1");
    expect(loginBlockedSeconds(id, "10.0.0.2")).toBeGreaterThan(0);
    clearLoginFailures(id);
    expect(loginBlockedSeconds(id, "10.0.0.3")).toBe(0);
  });
});
