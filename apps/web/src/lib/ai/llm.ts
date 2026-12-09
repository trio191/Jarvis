import Groq, { toFile } from "groq-sdk";

export interface ToolCall {
  id: string;
  name: string;
  /** JSON string produced by the model — validate before use. */
  arguments: string;
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
  promptTokens: number;
  completionTokens: number;
}

export interface ImageInput {
  mimeType: string;
  /** base64 */
  data: string;
}

/** The engine depends on this interface, not on Groq directly, so the provider can be swapped or mocked in tests. */
export interface LLMClient {
  chat(messages: ChatMessage[], opts?: { tools?: ToolDefinition[] }): Promise<ChatResult>;
  /** Optional: live web search. Returns a short summary with source links. */
  searchWeb?(query: string): Promise<string>;
  /** Optional: speech-to-text for voice notes and video audio. */
  transcribeAudio?(audio: Uint8Array, mimeType: string): Promise<string>;
  /** Optional: describe images (photos, screenshots, video frames) in text. */
  describeImages?(images: ImageInput[], hint?: string): Promise<string>;
}

export const DEFAULT_MODEL = "openai/gpt-oss-120b";
/** Used when the main model is rate-limited or down (it has its own Groq limits). */
export const DEFAULT_FALLBACK_MODEL = "openai/gpt-oss-20b";
export const DEFAULT_WHISPER_MODEL = "whisper-large-v3-turbo";
export const DEFAULT_VISION_MODEL = "qwen/qwen3.8-27b";

/** Errors worth retrying on another model: rate limits, timeouts, server errors, retired models. */
export function isRetryableError(err: unknown): boolean {
  const status = (err as { status?: number }).status;
  if (status === 401 || status === 403) return false; // bad key — another model won't help
  return true;
}

function audioFileName(mimeType: string) {
  if (/ogg|opus/.test(mimeType)) return "voice.ogg";
  if (/mpeg|mp3/.test(mimeType)) return "audio.mp3";
  if (/mp4|m4a|aac/.test(mimeType)) return "audio.m4a";
  if (/wav/.test(mimeType)) return "audio.wav";
  if (/webm/.test(mimeType)) return "audio.webm";
  return "audio.ogg";
}

/**
 * Extra request settings per model family. Reasoning models (gpt-oss, qwen3) "think" before
 * answering and that thinking counts against the token limit, so keep it short and never return it.
 */
export function modelOptions(model: string) {
  if (model.startsWith("openai/gpt-oss")) return { reasoning_effort: "low" as const, include_reasoning: false };
  if (model.startsWith("qwen/qwen3")) return { reasoning_effort: "none" as const };
  return {};
}

/** Convert our message shape to the OpenAI-compatible shape Groq expects. */
export function toProviderMessages(messages: ChatMessage[]) {
  return messages.map((m) => {
    if (m.role === "tool") return { role: "tool" as const, tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant" as const,
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments } })),
      };
    }
    return { role: m.role, content: m.content };
  });
}

export class GroqClient implements LLMClient {
  private client: Groq;

  constructor(
    apiKey = process.env.GROQ_API_KEY,
    private model = process.env.GROQ_MODEL || DEFAULT_MODEL,
    private searchModel = process.env.GROQ_SEARCH_MODEL || DEFAULT_MODEL,
    private fallbackModel = process.env.GROQ_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL,
    private whisperModel = process.env.GROQ_WHISPER_MODEL || DEFAULT_WHISPER_MODEL,
    private visionModel = process.env.GROQ_VISION_MODEL || DEFAULT_VISION_MODEL,
  ) {
    if (!apiKey) throw new Error("GROQ_API_KEY is not set");
    // One quick retry only: on a rate limit we'd rather switch model than make the customer wait.
    this.client = new Groq({ apiKey, maxRetries: 1, timeout: 40_000 });
  }

  /** Try the main model, then the fallback model if the first is rate-limited, failing or returns nothing. */
  async chat(messages: ChatMessage[], opts: { tools?: ToolDefinition[] } = {}): Promise<ChatResult> {
    const models = [...new Set([this.model, this.fallbackModel])];
    let lastError: unknown;
    for (const model of models) {
      try {
        const result = await this.chatWith(model, messages, opts);
        if (result.content.trim() || result.toolCalls.length) return result;
        lastError = new Error(`${model} returned an empty reply`);
      } catch (err) {
        lastError = err;
        if (!isRetryableError(err)) throw err;
      }
      console.warn(`[jarvis] ${model} failed, trying next model:`, (lastError as Error).message);
    }
    throw lastError;
  }

  private async chatWith(model: string, messages: ChatMessage[], { tools = [] }: { tools?: ToolDefinition[] }): Promise<ChatResult> {
    const run = (withTools: boolean) =>
      this.client.chat.completions.create({
        model,
        // The SDK's message union is stricter than the wire format; the shape is OpenAI-compatible.
        messages: toProviderMessages(messages) as never,
        temperature: 0.7,
        max_completion_tokens: 2048,
        ...modelOptions(model),
        ...(withTools && tools.length
          ? { tools: tools.map((t) => ({ type: "function" as const, function: t })), tool_choice: "auto" as const }
          : {}),
      });

    let completion;
    try {
      completion = await run(true);
    } catch (err) {
      // Models occasionally emit a malformed tool call (400 tool_use_failed). Answer without tools instead.
      if (!tools.length || (err as { status?: number }).status !== 400) throw err;
      completion = await run(false);
    }

    const message = completion.choices[0]?.message;
    return {
      content: message?.content ?? "",
      toolCalls: (message?.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments })),
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
    };
  }

  /**
   * Live web search through Groq's built-in browser_search tool. It runs as its own request because
   * built-in tools can't be relied on alongside custom function tools or JSON output.
   */
  async searchWeb(query: string): Promise<string> {
    const completion = await this.client.chat.completions.create({
      model: this.searchModel,
      messages: [
        {
          role: "system",
          content:
            "Search the web and answer with a short factual summary (max 8 lines) of what you found, including dates and numbers where relevant. End with up to 3 source URLs.",
        },
        { role: "user", content: query },
      ],
      tools: [{ type: "browser_search" }],
      tool_choice: "required",
      max_completion_tokens: 2048,
      ...modelOptions(this.searchModel),
    });
    return completion.choices[0]?.message?.content?.trim() || "No results found.";
  }

  async transcribeAudio(audio: Uint8Array, mimeType: string): Promise<string> {
    const file = await toFile(Buffer.from(audio), audioFileName(mimeType), { type: mimeType });
    const result = await this.client.audio.transcriptions.create({ file, model: this.whisperModel, temperature: 0 });
    return result.text.trim();
  }

  async describeImages(images: ImageInput[], hint = ""): Promise<string> {
    const completion = await this.client.chat.completions.create({
      model: this.visionModel,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                "Describe these image(s) for a WhatsApp assistant who can't see them. Include: what it shows, any products, " +
                "all readable text copied exactly (OCR), and anything the sender probably wants to know. Do not identify real people by name. " +
                `Reply in English, max 12 lines.${hint ? ` Context from the sender: "${hint}"` : ""}`,
            },
            ...images.slice(0, 3).map((img) => ({ type: "image_url" as const, image_url: { url: `data:${img.mimeType};base64,${img.data}` } })),
          ],
        },
      ],
      max_completion_tokens: 1024,
      ...modelOptions(this.visionModel),
    });
    return completion.choices[0]?.message?.content?.trim() || "";
  }
}

let defaultClient: LLMClient | undefined;
export function getLLM(): LLMClient {
  defaultClient ??= new GroqClient();
  return defaultClient;
}

/** Swap the LLM (used by tests, or to plug in another provider). */
export function setLLM(client: LLMClient | undefined) {
  defaultClient = client;
}
