"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { businesses, contacts, documents, faqs, products } from "@/db/schema";
import { generateApiKey } from "@/lib/api-keys";
import { recordOwnerMessage } from "@/lib/ai/engine";
import { requireAccount } from "@/lib/auth";
import { sendWhatsAppMessage } from "@/lib/gateway";
import { extractText, saveDocument, UnsupportedFileError } from "@/lib/knowledge";
import {
  faqSchema,
  firstError,
  productSchema,
  settingsSchema,
  trainingSchema,
  type FormState,
} from "@/lib/validation";

// Every action loads the business from the session and filters by its id, so a user can only
// ever change their own workspace — even if they tamper with ids in the form.

export async function updateTraining(_prev: FormState, formData: FormData): Promise<FormState> {
  const { business } = await requireAccount();
  const parsed = trainingSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstError(parsed.error) };
  await getDb().update(businesses).set(parsed.data).where(eq(businesses.id, business.id));
  revalidatePath("/dashboard", "layout");
  return { ok: true, message: "Training saved. JARVIS uses it from the next message." };
}

export async function addFaq(_prev: FormState, formData: FormData): Promise<FormState> {
  const { business } = await requireAccount();
  const parsed = faqSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstError(parsed.error) };
  await getDb().insert(faqs).values({ businessId: business.id, ...parsed.data });
  revalidatePath("/dashboard/faqs");
  return { ok: true, message: "FAQ added" };
}

export async function deleteFaq(id: string) {
  const { business } = await requireAccount();
  await getDb().delete(faqs).where(and(eq(faqs.id, id), eq(faqs.businessId, business.id)));
  revalidatePath("/dashboard/faqs");
}

export async function addProduct(_prev: FormState, formData: FormData): Promise<FormState> {
  const { business } = await requireAccount();
  const parsed = productSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstError(parsed.error) };
  await getDb().insert(products).values({ businessId: business.id, ...parsed.data });
  revalidatePath("/dashboard/products");
  return { ok: true, message: "Product added" };
}

export async function deleteProduct(id: string) {
  const { business } = await requireAccount();
  await getDb().delete(products).where(and(eq(products.id, id), eq(products.businessId, business.id)));
  revalidatePath("/dashboard/products");
}

export async function toggleProductStock(id: string, inStock: boolean) {
  const { business } = await requireAccount();
  await getDb()
    .update(products)
    .set({ inStock })
    .where(and(eq(products.id, id), eq(products.businessId, business.id)));
  revalidatePath("/dashboard/products");
}

export async function uploadDocument(_prev: FormState, formData: FormData): Promise<FormState> {
  const { business } = await requireAccount();
  const file = formData.get("file");
  const title = String(formData.get("title") ?? "");
  const pasted = String(formData.get("text") ?? "").trim();

  try {
    let text = pasted;
    let fileName = "pasted-text.txt";
    if (file instanceof File && file.size > 0) {
      text = await extractText(file.name, new Uint8Array(await file.arrayBuffer()));
      fileName = file.name;
    }
    if (!text.trim()) return { error: "Choose a file or paste some text" };
    const doc = await saveDocument(getDb(), business.id, { title, fileName, text });
    revalidatePath("/dashboard/documents");
    return { ok: true, message: `"${doc.title}" added — ${doc.chunkCount} sections indexed.` };
  } catch (err) {
    if (err instanceof UnsupportedFileError) return { error: err.message };
    console.error("[jarvis] upload failed", err);
    return { error: "Could not read this file" };
  }
}

export async function deleteDocument(id: string) {
  const { business } = await requireAccount();
  await getDb().delete(documents).where(and(eq(documents.id, id), eq(documents.businessId, business.id)));
  revalidatePath("/dashboard/documents");
}

export async function updateSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const { business } = await requireAccount();
  const parsed = settingsSchema.safeParse({
    botEnabled: formData.get("botEnabled") === "on",
    escalationPhone: formData.get("escalationPhone") ?? "",
    takeoverMinutes: formData.get("takeoverMinutes") ?? 30,
  });
  if (!parsed.success) return { error: firstError(parsed.error) };
  await getDb().update(businesses).set(parsed.data).where(eq(businesses.id, business.id));
  revalidatePath("/dashboard", "layout");
  return { ok: true, message: "Settings saved" };
}

export async function regenerateApiKey(): Promise<{ key: string }> {
  const { business } = await requireAccount();
  const { key, hash, prefix } = generateApiKey();
  await getDb().update(businesses).set({ apiKeyHash: hash, apiKeyPrefix: prefix }).where(eq(businesses.id, business.id));
  revalidatePath("/dashboard/settings");
  return { key };
}

export async function setContactPaused(contactId: string, paused: boolean) {
  const { business } = await requireAccount();
  await getDb()
    .update(contacts)
    .set({ botPaused: paused, pausedUntil: null })
    .where(and(eq(contacts.id, contactId), eq(contacts.businessId, business.id)));
  revalidatePath(`/dashboard/conversations/${contactId}`);
  revalidatePath("/dashboard/conversations");
}

export async function markResolved(contactId: string) {
  const { business } = await requireAccount();
  await getDb()
    .update(contacts)
    .set({ needsAttention: false })
    .where(and(eq(contacts.id, contactId), eq(contacts.businessId, business.id)));
  revalidatePath(`/dashboard/conversations/${contactId}`);
  revalidatePath("/dashboard/conversations");
}

/** Owner replies from the dashboard: send on WhatsApp, log it, pause the bot for this chat. */
export async function sendOwnerReply(contactId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const { business } = await requireAccount();
  const text = String(formData.get("text") ?? "").trim();
  if (!text) return { error: "Write a message first" };

  const db = getDb();
  const contact = await db.query.contacts.findFirst({
    where: and(eq(contacts.id, contactId), eq(contacts.businessId, business.id)),
  });
  if (!contact) return { error: "Conversation not found" };
  if (contact.channel !== "whatsapp") return { error: "Manual replies are only for WhatsApp chats" };

  try {
    await sendWhatsAppMessage(business.id, contact.externalId, text);
  } catch {
    return { error: "WhatsApp is not connected. Connect it first." };
  }
  await recordOwnerMessage(db, { businessId: business.id, channel: "whatsapp", externalId: contact.externalId, text });
  revalidatePath(`/dashboard/conversations/${contactId}`);
  return { ok: true, message: `Sent. JARVIS is paused here for ${business.takeoverMinutes} minutes.` };
}
