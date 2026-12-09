import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as broadcastRoute } from "@/app/api/internal/broadcast/route";
import { getDb } from "@/db";
import { contacts, messages } from "@/db/schema";
import { handleIncomingMessage } from "@/lib/ai/engine";
import { applyBroadcastUpdate, createBroadcast, listBroadcasts } from "@/lib/broadcast";
import { normalizePhone, parseNumbers } from "@/lib/phone";
import { createBusiness, FakeLLM, resetDb } from "./helpers";

describe("phone parsing", () => {
  it("normalises Pakistani and international formats", () => {
    expect(normalizePhone("0300-1234567")).toBe("923001234567");
    expect(normalizePhone("+92 300 1234567")).toBe("923001234567");
    expect(normalizePhone("0092 300 1234567")).toBe("923001234567");
    expect(normalizePhone("3001234567")).toBe("923001234567");
    expect(normalizePhone("+971 50 123 4567")).toBe("971501234567");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("abc")).toBeNull();
  });

  it("splits lists, removes duplicates and reports invalid entries", () => {
    expect(parseNumbers("03001234567\n+923001234567, 03211234567; hello\n\n")).toEqual({
      valid: ["923001234567", "923211234567"],
      invalid: ["hello"],
    });
  });
});

describe("broadcast tracking", () => {
  beforeEach(resetDb);

  it("tracks progress, logs sent messages in conversations without pausing JARVIS", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const { broadcast, recipients } = await createBroadcast(db, business.id, "Sale shuru!", ["923001111111", "923002222222", "923003333333"]);
    const jid = "923001111111@s.whatsapp.net";

    await applyBroadcastUpdate(db, { businessId: business.id, broadcastId: broadcast.id, recipientId: recipients[0].id, status: "sent", jid });
    await applyBroadcastUpdate(db, { businessId: business.id, broadcastId: broadcast.id, recipientId: recipients[1].id, status: "not_on_whatsapp" });
    let [b] = await listBroadcasts(db, business.id);
    expect(b.counts).toMatchObject({ sent: 1, not_on_whatsapp: 1, pending: 1 });
    expect(b.status).toBe("sending");

    await applyBroadcastUpdate(db, { businessId: business.id, broadcastId: broadcast.id, finished: "stopped" });
    [b] = await listBroadcasts(db, business.id);
    expect(b.status).toBe("stopped");
    expect(b.counts).toMatchObject({ sent: 1, not_on_whatsapp: 1, skipped: 1, pending: 0 });
    expect(b.finishedAt).toBeTruthy();

    // The sent message shows up in that customer's conversation…
    const [contact] = await db.select().from(contacts).where(eq(contacts.externalId, jid));
    const log = await db.select().from(messages).where(eq(messages.contactId, contact.id));
    expect(log).toMatchObject([{ role: "owner", content: "Sale shuru!", note: "Broadcast" }]);
    // …and when they reply, JARVIS answers (no takeover pause).
    const reply = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: jid, text: "price?" }, { db, llm: new FakeLLM(() => "Ji!") });
    expect(reply.status).toBe("replied");
  });

  it("ignores updates for another business's broadcast", async () => {
    const db = getDb();
    const a = await createBusiness();
    const b = await createBusiness();
    const { broadcast } = await createBroadcast(db, a.business.id, "hi", ["923001111111"]);
    expect(await applyBroadcastUpdate(db, { businessId: b.business.id, broadcastId: broadcast.id, finished: "done" })).toBe(false);
    expect((await listBroadcasts(db, a.business.id))[0].status).toBe("sending");
  });

  it("protects the gateway progress endpoint", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const { broadcast } = await createBroadcast(db, business.id, "hi", ["923001111111"]);
    const post = (headers: Record<string, string>, body: unknown) =>
      broadcastRoute(new Request("http://x/api/internal/broadcast", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
    expect((await post({ "x-gateway-secret": "nope" }, {})).status).toBe(401);
    expect((await post({ "x-gateway-secret": "test-gateway-secret" }, { businessId: business.id })).status).toBe(400);
    const ok = await post({ "x-gateway-secret": "test-gateway-secret" }, { businessId: business.id, broadcastId: broadcast.id, finished: "done" });
    expect(await ok.json()).toEqual({ ok: true });
  });
});
