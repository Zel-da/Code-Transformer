import { eq, inArray, desc, and } from "drizzle-orm";
import { createHmac } from "node:crypto";
import { db, usersTable, departmentsTable, reportCommentsTable } from "@workspace/db";
import type { NonConformityReport } from "@workspace/db";
import {
  sendChannelNotice,
  sendSushantalkMessage,
  sendBulkDm,
  isPatConfigured,
  type SendBulkOptions,
  type MessageAction,
} from "./sushantalk.js";
import { logger as rootLogger } from "./logger.js";
import { resolveDepartmentNotices } from "./departmentNotification.js";
import { getWebhookSigningKey } from "./webhookKey.js";

type QcStatus = "OPEN" | "IN_REVIEW" | "PENDING_COLLAB" | "RESOLVED" | "APPROVED" | "ERP_SYNCED";
type UserRole = "admin" | "worker" | "reviewer" | "approver" | "collaborator";
type EmailRecipient = { toEmail: string };

function uniqueDmRecipients(recipients: EmailRecipient[], excluded: EmailRecipient[] = []): EmailRecipient[] {
  const normalize = ({ toEmail }: EmailRecipient) => toEmail.trim().toLowerCase();
  const seen = new Set(excluded.map(normalize));
  return recipients.flatMap((recipient) => {
    const toEmail = normalize(recipient);
    if (!toEmail || seen.has(toEmail)) return [];
    seen.add(toEmail);
    return [{ toEmail }];
  });
}

function sendDmBatches(options: SendBulkOptions, log: Pick<typeof rootLogger, "info" | "warn">): Promise<boolean>[] {
  const batches: Promise<boolean>[] = [];
  for (let i = 0; i < options.recipients.length; i += 100) {
    batches.push(sendBulkDm({ ...options, recipients: options.recipients.slice(i, i + 100) })
      .then(({ sent, failed }) => {
        log.info({ sent, failed }, "Sushantalk DM batch result");
        return sent > 0;
      })
      .catch((err) => {
        log.warn({ err }, "Sushantalk DM batch failed");
        return false;
      }));
  }
  return batches;
}


/**
 * 상태별 역할 기반 라우팅 매핑 (業務要件)
 *
 * OPEN          → QC담당자(reviewer/approver) = To,  구매/생산팀장(admin) = CC
 * IN_REVIEW     → 등록자(귀책부서 채널) = To,     QC(reviewer/approver) = CC
 * PENDING_COLLAB → @tagged 담당자 = To (자동 조회)
 * RESOLVED      → 승인자(approver) = To,             QC/admin = CC
 * APPROVED      → RPA담당자(admin) = To,              등록자(귀책부서 채널)+QC = CC
 * ERP_SYNCED    → 등록자(귀책부서 채널)+QC = To
 */
const STATUS_ROUTING: Record<QcStatus, { toRoles: UserRole[]; ccRoles: UserRole[] }> = {
  OPEN:           { toRoles: ["reviewer", "approver"], ccRoles: ["admin"] },
  IN_REVIEW:      { toRoles: [],                       ccRoles: ["reviewer", "approver"] },
  PENDING_COLLAB: { toRoles: [],                       ccRoles: [] },
  RESOLVED:       { toRoles: ["approver"],              ccRoles: ["reviewer", "admin"] },
  APPROVED:       { toRoles: ["admin"],                 ccRoles: ["reviewer", "approver"] },
  ERP_SYNCED:     { toRoles: ["reviewer", "approver"], ccRoles: [] },
};

const STATUS_LABELS: Record<QcStatus, string> = {
  OPEN:           "부적합 접수",
  IN_REVIEW:      "QC 검토 시작",
  PENDING_COLLAB: "협업 요청",
  RESOLVED:       "조치 완료",
  APPROVED:       "승인 완료",
  ERP_SYNCED:     "ERP 등록 완료",
};

const BOT_NAME = "부적합 보고 시스템";
const ROOM_NAME = "🔔 NCR 알림";

// ────────────────────────────────────────────────────────────────
// Message builders
// ────────────────────────────────────────────────────────────────

/**
 * To 수신자 메시지에 포함할 인터랙티브 버튼 목록 생성.
 * HMAC 서명으로 위변조를 방지한다.
 * 버튼 없는 상태(IN_REVIEW, ERP_SYNCED)는 빈 배열 반환.
 */
function buildToActions(
  report: NonConformityReport,
  to: QcStatus,
  appUrl: string,
): MessageAction[] {
  const secret = getWebhookSigningKey();
  if (!secret) return [];

  const reportId = report.id;
  const callbackUrl = `${appUrl}/api/webhooks/ncr-action`;
  const viewBtn: MessageAction = {
    id: "view",
    label: "🔗 QC 분석 바로가기",
    value: `${appUrl}/qc/${reportId}`,
    style: "default",
    type: "url",
  };

  function postback(targetStatus: QcStatus, label: string, style: MessageAction["style"]): MessageAction {
    const sig = createHmac("sha256", secret)
      .update(`${reportId}:${targetStatus}`)
      .digest("hex")
      .slice(0, 10);
    return {
      id: targetStatus.toLowerCase(),
      label,
      value: `${targetStatus}:${reportId}:${sig}`,
      style,
      type: "postback",
      callbackUrl,
    };
  }

  switch (to) {
    case "OPEN":
      return [postback("IN_REVIEW", "🔍 검토 시작", "primary"), viewBtn];
    case "RESOLVED":
      return [
        postback("APPROVED", "✅ 승인", "primary"),
        postback("IN_REVIEW", "↩️ 반려", "danger"),
        viewBtn,
      ];
    case "APPROVED":
      return [postback("ERP_SYNCED", "🖥️ ERP 등록 완료", "primary"), viewBtn];
    case "PENDING_COLLAB":
      return [postback("IN_REVIEW", "✅ 확인 완료", "primary"), viewBtn];
    default:
      return [viewBtn];
  }
}

function buildToMessage(report: NonConformityReport, to: QcStatus, appUrl: string): string {
  const label = STATUS_LABELS[to] ?? to;
  const ncr = report.ncrNumber ?? `#${report.id}`;
  const link = `${appUrl}/qc/${report.id}`;
  const lines: string[] = [`[${label}] ${ncr}`];
  lines.push(`품목: ${report.itemCode}`);
  if (report.processName) lines.push(`공정: ${report.processName}`);
  if (report.registrantName) lines.push(`등록자: ${report.registrantName}`);
  if (report.actionDirection) lines.push(`조치 방향: ${report.actionDirection}`);
  lines.push(`링크: ${link}`);
  return lines.join("\n");
}

function buildCcMessage(
  report: NonConformityReport,
  from: QcStatus | null,
  to: QcStatus,
  appUrl: string,
): string {
  const ncr = report.ncrNumber ?? `#${report.id}`;
  const link = `${appUrl}/qc/${report.id}`;
  const fromLabel = from ? (STATUS_LABELS[from] ?? from) : "신규";
  const toLabel = STATUS_LABELS[to] ?? to;
  return `[참조] ${ncr} 상태 변경: ${fromLabel} → ${toLabel}\n품목: ${report.itemCode}\n링크: ${link}`;
}

// ────────────────────────────────────────────────────────────────
// Dept channel helper (cached per call)
// ────────────────────────────────────────────────────────────────

async function getDeptChannel(
  deptCd: string,
  cache: Map<string, string | null>,
): Promise<string | null> {
  if (cache.has(deptCd)) return cache.get(deptCd)!;
  const [dept] = await db
    .select({ channelName: departmentsTable.sushantalkChannelName })
    .from(departmentsTable)
    .where(eq(departmentsTable.deptCd, deptCd));
  const channelName = dept?.channelName ?? null;
  cache.set(deptCd, channelName);
  return channelName;
}

// ────────────────────────────────────────────────────────────────
// Fetch tagged users from latest PENDING_COLLAB comment
// ────────────────────────────────────────────────────────────────

async function fetchTaggedUserIds(reportId: number): Promise<number[]> {
  const [comment] = await db
    .select({ taggedUserIds: reportCommentsTable.taggedUserIds })
    .from(reportCommentsTable)
    .where(
      and(
        eq(reportCommentsTable.reportId, reportId),
      ),
    )
    .orderBy(desc(reportCommentsTable.createdAt))
    .limit(1);

  return comment?.taggedUserIds ?? [];
}

// ────────────────────────────────────────────────────────────────
// Main notification dispatcher
// ────────────────────────────────────────────────────────────────

/**
 * 상태 전이 시 지능형 알림 발송.
 *
 * PAT 토큰 설정 시 (SUSHANTALK_BASE_URL + SUSHANTALK_PAT_TOKEN):
 *   → 이메일이 등록된 사용자에게 개인 DM 직접 발송
 *   → 이메일 미등록 사용자는 설정된 부서 채널에 API로 발송
 *   → 귀책부서 공지도 같은 API를 사용하며, 부서 웹훅으로 대체하지 않음
 *
 * - To 수신자 (notifyLevel='to')  : 상세 메시지 수신
 * - CC 수신자 (notifyLevel='cc')  : 요약(참조) 메시지 수신
 * - notifyLevel='none'             : 알림 차단
 */
export async function notifyStatusTransition(opts: {
  report: NonConformityReport;
  from: QcStatus | null;
  to: QcStatus;
  taggedUserIds?: number[];
}): Promise<{ sentAt: Date | null; channel: string | null }> {
  const { report, from, to } = opts;
  const appUrl = process.env.APP_URL ?? "https://your-app.replit.app";
  const log = rootLogger.child({ fn: "notifyStatusTransition", reportId: report.id, to });
  const deptCache = new Map<string, string | null>();
  const usePat = isPatConfigured();

  try {
    const toMsg = buildToMessage(report, to, appUrl);
    const ccMsg = buildCcMessage(report, from, to, appUrl);

    // ── PAT 모드: 개인 DM 수신자 목록 ─────────────────────────
    const dmTo: EmailRecipient[] = [];
    const dmCc: EmailRecipient[] = [];

    // ── 부서 채널 수신자 ────────────────────────────────
    const channelMap = new Map<string, { hasTo: boolean; hasCC: boolean }>();

    function accChannel(channelName: string | null, isTo: boolean) {
      if (!channelName) return;
      const e = channelMap.get(channelName) ?? { hasTo: false, hasCC: false };
      if (isTo) e.hasTo = true;
      else e.hasCC = true;
      channelMap.set(channelName, e);
    }

    // ── 1. Resolve role-based recipients ───────────────────────
    const routing = STATUS_ROUTING[to];
    const allRoles = [...new Set([...routing.toRoles, ...routing.ccRoles])];

    if (allRoles.length > 0) {
      const activeUsers = await db
        .select({
          id: usersTable.id,
          role: usersTable.role,
          deptCd: usersTable.deptCd,
          email: usersTable.email,
          notifyLevel: usersTable.notifyLevel,
        })
        .from(usersTable)
        .where(eq(usersTable.isActive, true));

      const eligible = activeUsers.filter(
        (u) => allRoles.includes(u.role as UserRole) && u.notifyLevel !== "none",
      );

      for (const u of eligible) {
        const isTo =
          routing.toRoles.includes(u.role as UserRole) && u.notifyLevel === "to";
        const isCc =
          !isTo &&
          (routing.ccRoles.includes(u.role as UserRole) ||
            (routing.toRoles.includes(u.role as UserRole) && u.notifyLevel === "cc"));

        if (!isTo && !isCc) continue;

        if (usePat && u.email) {
          // 개인 DM 대상
          if (isTo) dmTo.push({ toEmail: u.email });
          else dmCc.push({ toEmail: u.email });
        } else {
          // 개인 DM 수신 주소가 없으면 부서 채널로 발송
          if (!u.deptCd) continue;
          accChannel(await getDeptChannel(u.deptCd, deptCache), isTo);
        }
      }
    }

    // ── 2. PENDING_COLLAB: tagged user 자동 조회 ───────────────
    if (to === "PENDING_COLLAB") {
      const taggedIds = opts.taggedUserIds?.length
        ? opts.taggedUserIds
        : await fetchTaggedUserIds(report.id);

      if (taggedIds.length > 0) {
        const taggedUsers = await db
          .select({
            id: usersTable.id,
            deptCd: usersTable.deptCd,
            email: usersTable.email,
            notifyLevel: usersTable.notifyLevel,
          })
          .from(usersTable)
          .where(inArray(usersTable.id, taggedIds));

        for (const u of taggedUsers) {
          if (u.notifyLevel === "none") continue;
          const isTo = u.notifyLevel === "to";
          if (usePat && u.email) {
            if (isTo) dmTo.push({ toEmail: u.email });
            else dmCc.push({ toEmail: u.email });
          } else {
            if (!u.deptCd) continue;
            accChannel(await getDeptChannel(u.deptCd, deptCache), isTo);
          }
        }
      }
    }

    // ── 3. 귀책부서 라우팅 ──────────────────────────────────
    if (report.deptCd && (to === "IN_REVIEW" || to === "APPROVED" || to === "ERP_SYNCED")) {
      const isTo = to !== "APPROVED";
      for (const { deptCd, notice } of await resolveDepartmentNotices(report)) {
        if (notice.kind === "channel") accChannel(notice.channelName, isTo);
        if (notice.kind === "dm") {
          if (!usePat || !notice.emails.length) {
            log.warn({ deptCd, scope: notice.scope }, "Department DM skipped: no API configuration or eligible recipients");
          } else {
            (isTo ? dmTo : dmCc).push(...notice.emails.map((toEmail) => ({ toEmail })));
          }
        }
      }
    }

    // ── 4. Dispatch ──────────────────────────────────────────
    const dispatches: Promise<unknown>[] = [];
    let dmSent = false;
    if (usePat) {
      const toRecipients = uniqueDmRecipients(dmTo);
      const ccRecipients = uniqueDmRecipients(dmCc, toRecipients);
      const toActions = toRecipients.length ? buildToActions(report, to, appUrl) : [];
      dispatches.push(Promise.all([
        ...sendDmBatches({ recipients: toRecipients, content: toMsg, botName: BOT_NAME, roomName: ROOM_NAME,
          actions: toActions.length ? toActions : undefined }, log),
        ...sendDmBatches({ recipients: ccRecipients, content: ccMsg, botName: BOT_NAME, roomName: ROOM_NAME }, log),
      ]).then((sent) => { dmSent = sent.some(Boolean); }));
    }

    // 4b. 부서 채널 공지는 수산톡 API로만 발송한다.
    let departmentChannelSent = false;
    for (const [channelName, { hasTo }] of channelMap) {
      dispatches.push(sendChannelNotice({ channelName, content: hasTo ? toMsg : ccMsg, botName: BOT_NAME })
        .then((sent) => {
          if (sent) departmentChannelSent = true;
          else log.warn({ channelName }, "Department channel notice skipped: Sushantalk API not configured");
        })
        .catch((err) => log.warn({ err, channelName }, "Department channel notice failed")));
    }
    await Promise.all(dispatches);

    // ── 5. Main QC/lab channel for key status transitions ─────
    let mainChannelSent = false;
    if (to === "OPEN" || to === "APPROVED" || to === "ERP_SYNCED") {
      const channel = report.productType === "개발" ? "lab" : "qc";
      await sendSushantalkMessage(channel, toMsg).catch((e) =>
        log.warn({ e, channel }, "main channel failed"),
      );
      mainChannelSent = true;
      log.info({ channel, to }, "main channel notified");
    }

    const anySent = mainChannelSent || departmentChannelSent || dmSent;
    const sentAt = anySent ? new Date() : null;
    return { sentAt, channel: report.productType === "개발" ? "lab" : "qc" };
  } catch (err) {
    log.error({ err }, "notifyStatusTransition failed (non-fatal)");
    return { sentAt: null, channel: null };
  }
}

// ────────────────────────────────────────────────────────────────
// SLA 초과 잠금 알림
// ────────────────────────────────────────────────────────────────

/**
 * SLA 24시간 초과로 보고서가 잠금 처리될 때 호출.
 * QC/lab 채널 + 귀책부서 채널 + (PAT 설정 시) reviewer/approver 개인 DM
 */
export async function notifySlaLocked(report: NonConformityReport): Promise<void> {
  const appUrl = process.env.APP_URL ?? "https://your-app.replit.app";
  const log = rootLogger.child({ fn: "notifySlaLocked", reportId: report.id });
  const ncr = report.ncrNumber ?? `#${report.id}`;
  const link = `${appUrl}/qc/${report.id}`;
  const msg = [
    `[⏰ SLA 초과 잠금] ${ncr}`,
    `품목: ${report.itemCode}`,
    report.processName ? `공정: ${report.processName}` : null,
    report.registrantName ? `등록자: ${report.registrantName}` : null,
    `접수 후 24시간이 경과하여 보고서가 잠금 처리되었습니다.`,
    `링크: ${link}`,
  ].filter(Boolean).join("\n");

  try {
    const usePat = isPatConfigured();
    const dispatches: Promise<unknown>[] = [];

    // 1. QC/lab 메인 채널
    const channel = report.productType === "개발" ? "lab" : "qc";
    dispatches.push(
      sendSushantalkMessage(channel, msg).catch((e) =>
        log.warn({ e }, "SLA channel notify failed"),
      ),
    );

    // 2. 귀책부서 알림
    const notices = await resolveDepartmentNotices(report);
    const channelNames = new Set<string>();
    for (const { deptCd, notice } of notices) {
      if (notice.kind === "channel") channelNames.add(notice.channelName);
      if (notice.kind === "dm" && (!usePat || !notice.emails.length)) {
        log.warn({ deptCd, scope: notice.scope }, "SLA department DM skipped: no API configuration or eligible recipients");
      }
    }
    for (const channelName of channelNames) {
      dispatches.push(sendChannelNotice({ channelName, content: msg, botName: BOT_NAME })
        .then((sent) => { if (!sent) log.warn("SLA department notice skipped: Sushantalk API not configured"); })
        .catch((err) => log.warn({ err }, "SLA department channel notice failed")));
    }

    // 3. PAT 설정 시 — reviewer/approver/admin 개인 DM
    if (usePat) {
      const activeUsers = await db
        .select({
          id: usersTable.id,
          role: usersTable.role,
          email: usersTable.email,
          notifyLevel: usersTable.notifyLevel,
        })
        .from(usersTable)
        .where(eq(usersTable.isActive, true));

      const dmRecipients: EmailRecipient[] = activeUsers
        .filter(
          (u) =>
            ["reviewer", "approver", "admin"].includes(u.role) &&
            u.notifyLevel !== "none" &&
            !!u.email,
        )
        .map((u) => ({ toEmail: u.email! }));

      for (const { notice } of notices) {
        if (notice.kind === "dm") dmRecipients.push(...notice.emails.map((toEmail) => ({ toEmail })));
      }
      dispatches.push(...sendDmBatches({ recipients: uniqueDmRecipients(dmRecipients), content: msg,
        botName: BOT_NAME, roomName: ROOM_NAME }, log));
    }

    await Promise.all(dispatches);
    log.info({ ncr, channel }, "SLA locked notification sent");
  } catch (err) {
    log.error({ err }, "notifySlaLocked failed (non-fatal)");
  }
}
