import { and, count, desc, eq, ne } from "drizzle-orm";
import { AlertTriangle, CheckCircle2, Circle, Clock, Cpu, MessageCircle, Sparkles } from "lucide-react";
import Link from "next/link";
import { Badge, Card, PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { contacts, documents, faqs, products } from "@/db/schema";
import { getUsageStats } from "@/lib/ai/engine";
import { requireAccount } from "@/lib/auth";
import { getSessionStatus } from "@/lib/gateway";
import { timeAgo } from "@/lib/format";

export default async function OverviewPage() {
  const { business } = await requireAccount();
  const db = getDb();
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [stats, wa, [faqCount], [productCount], [docCount], recent] = await Promise.all([
    getUsageStats(db, business.id, since),
    getSessionStatus(business.id),
    db.select({ n: count() }).from(faqs).where(eq(faqs.businessId, business.id)),
    db.select({ n: count() }).from(products).where(eq(products.businessId, business.id)),
    db.select({ n: count() }).from(documents).where(eq(documents.businessId, business.id)),
    db
      .select()
      .from(contacts)
      .where(and(eq(contacts.businessId, business.id), ne(contacts.channel, "playground")))
      .orderBy(desc(contacts.lastMessageAt))
      .limit(6),
  ]);

  const cards = [
    { label: "Customer messages", value: stats.customer_messages, icon: MessageCircle },
    { label: "AI replies", value: stats.ai_replies, icon: Sparkles },
    { label: "Handed to you", value: stats.escalations, icon: AlertTriangle },
    { label: "Avg reply time", value: `${(stats.avg_latency / 1000).toFixed(1)}s`, icon: Clock },
    { label: "Tokens used", value: stats.tokens.toLocaleString(), icon: Cpu },
  ];

  const steps = [
    { done: business.description.trim().length > 20, label: "Describe your business and rules", href: "/dashboard/training" },
    { done: faqCount.n > 0, label: "Add a few FAQs", href: "/dashboard/faqs" },
    { done: productCount.n > 0, label: "Add products and prices", href: "/dashboard/products" },
    { done: docCount.n > 0, label: "Upload a document (optional)", href: "/dashboard/documents" },
    { done: wa.status === "connected", label: "Connect WhatsApp", href: "/dashboard/whatsapp" },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <>
      <PageHeader
        title={`Assalam o Alaikum 👋`}
        description={`Here's how JARVIS is doing for ${business.name} over the last 7 days.`}
        actions={
          <Link href="/dashboard/whatsapp">
            {wa.status === "connected" ? (
              <Badge tone="green">● WhatsApp connected{wa.phone ? ` · +${wa.phone}` : ""}</Badge>
            ) : wa.status === "gateway_offline" ? (
              <Badge tone="red">Gateway offline</Badge>
            ) : (
              <Badge tone="amber">WhatsApp not connected</Badge>
            )}
          </Link>
        }
      />

      {!business.botEnabled && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          JARVIS is switched off, so it will not reply on WhatsApp. Turn it on in <Link href="/dashboard/settings" className="font-medium underline">Settings</Link>.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map(({ label, value, icon: Icon }) => (
          <div key={label} className="rounded-xl border border-line bg-white p-4">
            <Icon className="size-4 text-brand-dark" />
            <p className="mt-3 text-2xl font-semibold tabular-nums">{value}</p>
            <p className="text-xs text-muted">{label}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card title="Setup checklist" description={`${doneCount} of ${steps.length} done`} className="lg:col-span-2">
          <ul className="space-y-1">
            {steps.map((s) => (
              <li key={s.label}>
                <Link href={s.href} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-gray-50">
                  {s.done ? <CheckCircle2 className="size-5 text-brand" /> : <Circle className="size-5 text-gray-300" />}
                  <span className={s.done ? "text-muted line-through" : "text-gray-900"}>{s.label}</span>
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/dashboard/playground" className="mt-4 block rounded-lg bg-brand-soft px-3 py-2.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100">
            Test JARVIS in the chat playground →
          </Link>
        </Card>

        <Card
          title="Recent conversations"
          className="lg:col-span-3"
          actions={<Link href="/dashboard/conversations" className="text-sm font-medium text-brand-dark hover:underline">View all</Link>}
        >
          {recent.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">No customer chats yet. Connect WhatsApp to start.</p>
          ) : (
            <ul className="divide-y divide-line">
              {recent.map((c) => (
                <li key={c.id}>
                  <Link href={`/dashboard/conversations/${c.id}`} className="flex items-center gap-3 py-2.5 hover:bg-gray-50">
                    <div className="grid size-9 place-items-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600">
                      {(c.name || c.externalId).slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{c.name || `+${c.externalId.split("@")[0]}`}</p>
                      <p className="text-xs text-muted">{c.channel === "api" ? "API" : "WhatsApp"} · {timeAgo(c.lastMessageAt)}</p>
                    </div>
                    {c.needsAttention && <Badge tone="amber">Needs you</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
