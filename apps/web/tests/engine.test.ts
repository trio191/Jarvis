import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { businesses, contacts, faqs, messages, products } from "@/db/schema";
import { getUsageStats, handleIncomingMessage, recordOwnerMessage } from "@/lib/ai/engine";
import { saveDocument } from "@/lib/knowledge";
import { createBusiness, FakeLLM, resetDb } from "./helpers";

const JID = "923001234567@s.whatsapp.net";

describe("JARVIS engine", () => {
  beforeEach(resetDb);

  it("answers from the owner's training and stores both messages with token usage", async () => {
    const db = getDb();
    const { business } = await createBusiness({ name: "Rao Electronics", instructions: "Recommend the 1 year warranty." });
    await db.insert(products).values({ businessId: business.id, name: "Dawlance Fridge", price: "Rs 95,000" });
    await db.insert(faqs).values({ businessId: business.id, question: "Warranty?", answer: "1 year official warranty." });
    const llm = new FakeLLM(() => JSON.stringify({ reply: "Dawlance Fridge Rs 95,000 ka hai.", escalate: false, reason: "" }));

    const result = await handleIncomingMessage(
      { businessId: business.id, channel: "whatsapp", externalId: JID, name: "Ali", text: "Fridge ki price kya hai?" },
      { db, llm },
    );

    expect(result).toMatchObject({ status: "replied", reply: "Dawlance Fridge Rs 95,000 ka hai.", escalated: false, notify: null });
    expect(llm.lastSystemPrompt).toContain("Dawlance Fridge — Price: Rs 95,000");
    expect(llm.lastSystemPrompt).toContain("1 year official warranty.");
    expect(llm.lastSystemPrompt).toContain("Recommend the 1 year warranty.");
    expect(llm.calls[0].at(-1)).toEqual({ role: "user", content: "Fridge ki price kya hai?" });

    const stored = await db.select().from(messages).orderBy(messages.createdAt);
    expect(stored.map((m) => m.role)).toEqual(["customer", "assistant"]);
    expect(stored[1].promptTokens).toBe(120);
    const [contact] = await db.select().from(contacts);
    expect(contact.name).toBe("Ali");
  });

  it("sends conversation history to the model in order", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM((msgs) => JSON.stringify({ reply: `reply ${msgs.length}`, escalate: false }));
    const send = (text: string) =>
      handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text }, { db, llm });

    await send("first");
    await send("second");
    const last = llm.calls.at(-1)!;
    expect(last.slice(1).map((m) => `${m.role}:${m.content}`)).toEqual([
      "user:first",
      "assistant:reply 2",
      "user:second",
    ]);
  });

  it("uses uploaded documents (RAG) when they match the question", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    await saveDocument(db, business.id, {
      title: "Return policy",
      fileName: "policy.txt",
      text: "Returns are accepted within 7 days with the original receipt.\n\nWe deliver across Punjab in 2 to 3 working days.",
    });
    const llm = new FakeLLM();

    await handleIncomingMessage(
      { businessId: business.id, channel: "playground", externalId: "pg-1", text: "Can I return an item?" },
      { db, llm },
    );
    expect(llm.lastSystemPrompt).toContain("Returns are accepted within 7 days");
    expect(llm.lastSystemPrompt).toContain('(from "Return policy")');
  });

  it("never leaks one business's training into another's prompt", async () => {
    const db = getDb();
    const a = await createBusiness({ name: "Shop A" });
    const b = await createBusiness({ name: "Shop B" });
    await db.insert(products).values({ businessId: a.business.id, name: "Secret Product A", price: "Rs 1" });
    await saveDocument(db, a.business.id, { title: "A doc", fileName: "a.txt", text: "Shop A secret delivery policy." });
    const llm = new FakeLLM();

    await handleIncomingMessage(
      { businessId: b.business.id, channel: "whatsapp", externalId: JID, text: "delivery policy product" },
      { db, llm },
    );
    expect(llm.lastSystemPrompt).toContain('"Shop B"');
    expect(llm.lastSystemPrompt).not.toContain("Secret Product A");
    expect(llm.lastSystemPrompt).not.toContain("Shop A secret");
  });

  it("escalates: flags the chat and builds an owner alert when a phone is set", async () => {
    const db = getDb();
    const { business } = await createBusiness({ escalationPhone: "923331112222" });
    const llm = new FakeLLM(() => JSON.stringify({ reply: "Main team se confirm kar ke batata hoon.", escalate: true, reason: "Wants to place an order" }));

    const result = await handleIncomingMessage(
      { businessId: business.id, channel: "whatsapp", externalId: JID, name: "Sara", text: "2 bags order karna hai" },
      { db, llm },
    );
    expect(result.status).toBe("replied");
    if (result.status !== "replied") return;
    expect(result.escalated).toBe(true);
    expect(result.notify?.phone).toBe("923331112222");
    expect(result.notify?.text).toContain("Sara");
    expect(result.notify?.text).toContain("Wants to place an order");
    const [contact] = await db.select().from(contacts);
    expect(contact.needsAttention).toBe(true);
  });

  it("falls back to the owner's message and escalates when the AI fails", async () => {
    const db = getDb();
    const { business } = await createBusiness({ fallbackMessage: "Team jald rabta karegi." });
    const llm = new FakeLLM(() => {
      throw new Error("Groq down");
    });
    const result = await handleIncomingMessage(
      { businessId: business.id, channel: "whatsapp", externalId: JID, text: "Hello?" },
      { db, llm },
    );
    expect(result).toMatchObject({ status: "replied", reply: "Team jald rabta karegi.", escalated: true, reason: "AI service unavailable" });
  });

  it("stays silent when the bot is off, and when the owner has taken over the chat", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM();

    await db.update(businesses).set({ botEnabled: false }).where(eq(businesses.id, business.id));
    const off = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "hi" }, { db, llm });
    expect(off.status).toBe("bot_disabled");

    await db.update(businesses).set({ botEnabled: true }).where(eq(businesses.id, business.id));
    const now = new Date();
    const { pausedUntil } = await recordOwnerMessage(db, { businessId: business.id, channel: "whatsapp", externalId: JID, text: "Main khud baat karta hoon" }, now);
    expect(pausedUntil.getTime() - now.getTime()).toBe(30 * 60_000);

    const paused = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "ok" }, { db, llm });
    expect(paused.status).toBe("paused");

    // After the takeover window the bot answers again.
    const later = await handleIncomingMessage(
      { businessId: business.id, channel: "whatsapp", externalId: JID, text: "still there?" },
      { db, llm, now: () => new Date(now.getTime() + 31 * 60_000) },
    );
    expect(later.status).toBe("replied");
    expect(llm.calls).toHaveLength(1);
    // The owner's message is part of the history the model sees.
    expect(llm.calls[0].some((m) => m.content === "Main khud baat karta hoon")).toBe(true);
  });

  it("does not flag playground test chats or count them as customers", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM(() => JSON.stringify({ reply: "Will confirm", escalate: true, reason: "order" }));
    await handleIncomingMessage({ businessId: business.id, channel: "playground", externalId: "pg-1", text: "order" }, { db, llm });
    const [contact] = await db.select().from(contacts);
    expect(contact.needsAttention).toBe(false);
    const stats = await getUsageStats(db, business.id, new Date(Date.now() - 60_000));
    expect(stats).toMatchObject({ customer_messages: 0, escalations: 0, tokens: 150 });
  });

  it("reports usage stats", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM();
    for (const text of ["a1", "b2"]) {
      await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text }, { db, llm });
    }
    const stats = await getUsageStats(db, business.id, new Date(Date.now() - 60_000));
    expect(stats).toMatchObject({ customer_messages: 2, ai_replies: 2, escalations: 0, tokens: 300 });
  });
});
