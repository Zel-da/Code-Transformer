import { afterEach, describe, expect, it, vi } from "vitest";
import type { NonConformityReport } from "@workspace/db";

const { usersTable, departmentsTable, select } = vi.hoisted(() => {
  const usersTable = { isActive: "active", deptCd: "userDept", id: "userId" };
  const departmentsTable = { deptCd: "code", sushantalkChannelName: "channel" };
  const select = vi.fn();
  return { usersTable, departmentsTable, select };
});
vi.mock("@workspace/db", () => ({ db: { select }, usersTable, departmentsTable }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), inArray: vi.fn() }));

import { inArray } from "drizzle-orm";
import { notifyStatusTransition } from "../src/lib/notifications.js";
import { departmentSubtree, resolveDepartmentNotice } from "../src/lib/departmentNotification.js";
import { sendChannelNotice } from "../src/lib/sushantalk.js";

const report = {
  id: 42,
  deptCd: "D001",
  itemCode: "TEST",
  ncrNumber: "NCR-42",
} as NonConformityReport;

function mockExternalApi(responseStatus = 200) {
  vi.stubEnv("SUSHANTALK_BASE_URL", "https://sushantalk.example");
  vi.stubEnv("SOOSANTALK_TOKEN", "test-only-token");
  vi.stubEnv("SUSHANTALK_PAT_TOKEN", "");
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
    Response.json({ sent: [{}], failed: [] }, { status: responseStatus }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mockDepartment(channelName: string | null, users: unknown[] = []) {
  select.mockReturnValue({
    from: (table: unknown) => ({
      where: async () => table === departmentsTable ? [{ channelName }] : users,
      then: (resolve: (rows: unknown[]) => void) => resolve([]),
    }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  select.mockReset();
  vi.mocked(inArray).mockClear();
});

describe("Sushantalk department notices", () => {
  it("sends a single API message to the responsible department even when it is also a CC", async () => {
    const fetchMock = mockExternalApi();
    mockDepartment("품질 알림", [{ role: "reviewer", deptCd: "D001", email: null, notifyLevel: "cc" }]);

    const result = await notifyStatusTransition({ report, from: "OPEN", to: "IN_REVIEW" });

    expect(result.sentAt).toBeInstanceOf(Date);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, request] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://sushantalk.example/api/external/v1/messages");
    expect(request).toMatchObject({ method: "POST", headers: { Authorization: "Bearer test-only-token" } });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      channelName: "품질 알림",
      content: expect.stringContaining("NCR-42"),
    });
  });

  it("does not fall back to a webhook if no API channel is configured", async () => {
    const fetchMock = mockExternalApi();
    mockDepartment(null);

    expect(await notifyStatusTransition({ report, from: "OPEN", to: "IN_REVIEW" }))
      .toMatchObject({ sentAt: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not report the department notice as sent when Sushantalk rejects it", async () => {
    mockExternalApi(403);
    mockDepartment("품질 알림");

    expect(await notifyStatusTransition({ report, from: "OPEN", to: "IN_REVIEW" }))
      .toMatchObject({ sentAt: null });
  });

  it("does not send without the server's token", async () => {
    const fetchMock = mockExternalApi();
    vi.stubEnv("SOOSANTALK_TOKEN", "");
    vi.stubEnv("SUSHANTALK_PAT_TOKEN", "");
    await expect(sendChannelNotice({ channelName: "품질 알림", content: "테스트" })).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prefers SOOSANTALK_TOKEN over SUSHANTALK_PAT_TOKEN", async () => {
    const fetchMock = mockExternalApi();
    vi.stubEnv("SOOSANTALK_TOKEN", "preferred-token");
    vi.stubEnv("SUSHANTALK_PAT_TOKEN", "legacy-token");
    await expect(sendChannelNotice({ channelName: "품질 알림", content: "테스트" })).resolves.toBe(true);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { Authorization: "Bearer preferred-token" },
    });
  });

  it("falls back to SUSHANTALK_PAT_TOKEN when SOOSANTALK_TOKEN is empty", async () => {
    const fetchMock = mockExternalApi();
    vi.stubEnv("SOOSANTALK_TOKEN", "");
    vi.stubEnv("SUSHANTALK_PAT_TOKEN", "legacy-token");
    await expect(sendChannelNotice({ channelName: "품질 알림", content: "테스트" })).resolves.toBe(true);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { Authorization: "Bearer legacy-token" },
    });
  });

  it("keeps DM within the configured subtree and does not infer hierarchy from codes", async () => {
    const tree = [
      { deptCd: "D001-A", parentDeptCd: "D001" },
      { deptCd: "D001-B", parentDeptCd: "OTHER" },
      { deptCd: "LINE", parentDeptCd: "D001-A" },
    ];
    expect(departmentSubtree("D001", tree)).toEqual(["D001", "D001-A", "LINE"]);
    select.mockImplementation((fields: Record<string, unknown>) => ({
      from: () => "parentDeptCd" in fields ? Promise.resolve(tree) : ({
        where: async () => "scope" in fields
          ? [{ scope: "subtree", channelName: "old-channel", contacts: [] }]
          : [{ email: "test@example.invalid", notifyLevel: "to" }],
      }),
    }));
    expect(await resolveDepartmentNotice(report)).toEqual({
      kind: "dm", scope: "subtree", emails: ["test@example.invalid"],
    });
    expect(inArray).toHaveBeenCalledWith(usersTable.deptCd, ["D001", "D001-A", "LINE"]);
  });

  it("honors a saved contact-only override and deduplicates recipients with role-based DM", async () => {
    const fetchMock = mockExternalApi();
    select.mockImplementation((fields: Record<string, unknown>) => ({
      from: () => ({ where: async () => {
        if ("scope" in fields) return [{ scope: "department", contacts: [18], channelName: "old-channel" }];
        if ("role" in fields) return [{ role: "reviewer", email: " First@EXAMPLE.INVALID ", notifyLevel: "cc" }];
        return [
          { email: "first@example.invalid", notifyLevel: "to" },
          { email: "optout@example.invalid", notifyLevel: "none" },
          { email: null, notifyLevel: "to" },
        ];
      } }),
    }));
    await notifyStatusTransition({ report: { ...report, departmentNotificationScope: "contacts" }, from: "OPEN", to: "IN_REVIEW" });
    expect(inArray).toHaveBeenCalledWith(usersTable.id, [18]);
    expect(inArray).toHaveBeenCalledWith(usersTable.deptCd, ["D001"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      recipients: [{ toEmail: "first@example.invalid" }],
    });
  });

  it("allows a configured parent division but never an unrelated or former division", async () => {
    select.mockImplementation((fields: Record<string, unknown>) => ({
      from: () => "parentDeptCd" in fields
        ? Promise.resolve([
          { deptCd: "D001", parentDeptCd: "DIV" },
          { deptCd: "SIBLING", parentDeptCd: "DIV" },
          { deptCd: "FORMER-TEAM", parentDeptCd: "FORMER" },
        ])
        : ({
          where: async () => "scope" in fields
            ? [{ scope: null, channelName: "old-channel", contacts: [] }]
            : [{ email: "test@example.invalid", notifyLevel: "to" }],
        }),
    }));
    const selectedReport = { ...report, departmentNotificationScope: "subtree" as const };
    expect(await resolveDepartmentNotice({ ...selectedReport, departmentNotificationRootCd: "DIV" }))
      .toMatchObject({ kind: "dm", emails: ["test@example.invalid"] });
    expect(inArray).toHaveBeenCalledWith(usersTable.deptCd, ["DIV", "D001", "SIBLING"]);
    vi.mocked(inArray).mockClear();
    expect(await resolveDepartmentNotice({ ...selectedReport, departmentNotificationRootCd: "FORMER" }))
      .toMatchObject({ kind: "dm", emails: [] });
    expect(inArray).not.toHaveBeenCalled();
  });

  it("sends a DM to the team and its sub-units when neither a scope nor a channel is configured", async () => {
    select.mockImplementation((fields: Record<string, unknown>) => ({
      from: () => "parentDeptCd" in fields
        ? Promise.resolve([{ deptCd: "D001", parentDeptCd: null }, { deptCd: "LINE", parentDeptCd: "D001" }])
        : ({ where: async () => "scope" in fields
          ? [{ scope: null, channelName: null, contacts: [] }]
          : [{ email: "member@example.invalid", notifyLevel: "to" }] }),
    }));
    expect(await resolveDepartmentNotice(report)).toEqual({
      kind: "dm", scope: "subtree", emails: ["member@example.invalid"],
    });
    expect(inArray).toHaveBeenCalledWith(usersTable.deptCd, ["D001", "LINE"]);
  });

  it("splits large departments into batches of up to 100 recipients", async () => {
    const fetchMock = mockExternalApi();
    select.mockImplementation((fields: Record<string, unknown>) => ({
      from: () => ({ where: async () => {
        if ("scope" in fields) return [{ scope: "department", contacts: [], channelName: null }];
        if ("role" in fields) return [];
        return Array.from({ length: 101 }, (_, index) => ({ email: `${index}@example.invalid`, notifyLevel: "to" }));
      } }),
    }));
    await notifyStatusTransition({ report, from: "OPEN", to: "IN_REVIEW" });
    expect(fetchMock.mock.calls.map(([, req]) => JSON.parse(String(req?.body)).recipients.length)).toEqual([100, 1]);
  });
});
