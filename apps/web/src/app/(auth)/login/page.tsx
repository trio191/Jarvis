"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field, FormMessage, Input, SubmitButton } from "@/components/ui";
import { login } from "../actions";

export default function LoginPage() {
  const [state, action] = useActionState(login, undefined);
  return (
    <>
      <h1 className="text-xl font-semibold">Welcome back</h1>
      <p className="mt-1 text-sm text-muted">Log in to manage your assistant.</p>
      <form action={action} className="mt-6 space-y-4">
        <Field label="Email">
          <Input name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" autoComplete="current-password" required />
        </Field>
        <FormMessage state={state} />
        <SubmitButton className="w-full" pendingText="Logging in…">Log in</SubmitButton>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        New here? <Link href="/signup" className="font-medium text-brand-dark hover:underline">Create an account</Link>
      </p>
    </>
  );
}
