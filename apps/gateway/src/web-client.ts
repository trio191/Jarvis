/** Talks to the dashboard app (apps/web), where the AI engine and training live. */

export interface IncomingPayload {
  businessId: string;
  from: string;
  name?: string;
  text: string;
}

export interface IncomingResponse {
  reply: string | null;
  status: string;
  notify: { phone: string; text: string } | null;
}

export interface WebClient {
  incoming(payload: IncomingPayload): Promise<IncomingResponse>;
  ownerMessage(payload: { businessId: string; to: string; text: string }): Promise<void>;
}

export class HttpWebClient implements WebClient {
  constructor(
    private baseUrl: string,
    private secret: string,
    // Answers that use web search can take a while; WhatsApp shows "typing…" meanwhile.
    private timeoutMs = 90_000,
  ) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-secret": this.secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`POST ${path} → ${res.status}: ${await res.text()}`);
    return (await res.json()) as T;
  }

  incoming(payload: IncomingPayload) {
    return this.post<IncomingResponse>("/api/internal/incoming", payload);
  }

  async ownerMessage(payload: { businessId: string; to: string; text: string }) {
    await this.post("/api/internal/owner-message", payload);
  }
}
