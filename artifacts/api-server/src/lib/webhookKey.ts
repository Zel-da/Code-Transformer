import { createHmac } from "node:crypto";

// 수산톡 버튼 콜백 HMAC 서명 키.
// 예전에는 .replit 설정 파일에 평문으로 들어 있던 NCR_WEBHOOK_SECRET 을 썼으나,
// 저장소(Git)에 노출되어 폐기했다. 지금은 Replit Secrets 에 보관된 세션 비밀값에서
// 용도별 키를 파생해 쓴다. 키를 교체하려면 라벨의 버전(v2)을 올리면 된다.
const LABEL = "ncr-webhook-hmac-v2";

export function getWebhookSigningKey(): string {
  const base = process.env.JWT_SECRET ?? process.env.SESSION_SECRET ?? "";
  if (!base) return "";
  return createHmac("sha256", base).update(LABEL).digest("hex");
}
