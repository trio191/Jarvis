import { describe, expect, it } from "vitest";
import { chunkText, cleanText } from "@/lib/ai/chunk";
import { toWhatsAppText } from "@/lib/ai/whatsapp-format";
import { describeWeatherCode, getWeather, runToolCall } from "@/lib/ai/tools";
import { vi } from "vitest";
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

describe("toWhatsAppText", () => {
  it("converts Markdown to WhatsApp formatting", () => {
    expect(toWhatsAppText("## Steps\n**Bold** and __also__\n* one\n* two")).toBe("*Steps*\n*Bold* and *also*\n- one\n- two");
    expect(toWhatsAppText("See [the article](https://raotool.com/x) or [https://a.com](https://a.com)")).toBe("See the article: https://raotool.com/x or https://a.com");
    expect(toWhatsAppText("| City | Temp |\n|---|---|\n| Lahore | 18 |")).toBe("City — Temp\nLahore — 18");
    expect(toWhatsAppText("<think>hmm</think>Hi!")).toBe("Hi!");
  });
});

describe("tools", () => {
  const geo = { results: [{ name: "Lahore", admin1: "Punjab", country: "Pakistan", latitude: 31.5, longitude: 74.3, population: 11000000 }, { name: "Lahore", country: "United States", latitude: 1, longitude: 1, population: 100 }] };
  const forecast = {
    current: { temperature_2m: 18.4, apparent_temperature: 17.2, relative_humidity_2m: 60, weather_code: 45, wind_speed_10m: 6.4, time: "2026-12-09T16:00" },
    daily: { time: ["2026-12-09", "2026-12-10"], weather_code: [45, 0], temperature_2m_max: [21, 22], temperature_2m_min: [9, 10], precipitation_probability_max: [0, null] },
  };
  const fakeFetch = vi.fn(async (url: string | URL | Request) =>
    new Response(JSON.stringify(String(url).includes("geocoding") ? geo : forecast)),
  ) as unknown as typeof fetch;

  it("gets weather for the most populous matching city", async () => {
    const text = await getWeather("Lahore", fakeFetch);
    expect(text).toContain("Weather for Lahore, Punjab, Pakistan");
    expect(text).toContain("Now: 18°C (feels like 17°C), fog, humidity 60%, wind 6 km/h.");
    expect(text).toContain("2026-12-10: clear sky, 10–22°C, rain chance 0%.");
    expect(describeWeatherCode(999)).toBe("unknown conditions");
  });

  it("reports an unknown city instead of failing", async () => {
    const empty = vi.fn(async () => new Response("{}")) as unknown as typeof fetch;
    expect(await getWeather("Xyzabc", empty)).toContain("Couldn't find a city");
  });

  it("runs tool calls safely, including bad arguments and failures", async () => {
    let reason = "";
    const llm = { chat: vi.fn(), searchWeb: vi.fn(async (q: string) => `results for ${q}`) };
    const ctx = { llm, fetchFn: fakeFetch, onEscalate: (r: string) => (reason = r) };
    expect(await runToolCall({ id: "1", name: "web_search", arguments: '{"query":"PSL final"}' }, ctx)).toBe("results for PSL final");
    expect(await runToolCall({ id: "2", name: "escalate_to_owner", arguments: '{"reason":"order"}' }, ctx)).toMatch(/owner has been alerted/);
    expect(reason).toBe("order");
    expect(await runToolCall({ id: "3", name: "get_weather", arguments: "not json" }, ctx)).toBe("No city given.");
    expect(await runToolCall({ id: "4", name: "nope", arguments: "{}" }, ctx)).toMatch(/Unknown tool/);
    const broken = { ...ctx, fetchFn: (async () => { throw new Error("offline"); }) as unknown as typeof fetch };
    expect(await runToolCall({ id: "5", name: "get_weather", arguments: '{"city":"Lahore"}' }, broken)).toMatch(/couldn't fetch that/);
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

  it("behaves like a general assistant with business guardrails", () => {
    expect(prompt).toMatch(/as capable and natural as ChatGPT or Claude/);
    expect(prompt).toMatch(/Never invent or guess them/);
    expect(prompt).toContain("same language and script");
    expect(prompt).toMatch(/Never start with a greeting or salam on your own/);
    expect(prompt).toMatch(/Walaikum Assalam/);
    expect(prompt).toMatch(/Don't mention Baba Mast Atta Chakki.*unless the person asks/);
    expect(prompt).toMatch(/you're JARVIS, the AI assistant of Baba Mast Atta Chakki \(Fresh chakki atta mill in Sahiwal\.\)/);
    expect(prompt).toMatch(/web_search:/);
    expect(prompt).toMatch(/get_weather:/);
  });

  it("leaves out web search instructions when search is unavailable", () => {
    const p = buildSystemPrompt({ business: profile, faqs: [], products: [], chunks: [], tools: { webSearch: false, weather: true } });
    expect(p).not.toMatch(/web_search:/);
  });

  it("knows the salam etiquette and how to treat voice/image messages", () => {
    expect(prompt).toContain("'Assalam o Alaikum' / 'Salam' / 'السلام علیکم' → reply 'Walaikum Assalam'");
    expect(prompt).toContain("→ reply with the short form 'WS'");
    expect(prompt).toMatch(/only answering a salam .* do NOT greet again/);
    expect(prompt).toMatch(/\[Voice message\], \[Image\], \[Video\]/);
    expect(prompt).toMatch(/escalate_to_owner: ONLY when/);
    expect(prompt).toMatch(/WhatsApp group where someone @mentioned you\. Reply to NAME only/);
  });

  it("asks for a human, friendly WhatsApp style and uses the customer's name", () => {
    const p = buildSystemPrompt({ business: profile, faqs: [], products: [], chunks: [], customerName: "Ayesha" });
    expect(p).toContain('The person\'s WhatsApp name is "Ayesha"');
    expect(p).toMatch(/Sound like a real person/);
    expect(p).toMatch(/WhatsApp formatting only/);
  });

  it("drops empty sections", () => {
    const bare = buildSystemPrompt({ business: { ...profile, hours: "", location: "" }, faqs: [], products: [], chunks: [] });
    expect(bare).not.toContain("### Opening hours");
    expect(bare).not.toContain("### FAQs");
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
