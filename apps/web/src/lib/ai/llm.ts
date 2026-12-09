import Groq from "groq-sdk";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatResult {
  content: string;
  promptTokens: number;
  completionTokens: number;
}

/** The engine depends on this interface, not on Groq directly, so the provider can be swapped or mocked in tests. */
export interface LLMClient {
  chat(messages: ChatMessage[], opts?: { json?: boolean }): Promise<ChatResult>;
}

export const DEFAULT_MODEL = "openai/gpt-oss-120b";

/**
 * Extra request settings per model family. Reasoning models (gpt-oss, qwen3) "think" before
 * answering and that thinking counts against the token limit, so keep it short and never return it.
 */
export function modelOptions(model: string) {
  if (model.startsWith("openai/gpt-oss")) return { reasoning_effort: "low" as const, include_reasoning: false };
  if (model.startsWith("qwen/qwen3")) return { reasoning_effort: "none" as const };
  return {};
}

export class GroqClient implements LLMClient {
  private client: Groq;

  constructor(
    apiKey = process.env.GROQ_API_KEY,
    private model = process.env.GROQ_MODEL || DEFAULT_MODEL,
  ) {
    if (!apiKey) throw new Error("GROQ_API_KEY is not set");
    this.client = new Groq({ apiKey, maxRetries: 2, timeout: 30_000 });
  }

  async chat(messages: ChatMessage[], { json = false } = {}): Promise<ChatResult> {
    const run = (useJson: boolean) =>
      this.client.chat.completions.create({
        model: this.model,
        messages,
        temperature: 0.6,
        max_completion_tokens: 2048,
        ...modelOptions(this.model),
        ...(useJson ? { response_format: { type: "json_object" as const } } : {}),
      });

    let completion;
    try {
      completion = await run(json);
    } catch (err) {
      // Groq rejects JSON mode when the model's output isn't valid JSON (json_validate_failed).
      // Retry once in plain mode; the parser accepts plain text as the reply.
      const status = (err as { status?: number }).status;
      if (!json || status !== 400) throw err;
      completion = await run(false);
    }

    return {
      content: completion.choices[0]?.message?.content ?? "",
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
    };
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
