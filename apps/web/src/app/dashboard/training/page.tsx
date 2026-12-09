import { PageHeader } from "@/components/ui";
import { requireAccount } from "@/lib/auth";
import { TrainingForm } from "./training-form";

export default async function TrainingPage({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const { business } = await requireAccount();
  const { welcome } = await searchParams;
  return (
    <>
      <PageHeader
        title="Business & rules"
        description="Teach JARVIS who you are and how to talk to your customers. It only states facts you write here, in FAQs, products or documents."
      />
      {welcome && (
        <div className="mb-6 rounded-xl border border-emerald-200 bg-brand-soft px-4 py-3 text-sm text-emerald-900">
          Welcome! Start by describing your business below. Then add FAQs and products, test in the playground, and connect WhatsApp.
        </div>
      )}
      <TrainingForm business={business} />
    </>
  );
}
