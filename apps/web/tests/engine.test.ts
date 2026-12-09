import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { businesses, contacts, faqs, messages, products } from "@/db/schema";
import { getUsageStats, handleIncomingMessage, recordOwnerMessage } from "@/lib/ai/engine";
import { saveDocument } from "@/lib/knowledge";
import { createBusiness, FakeLLM, resetDb, toolCall } from "./helpers";

const JID = "923001234567@s.whatsapp.net";

describe("JARVIS engine", () => {
  beforeEach(resetDb);

  it("answers from the owner's training and stores both messages with token usage", async () => {
    const db = getDb();
    const { business } = await createBusiness({ name: "Rao Electronics", instructions: "Recommend the 1 year warranty." });
    await db.insert(products).values({ businessId: business.id, name: "Dawlance Fridge", price: "Rs 95,000" });
    await db.insert(faqs).values({ businessId: business.id, question: "Warranty?", answer: "1 year official warranty." });
    const llm = new FakeLLM(() => "Dawlance Fridge **Rs 95,000** ka hai.");

    const result = await handleIncomingMessage(
      { businessId: business.id, channel: "whatsapp", externalId: JID, name: "Ali", text: "Fridge ki price kya hai?" },
      { db, llm },
    );

    // Markdown bold is converted to WhatsApp bold.
    expect(result).toMatchObject({ status: "replied", reply: "Dawlance Fridge *Rs 95,000* ka hai.", escalated: false, notify: null });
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
    const llm = new FakeLLM((msgs) => `reply ${msgs.length}`);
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
    const llm = new FakeLLM((_m, round) =>
      round === 0 ? { toolCalls: [toolCall("escalate_to_owner", { reason: "Wants to place an order" })] } : "Main team se confirm kar ke batata hoon.",
    );

    const result = await handleIncomingMessage(
      { businessId: business.id, channel: "whatsapp", externalId: JID, name: "Sara", text: "2 bags order karna hai" },
      { db, llm },
    );
    expect(result.status).toBe("replied");
    if (result.status !== "replied") return;
    expect(result.reply).toBe("Main team se confirm kar ke batata hoon.");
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

  it("searches the web when the model asks, and feeds the result back before answering", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM((msgs, round) => {
      if (round === 0) return { toolCalls: [toolCall("web_search", { query: "Pakistan vs India match result" })] };
      const tool = msgs.at(-1)!;
      return `Search ke mutabiq: ${tool.content.split(":")[1].trim()}`;
    });
    const result = await handleIncomingMessage(
      { businessId: business.id, channel: "whatsapp", externalId: JID, text: "google kar ke batao kal ka match kaun jeeta?" },
      { db, llm },
    );
    expect(llm.searches).toEqual(["Pakistan vs India match result"]);
    expect(result).toMatchObject({ status: "replied", escalated: false });
    if (result.status === "replied") expect(result.reply).toContain("Pakistan won by 5 wickets");
    // The second model call saw the assistant tool call and the tool result.
    const second = llm.calls[1];
    expect(second.at(-2)).toMatchObject({ role: "assistant", toolCalls: [{ name: "web_search" }] });
    expect(second.at(-1)).toMatchObject({ role: "tool", toolCallId: "call_web_search" });
    // Only the final answer is stored, with tokens from both calls.
    const stored = await db.select().from(messages).orderBy(messages.createdAt);
    expect(stored.map((m) => m.role)).toEqual(["customer", "assistant"]);
    expect(stored[1].promptTokens).toBe(240);
  });

  it("answers the weather with the weather tool", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const fetchFn = (async (url: string | URL | Request) =>
      new Response(
        JSON.stringify(
          String(url).includes("geocoding")
            ? { results: [{ name: "Karachi", country: "Pakistan", latitude: 24.9, longitude: 67, population: 1 }] }
            : {
                current: { temperature_2m: 27, apparent_temperature: 29, relative_humidity_2m: 55, weather_code: 1, wind_speed_10m: 12, time: "2026-12-09T15:00" },
                daily: { time: ["2026-12-09"], weather_code: [1], temperature_2m_max: [28], temperature_2m_min: [17], precipitation_probability_max: [0] },
              },
        ),
      )) as unknown as typeof fetch;
    const llm = new FakeLLM((msgs, round) => (round === 0 ? { toolCalls: [toolCall("get_weather", { city: "Karachi" })] } : msgs.at(-1)!.content.split("\n")[1]));
    const result = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "Karachi ka mausam?" }, { db, llm, fetchFn });
    if (result.status === "replied") expect(result.reply).toBe("Now: 27°C (feels like 29°C), mainly clear, humidity 55%, wind 12 km/h.");
    expect(llm.toolsSeen[0].map((t) => t.name).sort()).toEqual(["escalate_to_owner", "get_weather", "web_search"]);
  });

  it("stops looping on tools and forces a final answer", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM((_m, round) => (round < 10 ? { content: "", toolCalls: [toolCall("web_search", { query: `q${round}` }, `c${round}`)] } : "never"));
    const result = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "loop" }, { db, llm });
    // 4 rounds with tools, then one call without tools.
    expect(llm.calls).toHaveLength(5);
    expect(llm.toolsSeen.at(-1)).toEqual([]);
    expect(result.status).toBe("replied");
  });

  it("offers no web_search tool when the LLM can't search", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM(() => "hi", false);
    await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "hello" }, { db, llm });
    expect(llm.toolsSeen[0].map((t) => t.name)).not.toContain("web_search");
    expect(llm.lastSystemPrompt).not.toMatch(/web_search:/);
  });

  it("does not flag playground test chats or count them as customers", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const llm = new FakeLLM((_m, round) => (round === 0 ? { toolCalls: [toolCall("escalate_to_owner", { reason: "order" })] } : "Will confirm"));
    await handleIncomingMessage({ businessId: business.id, channel: "playground", externalId: "pg-1", text: "order" }, { db, llm });
    const [contact] = await db.select().from(contacts);
    expect(contact.needsAttention).toBe(false);
    const stats = await getUsageStats(db, business.id, new Date(Date.now() - 60_000));
    expect(stats).toMatchObject({ customer_messages: 0, escalations: 0, tokens: 300 });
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
