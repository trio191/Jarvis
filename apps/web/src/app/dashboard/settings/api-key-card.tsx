"use client";

import { Copy, KeyRound } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { Button, Card } from "@/components/ui";
import { regenerateApiKey } from "../actions";

export function ApiKeyCard({ prefix }: { prefix: string | null }) {
  const [key, setKey] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("https://your-app.vercel.app");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  function generate() {
    if (prefix && !confirm("Create a new key? The old key stops working immediately.")) return;
    start(async () => setKey((await regenerateApiKey()).key));
  }

  const example = `curl -X POST ${origin}/api/v1/chat \\
  -H "Authorization: Bearer ${key ?? "jv_live_..."}" \\
  -H "Content-Type: application/json" \\
  -d '{"customerId":"web-visitor-42","name":"Ali","message":"Do you deliver to Lahore?"}'`;

  return (
    <Card
      title="Your JARVIS API"
      description="Use your assistant from your website chat widget, mobile app or an n8n workflow. Same training, same memory per customer."
      actions={
        <Button variant="secondary" onClick={generate} disabled={pending}>
          <KeyRound className="size-4" /> {prefix ? "Regenerate key" : "Create API key"}
        </Button>
      }
    >
      {key ? (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-xs font-medium text-amber-900">Copy this key now — it won't be shown again.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 truncate rounded bg-white px-2 py-1.5 font-mono text-xs">{key}</code>
            <Button
              variant="secondary"
              className="px-2.5 py-1.5"
              onClick={() => {
                navigator.clipboard.writeText(key);
                setCopied(true);
              }}
            >
              <Copy className="size-3.5" /> {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="mb-4 text-sm text-muted">{prefix ? <>Active key: <code className="font-mono">{prefix}…</code></> : "No API key yet."}</p>
      )}
      <pre className="overflow-x-auto rounded-lg bg-ink p-4 font-mono text-xs leading-relaxed text-emerald-200">{example}</pre>
    </Card>
  );
}
