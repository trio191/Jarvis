import { desc, eq } from "drizzle-orm";
import { HelpCircle, Trash2 } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { faqs } from "@/db/schema";
import { requireAccount } from "@/lib/auth";
import { deleteFaq } from "../actions";
import { FaqForm } from "./faq-form";

export default async function FaqsPage() {
  const { business } = await requireAccount();
  const list = await getDb().select().from(faqs).where(eq(faqs.businessId, business.id)).orderBy(desc(faqs.createdAt));

  return (
    <>
      <PageHeader title="FAQs" description="Questions customers ask again and again. JARVIS answers them exactly the way you write here." />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Add a FAQ" className="h-fit lg:col-span-2">
          <FaqForm />
        </Card>
        <div className="space-y-3 lg:col-span-3">
          {list.length === 0 ? (
            <EmptyState icon={<HelpCircle className="size-5" />} title="No FAQs yet" text="Add delivery, payment and return questions first — they come up the most." />
          ) : (
            list.map((f) => (
              <div key={f.id} className="group rounded-xl border border-line bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-medium text-gray-900">{f.question}</p>
                  <form action={deleteFaq.bind(null, f.id)}>
                    <button className="rounded-md p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-600" title="Delete">
                      <Trash2 className="size-4" />
                    </button>
                  </form>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap text-sm text-gray-600">{f.answer}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
