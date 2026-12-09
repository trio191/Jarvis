import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { businesses, users, type Business } from "@/db/schema";
import type { ChatMessage, ChatResult, LLMClient, ToolCall, ToolDefinition } from "@/lib/ai/llm";

export async function resetDb() {
  await getDb().execute(sql`TRUNCATE users, businesses, faqs, products, documents, doc_chunks, contacts, messages, broadcasts, broadcast_recipients CASCADE`);
}

let n = 0;
export async function createBusiness(overrides: Partial<Business> = {}) {
  n += 1;
  const db = getDb();
  const [user] = await db
    .insert(users)
    .values({ name: `Owner ${n}`, email: `owner${n}-${Date.now()}@test.pk`, passwordHash: "x" })
    .returning();
  const [business] = await db
    .insert(businesses)
    .values({ ownerId: user.id, name: `Shop ${n}`, ...overrides })
    .returning();
  return { user, business };
}

type Scripted = string | { content?: string; toolCalls?: ToolCall[] };

/** A fake LLM that records what it was sent and answers with a scripted reply (text or tool calls). */
export class FakeLLM implements LLMClient {
  calls: ChatMessage[][] = [];
  toolsSeen: ToolDefinition[][] = [];
  searches: string[] = [];
  constructor(
    private respond: (messages: ChatMessage[], round: number) => Scripted | Promise<Scripted> = () => "OK",
    withSearch = true,
  ) {
    if (!withSearch) this.searchWeb = undefined;
  }
  async chat(messages: ChatMessage[], opts: { tools?: ToolDefinition[] } = {}): Promise<ChatResult> {
    this.calls.push(structuredClone(messages));
    this.toolsSeen.push(opts.tools ?? []);
    const out = await this.respond(messages, messages.filter((m) => m.role === "tool").length);
    const r = typeof out === "string" ? { content: out } : out;
    return { content: r.content ?? "", toolCalls: r.toolCalls ?? [], promptTokens: 120, completionTokens: 30 };
  }
  searchWeb?: (query: string) => Promise<string> = async (query) => {
    this.searches.push(query);
    return `Top result for "${query}": Pakistan won by 5 wickets. Source: https://example.com/news`;
  };
  get lastSystemPrompt() {
    return this.calls.at(-1)?.[0].content ?? "";
  }
}

export const toolCall = (name: string, args: Record<string, unknown>, id = `call_${name}`): ToolCall => ({ id, name, arguments: JSON.stringify(args) });
