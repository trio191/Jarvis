import { PageHeader } from "@/components/ui";
import { requireAccount } from "@/lib/auth";
import { WhatsAppPanel } from "./whatsapp-panel";

export default async function WhatsAppPage() {
  await requireAccount();
  return (
    <>
      <PageHeader title="WhatsApp" description="Link your business WhatsApp number. JARVIS replies from it automatically; you can still use WhatsApp on your phone as normal." />
      <WhatsAppPanel />
    </>
  );
}
