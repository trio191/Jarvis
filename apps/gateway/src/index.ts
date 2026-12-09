import pino from "pino";
import { loadConfig } from "./config.js";
import { BroadcastRunner } from "./broadcast.js";
import { buildServer } from "./server.js";
import { SessionManager } from "./session-manager.js";
import { HttpWebClient } from "./web-client.js";

const config = loadConfig();
const logger = pino({ level: config.logLevel });

const web = new HttpWebClient(config.webUrl, config.secret);
const manager = new SessionManager({ authDir: config.authDir, web, logger });
const broadcasts = new BroadcastRunner({
  getSession: (businessId) => manager.liveSession(businessId),
  report: (update) => web.broadcastUpdate(update),
  logger,
});

const app = buildServer({ manager, secret: config.secret, broadcasts });

async function listen() {
  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    // Machines without IPv6 can't bind "::" — fall back to IPv4 only.
    if ((err as NodeJS.ErrnoException).code !== "EAFNOSUPPORT" || config.host !== "::") throw err;
    logger.warn("IPv6 not available, listening on IPv4 only");
    await app.listen({ port: config.port, host: "0.0.0.0" });
  }
}

async function main() {
  await listen();
  logger.info(`JARVIS WhatsApp gateway listening on :${config.port} → ${config.webUrl}`);
  await manager.restoreAll();
}

async function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  setTimeout(() => process.exit(0), 3000).unref(); // never hang on exit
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
