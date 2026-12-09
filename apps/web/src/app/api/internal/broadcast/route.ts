import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { safeEqual } from "@/lib/api-keys";
import { applyBroadcastUpdate } from "@/lib/broadcast";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  businessId: z.string().uuid(),
  broadcastId: z.string().uuid(),
  recipientId: z.string().uuid().optional(),
  status: z.enum(["sent", "failed", "not_on_whatsapp"]).optional(),
  error: z.string().max(1000).optional(),
  jid: z.string().max(200).optional(),
  finished: z.enum(["done", "stopped", "failed"]).optional(),
});

/** The gateway reports broadcast progress here, one recipient at a time. */
export async function POST(req: Request) {
  if (!safeEqual(req.headers.get("x-gateway-secret"), process.env.GATEWAY_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = updateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid update" }, { status: 400 });
  const ok = await applyBroadcastUpdate(getDb(), parsed.data);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Broadcast not found" }, { status: 404 });
}
