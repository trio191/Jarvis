import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { businesses, users, type Business } from "@/db/schema";
import type { ChatMessage, ChatResult, LLMClient } from "@/lib/ai/llm";

export async function resetDb() {
  await getDb().execute(sql`TRUNCATE users, businesses, faqs, products, documents, doc_chunks, contacts, messages CASCADE`);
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

/** A fake LLM that records what it was sent and answers with a scripted reply. */
export class FakeLLM implements LLMClient {
  calls: ChatMessage[][] = [];
  constructor(private respond: (messages: ChatMessage[]) => string | Promise<string> = () => JSON.stringify({ reply: "OK", escalate: false, reason: "" })) {}
  async chat(messages: ChatMessage[]): Promise<ChatResult> {
    this.calls.push(messages);
    return { content: await this.respond(messages), promptTokens: 120, completionTokens: 30 };
  }
  get lastSystemPrompt() {
    return this.calls.at(-1)?.[0].content ?? "";
  }
}
