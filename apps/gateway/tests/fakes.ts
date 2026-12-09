import { EventEmitter } from "node:events";
import type { WAMessage } from "baileys";
import type { ManagedSocket } from "../src/session-manager.js";
import type { IncomingPayload, IncomingResponse, WebClient } from "../src/web-client.js";

export const silentLogger = { info() {}, warn() {}, error() {} };

export class FakeWeb implements WebClient {
  incomingCalls: IncomingPayload[] = [];
  ownerCalls: { businessId: string; to: string; text: string }[] = [];
  constructor(public response: IncomingResponse = { reply: "Hello from JARVIS", status: "replied", notify: null }) {}
  async incoming(p: IncomingPayload) {
    this.incomingCalls.push(p);
    return this.response;
  }
  async ownerMessage(p: { businessId: string; to: string; text: string }) {
    this.ownerCalls.push(p);
  }
}

let seq = 0;
export class FakeSocket implements ManagedSocket {
  emitter = new EventEmitter();
  sent: { jid: string; text: string; id: string; quotedId?: string }[] = [];
  presence: string[] = [];
  read = 0;
  loggedOut = false;
  ended = false;
  user: { id: string; name?: string } | undefined;
  ev = {
    on: (event: string, cb: (...args: never[]) => void) => {
      this.emitter.on(event, cb as (...args: unknown[]) => void);
    },
  } as ManagedSocket["ev"];

  async sendMessage(jid: string, content: { text: string }, options?: { quoted?: WAMessage }) {
    const id = `BOT${++seq}`;
    this.sent.push({ jid, text: content.text, id, ...(options?.quoted ? { quotedId: options.quoted.key.id ?? "" } : {}) });
    return { key: { id } };
  }
  async sendPresenceUpdate(type: string) {
    this.presence.push(type);
  }
  async readMessages() {
    this.read += 1;
  }
  async logout() {
    this.loggedOut = true;
  }
  end() {
    this.ended = true;
  }
  emit(event: string, payload: unknown) {
    this.emitter.emit(event, payload);
  }
}

export function waMessage(opts: {
  jid?: string;
  alt?: string;
  text?: string;
  fromMe?: boolean;
  id?: string;
  pushName?: string;
  message?: WAMessage["message"];
}): WAMessage {
  return {
    key: {
      remoteJid: opts.jid ?? "923001234567@s.whatsapp.net",
      fromMe: opts.fromMe ?? false,
      id: opts.id ?? `MSG${++seq}`,
      ...(opts.alt ? { remoteJidAlt: opts.alt } : {}),
    },
    pushName: opts.pushName ?? "Ali",
    message: opts.message ?? (opts.text !== undefined ? { conversation: opts.text } : null),
  } as WAMessage;
}
