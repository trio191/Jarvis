import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { contacts } from "@/db/schema";
import { getCurrentAccount } from "@/lib/auth";
import { handleIncomingMessage } from "@/lib/ai/engine";
import { getLLM } from "@/lib/ai/llm";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  sessionId: z.string().min(4).max(64),
  text: z.string().trim().min(1).max(2000),
});

/** Dashboard test chat: runs the exact same engine as WhatsApp, with the business's current training. */
export async function POST(req: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid message" }, { status: 400 });

  const result = await handleIncomingMessage(
    {
      businessId: account.business.id,
      channel: "playground",
      externalId: parsed.data.sessionId,
      name: "Playground",
      text: parsed.data.text,
    },
    { db: getDb(), llm: getLLM() },
  );
  if (result.status !== "replied") return NextResponse.json({ reply: null, status: result.status });
  return NextResponse.json({ reply: result.reply, escalated: result.escalated, reason: result.reason });
}

/** Start a fresh test conversation. */
export async function DELETE(req: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sessionId = new URL(req.url).searchParams.get("sessionId") ?? "";
  await getDb()
    .delete(contacts)
    .where(
      and(
        eq(contacts.businessId, account.business.id),
        eq(contacts.channel, "playground"),
        eq(contacts.externalId, sessionId),
      ),
    );
  return NextResponse.json({ ok: true });
}
