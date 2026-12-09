import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DisconnectReason } from "baileys";
import { describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/server.js";
import { SessionManager, type AuthStore } from "../src/session-manager.js";
import { FakeSocket, FakeWeb, silentLogger, waMessage } from "./fakes.js";

const BIZ = "0b6f6a0e-8a52-4a41-9c1f-1d2b3c4d5e6f";
const BIZ2 = "1c7a7b1f-9b63-4b52-8d2a-2e3c4d5e6f70";
const boom = (statusCode: number) => Object.assign(new Error("closed"), { output: { statusCode } });

async function setup() {
  const sockets: FakeSocket[] = [];
  const auths = new Map<string, AuthStore & { registered: boolean; closed: boolean }>();
  const web = new FakeWeb();
  const manager = new SessionManager({
    authDir: await mkdtemp(path.join(tmpdir(), "jarvis-")),
    web,
    logger: silentLogger,
    reconnectDelayMs: () => 0,
    openAuth: async (id) => {
      const store = auths.get(id) ?? {
        registered: false,
        closed: false,
        state: { creds: { registered: false } } as never,
        saveCreds: async () => {},
        close() {
          this.closed = true;
        },
      };
      auths.set(id, store);
      return store;
    },
    createSocket: async () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
  });
  const tick = () => new Promise((r) => setTimeout(r, 20));
  return { manager, sockets, auths, web, tick };
}

describe("SessionManager", () => {
  it("shows a QR, then connects, and routes messages to the right business", async () => {
    const { manager, sockets, web, tick } = await setup();
    expect((await manager.start(BIZ)).status).toBe("connecting");

    sockets[0].emit("connection.update", { qr: "2@abc,def" });
    await vi.waitFor(() => expect(manager.status(BIZ).status).toBe("qr"));
    const qr = manager.status(BIZ);
    expect(qr.status).toBe("qr");
    expect(qr.qr).toMatch(/^data:image\/png;base64,/);

    sockets[0].user = { id: "923001112223:5@s.whatsapp.net", name: "Rao Store" };
    sockets[0].emit("connection.update", { connection: "open" });
    await tick();
    expect(manager.status(BIZ)).toEqual({ status: "connected", qr: null, phone: "923001112223", name: "Rao Store", error: null });

    sockets[0].emit("messages.upsert", { type: "notify", messages: [waMessage({ text: "salam" })] });
    await tick();
    expect(web.incomingCalls[0].businessId).toBe(BIZ);
    expect(sockets[0].sent[0].text).toBe("Hello from JARVIS");
  });

  it("keeps businesses separate", async () => {
    const { manager, sockets, tick } = await setup();
    await manager.start(BIZ);
    await manager.start(BIZ2);
    expect(sockets).toHaveLength(2);
    sockets[0].emit("connection.update", { connection: "open" });
    await tick();
    expect(manager.status(BIZ).status).toBe("connected");
    expect(manager.status(BIZ2).status).toBe("connecting");
    expect(manager.list()).toHaveLength(2);
  });

  it("never shows a stale QR after the connection opened", async () => {
    const { manager, sockets, tick } = await setup();
    await manager.start(BIZ);
    sockets[0].emit("connection.update", { qr: "2@slow,qr" });
    sockets[0].emit("connection.update", { connection: "open" });
    await new Promise((r) => setTimeout(r, 200));
    await tick();
    expect(manager.status(BIZ).status).toBe("connected");
  });

  it("does not open a second socket when start is called twice", async () => {
    const { manager, sockets } = await setup();
    await manager.start(BIZ);
    await manager.start(BIZ);
    expect(sockets).toHaveLength(1);
  });

  it("reconnects after a dropped connection once logged in", async () => {
    const { manager, sockets, auths, tick } = await setup();
    await manager.start(BIZ);
    (auths.get(BIZ)!.state.creds as { registered: boolean }).registered = true;
    sockets[0].emit("connection.update", { connection: "open" });
    await tick();
    sockets[0].emit("connection.update", { connection: "close", lastDisconnect: { error: boom(DisconnectReason.connectionLost) } });
    await tick();
    expect(sockets).toHaveLength(2);
    sockets[1].emit("connection.update", { connection: "open" });
    await tick();
    expect(manager.status(BIZ).status).toBe("connected");
  });

  it("reconnects right after the QR scan (restart required)", async () => {
    const { manager, sockets, tick } = await setup();
    await manager.start(BIZ);
    sockets[0].emit("connection.update", { connection: "close", lastDisconnect: { error: boom(DisconnectReason.restartRequired) } });
    await tick();
    expect(sockets).toHaveLength(2);
  });

  it("explains a network failure when no QR was ever shown", async () => {
    const { manager, sockets, tick } = await setup();
    await manager.start(BIZ);
    sockets[0].emit("connection.update", { connection: "close", lastDisconnect: { error: boom(DisconnectReason.timedOut) } });
    await tick();
    expect(manager.status(BIZ).error).toMatch(/Could not reach WhatsApp/);
  });

  it("gives up when the QR expires without a scan", async () => {
    const { manager, sockets, tick } = await setup();
    await manager.start(BIZ);
    sockets[0].emit("connection.update", { qr: "2@abc" });
    await vi.waitFor(() => expect(manager.status(BIZ).status).toBe("qr"));
    sockets[0].emit("connection.update", { connection: "close", lastDisconnect: { error: boom(DisconnectReason.timedOut) } });
    await tick();
    expect(sockets).toHaveLength(1);
    expect(manager.status(BIZ).status).toBe("disconnected");
    expect(manager.status(BIZ).error).toMatch(/QR code expired/);
    // Trying again clears the old error.
    await manager.start(BIZ);
    expect(manager.status(BIZ).error).toBeNull();
  });

  it("gives up with a clear error when WhatsApp never answers (watchdog)", async () => {
    const { manager, sockets } = await setup();
    // @ts-expect-error — shorten the watchdog for the test
    manager.deps.connectTimeoutMs = 50;
    await manager.start(BIZ);
    await vi.waitFor(() => expect(manager.status(BIZ).status).toBe("disconnected"), { timeout: 1000 });
    expect(manager.status(BIZ).error).toMatch(/did not respond/);
    expect(sockets[0].ended).toBe(true);
  });

  it("reports an error instead of hanging when the socket cannot be created", async () => {
    const { manager } = await setup();
    // @ts-expect-error — make socket creation fail
    manager.deps.createSocket = async () => {
      throw new Error("network down");
    };
    const status = await manager.start(BIZ);
    expect(status).toMatchObject({ status: "disconnected", error: "Could not start WhatsApp: network down" });
  });

  it("removes the session when the owner logs out from their phone", async () => {
    const { manager, sockets, auths, tick } = await setup();
    await manager.start(BIZ);
    (auths.get(BIZ)!.state.creds as { registered: boolean }).registered = true;
    sockets[0].emit("connection.update", { connection: "close", lastDisconnect: { error: boom(DisconnectReason.loggedOut) } });
    await tick();
    expect(manager.status(BIZ).status).toBe("disconnected");
    expect(auths.get(BIZ)!.closed).toBe(true);
    expect(sockets).toHaveLength(1);
  });

  it("logs out from the dashboard and refuses to send when disconnected", async () => {
    const { manager, sockets, tick } = await setup();
    await manager.start(BIZ);
    sockets[0].emit("connection.update", { connection: "open" });
    await tick();
    await manager.send(BIZ, "923009998887", "Owner here");
    expect(sockets[0].sent[0]).toMatchObject({ jid: "923009998887@s.whatsapp.net", text: "Owner here" });

    await manager.logout(BIZ);
    expect(sockets[0].loggedOut).toBe(true);
    expect(manager.status(BIZ).status).toBe("disconnected");
    await expect(manager.send(BIZ, "923009998887", "x")).rejects.toThrow(/not connected/);
  });
});

describe("SessionManager with the real SQLite auth store", () => {
  it("creates one session database per business and removes it on logout", async () => {
    const authDir = await mkdtemp(path.join(tmpdir(), "jarvis-auth-"));
    const sockets: FakeSocket[] = [];
    const manager = new SessionManager({
      authDir,
      web: new FakeWeb(),
      logger: silentLogger,
      createSocket: async (auth) => {
        expect(auth.creds.registered).toBe(false); // fresh login → QR flow
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
    });
    await manager.start(BIZ);
    const { readdir } = await import("node:fs/promises");
    expect(await readdir(authDir)).toContain(`${BIZ}.db`);
    await manager.logout(BIZ);
    expect((await readdir(authDir)).filter((f) => f.startsWith(BIZ))).toEqual([]);
  });
});

describe("gateway HTTP API", () => {
  const secret = "s3cret-value";
  const headers = { "x-gateway-secret": secret };

  function fakeManager() {
    return {
      status: vi.fn(() => ({ status: "disconnected" as const, qr: null, phone: null, name: null, error: null })),
      start: vi.fn(async () => ({ status: "connecting" as const, qr: null, phone: null, name: null, error: null })),
      logout: vi.fn(async () => ({ status: "disconnected" as const, qr: null, phone: null, name: null, error: null })),
      send: vi.fn(async () => {}),
      list: vi.fn(() => []),
    };
  }

  it("serves /health without a secret but protects everything else", async () => {
    const app = buildServer({ manager: fakeManager(), secret });
    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/sessions/${BIZ}` })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: `/sessions/${BIZ}`, headers: { "x-gateway-secret": "wrong" } })).statusCode).toBe(401);
  });

  it("validates ids and routes actions to the manager", async () => {
    const manager = fakeManager();
    const app = buildServer({ manager, secret });
    expect((await app.inject({ method: "GET", url: "/sessions/not-a-uuid", headers })).statusCode).toBe(400);

    const status = await app.inject({ method: "GET", url: `/sessions/${BIZ}`, headers });
    expect(status.json()).toMatchObject({ status: "disconnected" });

    await app.inject({ method: "POST", url: `/sessions/${BIZ}/start`, headers });
    expect(manager.start).toHaveBeenCalledWith(BIZ);

    const bad = await app.inject({ method: "POST", url: `/sessions/${BIZ}/send`, headers, payload: { to: "92300" } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: `/sessions/${BIZ}/send`, headers, payload: { to: "923001112223", text: " hi " } });
    expect(ok.json()).toEqual({ ok: true });
    expect(manager.send).toHaveBeenCalledWith(BIZ, "923001112223", "hi");

    manager.send.mockRejectedValueOnce(new Error("WhatsApp is not connected"));
    const conflict = await app.inject({ method: "POST", url: `/sessions/${BIZ}/send`, headers, payload: { to: "923001112223", text: "hi" } });
    expect(conflict.statusCode).toBe(409);
  });
});
