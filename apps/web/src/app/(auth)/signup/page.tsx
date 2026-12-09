"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field, FormMessage, Input, SubmitButton } from "@/components/ui";
import { signup } from "../actions";

export default function SignupPage() {
  const [state, action] = useActionState(signup, undefined);
  return (
    <>
      <h1 className="text-xl font-semibold">Create your assistant</h1>
      <p className="mt-1 text-sm text-muted">Every account gets its own private workspace and WhatsApp number.</p>
      <form action={action} className="mt-6 space-y-4">
        <Field label="Your name">
          <Input name="name" autoComplete="name" required />
        </Field>
        <Field label="Business name">
          <Input name="businessName" placeholder="e.g. Rao Electronics" required />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input name="password" type="password" autoComplete="new-password" minLength={8} required />
        </Field>
        <FormMessage state={state} />
        <SubmitButton className="w-full" pendingText="Creating…">Create account</SubmitButton>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account? <Link href="/login" className="font-medium text-brand-dark hover:underline">Log in</Link>
      </p>
    </>
  );
}
