import { and, eq, inArray } from "drizzle-orm";
import { db, departmentsTable, usersTable, type DepartmentNotificationScope, type NonConformityReport } from "@workspace/db";

export type DepartmentParent = { deptCd: string; parentDeptCd: string | null };

export function departmentSubtree(root: string, departments: DepartmentParent[]): string[] {
  const children = new Map<string, string[]>();
  for (const row of departments) {
    if (!row.parentDeptCd) continue;
    const siblings = children.get(row.parentDeptCd) ?? [];
    siblings.push(row.deptCd);
    children.set(row.parentDeptCd, siblings);
  }
  const visited = new Set<string>();
  const pending = [root];
  for (let i = 0; i < pending.length; i++) {
    const code = pending[i]!;
    if (visited.has(code)) continue;
    visited.add(code);
    pending.push(...(children.get(code) ?? []));
  }
  return [...visited];
}

export function eligibleDepartmentEmails(users: { email: string | null; notifyLevel: string }[]): string[] {
  return [...new Set(users
    .filter((user) => user.notifyLevel !== "none")
    .map((user) => user.email?.trim().toLowerCase())
    .filter((email): email is string => !!email))];
}

export async function resolveDepartmentNotice(report: Pick<NonConformityReport, "deptCd" | "departmentNotificationScope" | "departmentNotificationRootCd">): Promise<
  { kind: "none" } | { kind: "channel"; channelName: string } |
  { kind: "dm"; scope: DepartmentNotificationScope; emails: string[] }
> {
  if (!report.deptCd) return { kind: "none" };
  const deptCd = report.deptCd;
  const [dept] = await db.select({
    channelName: departmentsTable.sushantalkChannelName,
    scope: departmentsTable.notificationScope,
    contacts: departmentsTable.notificationContactIds,
  }).from(departmentsTable).where(eq(departmentsTable.deptCd, deptCd));
  if (!dept) return { kind: "none" };

  const configured = report.departmentNotificationScope ?? dept.scope;
  if (!configured && dept.channelName) return { kind: "channel", channelName: dept.channelName };
  // 설정한 범위도 채널도 없으면 귀책부서와 하위 조직 전원에게 DM을 보낸다.
  const scope = configured ?? "subtree";
  if (scope === "contacts" && !dept.contacts.length) return { kind: "dm", scope, emails: [] };

  let unitCodes = [deptCd];
  if (scope === "subtree") {
    const root = report.departmentNotificationRootCd ?? deptCd;
    unitCodes = departmentSubtree(root, await db.select({
      deptCd: departmentsTable.deptCd, parentDeptCd: departmentsTable.parentDeptCd,
    }).from(departmentsTable));
    // A moved team must not keep sending to its former division.
    if (!unitCodes.includes(deptCd)) return { kind: "dm", scope, emails: [] };
  }
  const users = await db.select({ email: usersTable.email, notifyLevel: usersTable.notifyLevel })
    .from(usersTable)
    .where(and(
      eq(usersTable.isActive, true),
      inArray(usersTable.deptCd, unitCodes),
      scope === "contacts" ? inArray(usersTable.id, dept.contacts) : undefined,
    ));
  return { kind: "dm", scope, emails: eligibleDepartmentEmails(users) };
}

/** 귀책부서가 여러 팀이면 팀마다 알림 대상을 구한다. */
export function resolveDepartmentNotices(report: Parameters<typeof resolveDepartmentNotice>[0] & { additionalDeptCds?: string[] | null }) {
  const codes = [...new Set([report.deptCd, ...(report.additionalDeptCds ?? [])].filter((code): code is string => !!code))];
  return Promise.all(codes.map(async (deptCd) => ({
    deptCd, notice: await resolveDepartmentNotice({ ...report, deptCd }),
  })));
}
