import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { businesses } from "@/db/schema";
import { hashApiKey, readBearerToken } from "@/lib/api-keys";
import { handleIncomingMessage } from "@/lib/ai/engine";
import { getLLM } from "@/lib/ai/llm";
import { chatApiSchema, firstError } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * Public API: each business gets its own key (Dashboard → Settings) and can plug JARVIS into its
 * website, app or n8n workflow. Same training and memory as WhatsApp.
 *
 *   curl -X POST https://<host>/api/v1/chat -H "Authorization: Bearer jv_live_..." \
 *        -H "content-type: application/json" -d '{"customerId":"web-42","message":"Price?"}'
 */
export async function POST(req: Request) {
  const key = readBearerToken(req.headers.get("authorization"));
  if (!key) return NextResponse.json({ error: "Missing API key" }, { status: 401 });

  const db = getDb();
  const business = await db.query.businesses.findFirst({ where: eq(businesses.apiKeyHash, hashApiKey(key)) });
  if (!business) return NextResponse.json({ error: "Invalid API key" }, { status: 401 });

  const parsed = chatApiSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstError(parsed.error) }, { status: 400 });

  const result = await handleIncomingMessage(
    {
      businessId: business.id,
      channel: "api",
      externalId: parsed.data.customerId,
      name: parsed.data.name,
      text: parsed.data.message,
    },
    { db, llm: getLLM() },
  );

  if (result.status !== "replied") {
    return NextResponse.json({ reply: null, status: result.status });
  }
  return NextResponse.json({ reply: result.reply, escalated: result.escalated, reason: result.reason || null });
}
