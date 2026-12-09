import { Megaphone } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { requireAccount } from "@/lib/auth";
import { listBroadcasts, MAX_RECIPIENTS } from "@/lib/broadcast";
import { formatTime } from "@/lib/format";
import { stopBroadcast } from "../actions";
import { AutoRefresh } from "./auto-refresh";
import { BroadcastForm } from "./broadcast-form";

const STATUS: Record<string, { label: string; tone: "green" | "blue" | "amber" | "red" | "gray" }> = {
  sending: { label: "Sending…", tone: "blue" },
  done: { label: "Done", tone: "green" },
  stopped: { label: "Stopped", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
};

export default async function BroadcastPage() {
  const { business } = await requireAccount();
  const list = await listBroadcasts(getDb(), business.id);
  const anySending = list.some((b) => b.status === "sending");

  return (
    <>
      <PageHeader
        title="Broadcast"
        description="Send one message to many numbers. JARVIS sends them one by one from your connected WhatsApp, with a short random pause between each so it looks natural. Replies come back to JARVIS as normal chats."
      />
      <AutoRefresh active={anySending} />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="New broadcast" className="h-fit lg:col-span-2">
          <BroadcastForm max={MAX_RECIPIENTS} />
        </Card>

        <div className="space-y-3 lg:col-span-3">
          {list.length === 0 ? (
            <EmptyState icon={<Megaphone className="size-5" />} title="No broadcasts yet" text="Paste a few numbers and a message to start your first one." />
          ) : (
            list.map((b) => {
              const done = b.counts.sent + b.counts.failed + b.counts.not_on_whatsapp + b.counts.skipped;
              const pct = b.total ? Math.round((done / b.total) * 100) : 0;
              return (
                <div key={b.id} className="rounded-xl border border-line bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="line-clamp-2 whitespace-pre-wrap text-sm text-gray-800">{b.message}</p>
                    <Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
                    <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                    <span>{formatTime(b.createdAt)}</span>
                    <span className="text-emerald-700">✓ {b.counts.sent} sent</span>
                    {b.counts.not_on_whatsapp > 0 && <span>{b.counts.not_on_whatsapp} not on WhatsApp</span>}
                    {b.counts.failed > 0 && <span className="text-red-600">{b.counts.failed} failed</span>}
                    {b.counts.skipped > 0 && <span>{b.counts.skipped} skipped</span>}
                    {b.counts.pending > 0 && <span>{b.counts.pending} waiting</span>}
                    <span>of {b.total}</span>
                    {b.error && <span className="text-red-600">· {b.error}</span>}
                    {b.status === "sending" && (
                      <form action={stopBroadcast.bind(null, b.id)} className="ml-auto">
                        <button className="rounded-md border border-red-200 px-2 py-1 font-medium text-red-600 hover:bg-red-50">Stop</button>
                      </form>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
