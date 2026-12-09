import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { businesses, contacts, faqs, messages, products, type Channel } from "@/db/schema";
import type { ChatMessage, LLMClient } from "./llm";
import { buildSystemPrompt } from "./prompt";
import { searchChunks } from "./retrieval";
import { pickRelevant } from "./text";
import { availableTools, runToolCall } from "./tools";
import { toWhatsAppText } from "./whatsapp-format";

export const HISTORY_LIMIT = 12;
/** Max model ↔ tool round trips per message (e.g. search, then answer). */
export const MAX_TOOL_ROUNDS = 4;
const MAX_FAQS = 25;
const MAX_PRODUCTS = 40;
const MAX_MESSAGE_CHARS = 2000;

export interface IncomingMessage {
  businessId: string;
  channel: Channel;
  /** WhatsApp JID, playground session id or API caller id. */
  externalId: string;
  name?: string;
  text: string;
}

export interface EngineDeps {
  db: DB;
  llm: LLMClient;
  now?: () => Date;
  /** Injected in tests for the weather tool. */
  fetchFn?: typeof fetch;
}

export type EngineResult =
  | { status: "replied"; reply: string; escalated: boolean; reason: string; notify: OwnerNotification | null }
  | { status: "bot_disabled" | "paused" | "empty"; reply: null };

export interface OwnerNotification {
  phone: string;
  text: string;
}

export class BusinessNotFoundError extends Error {
  constructor(id: string) {
    super(`Business ${id} not found`);
  }
}

export async function upsertContact(
  db: DB,
  { businessId, channel, externalId, name }: Pick<IncomingMessage, "businessId" | "channel" | "externalId" | "name">,
  now: Date,
) {
  const [contact] = await db
    .insert(contacts)
    .values({ businessId, channel, externalId, name: name ?? "", lastMessageAt: now })
    .onConflictDoUpdate({
      target: [contacts.businessId, contacts.channel, contacts.externalId],
      set: {
        lastMessageAt: now,
        ...(name ? { name } : {}),
      },
    })
    .returning();
  return contact;
}

/** The main loop: store the customer's message, decide whether JARVIS should answer, build the prompt, call the LLM and store the reply. */
export async function handleIncomingMessage(input: IncomingMessage, deps: EngineDeps): Promise<EngineResult> {
  const { db, llm } = deps;
  const now = deps.now?.() ?? new Date();
  const text = input.text.trim().slice(0, MAX_MESSAGE_CHARS);
  if (!text) return { status: "empty", reply: null };

  const business = await db.query.businesses.findFirst({ where: eq(businesses.id, input.businessId) });
  if (!business) throw new BusinessNotFoundError(input.businessId);

  const contact = await upsertContact(db, input, now);
  await db.insert(messages).values({
    businessId: business.id,
    contactId: contact.id,
    role: "customer",
    content: text,
    createdAt: now,
  });

  // The owner switched the bot off, or took over this chat.
  if (input.channel === "whatsapp" && !business.botEnabled) return { status: "bot_disabled", reply: null };
  if (contact.botPaused || (contact.pausedUntil && contact.pausedUntil > now)) {
    return { status: "paused", reply: null };
  }

  const [history, allFaqs, allProducts, chunks] = await Promise.all([
    db
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(eq(messages.contactId, contact.id))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(HISTORY_LIMIT),
    db.select().from(faqs).where(eq(faqs.businessId, business.id)).orderBy(asc(faqs.createdAt)),
    db.select().from(products).where(eq(products.businessId, business.id)).orderBy(asc(products.createdAt)),
    searchChunks(db, business.id, text),
  ]);

  const tools = availableTools(llm);
  const system = buildSystemPrompt({
    business,
    faqs: pickRelevant(allFaqs, text, (f) => `${f.question} ${f.answer}`, MAX_FAQS),
    products: pickRelevant(allProducts, text, (p) => `${p.name} ${p.description}`, MAX_PRODUCTS),
    chunks,
    customerName: input.name || contact.name || undefined,
    tools: { webSearch: tools.some((t) => t.name === "web_search"), weather: true },
    now,
  });

  const chat: ChatMessage[] = [
    { role: "system", content: system },
    ...history.reverse().map<ChatMessage>((m) => ({
      role: m.role === "customer" ? "user" : "assistant",
      content: m.content,
    })),
  ];

  const started = Date.now();
  let reply = "";
  let escalated = false;
  let reason = "";
  let promptTokens = 0;
  let completionTokens = 0;
  let aiError = "";
  const toolCtx = {
    llm,
    fetchFn: deps.fetchFn,
    onEscalate: (why: string) => {
      escalated = true;
      reason = why;
    },
  };

  try {
    // Agent loop: the model may call tools (search, weather, escalate) before giving its answer.
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const lastRound = round === MAX_TOOL_ROUNDS;
      const result = await llm.chat(chat, { tools: lastRound ? [] : tools });
      promptTokens += result.promptTokens;
      completionTokens += result.completionTokens;
      if (result.toolCalls.length === 0 || lastRound) {
        reply = toWhatsAppText(result.content);
        break;
      }
      chat.push({ role: "assistant", content: result.content, toolCalls: result.toolCalls });
      for (const call of result.toolCalls) {
        chat.push({ role: "tool", toolCallId: call.id, content: await runToolCall(call, toolCtx) });
      }
    }
    if (!reply) {
      reply = business.fallbackMessage;
      aiError = "Empty AI reply";
    }
  } catch (err) {
    // An AI/provider problem is not the customer's problem: no owner alert, just a note in the dashboard.
    console.error("[jarvis] LLM call failed", err);
    reply = business.fallbackMessage;
    aiError = `AI error: ${(err as Error).message ?? "unknown"}`.slice(0, 300);
  }

  await db.insert(messages).values({
    businessId: business.id,
    contactId: contact.id,
    role: "assistant",
    content: reply,
    escalated,
    note: aiError || (escalated ? `Escalated: ${reason}` : ""),
    promptTokens,
    completionTokens,
    latencyMs: Date.now() - started,
    createdAt: new Date(now.getTime() + 1),
  });

  // Test chats in the playground never flag a real conversation for the owner.
  if (escalated && input.channel !== "playground") {
    await db.update(contacts).set({ needsAttention: true }).where(eq(contacts.id, contact.id));
  }

  // Alert the owner once per open issue: if this chat is already flagged, don't message them again.
  const alreadyFlagged = contact.needsAttention;
  const notify =
    escalated && !alreadyFlagged && input.channel === "whatsapp" && business.escalationPhone.trim()
      ? {
          phone: business.escalationPhone.trim(),
          text: `🔔 JARVIS: ${input.name || contact.name || input.externalId.split("@")[0]} needs you.\nCustomer: "${text.slice(0, 300)}"\nReason: ${reason || "needs a human"}`,
        }
      : null;

  return { status: "replied", reply, escalated, reason, notify };
}

/** Owner replied (from their phone or the dashboard): log it and pause the bot for this chat. */
export async function recordOwnerMessage(
  db: DB,
  input: { businessId: string; channel: Channel; externalId: string; text: string },
  now = new Date(),
) {
  const business = await db.query.businesses.findFirst({ where: eq(businesses.id, input.businessId) });
  if (!business) throw new BusinessNotFoundError(input.businessId);
  const contact = await upsertContact(db, input, now);
  await db.insert(messages).values({
    businessId: business.id,
    contactId: contact.id,
    role: "owner",
    content: input.text.trim().slice(0, MAX_MESSAGE_CHARS),
    createdAt: now,
  });
  const pausedUntil = new Date(now.getTime() + business.takeoverMinutes * 60_000);
  await db
    .update(contacts)
    .set({ pausedUntil, needsAttention: false })
    .where(and(eq(contacts.id, contact.id), eq(contacts.businessId, business.id)));
  return { contactId: contact.id, pausedUntil };
}

/** Usage numbers for the overview page. Real customers only; tokens include playground tests (they cost too). */
export async function getUsageStats(db: DB, businessId: string, since: Date) {
  const result = await db.execute<{
    customer_messages: number;
    ai_replies: number;
    escalations: number;
    tokens: number;
    avg_latency: number;
  }>(sql`
    SELECT
      count(*) FILTER (WHERE m.role = 'customer' AND c.channel <> 'playground')::int AS customer_messages,
      count(*) FILTER (WHERE m.role = 'assistant' AND c.channel <> 'playground')::int AS ai_replies,
      count(*) FILTER (WHERE m.escalated AND c.channel <> 'playground')::int AS escalations,
      coalesce(sum(m.prompt_tokens + m.completion_tokens), 0)::int AS tokens,
      coalesce(avg(m.latency_ms) FILTER (WHERE m.role = 'assistant' AND c.channel <> 'playground'), 0)::int AS avg_latency
    FROM messages m
    JOIN contacts c ON c.id = m.contact_id
    WHERE m.business_id = ${businessId} AND m.created_at >= ${since.toISOString()}
  `);
  return result.rows[0];
}
