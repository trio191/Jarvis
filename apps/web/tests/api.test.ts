import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as incoming } from "@/app/api/internal/incoming/route";
import { POST as ownerMessage } from "@/app/api/internal/owner-message/route";
import { POST as chatApi } from "@/app/api/v1/chat/route";
import { getDb } from "@/db";
import { businesses, contacts, messages } from "@/db/schema";
import { generateApiKey, hashApiKey, readBearerToken, safeEqual } from "@/lib/api-keys";
import { setLLM } from "@/lib/ai/llm";
import { createBusiness, FakeLLM, resetDb } from "./helpers";

const json = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

const gw = { "x-gateway-secret": "test-gateway-secret" };

describe("internal gateway endpoints", () => {
  beforeEach(async () => {
    await resetDb();
    setLLM(new FakeLLM(() => JSON.stringify({ reply: "Walaikum salam! Kaise madad karun?", escalate: false, reason: "" })));
  });
  afterAll(() => setLLM(undefined));

  it("rejects calls without the shared secret", async () => {
    const { business } = await createBusiness();
    const res = await incoming(json("http://x/api/internal/incoming", { businessId: business.id, from: "92300@s.whatsapp.net", text: "hi" }, { "x-gateway-secret": "wrong" }));
    expect(res.status).toBe(401);
  });

  it("validates the body", async () => {
    const res = await incoming(json("http://x/api/internal/incoming", { businessId: "not-a-uuid", from: "x", text: "hi" }, gw));
    expect(res.status).toBe(400);
  });

  it("returns 404 for an unknown business", async () => {
    const res = await incoming(json("http://x/api/internal/incoming", { businessId: crypto.randomUUID(), from: "923001112223@s.whatsapp.net", text: "hi" }, gw));
    expect(res.status).toBe(404);
  });

  it("answers an incoming WhatsApp message", async () => {
    const { business } = await createBusiness();
    const res = await incoming(json("http://x/api/internal/incoming", { businessId: business.id, from: "923001112223@s.whatsapp.net", name: "Hamza", text: "Assalam o alaikum" }, gw));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: "Walaikum salam! Kaise madad karun?", status: "replied", notify: null });
  });

  it("records an owner reply and pauses the bot for that chat", async () => {
    const { business } = await createBusiness();
    const jid = "923001112223@s.whatsapp.net";
    const res = await ownerMessage(json("http://x/api/internal/owner-message", { businessId: business.id, to: jid, text: "Ji main dekh leta hoon" }, gw));
    expect(res.status).toBe(200);

    const reply = await incoming(json("http://x/api/internal/incoming", { businessId: business.id, from: jid, text: "ok?" }, gw));
    expect(await reply.json()).toMatchObject({ reply: null, status: "paused" });
    const stored = await getDb().select().from(messages);
    expect(stored.map((m) => m.role).sort()).toEqual(["customer", "owner"]);
  });
});

describe("public chat API (per-business key)", () => {
  beforeEach(async () => {
    await resetDb();
    setLLM(new FakeLLM((msgs) => JSON.stringify({ reply: msgs[0].content.includes('"Shop A"') ? "From A" : "From B", escalate: false })));
  });
  afterAll(() => setLLM(undefined));

  async function withKey(name: string) {
    const { business } = await createBusiness({ name });
    const { key, hash, prefix } = generateApiKey();
    await getDb().update(businesses).set({ apiKeyHash: hash, apiKeyPrefix: prefix }).where(eq(businesses.id, business.id));
    return { business, key };
  }

  it("rejects missing or wrong keys", async () => {
    expect((await chatApi(json("http://x/api/v1/chat", { customerId: "a", message: "hi" }))).status).toBe(401);
    const res = await chatApi(json("http://x/api/v1/chat", { customerId: "a", message: "hi" }, { authorization: "Bearer jv_live_nope" }));
    expect(res.status).toBe(401);
  });

  it("routes each key to its own business and keeps memory per customer", async () => {
    const a = await withKey("Shop A");
    const b = await withKey("Shop B");

    const resA = await chatApi(json("http://x/api/v1/chat", { customerId: "web-1", message: "hello" }, { authorization: `Bearer ${a.key}` }));
    const resB = await chatApi(json("http://x/api/v1/chat", { customerId: "web-1", message: "hello" }, { authorization: `Bearer ${b.key}` }));
    expect(await resA.json()).toMatchObject({ reply: "From A", escalated: false });
    expect(await resB.json()).toMatchObject({ reply: "From B" });

    const aContacts = await getDb().select().from(contacts).where(eq(contacts.businessId, a.business.id));
    expect(aContacts).toHaveLength(1);
    expect(aContacts[0].channel).toBe("api");
  });

  it("validates the message", async () => {
    const a = await withKey("Shop A");
    const res = await chatApi(json("http://x/api/v1/chat", { customerId: "", message: "" }, { authorization: `Bearer ${a.key}` }));
    expect(res.status).toBe(400);
  });
});

describe("api key helpers", () => {
  it("generates hashed keys and reads bearer tokens", () => {
    const { key, hash, prefix } = generateApiKey();
    expect(key).toMatch(/^jv_live_[\w-]{32}$/);
    expect(hash).toBe(hashApiKey(key));
    expect(prefix).toBe(key.slice(0, 12));
    expect(readBearerToken(`Bearer ${key}`)).toBe(key);
    expect(readBearerToken("Basic abc")).toBeNull();
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", undefined)).toBe(false);
  });
});
