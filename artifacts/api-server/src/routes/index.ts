import { Router, type IRouter } from "express";
import healthRouter from "./health";
import storageRouter from "./storage";
import reportsRouter from "./reports";
import itemsRouter from "./items";
import vendorsRouter from "./vendors";
import rpaRouter from "./rpa";
import masterRouter from "./master";
import authRouter from "./auth";
import usersRouter from "./users";
import erpRouter from "./erp";
import commentsRouter from "./comments";
import webhooksRouter from "./webhooks";
import devRouter from "./dev";
import feedbackRouter from "./feedback";
import ssoRouter from "./sso";

import { apiAccessGate } from "../middleware/apiAccessGate.js";

const router: IRouter = Router();

// 모든 API는 기본적으로 로그인 필요. 예외는 apiAccessGate 의 공개 목록만.
router.use(apiAccessGate);
router.use(healthRouter);
router.use(storageRouter);
router.use(authRouter);
router.use(ssoRouter);
router.use(usersRouter);
router.use(reportsRouter);
router.use(itemsRouter);
router.use(vendorsRouter);
router.use(rpaRouter);
router.use(masterRouter);
router.use(erpRouter);
router.use(commentsRouter);
router.use(webhooksRouter);
router.use(devRouter);
router.use(feedbackRouter);

export default router;
