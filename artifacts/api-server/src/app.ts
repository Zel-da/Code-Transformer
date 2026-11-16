import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { seedItemCodes } from "./lib/seed";
import { startSlaScheduler } from "./lib/sla-scheduler";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// CORS: 이 앱 자신의 도메인(개발·운영)과 모바일 웹 미리보기만 허용한다.
// 같은 도메인에서 오는 요청과 네이티브 앱 요청은 CORS 영향을 받지 않는다.
const allowedOriginHosts = new Set(
  [
    ...(process.env.REPLIT_DOMAINS ?? "").split(","),
    process.env.REPLIT_DEV_DOMAIN,
    process.env.REPLIT_EXPO_DEV_DOMAIN,
    ...[process.env.APP_URL, process.env.APP_BASE_URL].map((u) => {
      try { return u ? new URL(u).host : ""; } catch { return ""; }
    }),
  ].map((h) => (h ?? "").trim().toLowerCase()).filter(Boolean),
);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      let host = "";
      try { host = new URL(origin).host.toLowerCase(); } catch { /* invalid origin */ }
      callback(null, allowedOriginHosts.has(host) || (process.env.NODE_ENV !== "production" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)));
    },
  }),
);

// 기본 보안 헤더 (API 응답)
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  });
  next();
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

seedItemCodes().catch((err) => logger.error({ err }, "Seed failed"));
startSlaScheduler();

export default app;
