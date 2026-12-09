import pino from "pino";
import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";
import { SessionManager } from "./session-manager.js";
import { HttpWebClient } from "./web-client.js";

const config = loadConfig();
const logger = pino({ level: config.logLevel });

const manager = new SessionManager({
  authDir: config.authDir,
  web: new HttpWebClient(config.webUrl, config.secret),
  logger,
});

const app = buildServer({ manager, secret: config.secret });

async function main() {
  await app.listen({ port: config.port, host: config.host });
  logger.info(`JARVIS WhatsApp gateway listening on :${config.port} → ${config.webUrl}`);
  await manager.restoreAll();
}

async function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  await manager.shutdown();
  await app.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

main().catch((err) => {
  logger.error({ err }, "gateway failed to start");
  process.exit(1);
});
