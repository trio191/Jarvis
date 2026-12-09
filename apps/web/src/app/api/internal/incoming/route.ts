import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { safeEqual } from "@/lib/api-keys";
import { BusinessNotFoundError, handleIncomingMessage } from "@/lib/ai/engine";
import { getLLM } from "@/lib/ai/llm";
import { mediaToText } from "@/lib/ai/media";
import { firstError, incomingSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** Called by the WhatsApp gateway for every incoming customer message. Returns what to send back. */
export async function POST(req: Request) {
  if (!safeEqual(req.headers.get("x-gateway-secret"), process.env.GATEWAY_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = incomingSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstError(parsed.error) }, { status: 400 });

  const { businessId, from, name, media } = parsed.data;
  try {
    const llm = getLLM();
    // Voice notes, images and videos become text first (transcript / description), then go through the normal engine.
    // Text that comes with media (e.g. the group header) goes first.
    const text = media ? [parsed.data.text.trim(), await mediaToText(media, llm)].filter(Boolean).join("\n") : parsed.data.text;
    const result = await handleIncomingMessage({ businessId, channel: "whatsapp", externalId: from, name, text }, { db: getDb(), llm });
    return NextResponse.json({
      reply: result.reply,
      status: result.status,
      notify: result.status === "replied" ? result.notify : null,
    });
  } catch (err) {
    if (err instanceof BusinessNotFoundError) return NextResponse.json({ error: err.message }, { status: 404 });
    console.error("[jarvis] incoming failed", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
