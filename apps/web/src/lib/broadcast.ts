import { and, count, desc, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { broadcastRecipients, broadcasts, messages } from "@/db/schema";
import { upsertContact } from "./ai/engine";

export { MAX_BROADCAST_CHARS, MAX_RECIPIENTS, normalizePhone, parseNumbers } from "./phone";

export async function createBroadcast(db: DB, businessId: string, message: string, phones: string[]) {
  return db.transaction(async (tx) => {
    const [broadcast] = await tx.insert(broadcasts).values({ businessId, message, total: phones.length }).returning();
    const recipients = await tx
      .insert(broadcastRecipients)
      .values(phones.map((phone) => ({ broadcastId: broadcast.id, businessId, phone })))
      .returning({ id: broadcastRecipients.id, phone: broadcastRecipients.phone });
    return { broadcast, recipients };
  });
}

export interface BroadcastUpdate {
  businessId: string;
  broadcastId: string;
  recipientId?: string;
  status?: "sent" | "failed" | "not_on_whatsapp";
  error?: string;
  /** WhatsApp JID the message went to (for the conversation log). */
  jid?: string;
  /** The whole job finished: "done", "stopped" (owner pressed stop) or "failed" (e.g. WhatsApp disconnected). */
  finished?: "done" | "stopped" | "failed";
}

/** Apply a progress report from the gateway. Everything is scoped by business id. */
export async function applyBroadcastUpdate(db: DB, u: BroadcastUpdate) {
  const broadcast = await db.query.broadcasts.findFirst({
    where: and(eq(broadcasts.id, u.broadcastId), eq(broadcasts.businessId, u.businessId)),
  });
  if (!broadcast) return false;

  if (u.recipientId && u.status) {
    await db
      .update(broadcastRecipients)
      .set({ status: u.status, error: (u.error ?? "").slice(0, 300), sentAt: u.status === "sent" ? new Date() : null })
      .where(and(eq(broadcastRecipients.id, u.recipientId), eq(broadcastRecipients.broadcastId, broadcast.id)));

    // Show the message in the customer's conversation, without pausing JARVIS there.
    if (u.status === "sent" && u.jid) {
      const contact = await upsertContact(db, { businessId: u.businessId, channel: "whatsapp", externalId: u.jid }, new Date());
      await db.insert(messages).values({
        businessId: u.businessId,
        contactId: contact.id,
        role: "owner",
        content: broadcast.message,
        note: "Broadcast",
      });
    }
  }

  if (u.finished) {
    // Anyone not reached yet is marked skipped.
    await db
      .update(broadcastRecipients)
      .set({ status: "skipped" })
      .where(and(eq(broadcastRecipients.broadcastId, broadcast.id), eq(broadcastRecipients.status, "pending")));
    await db
      .update(broadcasts)
      .set({ status: u.finished, finishedAt: new Date(), error: (u.error ?? "").slice(0, 300) })
      .where(eq(broadcasts.id, broadcast.id));
  }
  return true;
}

/** Broadcasts with per-status counts, newest first. */
export async function listBroadcasts(db: DB, businessId: string, limit = 20) {
  const rows = await db.select().from(broadcasts).where(eq(broadcasts.businessId, businessId)).orderBy(desc(broadcasts.createdAt)).limit(limit);
  if (rows.length === 0) return [];
  const counts = await db
    .select({ broadcastId: broadcastRecipients.broadcastId, status: broadcastRecipients.status, n: count() })
    .from(broadcastRecipients)
    .where(inArray(broadcastRecipients.broadcastId, rows.map((r) => r.id)))
    .groupBy(broadcastRecipients.broadcastId, broadcastRecipients.status);
  return rows.map((b) => {
    const c = { pending: 0, sent: 0, failed: 0, not_on_whatsapp: 0, skipped: 0 };
    for (const row of counts) if (row.broadcastId === b.id) c[row.status] = row.n;
    return { ...b, counts: c };
  });
}

export async function getRecipients(db: DB, businessId: string, broadcastId: string) {
  return db
    .select()
    .from(broadcastRecipients)
    .where(and(eq(broadcastRecipients.broadcastId, broadcastId), eq(broadcastRecipients.businessId, businessId)));
}
