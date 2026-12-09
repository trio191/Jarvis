import { mkdir, readdir, rm } from "node:fs/promises";
import Database from "better-sqlite3";
import path from "node:path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useSqliteAuthState,
  type AuthenticationState,
  type WAMessage,
} from "baileys";
import type { Logger as PinoLogger } from "pino";
import QRCode from "qrcode";
import type { MediaDeps } from "./media.js";
import { handleUpsert, phoneToJid, sendTracked, userPart, type Logger, type SocketLike } from "./message-handler.js";
import type { WebClient } from "./web-client.js";

export type SessionStatus = "disconnected" | "connecting" | "qr" | "connected";

export interface StatusView {
  status: SessionStatus;
  qr: string | null;
  phone: string | null;
  name: string | null;
  /** Why the last attempt failed, shown in the dashboard. */
  error: string | null;
}

/** Event surface used from the Baileys socket. */
export interface ManagedSocket extends SocketLike {
  onWhatsApp?: (...jids: string[]) => Promise<{ exists: unknown; jid: string }[] | undefined>;
  ev: {
    on(event: "connection.update", cb: (u: { connection?: string; qr?: string; lastDisconnect?: { error?: Error } }) => void): void;
    on(event: "creds.update", cb: () => void): void;
    on(event: "messages.upsert", cb: (e: { messages: WAMessage[]; type: string }) => void): void;
  };
  user?: { id: string; lid?: string; name?: string } | undefined;
  groupMetadata?: (jid: string) => Promise<{ subject: string }>;
  logout(): Promise<void>;
  end(error: Error | undefined): Promise<void> | void;
}

export interface AuthStore {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  close: () => void;
}

export interface SessionManagerDeps {
  authDir: string;
  web: WebClient;
  logger: Logger & { child?: (b: object) => unknown };
  /** Injected in tests; defaults to a real Baileys socket. */
  createSocket?: (auth: AuthenticationState, businessId: string) => Promise<ManagedSocket>;
  /** Injected in tests; defaults to Baileys' SQLite auth store (one file per business). */
  openAuth?: (businessId: string) => Promise<AuthStore>;
  reconnectDelayMs?: (attempt: number) => number;
  /** Give up if no QR / connection appears within this time. */
  connectTimeoutMs?: number;
  /** Override media handling (tests). Defaults to downloading through Baileys. */
  media?: MediaDeps | null;
}

interface Session {
  sock: ManagedSocket | null;
  auth: AuthStore | null;
  status: SessionStatus;
  qr: string | null;
  attempts: number;
  stopping: boolean;
  sentByBot: Set<string>;
  watchdog?: NodeJS.Timeout;
}

const VERSION_TIMEOUT_MS = 6000;

/** Resolve with `fallback` if the promise takes too long (Baileys' version fetch has no timeout of its own). */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms).unref())]);
}

const statusCode = (err: unknown) => (err as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

/** Keeps one WhatsApp connection per business alive and routes their messages to the AI engine. */
export class SessionManager {
  private sessions = new Map<string, Session>();
  private lastErrors = new Map<string, string>();
  private version: Promise<[number, number, number] | undefined> | undefined;

  constructor(private deps: SessionManagerDeps) {}

  private dbPath(businessId: string) {
    return path.join(this.deps.authDir, `${businessId}.db`);
  }

  private async openAuth(businessId: string): Promise<AuthStore> {
    if (this.deps.openAuth) return this.deps.openAuth(businessId);
    await mkdir(this.deps.authDir, { recursive: true });
    // Open the database here and hand it to Baileys. If Baileys imports better-sqlite3 itself, the
    // import can fail when npm places the two packages in different node_modules folders (npm 12).
    const db = new Database(this.dbPath(businessId));
    const store = await useSqliteAuthState({ dbPath: this.dbPath(businessId), database: db });
    return {
      ...store,
      close: () => {
        store.close();
        if (db.open) db.close();
      },
    };
  }

  private async createSocket(auth: AuthenticationState, businessId: string): Promise<ManagedSocket> {
    if (this.deps.createSocket) return this.deps.createSocket(auth, businessId);
    // Fetched from raw.githubusercontent.com, which can hang on some networks. On timeout or
    // failure we fall back to the version bundled with Baileys.
    this.version ??= withTimeout(
      fetchLatestBaileysVersion()
        .then((v) => v.version as [number, number, number])
        .catch(() => undefined),
      VERSION_TIMEOUT_MS,
      undefined,
    );
    const version = await this.version;
    this.deps.logger.info({ businessId, version: version?.join(".") ?? "bundled default" }, "creating whatsapp socket");
    const logger = (this.deps.logger.child?.({ businessId, module: "baileys" }) ?? this.deps.logger) as PinoLogger;
    return makeWASocket({
      auth,
      logger: logger as never,
      browser: Browsers.macOS("JARVIS"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      ...(version ? { version } : {}),
    }) as unknown as ManagedSocket;
  }

  status(businessId: string): StatusView {
    const s = this.sessions.get(businessId);
    if (!s) return { status: "disconnected", qr: null, phone: null, name: null, error: this.lastErrors.get(businessId) ?? null };
    const phone = s.status === "connected" ? (s.sock?.user?.id.split(":")[0].split("@")[0] ?? null) : null;
    return { status: s.status, qr: s.status === "qr" ? s.qr : null, phone, name: s.sock?.user?.name ?? null, error: null };
  }

  list() {
    return [...this.sessions.keys()].map((id) => ({ businessId: id, ...this.status(id) }));
  }

  /** Begin connecting (shows a QR for a new number, or reconnects a saved login). */
  async start(businessId: string): Promise<StatusView> {
    const existing = this.sessions.get(businessId);
    if (existing && existing.status !== "disconnected") return this.status(businessId);
    const session: Session = existing ?? {
      sock: null,
      auth: null,
      status: "connecting",
      qr: null,
      attempts: 0,
      stopping: false,
      sentByBot: new Set(),
    };
    session.status = "connecting";
    session.stopping = false;
    this.lastErrors.delete(businessId);
    this.sessions.set(businessId, session);
    this.deps.logger.info({ businessId }, "starting whatsapp session");
    try {
      await this.connect(businessId, session);
    } catch (err) {
      this.deps.logger.error({ err, businessId }, "could not start whatsapp session");
      await this.fail(businessId, `Could not start WhatsApp: ${(err as Error).message}`);
    }
    return this.status(businessId);
  }

  /** Stop a session that never logged in and remember why, for the dashboard. */
  private async fail(businessId: string, reason: string) {
    await this.destroy(businessId);
    this.lastErrors.set(businessId, reason);
  }

  private armWatchdog(businessId: string, session: Session) {
    clearTimeout(session.watchdog);
    const ms = this.deps.connectTimeoutMs ?? 45_000;
    session.watchdog = setTimeout(() => {
      if (this.sessions.get(businessId) !== session || session.status !== "connecting") return;
      this.deps.logger.warn({ businessId, ms }, "no QR or connection from WhatsApp in time");
      void this.fail(businessId, "WhatsApp did not respond. Check your internet connection (or VPN / firewall) and try again.");
    }, ms);
    session.watchdog.unref?.();
  }

  private async connect(businessId: string, session: Session) {
    session.auth ??= await this.openAuth(businessId);
    const auth = session.auth;
    this.armWatchdog(businessId, session);
    const sock = await this.createSocket(auth.state, businessId);
    session.sock = sock;
    const log = this.deps.logger;
    log.info({ businessId }, "socket created — waiting for QR or login");

    sock.ev.on("creds.update", () => void auth.saveCreds());

    sock.ev.on("connection.update", async (update) => {
      if (session.sock !== sock) return; // event from an old socket
      if (update.qr) {
        const image = await QRCode.toDataURL(update.qr, { margin: 1, width: 320 });
        // The socket may have connected or been replaced while the image was rendering.
        if (session.sock === sock && session.status !== "connected") {
          clearTimeout(session.watchdog);
          session.qr = image;
          session.status = "qr";
          log.info({ businessId }, "QR ready — scan it from the dashboard");
        }
      }
      if (update.connection === "open") {
        clearTimeout(session.watchdog);
        session.status = "connected";
        session.qr = null;
        session.attempts = 0;
        log.info({ businessId, user: sock.user?.id }, "whatsapp connected");
      }
      if (update.connection === "close") {
        const code = statusCode(update.lastDisconnect?.error);
        session.sock = null;
        if (session.stopping) return;
        if (code === DisconnectReason.loggedOut) {
          log.warn({ businessId }, "logged out from phone — removing session");
          await this.destroy(businessId);
          return;
        }
        // A login that was never completed (QR expired) waits for the owner to click Connect again.
        if (!auth.state.creds.registered && code !== DisconnectReason.restartRequired) {
          log.info({ businessId, code, err: update.lastDisconnect?.error?.message }, "login not completed");
          // WhatsApp uses the same code (408) for "QR expired" and "could not connect at all".
          const qrWasShown = session.qr !== null;
          await this.fail(
            businessId,
            qrWasShown && code === DisconnectReason.timedOut
              ? "The QR code expired before it was scanned. Click Generate QR code to try again."
              : qrWasShown
                ? `WhatsApp closed the connection (${update.lastDisconnect?.error?.message ?? `code ${code ?? "unknown"}`}). Try again.`
                : `Could not reach WhatsApp (${update.lastDisconnect?.error?.message ?? `code ${code ?? "unknown"}`}). Check your internet connection, VPN or firewall and try again.`,
          );
          return;
        }
        session.status = "connecting";
        session.attempts += 1;
        const delay = code === DisconnectReason.restartRequired ? 0 : (this.deps.reconnectDelayMs ?? defaultBackoff)(session.attempts);
        log.warn({ businessId, code, delay }, "connection closed — reconnecting");
        setTimeout(() => {
          if (!session.stopping && this.sessions.get(businessId) === session) {
            this.connect(businessId, session).catch((err) => log.error({ err, businessId }, "reconnect failed"));
          }
        }, delay);
      }
    });

    const media: MediaDeps | undefined =
      this.deps.media === null
        ? undefined
        : (this.deps.media ?? {
            download: (msg) =>
              downloadMediaMessage(msg, "buffer", {}, {
                logger: log as never,
                // Asks WhatsApp to re-upload media whose download link has expired.
                reuploadRequest: (m: WAMessage) => (sock as unknown as { updateMediaMessage: (m: WAMessage) => Promise<WAMessage> }).updateMediaMessage(m),
              }) as Promise<Buffer>,
          });
    const groupNames = new Map<string, string>();
    const groupName = async (jid: string) => {
      if (!groupNames.has(jid) && sock.groupMetadata) groupNames.set(jid, (await sock.groupMetadata(jid)).subject);
      return groupNames.get(jid) ?? "";
    };
    // Our own ids: phone-number JID and LID, from the socket and from the saved login (the LID is
    // sometimes only in creds.me). Group mentions can use either.
    const botIds = () => {
      const me = (auth.state.creds as { me?: { id?: string; lid?: string } }).me;
      const ids = [sock.user?.id, sock.user?.lid, me?.id, me?.lid].filter((x): x is string => !!x).map(userPart);
      return [...new Set(ids)];
    };
    sock.ev.on("messages.upsert", (event) => {
      void handleUpsert(event, { businessId, sock, web: this.deps.web, sentByBot: session.sentByBot, logger: log, media, botIds, groupName });
    });
  }

  /** The live socket + echo tracker of a connected business (used by broadcasts). */
  liveSession(businessId: string) {
    const session = this.sessions.get(businessId);
    if (!session?.sock || session.status !== "connected") return null;
    return { sock: session.sock, sentByBot: session.sentByBot };
  }

  /** Send a message from the dashboard (owner reply). */
  async send(businessId: string, to: string, text: string) {
    const session = this.sessions.get(businessId);
    if (!session?.sock || session.status !== "connected") throw new Error("WhatsApp is not connected");
    await sendTracked({ sock: session.sock, sentByBot: session.sentByBot }, phoneToJid(to), text);
  }

  /** Unlink the device and delete the saved login. */
  async logout(businessId: string): Promise<StatusView> {
    const session = this.sessions.get(businessId);
    if (session?.sock) {
      session.stopping = true;
      await session.sock.logout().catch(() => undefined);
    }
    await this.destroy(businessId);
    return this.status(businessId);
  }

  private async destroy(businessId: string) {
    const session = this.sessions.get(businessId);
    if (session) {
      session.stopping = true;
      clearTimeout(session.watchdog);
      try {
        await session.sock?.end(undefined);
      } catch {
        // already closed
      }
      session.auth?.close();
    }
    this.sessions.delete(businessId);
    if (!this.deps.openAuth) {
      for (const suffix of ["", "-wal", "-shm"]) await rm(`${this.dbPath(businessId)}${suffix}`, { force: true });
    }
  }

  /** On boot, reconnect every business that has a saved login. */
  async restoreAll() {
    await mkdir(this.deps.authDir, { recursive: true });
    const files = (await readdir(this.deps.authDir)).filter((f) => /^[0-9a-f-]{36}\.db$/i.test(f));
    for (const file of files) {
      const businessId = file.replace(/\.db$/, "");
      try {
        const auth = await this.openAuth(businessId);
        if (!auth.state.creds.registered) {
          auth.close();
          await this.destroy(businessId);
          continue;
        }
        this.sessions.set(businessId, { sock: null, auth, status: "connecting", qr: null, attempts: 0, stopping: false, sentByBot: new Set() });
        await this.connect(businessId, this.sessions.get(businessId)!);
        this.deps.logger.info({ businessId }, "restoring session");
      } catch (err) {
        this.deps.logger.error({ err, businessId }, "failed to restore session");
      }
    }
  }

  async shutdown() {
    for (const [, session] of this.sessions) {
      session.stopping = true;
      clearTimeout(session.watchdog);
      try {
        await session.sock?.end(undefined);
      } catch {
        // ignore
      }
      session.auth?.close();
    }
    this.sessions.clear();
  }
}

/** 2s, 4s, 8s … capped at 60s. */
export const defaultBackoff = (attempt: number) => Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6));
