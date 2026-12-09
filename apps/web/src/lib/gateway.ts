/** Client for the WhatsApp gateway service (apps/gateway). */

export type WhatsAppStatus = "disconnected" | "connecting" | "qr" | "connected" | "gateway_offline";

export interface SessionStatus {
  status: WhatsAppStatus;
  qr?: string | null;
  phone?: string | null;
  name?: string | null;
  /** Why the last connection attempt failed (QR expired, no response from WhatsApp…). */
  error?: string | null;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = process.env.GATEWAY_URL;
  const secret = process.env.GATEWAY_SECRET;
  if (!base || !secret) throw new Error("GATEWAY_URL and GATEWAY_SECRET must be set");
  const res = await fetch(`${base.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { "content-type": "application/json", "x-gateway-secret": secret, ...init.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Gateway ${path} failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function getSessionStatus(businessId: string): Promise<SessionStatus> {
  try {
    return await call<SessionStatus>(`/sessions/${businessId}`);
  } catch {
    return { status: "gateway_offline" };
  }
}

export const startSession = (businessId: string) =>
  call<SessionStatus>(`/sessions/${businessId}/start`, { method: "POST", body: "{}" });

export const logoutSession = (businessId: string) =>
  call<SessionStatus>(`/sessions/${businessId}/logout`, { method: "POST", body: "{}" });

export const sendWhatsAppMessage = (businessId: string, to: string, text: string) =>
  call<{ ok: true }>(`/sessions/${businessId}/send`, { method: "POST", body: JSON.stringify({ to, text }) });

export interface BroadcastJob {
  broadcastId: string;
  message: string;
  recipients: { id: string; phone: string }[];
}

export const startGatewayBroadcast = (businessId: string, job: BroadcastJob) =>
  call<{ ok: true }>(`/sessions/${businessId}/broadcasts`, { method: "POST", body: JSON.stringify(job) });

export const stopGatewayBroadcast = (businessId: string, broadcastId: string) =>
  call<{ ok: true }>(`/sessions/${businessId}/broadcasts/${broadcastId}/stop`, { method: "POST", body: "{}" });
