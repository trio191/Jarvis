import { and, desc, eq, ne, sql } from "drizzle-orm";
import { MessagesSquare, PauseCircle } from "lucide-react";
import Link from "next/link";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { contacts } from "@/db/schema";
import { requireAccount } from "@/lib/auth";
import { contactLabel, isGroupContact, timeAgo } from "@/lib/format";

export default async function ConversationsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { business } = await requireAccount();
  const { filter } = await searchParams;
  const attentionOnly = filter === "attention";

  const rows = await getDb()
    .select({
      contact: contacts,
      lastMessage: sql<string>`(SELECT content FROM messages m WHERE m.contact_id = ${contacts.id} ORDER BY m.created_at DESC LIMIT 1)`,
      total: sql<number>`(SELECT count(*)::int FROM messages m WHERE m.contact_id = ${contacts.id})`,
    })
    .from(contacts)
    .where(
      and(
        eq(contacts.businessId, business.id),
        ne(contacts.channel, "playground"),
        attentionOnly ? eq(contacts.needsAttention, true) : undefined,
      ),
    )
    .orderBy(desc(contacts.needsAttention), desc(contacts.lastMessageAt))
    .limit(100);

  const now = new Date();
  return (
    <>
      <PageHeader
        title="Conversations"
        description="Every chat JARVIS has had. Open one to read it, reply yourself, or pause the bot for that customer."
        actions={
          <div className="flex rounded-lg border border-line bg-white p-0.5 text-sm">
            <Link href="/dashboard/conversations" className={`rounded-md px-3 py-1.5 ${!attentionOnly ? "bg-gray-100 font-medium" : "text-muted"}`}>All</Link>
            <Link href="/dashboard/conversations?filter=attention" className={`rounded-md px-3 py-1.5 ${attentionOnly ? "bg-gray-100 font-medium" : "text-muted"}`}>Needs you</Link>
          </div>
        }
      />
      {rows.length === 0 ? (
        <EmptyState icon={<MessagesSquare className="size-5" />} title={attentionOnly ? "Nothing needs you right now" : "No conversations yet"} text="Customer chats from WhatsApp and the API appear here." />
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
          {rows.map(({ contact: c, lastMessage, total }) => {
            const paused = c.botPaused || (c.pausedUntil && c.pausedUntil > now);
            return (
              <li key={c.id}>
                <Link href={`/dashboard/conversations/${c.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-gray-50">
                  <div className="grid size-10 shrink-0 place-items-center rounded-full bg-gray-100 text-sm font-semibold text-gray-600">
                    {contactLabel(c).replace("+", "").slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-medium">{contactLabel(c)}</p>
                      {c.channel === "api" && <Badge tone="blue">API</Badge>}
                      {isGroupContact(c) && <Badge>Group</Badge>}
                    </div>
                    <p className="truncate text-sm text-muted">{lastMessage}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-xs text-muted">{timeAgo(c.lastMessageAt)} · {total} msgs</span>
                    <div className="flex gap-1">
                      {paused && <Badge><PauseCircle className="size-3" /> Paused</Badge>}
                      {c.needsAttention && <Badge tone="amber">Needs you</Badge>}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
