import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as incoming } from "@/app/api/internal/incoming/route";
import { getDb } from "@/db";
import { contacts, messages } from "@/db/schema";
import { handleIncomingMessage } from "@/lib/ai/engine";
import { GroqClient, isRetryableError, setLLM } from "@/lib/ai/llm";
import { mediaToText } from "@/lib/ai/media";
import { createBusiness, FakeLLM, resetDb, toolCall } from "./helpers";

// ---- A tiny fake Groq API to test the real client: model "busy" is rate-limited, "ok" answers.
let server: http.Server;
const seen: { path: string; model?: string; hasTools?: boolean }[] = [];
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const isJson = (req.headers["content-type"] ?? "").includes("json");
      const data = isJson && body ? JSON.parse(body) : {};
      seen.push({ path: req.url ?? "", model: data.model, hasTools: Array.isArray(data.tools) });
      res.setHeader("content-type", "application/json");
      if (req.url?.includes("/audio/transcriptions")) {
        res.end(JSON.stringify({ text: "  bhai 20 kilo atta kitne ka hai  " }));
        return;
      }
      if (data.model === "busy") {
        res.statusCode = 429;
        res.setHeader("retry-after", "0");
        res.end(JSON.stringify({ error: { message: "Rate limit reached", type: "tokens" } }));
        return;
      }
      if (data.model === "empty") {
        res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: data.model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "" } }], usage: {} }));
        return;
      }
      const isVision = Array.isArray(data.messages?.[0]?.content);
      const content = isVision ? "A bag of flour labelled 'Chakki Atta 20kg', price tag Rs 2,400." : `answer from ${data.model}`;
      res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: data.model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  process.env.GROQ_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  delete process.env.GROQ_BASE_URL;
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  seen.length = 0;
});

describe("GroqClient model fallback", () => {
  it("switches to the fallback model when the main one is rate-limited", async () => {
    const client = new GroqClient("gsk_test", "busy", "busy", "ok");
    const result = await client.chat([{ role: "user", content: "hi" }]);
    expect(result.content).toBe("answer from ok");
    expect(seen.filter((s) => s.path.includes("chat")).map((s) => s.model)).toEqual(["busy", "busy", "ok"]); // 1 SDK retry, then fallback
  });

  it("also falls back when a model returns an empty answer", async () => {
    const client = new GroqClient("gsk_test", "empty", "empty", "ok");
    expect((await client.chat([{ role: "user", content: "hi" }])).content).toBe("answer from ok");
  });

  it("throws when every model fails", async () => {
    const client = new GroqClient("gsk_test", "busy", "busy", "busy");
    await expect(client.chat([{ role: "user", content: "hi" }])).rejects.toThrow();
  });

  it("does not retry on a bad API key", () => {
    expect(isRetryableError({ status: 401 })).toBe(false);
    expect(isRetryableError({ status: 429 })).toBe(true);
    expect(isRetryableError(new Error("socket hang up"))).toBe(true);
  });

  it("transcribes audio with Whisper and describes images with the vision model", async () => {
    const client = new GroqClient("gsk_test", "ok", "ok", "ok", "whisper-large-v3-turbo", "vision-model");
    expect(await client.transcribeAudio(new Uint8Array([1, 2, 3]), "audio/ogg")).toBe("bhai 20 kilo atta kitne ka hai");
    expect(seen.at(-1)?.path).toContain("/audio/transcriptions");
    const desc = await client.describeImages([{ mimeType: "image/jpeg", data: "AAAA" }], "price?");
    expect(desc).toContain("Chakki Atta 20kg");
    expect(seen.at(-1)?.model).toBe("vision-model");
  });
});

describe("mediaToText", () => {
  const llm = {
    chat: async () => ({ content: "", toolCalls: [], promptTokens: 0, completionTokens: 0 }),
    transcribeAudio: async () => "kal delivery ho jayegi?",
    describeImages: async () => "A red Honda CD70 motorcycle.",
  };
  const audio = { kind: "audio" as const, mimeType: "audio/ogg", data: "AAAA" };
  const img = { kind: "image" as const, mimeType: "image/jpeg", data: "AAAA" };

  it("labels voice notes, images and videos for the assistant", async () => {
    expect(await mediaToText({ type: "voice", attachments: [audio] }, llm)).toBe("[Voice message]\nkal delivery ho jayegi?");
    expect(await mediaToText({ type: "image", caption: "kitne ki hai?", attachments: [img] }, llm)).toBe("[Image]\nA red Honda CD70 motorcycle.\nCaption: kitne ki hai?");
    expect(await mediaToText({ type: "video", attachments: [img, img, audio] }, llm)).toBe(
      "[Video]\nWhat it shows: A red Honda CD70 motorcycle.\nWhat is said: kal delivery ho jayegi?",
    );
  });

  it("degrades gracefully when transcription or vision fails or isn't available", async () => {
    const broken = { ...llm, transcribeAudio: async () => { throw new Error("down"); }, describeImages: undefined };
    expect(await mediaToText({ type: "voice", attachments: [audio] }, broken)).toBe("[Voice message]\n(couldn't understand the audio)");
    expect(await mediaToText({ type: "image", attachments: [img] }, broken)).toBe("[Image]\n(images can't be viewed right now)");
  });
});

describe("AI failures and owner alerts", () => {
  beforeEach(resetDb);
  const JID = "923001234567@s.whatsapp.net";

  it("never alerts the owner when the AI itself fails — just notes the error", async () => {
    const db = getDb();
    const { business } = await createBusiness({ escalationPhone: "923331112222" });
    const llm = new FakeLLM(() => {
      throw new Error("Rate limit reached");
    });
    const result = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "hello" }, { db, llm });
    expect(result).toMatchObject({ status: "replied", escalated: false, notify: null });
    if (result.status === "replied") expect(result.reply).toMatch(/small technical issue/);
    const [contact] = await db.select().from(contacts);
    expect(contact.needsAttention).toBe(false);
    const stored = await db.select().from(messages).orderBy(messages.createdAt);
    expect(stored[1].note).toBe("AI error: Rate limit reached");
  });

  it("alerts the owner only once while the chat is still flagged", async () => {
    const db = getDb();
    const { business } = await createBusiness({ escalationPhone: "923331112222" });
    const llm = new FakeLLM((_m, round) => (round === 0 ? { toolCalls: [toolCall("escalate_to_owner", { reason: "order" })] } : "Team ko bata diya"));
    const first = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "order" }, { db, llm });
    const second = await handleIncomingMessage({ businessId: business.id, channel: "whatsapp", externalId: JID, text: "jaldi karo" }, { db, llm });
    expect(first.status === "replied" && first.notify).toBeTruthy();
    expect(second.status === "replied" && second.notify).toBeNull();
    const stored = await db.select().from(messages).orderBy(messages.createdAt);
    expect(stored[1].note).toBe("Escalated: order");
  });

  it("keeps the group header in front of a media message", async () => {
    const { business } = await createBusiness();
    const fake = new FakeLLM(() => "ok");
    Object.assign(fake, { describeImages: async () => "A cricket bat." });
    setLLM(fake);
    try {
      await incoming(
        new Request("http://x/api/internal/incoming", {
          method: "POST",
          headers: { "content-type": "application/json", "x-gateway-secret": "test-gateway-secret" },
          body: JSON.stringify({ businessId: business.id, from: "120363@g.us", name: "Rao Family", text: '[Group "Rao Family" — message from Bilal]', media: { type: "image", caption: "kitne ka?", attachments: [{ kind: "image", mimeType: "image/jpeg", data: "AAAA" }] } }),
        }),
      );
      const [stored] = await getDb().select().from(messages);
      expect(stored.content).toBe('[Group "Rao Family" — message from Bilal]\n[Image]\nA cricket bat.\nCaption: kitne ka?');
    } finally {
      setLLM(undefined);
    }
  });

  it("handles a voice note end to end through the gateway endpoint", async () => {
    const { business } = await createBusiness();
    const fake = new FakeLLM((msgs) => `Got: ${msgs.at(-1)!.content.split("\n")[1]}`);
    Object.assign(fake, { transcribeAudio: async () => "Lahore mein delivery hai?" });
    setLLM(fake);
    try {
      const res = await incoming(
        new Request("http://x/api/internal/incoming", {
          method: "POST",
          headers: { "content-type": "application/json", "x-gateway-secret": "test-gateway-secret" },
          body: JSON.stringify({ businessId: business.id, from: JID, name: "Ali", media: { type: "voice", attachments: [{ kind: "audio", mimeType: "audio/ogg", data: "AAAA" }] } }),
        }),
      );
      expect(await res.json()).toMatchObject({ reply: "Got: Lahore mein delivery hai?", status: "replied" });
      const stored = await getDb().select().from(messages).orderBy(messages.createdAt);
      expect(stored[0].content).toBe("[Voice message]\nLahore mein delivery hai?");
    } finally {
      setLLM(undefined);
    }
  });
});
