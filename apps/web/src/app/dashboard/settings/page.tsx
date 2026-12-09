import { Card, PageHeader } from "@/components/ui";
import { requireAccount } from "@/lib/auth";
import { ApiKeyCard } from "./api-key-card";
import { SettingsForm } from "./settings-form";

export default async function SettingsPage() {
  const { business } = await requireAccount();
  return (
    <>
      <PageHeader title="Settings & API" description="Control when JARVIS replies, where it sends alerts, and connect it to your own website or tools." />
      <div className="space-y-6">
        <SettingsForm botEnabled={business.botEnabled} escalationPhone={business.escalationPhone} takeoverMinutes={business.takeoverMinutes} />
        <ApiKeyCard prefix={business.apiKeyPrefix} />
        <Card title="Workspace">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">Business ID</dt>
              <dd className="font-mono text-xs">{business.id}</dd>
            </div>
            <div>
              <dt className="text-muted">Created</dt>
              <dd>{business.createdAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</dd>
            </div>
          </dl>
        </Card>
      </div>
    </>
  );
}
