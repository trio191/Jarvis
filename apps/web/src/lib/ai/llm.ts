import Groq from "groq-sdk";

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

/** The engine depends on this interface, not on Groq directly, so the provider can be swapped or mocked in tests. */
export interface LLMClient {
  chat(messages: ChatMessage[], opts?: { tools?: ToolDefinition[] }): Promise<ChatResult>;
  /** Optional: live web search. Returns a short summary with source links. */
  searchWeb?(query: string): Promise<string>;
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
  ) {
    if (!apiKey) throw new Error("GROQ_API_KEY is not set");
    this.client = new Groq({ apiKey, maxRetries: 2, timeout: 40_000 });
  }

  async chat(messages: ChatMessage[], { tools = [] }: { tools?: ToolDefinition[] } = {}): Promise<ChatResult> {
    const run = (withTools: boolean) =>
      this.client.chat.completions.create({
        model: this.model,
        // The SDK's message union is stricter than the wire format; the shape is OpenAI-compatible.
        messages: toProviderMessages(messages) as never,
        temperature: 0.7,
        max_completion_tokens: 2048,
        ...modelOptions(this.model),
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
