"use client";

import { useActionState, useEffect, useRef } from "react";
import { Field, FormMessage, Input, SubmitButton, Textarea } from "@/components/ui";
import { addFaq } from "../actions";

export function FaqForm() {
  const [state, action] = useActionState(addFaq, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-4">
      <Field label="Question">
        <Input name="question" placeholder="Do you deliver to Lahore?" required />
      </Field>
      <Field label="Answer">
        <Textarea name="answer" placeholder="Yes, delivery to Lahore takes 2 days and costs Rs 250." required />
      </Field>
      <FormMessage state={state} />
      <SubmitButton pendingText="Adding…">Add FAQ</SubmitButton>
    </form>
  );
}
