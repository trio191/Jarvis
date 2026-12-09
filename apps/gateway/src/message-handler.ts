import type { WAMessage } from "baileys";
import { buildMediaPayload, detectMedia, type MediaDeps } from "./media.js";
import type { IncomingMedia, WebClient } from "./web-client.js";

/** The parts of a Baileys socket the handler needs — small enough to fake in tests. */
export interface SocketLike {
  sendMessage(jid: string, content: { text: string }, options?: { quoted?: WAMessage }): Promise<{ key: { id?: string | null } } | undefined>;
  sendPresenceUpdate(type: "composing" | "paused" | "available", jid?: string): Promise<void>;
  readMessages(keys: WAMessage["key"][]): Promise<void>;
}

export interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export interface HandlerContext {
  businessId: string;
  sock: SocketLike;
  web: WebClient;
  /** Ids of messages this gateway sent, so they are not mistaken for the owner typing on their phone. */
  sentByBot: Set<string>;
  logger: Logger;
  /** Our own sends can echo back before sendMessage() resolves; wait this long before calling it an owner message. */
  ownerEchoDelayMs?: number;
  /** Downloads voice notes, images and videos. Without it, media messages are ignored. */
  media?: MediaDeps;
  /** The bot's own ids (phone number and LID) — used to detect @mentions in groups. */
  botIds?: () => string[];
  /** Group name lookup (cached by the session). */
  groupName?: (groupJid: string) => Promise<string>;
}

const TOO_LARGE_REPLY = "Sorry, that file is too large for me to open. Could you send a shorter clip or type your question? 🙏";

const USER_SUFFIX = "@s.whatsapp.net";

/** Status updates, broadcast lists and channels are never answered. (Groups: only when @mentioned.) */
export function isIgnoredJid(jid: string | null | undefined): boolean {
  if (!jid) return true;
  return jid.endsWith("@broadcast") || jid.endsWith("@newsletter") || jid === "status@broadcast";
}

export const isGroupJid = (jid: string | null | undefined) => !!jid?.endsWith("@g.us");

/** "923001112223:5@s.whatsapp.net" → "923001112223" (device suffix and server removed). */
export const userPart = (jid: string) => jid.split("@")[0].split(":")[0];

/** All JIDs @mentioned in a message (text, or a photo/video caption). */
export function mentionedJids(message: WAMessage["message"]): string[] {
  if (!message) return [];
  const m = message.ephemeralMessage?.message ?? message.viewOnceMessage?.message ?? message.viewOnceMessageV2?.message ?? message;
  const holders = [m.extendedTextMessage, m.imageMessage, m.videoMessage, m.documentMessage] as ({ contextInfo?: { mentionedJid?: string[] | null } | null } | null | undefined)[];
  return holders.flatMap((h) => h?.contextInfo?.mentionedJid ?? []);
}

/** Remove "@923001112223" style mention tokens of the bot from the text. */
export function stripMentions(text: string, ids: string[]): string {
  let out = text;
  for (const id of ids) out = out.replaceAll(`@${id}`, " ");
  return out.replace(/\s{2,}/g, " ").trim();
}

/**
 * WhatsApp now addresses some chats by an anonymous LID (`…@lid`) with the phone-number JID in
 * `remoteJidAlt`. Prefer the phone-number JID so the dashboard shows real numbers and one customer
 * keeps one conversation.
 */
export function chatJid(key: WAMessage["key"]): string | null {
  const candidates = [key.remoteJid, (key as { remoteJidAlt?: string }).remoteJidAlt];
  return candidates.find((j) => j?.endsWith(USER_SUFFIX)) ?? key.remoteJid ?? null;
}

/** Text from the message types customers actually send (plain, replies, captions, button picks). */
export function extractText(message: WAMessage["message"]): string | null {
  if (!message) return null;
  const inner =
    message.ephemeralMessage?.message ??
    message.viewOnceMessage?.message ??
    message.viewOnceMessageV2?.message ??
    message.editedMessage?.message ??
    message;
  const text =
    inner.conversation ??
    inner.extendedTextMessage?.text ??
    inner.imageMessage?.caption ??
    inner.videoMessage?.caption ??
    inner.documentMessage?.caption ??
    inner.buttonsResponseMessage?.selectedDisplayText ??
    inner.listResponseMessage?.title ??
    inner.templateButtonReplyMessage?.selectedDisplayText ??
    null;
  return text?.trim() ? text.trim() : null;
}

export function phoneToJid(phoneOrJid: string): string {
  if (phoneOrJid.includes("@")) return phoneOrJid;
  return `${phoneOrJid.replace(/[^\d]/g, "")}${USER_SUFFIX}`;
}

export async function sendTracked(ctx: Pick<HandlerContext, "sock" | "sentByBot">, jid: string, text: string, quoted?: WAMessage) {
  const sent = await ctx.sock.sendMessage(jid, { text }, quoted ? { quoted } : undefined);
  const id = sent?.key?.id;
  if (id) {
    ctx.sentByBot.add(id);
    // Keep the set from growing forever.
    if (ctx.sentByBot.size > 5000) ctx.sentByBot.delete(ctx.sentByBot.values().next().value!);
  }
  return sent;
}

/** Handle one `messages.upsert` event for a business's WhatsApp session. */
export async function handleUpsert(
  event: { messages: WAMessage[]; type: string },
  ctx: HandlerContext,
): Promise<void> {
  for (const msg of event.messages) {
    try {
      await handleOne(msg, event.type, ctx);
    } catch (err) {
      ctx.logger.error({ err, businessId: ctx.businessId, id: msg.key.id }, "failed to handle message");
    }
  }
}

async function handleOne(msg: WAMessage, type: string, ctx: HandlerContext) {
  if (isGroupJid(msg.key.remoteJid)) return handleGroup(msg, type, ctx);
  const jid = chatJid(msg.key);
  if (!jid || isIgnoredJid(jid) || isIgnoredJid(msg.key.remoteJid)) return;
  const text = extractText(msg.message);

  if (msg.key.fromMe) {
    const id = msg.key.id ?? "";
    if (!ctx.sentByBot.has(id)) await new Promise((r) => setTimeout(r, ctx.ownerEchoDelayMs ?? 1500));
    if (ctx.sentByBot.has(id)) {
      ctx.sentByBot.delete(id);
      return;
    }
    // The owner typed this on their own phone: JARVIS steps back in this chat.
    if (text && type === "notify") await ctx.web.ownerMessage({ businessId: ctx.businessId, to: jid, text });
    return;
  }

  // Only live messages — not history synced when the device links.
  if (type !== "notify") return;
  const mediaInfo = ctx.media ? detectMedia(msg.message) : null;
  if (!text && !mediaInfo) return;

  await ctx.sock.readMessages([msg.key]).catch(() => undefined);
  await ctx.sock.sendPresenceUpdate("composing", jid).catch(() => undefined);
  try {
    let media: IncomingMedia | undefined;
    if (mediaInfo && ctx.media) {
      const payload = await buildMediaPayload(msg, mediaInfo, ctx.media);
      if ("tooLarge" in payload) {
        await sendTracked(ctx, jid, TOO_LARGE_REPLY);
        return;
      }
      media = payload;
    }
    const result = await ctx.web.incoming({
      businessId: ctx.businessId,
      from: jid,
      name: msg.pushName ?? undefined,
      text: text ?? "",
      media,
    });
    if (result.reply) await sendTracked(ctx, jid, result.reply);
    if (result.notify?.phone) await sendTracked(ctx, phoneToJid(result.notify.phone), result.notify.text);
    ctx.logger.info({ businessId: ctx.businessId, status: result.status }, "handled customer message");
  } finally {
    await ctx.sock.sendPresenceUpdate("paused", jid).catch(() => undefined);
  }
}

/**
 * Groups: JARVIS stays silent unless someone @mentions it. Then it answers in the group, quoting
 * the message. The whole group is one conversation in the dashboard.
 */
async function handleGroup(msg: WAMessage, type: string, ctx: HandlerContext) {
  const groupJid = msg.key.remoteJid!;
  if (msg.key.fromMe || type !== "notify") return;
  const ids = (ctx.botIds?.() ?? []).filter(Boolean);
  const mentions = mentionedJids(msg.message);
  const mentioned = mentions.some((j) => ids.includes(userPart(j)));
  // One line per group message so a missed mention is easy to diagnose.
  ctx.logger.info({ group: groupJid, mentions: mentions.map(userPart), botIds: ids, mentioned }, mentioned ? "group: JARVIS mentioned" : "group: not mentioned, ignoring");
  if (!mentioned) return;

  const mediaInfo = ctx.media ? detectMedia(msg.message) : null;
  const text = stripMentions(extractText(msg.message) ?? "", ids);
  const groupName = (await ctx.groupName?.(groupJid).catch(() => "")) || "WhatsApp group";
  const sender = msg.pushName || userPart((msg.key as { participantAlt?: string }).participantAlt ?? msg.key.participant ?? "someone");
  const header = `[Group "${groupName}" — message from ${sender}]`;

  await ctx.sock.readMessages([msg.key]).catch(() => undefined);
  await ctx.sock.sendPresenceUpdate("composing", groupJid).catch(() => undefined);
  try {
    let media: IncomingMedia | undefined;
    if (mediaInfo && ctx.media) {
      const payload = await buildMediaPayload(msg, mediaInfo, ctx.media);
      if ("tooLarge" in payload) {
        await sendTracked(ctx, groupJid, TOO_LARGE_REPLY, msg);
        return;
      }
      media = { ...payload, caption: payload.caption ? stripMentions(payload.caption, ids) || undefined : undefined };
    }
    const result = await ctx.web.incoming({
      businessId: ctx.businessId,
      from: groupJid,
      name: groupName,
      text: media ? header : `${header} ${text || "(mentioned you without a question)"}`,
      media,
    });
    if (result.reply) await sendTracked(ctx, groupJid, result.reply, msg);
    if (result.notify?.phone) await sendTracked(ctx, phoneToJid(result.notify.phone), result.notify.text);
    ctx.logger.info({ businessId: ctx.businessId, group: groupJid, status: result.status }, "answered group mention");
  } finally {
    await ctx.sock.sendPresenceUpdate("paused", groupJid).catch(() => undefined);
  }
}
