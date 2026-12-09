"use client";

import { Send } from "lucide-react";
import { useActionState, useEffect, useRef } from "react";
import { FormMessage, SubmitButton } from "@/components/ui";
import { sendOwnerReply } from "../../actions";

export function ReplyBox({ contactId, minutes }: { contactId: string; minutes: number }) {
  const [state, action] = useActionState(sendOwnerReply.bind(null, contactId), undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-2 rounded-b-xl border border-t-0 border-line bg-white p-3">
      <div className="flex gap-2">
        <input
          name="text"
          placeholder={`Reply as yourself — JARVIS pauses here for ${minutes} min`}
          className="flex-1 rounded-full border border-line px-4 py-2 text-sm focus:border-brand focus:outline-none"
          autoComplete="off"
        />
        <SubmitButton className="rounded-full" pendingText="Sending…">
          <Send className="size-4" /> Send
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}
