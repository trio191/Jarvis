"use client";

import { useActionState } from "react";
import { Card, Field, FormMessage, Input, SubmitButton } from "@/components/ui";
import { updateSettings } from "../actions";

export function SettingsForm(props: { botEnabled: boolean; escalationPhone: string; takeoverMinutes: number }) {
  const [state, action] = useActionState(updateSettings, undefined);
  return (
    <form action={action}>
      <Card title="Assistant">
        <div className="space-y-5">
          <label className="flex items-start gap-3">
            <input type="checkbox" name="botEnabled" defaultChecked={props.botEnabled} className="mt-1 size-4 accent-emerald-600" />
            <span>
              <span className="block text-sm font-medium">JARVIS replies on WhatsApp</span>
              <span className="text-xs text-muted">Turn off to only log messages without replying (e.g. on holidays you handle yourself).</span>
            </span>
          </label>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Alert number" hint="JARVIS messages this number when a customer needs a human. Country code, no +, e.g. 923001234567">
              <Input name="escalationPhone" defaultValue={props.escalationPhone} inputMode="numeric" placeholder="923001234567" />
            </Field>
            <Field label="Takeover pause (minutes)" hint="When you reply yourself, JARVIS stays quiet in that chat for this long.">
              <Input name="takeoverMinutes" type="number" min={1} max={1440} defaultValue={props.takeoverMinutes} />
            </Field>
          </div>
          <div className="flex items-center gap-4">
            <SubmitButton>Save settings</SubmitButton>
            <FormMessage state={state} />
          </div>
        </div>
      </Card>
    </form>
  );
}
