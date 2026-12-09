import { describe, expect, it } from "vitest";
import { chunkText, cleanText } from "@/lib/ai/chunk";
import { parseModelReply } from "@/lib/ai/parse";
import { buildSystemPrompt, type TrainingProfile } from "@/lib/ai/prompt";
import { buildTsQuery } from "@/lib/ai/retrieval";
import { DEFAULT_MODEL, modelOptions } from "@/lib/ai/llm";
import { pickRelevant, tokenize } from "@/lib/ai/text";

const profile: TrainingProfile = {
  name: "Baba Mast Atta Chakki",
  description: "Fresh chakki atta mill in Sahiwal.",
  location: "Sahiwal",
  hours: "9am - 9pm, Friday closed",
  tone: "friendly",
  language: "auto",
  instructions: "Push the 20kg bag for families.",
  dos: "Mention free delivery above Rs 3000",
  donts: "Never offer discounts",
  greeting: "Assalam o Alaikum!",
  escalationPhone: "",
};

describe("chunkText", () => {
  it("returns nothing for empty text", () => {
    expect(chunkText("   \n\n ")).toEqual([]);
  });

  it("keeps short text as one chunk and cleans whitespace", () => {
    expect(chunkText("Hello   world\r\n\r\n\r\nSecond   para")).toEqual(["Hello world\n\nSecond para".replace("\n\n", "\n")]);
    expect(cleanText("a \t b\n\n\n\nc")).toBe("a b\n\nc");
  });

  it("splits long text into chunks under the size limit with overlap", () => {
    const para = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} explains the delivery policy.`).join(" ");
    const chunks = chunkText(para, { size: 300, overlap: 60 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(300);
    // Every sentence survives somewhere.
    for (let i = 0; i < 60; i++) expect(chunks.some((c) => c.includes(`number ${i} `))).toBe(true);
    // Overlap: the start of chunk 2 repeats text from the end of chunk 1.
    const firstWords = chunks[1].split("\n")[0];
    expect(chunks[0]).toContain(firstWords);
  });

  it("hard-splits a single giant word", () => {
    const chunks = chunkText("x".repeat(2500), { size: 1000, overlap: 100 });
    expect(chunks.every((c) => c.length <= 1000)).toBe(true);
    expect(chunks.join("").replace(/\n/g, "").length).toBeGreaterThanOrEqual(2500);
  });
});

describe("parseModelReply", () => {
  it("reads clean JSON", () => {
    expect(parseModelReply('{"reply":"Hi!","escalate":false,"reason":""}')).toEqual({ reply: "Hi!", escalate: false, reason: "" });
  });
  it("reads JSON inside a code fence or prose", () => {
    expect(parseModelReply('```json\n{"reply":"Price is Rs 2400","escalate":true,"reason":"order"}\n```').escalate).toBe(true);
    expect(parseModelReply('Sure: {"reply":"Ok","escalate":"true"} thanks').escalate).toBe(true);
  });
  it("falls back to plain text", () => {
    expect(parseModelReply("Just a plain answer")).toEqual({ reply: "Just a plain answer", escalate: false, reason: "" });
  });
});

describe("buildSystemPrompt", () => {
  const prompt = buildSystemPrompt({
    business: profile,
    faqs: [{ question: "Do you deliver?", answer: "Yes, all over Sahiwal." }],
    products: [
      { name: "Chakki Atta 20kg", price: "Rs 2,400", description: "Fresh", inStock: true },
      { name: "Besan 1kg", price: "", description: "", inStock: false },
    ],
    chunks: [{ title: "Policy", content: "Returns within 3 days.", rank: 0.5 }],
    now: new Date("2026-12-09T10:00:00Z"),
  });

  it("includes the owner's training", () => {
    expect(prompt).toContain('"Baba Mast Atta Chakki"');
    expect(prompt).toContain("Never offer discounts");
    expect(prompt).toContain("Push the 20kg bag");
    expect(prompt).toContain("Q: Do you deliver?");
    expect(prompt).toContain('Returns within 3 days.');
  });

  it("lists prices, marks missing prices and stock", () => {
    expect(prompt).toContain("- Chakki Atta 20kg — Price: Rs 2,400");
    expect(prompt).toContain("- Besan 1kg — Price: not listed — OUT OF STOCK");
  });

  it("contains the guardrails and asks for JSON", () => {
    expect(prompt).toMatch(/Never invent prices/);
    expect(prompt).toMatch(/JSON object/);
    expect(prompt).toContain("same language and script");
  });

  it("asks for a human, friendly WhatsApp style and uses the customer's name", () => {
    const p = buildSystemPrompt({ business: profile, faqs: [], products: [], chunks: [], customerName: "Ayesha" });
    expect(p).toContain('The customer\'s WhatsApp name is "Ayesha"');
    expect(p).toMatch(/Sound like a real person/);
    expect(p).toMatch(/Reply to every message/);
  });

  it("drops empty sections", () => {
    const bare = buildSystemPrompt({ business: { ...profile, hours: "", location: "" }, faqs: [], products: [], chunks: [] });
    expect(bare).not.toContain("## Opening hours");
    expect(bare).not.toContain("## FAQs");
  });
});

describe("model options", () => {
  it("defaults to a current Groq model and keeps reasoning short and hidden", () => {
    expect(DEFAULT_MODEL).toBe("openai/gpt-oss-120b");
    expect(modelOptions("openai/gpt-oss-120b")).toEqual({ reasoning_effort: "low", include_reasoning: false });
    expect(modelOptions("qwen/qwen3.6-27b")).toEqual({ reasoning_effort: "none" });
    expect(modelOptions("some-other-model")).toEqual({});
  });
});

describe("retrieval helpers", () => {
  it("tokenizes English, Roman Urdu and Urdu, dropping filler words", () => {
    expect(tokenize("Bhai kya aap delivery karte hain Lahore mein?")).toEqual(["delivery", "karte", "lahore"]);
    expect(tokenize("آٹا کی قیمت")).toContain("قیمت");
  });

  it("builds an OR prefix tsquery and handles empty input", () => {
    expect(buildTsQuery("What is your return policy?")).toBe("return:* | policy:*");
    expect(buildTsQuery("hi?")).toBeNull();
    // Punctuation/operators from users can't break the query.
    expect(buildTsQuery("price & (atta) | !besan:*")).toBe("price:* | atta:* | besan:*");
  });

  it("picks the most relevant items only when the list is long", () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ name: `Item ${i}` }));
    items.push({ name: "Special honey jar" });
    const picked = pickRelevant(items, "do you have honey?", (x) => x.name, 5);
    expect(picked).toHaveLength(5);
    expect(picked[0].name).toBe("Special honey jar");
    expect(pickRelevant(items.slice(0, 3), "honey", (x) => x.name, 5)).toHaveLength(3);
  });
});
