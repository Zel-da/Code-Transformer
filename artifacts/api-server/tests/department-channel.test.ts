import { afterEach, describe, expect, it, vi } from "vitest";
import type { NonConformityReport } from "@workspace/db";

const { usersTable, departmentsTable, select } = vi.hoisted(() => {
  const usersTable = { isActive: "active" };
  const departmentsTable = { deptCd: "code", sushantalkChannelName: "channel" };
  const select = vi.fn();
  return { usersTable, departmentsTable, select };
});
vi.mock("@workspace/db", () => ({ db: { select }, usersTable, departmentsTable }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn() }));

import { notifyStatusTransition } from "../src/lib/notifications.js";
import { sendChannelNotice } from "../src/lib/sushantalk.js";

const report = {
  id: 42,
  deptCd: "D001",
  itemCode: "TEST",
  ncrNumber: "NCR-42",
} as NonConformityReport;

function mockExternalApi(responseStatus = 200) {
  vi.stubEnv("SUSHANTALK_BASE_URL", "https://sushantalk.example");
  vi.stubEnv("SUSHANTALK_PAT_TOKEN", "test-only-token");
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: responseStatus }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mockDepartment(channelName: string | null, users: unknown[] = []) {
  select.mockReturnValue({
    from: (table: unknown) => ({
      where: async () => table === departmentsTable ? [{ channelName }] : users,
    }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  select.mockReset();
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
    vi.stubEnv("SUSHANTALK_PAT_TOKEN", "");
    await expect(sendChannelNotice({ channelName: "품질 알림", content: "테스트" })).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
