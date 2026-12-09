import { PageHeader } from "@/components/ui";
import { requireAccount } from "@/lib/auth";
import { PlaygroundChat } from "./playground-chat";

export default async function PlaygroundPage() {
  const { business } = await requireAccount();
  return (
    <>
      <PageHeader
        title="Test chat"
        description="Chat with JARVIS exactly as a customer would. It uses your latest training, FAQs, products and documents — nothing is sent on WhatsApp."
      />
      <PlaygroundChat businessName={business.name} />
    </>
  );
}
