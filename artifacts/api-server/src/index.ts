import app from "./app";
import { logger } from "./lib/logger";
import { initializeSsoStorage } from "./lib/sso";
import { correctAsanUsersOnce } from "./lib/correctAsanUsers";
import { mapDepartmentTreeOnce } from "./lib/mapDepartmentTree";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

await initializeSsoStorage();
await correctAsanUsersOnce();
await mapDepartmentTreeOnce();

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});
