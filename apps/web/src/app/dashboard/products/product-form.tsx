"use client";

import { useActionState, useEffect, useRef } from "react";
import { Field, FormMessage, Input, SubmitButton, Textarea } from "@/components/ui";
import { addProduct } from "../actions";

export function ProductForm() {
  const [state, action] = useActionState(addProduct, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-4">
      <Field label="Name">
        <Input name="name" placeholder="Chakki Atta 20kg" required />
      </Field>
      <Field label="Price" hint="Write it the way customers should see it">
        <Input name="price" placeholder="Rs 2,400" />
      </Field>
      <Field label="Details (optional)">
        <Textarea name="description" rows={2} placeholder="Fresh stone-ground, delivered same day in Sahiwal" />
      </Field>
      <FormMessage state={state} />
      <SubmitButton pendingText="Adding…">Add product</SubmitButton>
    </form>
  );
}
