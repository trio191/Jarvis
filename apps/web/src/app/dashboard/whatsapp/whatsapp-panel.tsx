"use client";

import { AlertTriangle, CheckCircle2, Loader2, LogOut, QrCode, Smartphone, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import type { SessionStatus } from "@/lib/gateway";

export function WhatsAppPanel() {
  const [state, setState] = useState<SessionStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/whatsapp", { cache: "no-store" });
    if (res.ok) setState(await res.json());
  }, []);

  useEffect(() => {
    refresh();
    // Poll faster while waiting for a QR scan.
    const ms = state?.status === "qr" || state?.status === "connecting" ? 2000 : 8000;
    const timer = setInterval(refresh, ms);
    return () => clearInterval(timer);
  }, [refresh, state?.status]);

  async function act(action: "connect" | "logout") {
    if (action === "logout" && !confirm("Disconnect this WhatsApp number from JARVIS?")) return;
    setBusy(true);
    const res = await fetch("/api/whatsapp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    setState(await res.json());
    setBusy(false);
  }

  if (!state) {
    return (
      <Card>
        <div className="flex items-center gap-3 py-8 text-muted"><Loader2 className="size-5 animate-spin" /> Checking connection…</div>
      </Card>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        {state.status === "connected" && (
          <div className="flex flex-col items-center py-10 text-center">
            <CheckCircle2 className="size-14 text-brand" />
            <h2 className="mt-4 text-lg font-semibold">WhatsApp is connected</h2>
            <p className="mt-1 text-sm text-muted">
              {state.name ? `${state.name} · ` : ""}
              {state.phone ? `+${state.phone}` : ""}
            </p>
            <p className="mt-4 max-w-sm text-sm text-gray-600">JARVIS is now replying to new messages on this number.</p>
            <Button variant="danger" className="mt-6" onClick={() => act("logout")} disabled={busy}>
              <LogOut className="size-4" /> Disconnect
            </Button>
          </div>
        )}

        {state.status === "qr" && state.qr && (
          <div className="flex flex-col items-center py-6 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={state.qr} alt="WhatsApp QR code" className="size-64 rounded-lg border border-line p-2" />
            <p className="mt-4 text-sm font-medium">Scan with WhatsApp on your phone</p>
            <p className="mt-1 text-xs text-muted">The code refreshes automatically.</p>
          </div>
        )}

        {(state.status === "connecting" || (state.status === "qr" && !state.qr)) && (
          <div className="flex flex-col items-center py-16 text-muted">
            <Loader2 className="size-8 animate-spin" />
            <p className="mt-3 text-sm">Preparing a secure connection… this can take up to 30 seconds.</p>
          </div>
        )}

        {state.status === "disconnected" && (
          <div className="flex flex-col items-center py-10 text-center">
            <div className="rounded-full bg-brand-soft p-4 text-brand-dark"><QrCode className="size-8" /></div>
            <h2 className="mt-4 text-lg font-semibold">Connect your WhatsApp</h2>
            <p className="mt-1 max-w-sm text-sm text-muted">You will see a QR code. Scan it from your phone, the same way you open WhatsApp Web.</p>
            {state.error && (
              <p className="mt-4 flex max-w-md items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-left text-sm text-red-700">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {state.error}
              </p>
            )}
            <Button className="mt-6" onClick={() => act("connect")} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} {state.error ? "Try again" : "Generate QR code"}
            </Button>
          </div>
        )}

        {state.status === "gateway_offline" && (
          <div className="flex flex-col items-center py-10 text-center">
            <WifiOff className="size-10 text-red-500" />
            <h2 className="mt-4 text-lg font-semibold">Gateway is offline</h2>
            <p className="mt-1 max-w-sm text-sm text-muted">The WhatsApp gateway service isn't reachable. Start it with <code className="rounded bg-gray-100 px-1">npm run dev:gateway</code> and check GATEWAY_URL.</p>
            <Button variant="secondary" className="mt-6" onClick={refresh}>Retry</Button>
          </div>
        )}
      </Card>

      <Card title="How to scan" className="h-fit lg:col-span-2">
        <ol className="space-y-3 text-sm text-gray-700">
          {[
            "Open WhatsApp (or WhatsApp Business) on your phone",
            "Tap ⋮ Menu or Settings → Linked devices",
            "Tap Link a device and scan the code",
            "Keep your phone online for the first minute",
          ].map((step, i) => (
            <li key={step} className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-gray-100 text-xs font-semibold">{i + 1}</span>
              {step}
            </li>
          ))}
        </ol>
        <div className="mt-5 flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          <Smartphone className="size-4 shrink-0" />
          This uses WhatsApp's linked-devices feature (unofficial). Use a number you're comfortable testing with and don't send bulk or spam messages.
        </div>
      </Card>
    </div>
  );
}
