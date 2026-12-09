import { timingSafeEqual } from "node:crypto";
import Fastify from "fastify";
import type { BroadcastJob, BroadcastRunner } from "./broadcast.js";
import type { SessionManager } from "./session-manager.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeEqual(a: string | undefined, b: string) {
  if (!a) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

type Manager = Pick<SessionManager, "status" | "start" | "logout" | "send" | "list">;

/** HTTP API used only by the dashboard backend, protected by a shared secret. */
export function buildServer({
  manager,
  secret,
  broadcasts,
  logger = false,
}: {
  manager: Manager;
  secret: string;
  broadcasts?: Pick<BroadcastRunner, "start" | "stop">;
  logger?: boolean | object;
}) {
  const app = Fastify({ logger, bodyLimit: 64 * 1024 });

  app.get("/health", async () => ({ ok: true, sessions: manager.list().length }));

  app.addHook("onRequest", async (req, reply) => {
    if (req.url === "/health") return;
    const header = req.headers["x-gateway-secret"];
    if (!safeEqual(Array.isArray(header) ? header[0] : header, secret)) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
  });

  app.addHook("preHandler", async (req, reply) => {
    const id = (req.params as { id?: string } | undefined)?.id;
    if (id !== undefined && !UUID.test(id)) return reply.code(400).send({ error: "Invalid business id" });
  });

  app.get("/sessions", async () => ({ sessions: manager.list() }));

  app.get<{ Params: { id: string } }>("/sessions/:id", async (req) => manager.status(req.params.id));

  app.post<{ Params: { id: string } }>("/sessions/:id/start", async (req) => manager.start(req.params.id));

  app.post<{ Params: { id: string } }>("/sessions/:id/logout", async (req) => manager.logout(req.params.id));

  app.post<{ Params: { id: string }; Body: { to?: string; text?: string } }>("/sessions/:id/send", async (req, reply) => {
    const { to, text } = req.body ?? {};
    if (!to || !text?.trim()) return reply.code(400).send({ error: "to and text are required" });
    try {
      await manager.send(req.params.id, to, text.trim());
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  app.post<{ Params: { id: string }; Body: Partial<BroadcastJob> }>("/sessions/:id/broadcasts", async (req, reply) => {
    if (!broadcasts) return reply.code(501).send({ error: "Broadcasts are not enabled" });
    const { broadcastId, message, recipients } = req.body ?? {};
    if (!broadcastId || !UUID.test(broadcastId) || !message?.trim() || !Array.isArray(recipients) || recipients.length === 0 || recipients.length > 500) {
      return reply.code(400).send({ error: "broadcastId, message and 1–500 recipients are required" });
    }
    try {
      // Runs in the background; progress is reported to the web app.
      void broadcasts.start(req.params.id, { broadcastId, message: message.trim(), recipients });
      return { ok: true };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  app.post<{ Params: { id: string; bid: string } }>("/sessions/:id/broadcasts/:bid/stop", async (req, reply) => {
    if (!broadcasts) return reply.code(501).send({ error: "Broadcasts are not enabled" });
    return broadcasts.stop(req.params.bid) ? { ok: true } : reply.code(404).send({ error: "No running broadcast with that id" });
  });

  return app;
}
