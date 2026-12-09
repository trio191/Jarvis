import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** A person who logs in to the dashboard. Every user owns one business workspace. */
export const users = pgTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

/** The tenant. Everything below is scoped to a business, so one owner never sees another's data. */
export const businesses = pgTable("businesses", {
  id: id(),
  ownerId: uuid("owner_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // ---- Training: who the business is and how JARVIS should behave ----
  description: text("description").notNull().default(""),
  location: text("location").notNull().default(""),
  hours: text("hours").notNull().default(""),
  tone: text("tone").notNull().default("friendly"),
  language: text("language").notNull().default("auto"),
  instructions: text("instructions").notNull().default(""),
  dos: text("dos").notNull().default(""),
  donts: text("donts").notNull().default(""),
  greeting: text("greeting").notNull().default(""),
  fallbackMessage: text("fallback_message")
    .notNull()
    .default("Sorry, I'm having a small technical issue right now. Please send your message again in a minute 🙏"),
  // ---- Settings ----
  botEnabled: boolean("bot_enabled").notNull().default(true),
  escalationPhone: text("escalation_phone").notNull().default(""),
  takeoverMinutes: integer("takeover_minutes").notNull().default(30),
  apiKeyHash: text("api_key_hash"),
  apiKeyPrefix: text("api_key_prefix"),
  createdAt: createdAt(),
});

export const faqs = pgTable(
  "faqs",
  {
    id: id(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("faqs_business_idx").on(t.businessId)],
);

export const products = pgTable(
  "products",
  {
    id: id(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    price: text("price").notNull().default(""),
    description: text("description").notNull().default(""),
    inStock: boolean("in_stock").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("products_business_idx").on(t.businessId)],
);

export const documentStatus = pgEnum("document_status", ["ready", "failed"]);

export const documents = pgTable(
  "documents",
  {
    id: id(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    fileName: text("file_name").notNull(),
    status: documentStatus("status").notNull().default("ready"),
    charCount: integer("char_count").notNull().default(0),
    chunkCount: integer("chunk_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("documents_business_idx").on(t.businessId)],
);

/** Documents are split into chunks; the best chunks for each question are added to the prompt (RAG). */
export const docChunks = pgTable(
  "doc_chunks",
  {
    id: id(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    content: text("content").notNull(),
  },
  (t) => [
    index("doc_chunks_business_idx").on(t.businessId),
    // 'simple' config: no English stemming, so Roman Urdu / Urdu words match as typed.
    index("doc_chunks_fts_idx").using("gin", sql`to_tsvector('simple', ${t.content})`),
  ],
);

export const channel = pgEnum("channel", ["whatsapp", "playground", "api"]);

/** A customer chatting with the business (a WhatsApp number, a playground session or an API caller). */
export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    channel: channel("channel").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull().default(""),
    botPaused: boolean("bot_paused").notNull().default(false),
    pausedUntil: timestamp("paused_until", { withTimezone: true }),
    needsAttention: boolean("needs_attention").notNull().default(false),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("contacts_business_channel_external_uq").on(t.businessId, t.channel, t.externalId),
    index("contacts_business_last_idx").on(t.businessId, t.lastMessageAt),
  ],
);

export const messageRole = pgEnum("message_role", ["customer", "assistant", "owner"]);

export const messages = pgTable(
  "messages",
  {
    id: id(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    escalated: boolean("escalated").notNull().default(false),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    /** Internal note shown in the dashboard: escalation reason, AI error, "broadcast"… */
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    index("messages_contact_created_idx").on(t.contactId, t.createdAt),
    index("messages_business_created_idx").on(t.businessId, t.createdAt),
  ],
);

export const broadcastStatus = pgEnum("broadcast_status", ["sending", "done", "stopped", "failed"]);

/** A message the owner sends to a list of numbers, one by one, from their connected WhatsApp. */
export const broadcasts = pgTable(
  "broadcasts",
  {
    id: id(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    status: broadcastStatus("status").notNull().default("sending"),
    total: integer("total").notNull().default(0),
    error: text("error").notNull().default(""),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("broadcasts_business_idx").on(t.businessId, t.createdAt)],
);

export const recipientStatus = pgEnum("recipient_status", ["pending", "sent", "failed", "not_on_whatsapp", "skipped"]);

export const broadcastRecipients = pgTable(
  "broadcast_recipients",
  {
    id: id(),
    broadcastId: uuid("broadcast_id")
      .notNull()
      .references(() => broadcasts.id, { onDelete: "cascade" }),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    phone: text("phone").notNull(),
    status: recipientStatus("status").notNull().default("pending"),
    error: text("error").notNull().default(""),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("broadcast_recipients_broadcast_idx").on(t.broadcastId)],
);

export type User = typeof users.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type Faq = typeof faqs.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Channel = (typeof channel.enumValues)[number];
export type Broadcast = typeof broadcasts.$inferSelect;
export type BroadcastRecipient = typeof broadcastRecipients.$inferSelect;
