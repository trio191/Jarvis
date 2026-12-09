import { and, count, eq } from "drizzle-orm";
import { Sidebar } from "@/components/sidebar";
import { getDb } from "@/db";
import { contacts } from "@/db/schema";
import { requireAccount } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, business } = await requireAccount();
  const [{ value: attention }] = await getDb()
    .select({ value: count() })
    .from(contacts)
    .where(and(eq(contacts.businessId, business.id), eq(contacts.needsAttention, true)));

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar businessName={business.name} userName={user.name} attention={attention} />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-8 py-8">{children}</div>
      </main>
    </div>
  );
}
