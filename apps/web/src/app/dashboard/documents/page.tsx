import { BookOpen, FileText, Trash2 } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { requireAccount } from "@/lib/auth";
import { timeAgo } from "@/lib/format";
import { listDocuments } from "@/lib/knowledge";
import { deleteDocument } from "../actions";
import { UploadForm } from "./upload-form";

export default async function DocumentsPage() {
  const { business } = await requireAccount();
  const docs = await listDocuments(getDb(), business.id);

  return (
    <>
      <PageHeader
        title="Documents"
        description="Upload price lists, menus, policies or brochures. JARVIS splits them into sections and, for every question, reads the most relevant ones before replying."
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Add knowledge" description="PDF, TXT, MD or CSV up to 5 MB — or paste text." className="h-fit lg:col-span-2">
          <UploadForm />
        </Card>
        <div className="space-y-3 lg:col-span-3">
          {docs.length === 0 ? (
            <EmptyState icon={<BookOpen className="size-5" />} title="No documents yet" text="Your return policy or full price list is a great first upload." />
          ) : (
            docs.map((d) => (
              <div key={d.id} className="group flex items-center gap-4 rounded-xl border border-line bg-white p-4">
                <div className="rounded-lg bg-brand-soft p-2.5 text-brand-dark">
                  <FileText className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{d.title}</p>
                  <p className="text-xs text-muted">
                    {d.fileName} · {d.charCount.toLocaleString()} characters · {d.chunkCount} sections · {timeAgo(d.createdAt)}
                  </p>
                </div>
                <form action={deleteDocument.bind(null, d.id)}>
                  <button className="rounded-md p-1.5 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-600" title="Delete">
                    <Trash2 className="size-4" />
                  </button>
                </form>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
