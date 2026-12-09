import { describe, expect, it, vi } from "vitest";
import { BroadcastRunner, type BroadcastSession } from "../src/broadcast.js";
import { buildServer } from "../src/server.js";
import type { BroadcastUpdate } from "../src/web-client.js";
import { FakeSocket, silentLogger } from "./fakes.js";

const BIZ = "0b6f6a0e-8a52-4a41-9c1f-1d2b3c4d5e6f";
const BID = "5d1c9a40-1111-4a41-9c1f-1d2b3c4d5e6f";
const recipients = [
  { id: "r1", phone: "923001111111" },
  { id: "r2", phone: "923002222222" }, // not on WhatsApp
  { id: "r3", phone: "923003333333" },
];

function setup(opts: { connected?: () => boolean } = {}) {
  const sock = Object.assign(new FakeSocket(), {
    onWhatsApp: vi.fn(async (jid: string) => [{ exists: !jid.startsWith("923002222222"), jid }]),
  });
  const session: BroadcastSession = { sock, sentByBot: new Set() };
  const updates: BroadcastUpdate[] = [];
  const sleeps: number[] = [];
  const runner = new BroadcastRunner({
    getSession: () => ((opts.connected ?? (() => true))() ? session : null),
    report: async (u) => {
      updates.push(u);
    },
    logger: silentLogger,
    delayMs: () => 5000,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { runner, sock, session, updates, sleeps };
}

describe("BroadcastRunner", () => {
  it("sends one by one, skips numbers not on WhatsApp, pauses between messages and reports progress", async () => {
    const { runner, sock, session, updates, sleeps } = setup();
    await runner.start(BIZ, { broadcastId: BID, message: "New stock aa gaya!", recipients });

    expect(sock.sent.map((s) => s.jid)).toEqual(["923001111111@s.whatsapp.net", "923003333333@s.whatsapp.net"]);
    expect(sock.sent.every((s) => s.text === "New stock aa gaya!")).toBe(true);
    // Sent messages are tracked so their echoes don't pause JARVIS in those chats.
    expect(sock.sent.every((s) => session.sentByBot.has(s.id))).toBe(true);
    expect(updates.map((u) => u.status ?? u.finished)).toEqual(["sent", "not_on_whatsapp", "sent", "done"]);
    expect(updates[0]).toMatchObject({ businessId: BIZ, broadcastId: BID, recipientId: "r1", jid: "923001111111@s.whatsapp.net" });
    // Pauses after r1 and r3's predecessor only (not after a skipped number, not after the last one).
    expect(sleeps).toEqual([5000]);
  });

  it("can be stopped while running", async () => {
    const { runner, updates } = setup();
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, phone: `92300000000${i}` }));
    const done = runner.start(BIZ, { broadcastId: BID, message: "hi", recipients: many });
    runner.stop(BID);
    await done;
    expect(updates.at(-1)).toMatchObject({ finished: "stopped" });
    expect(updates.filter((u) => u.status === "sent").length).toBeLessThan(10);
  });

  it("refuses a second broadcast for the same business, and a disconnected WhatsApp", async () => {
    const { runner } = setup();
    const first = runner.start(BIZ, { broadcastId: BID, message: "a", recipients });
    expect(() => runner.start(BIZ, { broadcastId: "x", message: "b", recipients })).toThrow(/already running/);
    await first;
    expect(runner.isBusy(BIZ)).toBe(false);

    const offline = setup({ connected: () => false });
    expect(() => offline.runner.start(BIZ, { broadcastId: BID, message: "a", recipients })).toThrow(/not connected/);
  });

  it("fails the job if WhatsApp disconnects midway, and records individual send errors", async () => {
    let calls = 0;
    const { runner, sock, updates } = setup({ connected: () => ++calls < 3 });
    sock.sendMessage = vi.fn(async () => {
      throw new Error("boom");
    });
    await runner.start(BIZ, { broadcastId: BID, message: "a", recipients });
    expect(updates[0]).toMatchObject({ recipientId: "r1", status: "failed", error: "boom" });
    expect(updates.at(-1)).toMatchObject({ finished: "failed", error: expect.stringMatching(/disconnected/) });
  });
});

describe("broadcast HTTP routes", () => {
  const headers = { "x-gateway-secret": "s" };
  const manager = { status: vi.fn(), start: vi.fn(), logout: vi.fn(), send: vi.fn(), list: vi.fn(() => []) };

  it("validates, starts and stops broadcasts", async () => {
    const broadcasts = { start: vi.fn(async () => {}), stop: vi.fn(() => true) };
    const app = buildServer({ manager, secret: "s", broadcasts });
    const bad = await app.inject({ method: "POST", url: `/sessions/${BIZ}/broadcasts`, headers, payload: { broadcastId: BID, message: "hi", recipients: [] } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: `/sessions/${BIZ}/broadcasts`, headers, payload: { broadcastId: BID, message: " hi ", recipients } });
    expect(ok.json()).toEqual({ ok: true });
    expect(broadcasts.start).toHaveBeenCalledWith(BIZ, { broadcastId: BID, message: "hi", recipients });
    expect((await app.inject({ method: "POST", url: `/sessions/${BIZ}/broadcasts/${BID}/stop`, headers })).json()).toEqual({ ok: true });
  });

  it("returns 409 when a broadcast can't start", async () => {
    const broadcasts = { start: vi.fn(() => { throw new Error("WhatsApp is not connected"); }), stop: vi.fn(() => false) };
    const app = buildServer({ manager, secret: "s", broadcasts });
    const res = await app.inject({ method: "POST", url: `/sessions/${BIZ}/broadcasts`, headers, payload: { broadcastId: BID, message: "hi", recipients } });
    expect(res.statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: `/sessions/${BIZ}/broadcasts/${BID}/stop`, headers })).statusCode).toBe(404);
  });
});
