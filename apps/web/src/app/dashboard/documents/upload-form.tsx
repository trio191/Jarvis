"use client";

import { useActionState, useEffect, useRef } from "react";
import { Field, FormMessage, Input, SubmitButton, Textarea } from "@/components/ui";
import { uploadDocument } from "../actions";

export function UploadForm() {
  const [state, action] = useActionState(uploadDocument, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-4">
      <Field label="Title">
        <Input name="title" placeholder="Return & delivery policy" />
      </Field>
      <Field label="File">
        <input
          name="file"
          type="file"
          accept=".pdf,.txt,.md,.csv,.json"
          className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-soft file:px-3 file:py-2 file:text-sm file:font-medium file:text-emerald-800 hover:file:bg-emerald-100"
        />
      </Field>
      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-line" /> or paste text <span className="h-px flex-1 bg-line" />
      </div>
      <Textarea name="text" rows={5} placeholder="Paste any text here…" />
      <FormMessage state={state} />
      <SubmitButton pendingText="Reading & indexing…">Add to knowledge</SubmitButton>
    </form>
  );
}
