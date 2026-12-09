import { describe, expect, it } from "vitest";
import { handleUpsert, mentionedJids, stripMentions, userPart, type HandlerContext } from "../src/message-handler.js";
import { FakeSocket, FakeWeb, silentLogger } from "./fakes.js";
import type { WAMessage } from "baileys";

const BIZ = "0b6f6a0e-8a52-4a41-9c1f-1d2b3c4d5e6f";
const GROUP = "120363025555555555@g.us";
const BOT_PN = "923001112223";
const BOT_LID = "198765432101234";

function groupMsg(text: string, mentions: string[], extra: Partial<WAMessage["key"]> = {}, message?: WAMessage["message"]): WAMessage {
  return {
    key: { remoteJid: GROUP, fromMe: false, id: `G${Math.random()}`, participant: "55555@lid", participantAlt: "923339998887@s.whatsapp.net", ...extra },
    pushName: "Bilal",
    message: message ?? { extendedTextMessage: { text, contextInfo: { mentionedJid: mentions } } },
  } as WAMessage;
}

function ctx(web = new FakeWeb({ reply: "Ji Bilal, Lahore mein 18°C hai.", status: "replied", notify: null })) {
  const sock = new FakeSocket();
  const c: HandlerContext & { sock: FakeSocket; web: FakeWeb } = {
    businessId: BIZ,
    sock,
    web,
    sentByBot: new Set(),
    logger: silentLogger,
    botIds: () => [BOT_PN, BOT_LID],
    groupName: async () => "Rao Family",
  };
  return c;
}

describe("group helpers", () => {
  it("reads mentions from text and captions, and strips the bot's mention", () => {
    expect(mentionedJids({ extendedTextMessage: { contextInfo: { mentionedJid: ["1@s.whatsapp.net"] } } })).toEqual(["1@s.whatsapp.net"]);
    expect(mentionedJids({ imageMessage: { contextInfo: { mentionedJid: ["2@lid"] } } })).toEqual(["2@lid"]);
    expect(mentionedJids({ conversation: "hi" })).toEqual([]);
    expect(userPart("923001112223:5@s.whatsapp.net")).toBe("923001112223");
    expect(stripMentions(`@${BOT_LID} Lahore ka mausam?`, [BOT_PN, BOT_LID])).toBe("Lahore ka mausam?");
  });
});

describe("groups", () => {
  it("stays silent when the bot isn't mentioned", async () => {
    const c = ctx();
    await handleUpsert({ type: "notify", messages: [groupMsg("hello sab ko", [])] }, c);
    await handleUpsert({ type: "notify", messages: [groupMsg("@923331234567 tum batao", ["923331234567@s.whatsapp.net"])] }, c);
    expect(c.web.incomingCalls).toHaveLength(0);
    expect(c.sock.sent).toHaveLength(0);
    expect(c.sock.read).toBe(0);
  });

  it("answers in the group, quoting the message, when @mentioned by phone number", async () => {
    const c = ctx();
    const msg = groupMsg(`@${BOT_PN} Lahore ka mausam kaisa hai?`, [`${BOT_PN}@s.whatsapp.net`]);
    await handleUpsert({ type: "notify", messages: [msg] }, c);
    expect(c.web.incomingCalls).toEqual([
      { businessId: BIZ, from: GROUP, name: "Rao Family", text: '[Group "Rao Family" — message from Bilal] Lahore ka mausam kaisa hai?', media: undefined },
    ]);
    expect(c.sock.sent).toEqual([expect.objectContaining({ jid: GROUP, text: "Ji Bilal, Lahore mein 18°C hai.", quotedId: msg.key.id })]);
  });

  it("also works when WhatsApp uses the anonymous LID for the mention", async () => {
    const c = ctx();
    await handleUpsert({ type: "notify", messages: [groupMsg(`@${BOT_LID} hi`, [`${BOT_LID}@lid`])] }, c);
    expect(c.web.incomingCalls[0].text).toBe('[Group "Rao Family" — message from Bilal] hi');
  });

  it("handles a bare mention and a mentioned photo", async () => {
    const c = ctx();
    c.media = { download: async () => Buffer.from("jpg") };
    await handleUpsert({ type: "notify", messages: [groupMsg(`@${BOT_PN}`, [`${BOT_PN}@s.whatsapp.net`])] }, c);
    expect(c.web.incomingCalls[0].text).toMatch(/\(mentioned you without a question\)$/);

    const photo = groupMsg("", [], {}, { imageMessage: { mimetype: "image/jpeg", caption: `@${BOT_PN} yeh kya hai?`, contextInfo: { mentionedJid: [`${BOT_PN}@s.whatsapp.net`] } } });
    await handleUpsert({ type: "notify", messages: [photo] }, c);
    expect(c.web.incomingCalls[1]).toMatchObject({ text: '[Group "Rao Family" — message from Bilal]', media: { type: "image", caption: "yeh kya hai?" } });
  });

  it("ignores the owner's own group messages and old history", async () => {
    const c = ctx();
    await handleUpsert({ type: "notify", messages: [groupMsg(`@${BOT_PN} test`, [`${BOT_PN}@s.whatsapp.net`], { fromMe: true })] }, c);
    await handleUpsert({ type: "append", messages: [groupMsg(`@${BOT_PN} old`, [`${BOT_PN}@s.whatsapp.net`])] }, c);
    expect(c.web.incomingCalls).toHaveLength(0);
    expect(c.web.ownerCalls).toHaveLength(0);
  });
});
