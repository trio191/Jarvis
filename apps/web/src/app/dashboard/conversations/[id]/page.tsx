import { and, asc, eq } from "drizzle-orm";
import { ArrowLeft, CheckCheck, Pause, Play } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Button } from "@/components/ui";
import { getDb } from "@/db";
import { contacts, messages } from "@/db/schema";
import { requireAccount } from "@/lib/auth";
import { contactLabel, formatTime, isGroupContact } from "@/lib/format";
import { markResolved, setContactPaused } from "../../actions";
import { ReplyBox } from "./reply-box";

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { business } = await requireAccount();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const db = getDb();
  const contact = await db.query.contacts.findFirst({ where: and(eq(contacts.id, id), eq(contacts.businessId, business.id)) });
  if (!contact) notFound();
  const thread = await db.select().from(messages).where(eq(messages.contactId, contact.id)).orderBy(asc(messages.createdAt)).limit(500);

  const now = new Date();
  const takeover = contact.pausedUntil && contact.pausedUntil > now;

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/conversations" className="rounded-lg p-2 text-muted hover:bg-white"><ArrowLeft className="size-4" /></Link>
          <div>
            <h1 className="text-lg font-semibold">{contactLabel(contact)}</h1>
            <p className="text-xs text-muted">
              {contact.channel !== "whatsapp"
                ? `API · ${contact.externalId}`
                : isGroupContact(contact)
                  ? "WhatsApp group · JARVIS replies only when @mentioned"
                  : `WhatsApp · +${contact.externalId.split("@")[0]}`}
            </p>
          </div>
          {contact.botPaused && <Badge>Bot paused</Badge>}
          {takeover && !contact.botPaused && <Badge tone="blue">You took over · until {formatTime(contact.pausedUntil!)}</Badge>}
          {contact.needsAttention && <Badge tone="amber">Needs you</Badge>}
        </div>
        <div className="flex gap-2">
          {contact.needsAttention && (
            <form action={markResolved.bind(null, contact.id)}>
              <Button variant="secondary"><CheckCheck className="size-4" /> Mark resolved</Button>
            </form>
          )}
          <form action={setContactPaused.bind(null, contact.id, !contact.botPaused)}>
            {contact.botPaused ? (
              <Button variant="secondary"><Play className="size-4" /> Resume JARVIS</Button>
            ) : (
              <Button variant="secondary"><Pause className="size-4" /> Pause JARVIS here</Button>
            )}
          </form>
        </div>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto rounded-t-xl border border-line bg-[#efeae2] p-4">
        {thread.map((m) => (
          <div key={m.id} className={m.role === "customer" ? "flex justify-start" : "flex justify-end"}>
            <div className="space-y-0.5">
              <div
                className={
                  m.role === "customer"
                    ? "bubble bg-white shadow-sm"
                    : m.role === "owner"
                      ? "bubble ml-auto bg-sky-100"
                      : "bubble ml-auto bg-[#d9fdd3]"
                }
              >
                {m.content}
              </div>
              <p className={`text-[11px] text-gray-500 ${m.role === "customer" ? "" : "text-right"}`}>
                {m.role === "assistant" ? "JARVIS" : m.role === "owner" ? "You" : "Customer"} · {formatTime(m.createdAt)}
                {m.escalated && <span className="ml-1 text-amber-700">· alerted you</span>}
                {m.note && !m.escalated && (
                  <span className={m.note.startsWith("AI error") ? "ml-1 text-red-600" : "ml-1"}>· {m.note}</span>
                )}
              </p>
            </div>
          </div>
        ))}
      </div>
      {contact.channel === "whatsapp" ? (
        <ReplyBox contactId={contact.id} minutes={business.takeoverMinutes} />
      ) : (
        <div className="rounded-b-xl border border-t-0 border-line bg-white p-3 text-center text-xs text-muted">API conversations are read-only here.</div>
      )}
    </div>
  );
}
