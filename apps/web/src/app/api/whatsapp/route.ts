import { NextResponse } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { getSessionStatus, logoutSession, startSession } from "@/lib/gateway";

export const dynamic = "force-dynamic";

/** Dashboard polls this for the WhatsApp connection state and QR code. */
export async function GET() {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await getSessionStatus(account.business.id));
}

export async function POST(req: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { action } = (await req.json().catch(() => ({}))) as { action?: string };
  try {
    if (action === "connect") return NextResponse.json(await startSession(account.business.id));
    if (action === "logout") return NextResponse.json(await logoutSession(account.business.id));
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("[jarvis] gateway error", err);
    return NextResponse.json({ status: "gateway_offline", error: "WhatsApp gateway is not reachable" }, { status: 502 });
  }
}
