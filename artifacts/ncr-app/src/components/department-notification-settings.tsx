import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getListDepartmentsQueryKey, useUpdateDepartment, type DepartmentItem } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type { UserProfile } from "@/contexts/auth";

export const DEPARTMENT_DM_SCOPES = ["contacts", "department", "subtree"] as const;
type Scope = (typeof DEPARTMENT_DM_SCOPES)[number];
export const DEPARTMENT_DM_LABELS: Record<Scope, string> = {
  contacts: "지정 담당자만",
  department: "귀책부서 소속 전체",
  subtree: "귀책부서 및 산하 조직 전체",
};

export function DepartmentNotificationSettings({ departments, users }: {
  departments: DepartmentItem[]; users: UserProfile[];
}) {
  const [code, setCode] = useState("");
  const selected = departments.find((dept) => dept.deptCd === code);
  return (
    <section className="rounded-2xl border bg-white p-5 space-y-3">
      <div>
        <h2 className="font-semibold text-sm">귀책부서 수산톡 DM 설정</h2>
        <p className="text-xs text-muted-foreground mt-1">
          부서별 기본 범위를 정하면 QC에서 보고서마다 바꿀 수 있습니다. DM 발송에는 채널명이 필요하지 않습니다.
        </p>
      </div>
      <label className="block text-sm">
        설정할 부서
        <select value={code} onChange={(e) => setCode(e.target.value)} className="mt-1 w-full rounded-md border bg-white p-2">
          <option value="">부서 선택</option>
          {departments.map((dept) => <option key={dept.deptCd} value={dept.deptCd}>{dept.deptName} ({dept.deptCd})</option>)}
        </select>
      </label>
      {selected && <DepartmentEditor key={selected.deptCd} department={selected} departments={departments} users={users} />}
    </section>
  );
}

function DepartmentEditor({ department, departments, users }: {
  department: DepartmentItem; departments: DepartmentItem[]; users: UserProfile[];
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const save = useUpdateDepartment();
  const [scope, setScope] = useState<Scope | "">(department.notificationScope ?? "");
  const [parent, setParent] = useState(department.parentDeptCd ?? "");
  const [contactIds, setContactIds] = useState(department.notificationContactIds ?? []);
  const candidates = users.filter((user) =>
    user.isActive && user.deptCd === department.deptCd && !!user.email?.trim() && user.notifyLevel !== "none");
  const contacts = contactIds.filter((id) => candidates.some((user) => user.id === id));
  const unchanged = scope === (department.notificationScope ?? "") &&
    parent === (department.parentDeptCd ?? "") &&
    JSON.stringify([...contacts].sort((a, b) => a - b)) === JSON.stringify(department.notificationContactIds ?? []);

  const submit = async () => {
    try {
      const updated = await save.mutateAsync({ deptCd: department.deptCd, data: {
        notificationScope: scope || null, parentDeptCd: parent || null, notificationContactIds: contacts,
      } });
      queryClient.setQueryData<DepartmentItem[]>(getListDepartmentsQueryKey(), (all) =>
        all?.map((dept) => dept.deptCd === updated.deptCd ? updated : dept));
      void queryClient.invalidateQueries({ queryKey: getListDepartmentsQueryKey() });
      toast({ title: "부서 DM 설정을 저장했습니다." });
    } catch (error) {
      const message = (error as { data?: { error?: string } })?.data?.error;
      toast({ title: message ?? "부서 DM 설정을 저장하지 못했습니다.", variant: "destructive" });
    }
  };
  return (
    <div className="rounded-xl border p-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">기본 수신 범위
          <select value={scope} disabled={save.isPending} onChange={(e) => setScope(e.target.value as Scope | "")}
            className="mt-1 w-full rounded-md border bg-white p-2">
            <option value="">DM 기본값 없음 (채널이 있으면 채널, 없으면 팀과 하위 조직 전체)</option>
            {DEPARTMENT_DM_SCOPES.map((value) => <option key={value} value={value}>{DEPARTMENT_DM_LABELS[value]}</option>)}
          </select>
        </label>
        <label className="text-sm">상위 조직
          <select value={parent} disabled={save.isPending} onChange={(e) => setParent(e.target.value)}
            className="mt-1 w-full rounded-md border bg-white p-2">
            <option value="">없음 / 미설정</option>
            {departments.filter((dept) => dept.deptCd !== department.deptCd).map((dept) =>
              <option key={dept.deptCd} value={dept.deptCd}>{dept.deptName} ({dept.deptCd})</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">부문 전체 발송에 포함할 팀은 각 팀의 상위 조직에 해당 부문을 지정하세요. 조직도 연결은 자동으로 추정하지 않습니다.</p>
      <fieldset disabled={save.isPending}>
        <legend className="text-sm">지정 담당자</legend>
        {candidates.length > 0 ? (
          <div className="max-h-44 space-y-1 overflow-y-auto py-2">
            {candidates.map((user) => (
              <label key={user.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={contacts.includes(user.id)}
                  onChange={(e) => setContactIds((current) => e.target.checked ? [...current, user.id] : current.filter((id) => id !== user.id))} />
                {user.displayName} <span className="text-xs text-muted-foreground">({user.username})</span>
              </label>
            ))}
          </div>
        ) : <p className="mt-1 text-xs text-muted-foreground">이 부서에 이메일이 등록된 활성 알림 수신자가 없습니다.</p>}
      </fieldset>
      <Button type="button" size="sm" onClick={submit} disabled={unchanged || save.isPending || (scope === "contacts" && !contacts.length)}>
        DM 설정 저장
      </Button>
    </div>
  );
}
