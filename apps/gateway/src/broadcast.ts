import { phoneToJid, sendTracked, type Logger, type SocketLike } from "./message-handler.js";
import type { BroadcastUpdate } from "./web-client.js";

export interface BroadcastJob {
  broadcastId: string;
  message: string;
  recipients: { id: string; phone: string }[];
}

/** What the runner needs from a live WhatsApp session. */
export interface BroadcastSession {
  sock: SocketLike & { onWhatsApp?: (...jids: string[]) => Promise<{ exists: unknown; jid: string }[] | undefined> };
  sentByBot: Set<string>;
}

export interface BroadcastDeps {
  /** The connected session for a business, or null if it's not connected right now. */
  getSession: (businessId: string) => BroadcastSession | null;
  report: (update: BroadcastUpdate) => Promise<void>;
  logger: Logger;
  /** Pause between messages. Random 4–9 s by default, so it doesn't look like a bot blast. */
  delayMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultDelay = () => 4000 + Math.floor(Math.random() * 5000);
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Sends broadcasts one message at a time. One job per business at a time; jobs can be stopped. */
export class BroadcastRunner {
  private running = new Map<string, { businessId: string; stopped: boolean; done: Promise<void> }>();

  constructor(private deps: BroadcastDeps) {}

  isBusy(businessId: string) {
    return [...this.running.values()].some((j) => j.businessId === businessId);
  }

  start(businessId: string, job: BroadcastJob) {
    if (this.isBusy(businessId)) throw new Error("A broadcast is already running for this business");
    if (!this.deps.getSession(businessId)) throw new Error("WhatsApp is not connected");
    const state = { businessId, stopped: false, done: Promise.resolve() };
    state.done = this.run(businessId, job, state).finally(() => this.running.delete(job.broadcastId));
    this.running.set(job.broadcastId, state);
    return state.done;
  }

  stop(broadcastId: string) {
    const job = this.running.get(broadcastId);
    if (!job) return false;
    job.stopped = true;
    return true;
  }

  private async report(u: BroadcastUpdate) {
    try {
      await this.deps.report(u);
    } catch (err) {
      this.deps.logger.error({ err, broadcastId: u.broadcastId }, "could not report broadcast progress");
    }
  }

  private async run(businessId: string, job: BroadcastJob, state: { stopped: boolean }) {
    const { logger } = this.deps;
    const sleep = this.deps.sleep ?? defaultSleep;
    const delay = this.deps.delayMs ?? defaultDelay;
    const base = { businessId, broadcastId: job.broadcastId };
    logger.info({ ...base, total: job.recipients.length }, "broadcast started");

    for (let i = 0; i < job.recipients.length; i++) {
      if (state.stopped) {
        await this.report({ ...base, finished: "stopped" });
        logger.info(base, "broadcast stopped");
        return;
      }
      const session = this.deps.getSession(businessId);
      if (!session) {
        await this.report({ ...base, finished: "failed", error: "WhatsApp got disconnected during the broadcast" });
        return;
      }

      const r = job.recipients[i];
      let jid = phoneToJid(r.phone);
      try {
        if (session.sock.onWhatsApp) {
          const [check] = (await session.sock.onWhatsApp(jid)) ?? [];
          if (!check?.exists) {
            await this.report({ ...base, recipientId: r.id, status: "not_on_whatsapp" });
            continue; // nothing was sent, so no pause needed
          }
          jid = check.jid || jid;
        }
        await sendTracked(session, jid, job.message);
        await this.report({ ...base, recipientId: r.id, status: "sent", jid });
      } catch (err) {
        await this.report({ ...base, recipientId: r.id, status: "failed", error: (err as Error).message });
      }
      if (i < job.recipients.length - 1) await sleep(delay());
    }
    await this.report({ ...base, finished: "done" });
    logger.info(base, "broadcast finished");
  }
}
