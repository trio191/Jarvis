import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { safeEqual } from "@/lib/api-keys";
import { BusinessNotFoundError, recordOwnerMessage } from "@/lib/ai/engine";
import { firstError, ownerMessageSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** The gateway calls this when the owner replies from their own phone: JARVIS steps back for that chat. */
export async function POST(req: Request) {
  if (!safeEqual(req.headers.get("x-gateway-secret"), process.env.GATEWAY_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = ownerMessageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstError(parsed.error) }, { status: 400 });

  try {
    const { pausedUntil } = await recordOwnerMessage(getDb(), {
      businessId: parsed.data.businessId,
      channel: "whatsapp",
      externalId: parsed.data.to,
      text: parsed.data.text,
    });
    return NextResponse.json({ ok: true, pausedUntil });
  } catch (err) {
    if (err instanceof BusinessNotFoundError) return NextResponse.json({ error: err.message }, { status: 404 });
    console.error("[jarvis] owner-message failed", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
