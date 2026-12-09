"use client";

import { AlertTriangle, Loader2, RotateCcw, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";

interface Msg {
  role: "customer" | "assistant";
  text: string;
  escalated?: boolean;
  reason?: string;
}

const SUGGESTIONS = ["Assalam o alaikum, kya rates hain?", "Do you deliver to Lahore?", "Mujhe order karna hai", "What are your timings?"];

const newSession = () => `pg-${Math.random().toString(36).slice(2, 10)}`;

export function PlaygroundChat({ businessName }: { businessName: string }) {
  const [sessionId, setSessionId] = useState(newSession);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, which React would treat as a cleanup function.
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || loading) return;
    setInput("");
    setError(null);
    setMessages((m) => [...m, { role: "customer", text: clean }]);
    setLoading(true);
    try {
      const res = await fetch("/api/playground", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, text: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong");
      if (data.reply) {
        setMessages((m) => [...m, { role: "assistant", text: data.reply, escalated: data.escalated, reason: data.reason }]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  async function reset() {
    await fetch(`/api/playground?sessionId=${sessionId}`, { method: "DELETE" });
    setMessages([]);
    setSessionId(newSession());
  }

  return (
    <div className="flex h-[calc(100vh-14rem)] min-h-[480px] flex-col overflow-hidden rounded-xl border border-line bg-white">
      <div className="flex items-center justify-between border-b border-line bg-ink px-4 py-3 text-white">
        <div className="flex items-center gap-3">
          <div className="grid size-9 place-items-center rounded-full bg-brand font-semibold">J</div>
          <div>
            <p className="text-sm font-medium">{businessName}</p>
            <p className="text-xs text-white/50">{loading ? "typing…" : "JARVIS · test mode"}</p>
          </div>
        </div>
        <Button variant="ghost" className="text-white/70 hover:bg-white/10 hover:text-white" onClick={reset}>
          <RotateCcw className="size-4" /> New chat
        </Button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-[#efeae2] p-4">
        {messages.length === 0 && (
          <div className="mx-auto mt-10 max-w-md text-center">
            <p className="text-sm text-gray-600">Try a question your customers usually ask:</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm hover:border-brand hover:text-brand-dark">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "customer" ? "flex justify-end" : "flex justify-start"}>
            <div className="space-y-1">
              <div className={m.role === "customer" ? "bubble ml-auto bg-[#d9fdd3]" : "bubble bg-white shadow-sm"}>{m.text}</div>
              {m.escalated && (
                <p className="flex items-center gap-1 text-xs text-amber-700">
                  <AlertTriangle className="size-3" /> Would alert you{m.reason ? `: ${m.reason}` : ""}
                </p>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="bubble bg-white shadow-sm">
              <Loader2 className="size-4 animate-spin text-muted" />
            </div>
          </div>
        )}
        {error && <p className="text-center text-sm text-red-600">{error}</p>}
        <div ref={endRef} />
      </div>

      <form
        className="flex gap-2 border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Type a message as a customer…"
          className="flex-1 rounded-full border border-line px-4 py-2 text-sm focus:border-brand focus:outline-none"
        />
        <Button type="submit" disabled={loading || !input.trim()} className="rounded-full px-4">
          <Send className="size-4" />
        </Button>
      </form>
    </div>
  );
}
