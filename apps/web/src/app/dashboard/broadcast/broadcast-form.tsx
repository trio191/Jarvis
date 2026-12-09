"use client";

import { AlertTriangle } from "lucide-react";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Field, FormMessage, SubmitButton, Textarea } from "@/components/ui";
import { parseNumbers } from "@/lib/phone";
import { startBroadcast } from "../actions";

export function BroadcastForm({ max }: { max: number }) {
  const [state, action] = useActionState(startBroadcast, undefined);
  const [numbers, setNumbers] = useState("");
  const [message, setMessage] = useState("");
  const ref = useRef<HTMLFormElement>(null);
  const parsed = useMemo(() => parseNumbers(numbers), [numbers]);

  useEffect(() => {
    if (state?.ok) {
      ref.current?.reset();
      setNumbers("");
      setMessage("");
    }
  }, [state]);

  // ~4–9 s between messages
  const minutes = Math.max(1, Math.round((parsed.valid.length * 6.5) / 60));

  return (
    <form ref={ref} action={action} className="space-y-4">
      <Field label="Numbers" hint="One per line or separated by commas. 03001234567, +92 300 1234567 and 923001234567 all work.">
        <Textarea name="numbers" rows={7} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder={"03001234567\n03211234567\n+971501234567"} />
      </Field>
      <p className="-mt-2 text-xs text-muted">
        <span className={parsed.valid.length > max ? "font-medium text-red-600" : "font-medium text-gray-800"}>{parsed.valid.length} valid</span>
        {parsed.invalid.length > 0 && <span className="text-red-600"> · {parsed.invalid.length} invalid</span>}
        {parsed.valid.length > 0 && <span> · about {minutes} min to send</span>}
        <span> · max {max}</span>
      </p>
      <Field label="Message">
        <Textarea name="message" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} placeholder="Assalam o Alaikum! Our new stock has arrived…" />
      </Field>
      <div className="flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
        <AlertTriangle className="size-4 shrink-0" />
        Only message people who know your business or expect to hear from you. Sending to many strangers can get the number banned by WhatsApp.
      </div>
      <FormMessage state={state} />
      <SubmitButton pendingText="Starting…" disabled={parsed.valid.length === 0 || !message.trim() || parsed.valid.length > max}>
        {parsed.valid.length ? `Send to ${parsed.valid.length} number${parsed.valid.length === 1 ? "" : "s"}` : "Send broadcast"}
      </SubmitButton>
    </form>
  );
}
