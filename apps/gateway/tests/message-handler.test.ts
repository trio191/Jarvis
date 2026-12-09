import { describe, expect, it } from "vitest";
import { chatJid, extractText, handleUpsert, isIgnoredJid, phoneToJid, type HandlerContext } from "../src/message-handler.js";
import { FakeSocket, FakeWeb, silentLogger, waMessage } from "./fakes.js";

const BIZ = "0b6f6a0e-8a52-4a41-9c1f-1d2b3c4d5e6f";

function ctx(web = new FakeWeb(), sock = new FakeSocket()): HandlerContext & { sock: FakeSocket; web: FakeWeb } {
  return { businessId: BIZ, sock, web, sentByBot: new Set(), logger: silentLogger, ownerEchoDelayMs: 5 };
}

describe("helpers", () => {
  it("ignores status, broadcasts and channels (groups go through the mention check)", () => {
    expect(isIgnoredJid("12345@g.us")).toBe(false);
    expect(isIgnoredJid("status@broadcast")).toBe(true);
    expect(isIgnoredJid("123@newsletter")).toBe(true);
    expect(isIgnoredJid(null)).toBe(true);
    expect(isIgnoredJid("923001234567@s.whatsapp.net")).toBe(false);
  });

  it("prefers the phone-number JID over an anonymous LID", () => {
    expect(chatJid({ remoteJid: "1234@lid", remoteJidAlt: "923001234567@s.whatsapp.net" } as never)).toBe("923001234567@s.whatsapp.net");
    expect(chatJid({ remoteJid: "1234@lid" })).toBe("1234@lid");
  });

  it("extracts text from common message shapes", () => {
    expect(extractText({ conversation: " hi " })).toBe("hi");
    expect(extractText({ extendedTextMessage: { text: "reply text" } })).toBe("reply text");
    expect(extractText({ imageMessage: { caption: "is this available?" } })).toBe("is this available?");
    expect(extractText({ ephemeralMessage: { message: { conversation: "disappearing" } } })).toBe("disappearing");
    expect(extractText({ audioMessage: {} })).toBeNull();
    expect(extractText(null)).toBeNull();
  });

  it("turns phone numbers into JIDs", () => {
    expect(phoneToJid("+92 300 1234567")).toBe("923001234567@s.whatsapp.net");
    expect(phoneToJid("1@lid")).toBe("1@lid");
  });
});

describe("handleUpsert", () => {
  it("sends a customer message to the AI and replies with typing indicator and read receipt", async () => {
    const c = ctx();
    await handleUpsert({ type: "notify", messages: [waMessage({ text: "Price kya hai?", pushName: "Bilal" })] }, c);

    expect(c.web.incomingCalls).toEqual([{ businessId: BIZ, from: "923001234567@s.whatsapp.net", name: "Bilal", text: "Price kya hai?" }]);
    expect(c.sock.sent).toHaveLength(1);
    expect(c.sock.sent[0]).toMatchObject({ jid: "923001234567@s.whatsapp.net", text: "Hello from JARVIS" });
    expect(c.sock.presence).toEqual(["composing", "paused"]);
    expect(c.sock.read).toBe(1);
    expect(c.sentByBot.has(c.sock.sent[0].id)).toBe(true);
  });

  it("alerts the owner's number when the AI escalates", async () => {
    const web = new FakeWeb({ reply: "Team se confirm karta hoon", status: "replied", notify: { phone: "923331112222", text: "🔔 needs you" } });
    const c = ctx(web);
    await handleUpsert({ type: "notify", messages: [waMessage({ text: "order karna hai" })] }, c);
    expect(c.sock.sent.map((s) => s.jid)).toEqual(["923001234567@s.whatsapp.net", "923331112222@s.whatsapp.net"]);
  });

  it("sends nothing when the bot is paused for this chat", async () => {
    const c = ctx(new FakeWeb({ reply: null, status: "paused", notify: null }));
    await handleUpsert({ type: "notify", messages: [waMessage({ text: "hello?" })] }, c);
    expect(c.web.incomingCalls).toHaveLength(1);
    expect(c.sock.sent).toHaveLength(0);
  });

  it("ignores groups, history sync, and non-text messages", async () => {
    const c = ctx();
    await handleUpsert({ type: "notify", messages: [waMessage({ jid: "120363@g.us", text: "group hi" })] }, c);
    await handleUpsert({ type: "append", messages: [waMessage({ text: "old history" })] }, c);
    await handleUpsert({ type: "notify", messages: [waMessage({ message: { audioMessage: {} } })] }, c);
    expect(c.web.incomingCalls).toHaveLength(0);
    expect(c.sock.sent).toHaveLength(0);
  });

  it("treats the owner typing on their phone as a takeover, but not the bot's own echoes", async () => {
    const c = ctx();
    // Customer writes, bot replies…
    await handleUpsert({ type: "notify", messages: [waMessage({ text: "hi" })] }, c);
    const botId = c.sock.sent[0].id;
    // …WhatsApp echoes the bot's own message back:
    await handleUpsert({ type: "notify", messages: [waMessage({ fromMe: true, id: botId, text: "Hello from JARVIS" })] }, c);
    expect(c.web.ownerCalls).toHaveLength(0);
    expect(c.sentByBot.has(botId)).toBe(false);

    // The owner replies from their phone:
    await handleUpsert({ type: "notify", messages: [waMessage({ fromMe: true, text: "Main khud dekhta hoon" })] }, c);
    expect(c.web.ownerCalls).toEqual([{ businessId: BIZ, to: "923001234567@s.whatsapp.net", text: "Main khud dekhta hoon" }]);
  });

  it("keeps going when one message fails", async () => {
    const web = new FakeWeb();
    let n = 0;
    web.incoming = async (p) => {
      n += 1;
      if (n === 1) throw new Error("web down");
      web.incomingCalls.push(p);
      return web.response;
    };
    const c = ctx(web);
    await handleUpsert({ type: "notify", messages: [waMessage({ text: "first" }), waMessage({ text: "second" })] }, c);
    expect(c.sock.sent).toHaveLength(1);
    expect(c.sock.presence.filter((p) => p === "paused")).toHaveLength(2);
  });
});
