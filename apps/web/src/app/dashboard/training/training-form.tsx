"use client";

import { useActionState } from "react";
import { Card, Field, FormMessage, Input, Select, SubmitButton, Textarea } from "@/components/ui";
import type { Business } from "@/db/schema";
import { updateTraining } from "../actions";

export function TrainingForm({ business: b }: { business: Business }) {
  const [state, action] = useActionState(updateTraining, undefined);
  return (
    <form action={action} className="space-y-6">
      <Card title="About your business" description="The basics JARVIS shares with customers.">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Business name">
            <Input name="name" defaultValue={b.name} required />
          </Field>
          <Field label="Location" hint="Address or areas you serve">
            <Input name="location" defaultValue={b.location} placeholder="Main Bazaar, Sahiwal — delivery across Punjab" />
          </Field>
          <div className="md:col-span-2">
            <Field label="What does your business do?">
              <Textarea name="description" defaultValue={b.description} rows={4} placeholder="We are a family-run flour mill selling fresh chakki atta, besan and spices since 1995…" />
            </Field>
          </div>
          <Field label="Opening hours">
            <Input name="hours" defaultValue={b.hours} placeholder="Mon–Sat 9am–9pm, Friday closed 1–3pm" />
          </Field>
          <Field label="Greeting for new customers">
            <Input name="greeting" defaultValue={b.greeting} />
          </Field>
        </div>
      </Card>

      <Card title="How JARVIS should behave" description="Write it the way you would brief a new shop assistant.">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Tone">
            <Select name="tone" defaultValue={b.tone}>
              <option value="friendly">Friendly</option>
              <option value="professional">Professional</option>
              <option value="casual">Casual</option>
              <option value="formal">Formal</option>
            </Select>
          </Field>
          <Field label="Reply language">
            <Select name="language" defaultValue={b.language}>
              <option value="auto">Same as the customer (recommended)</option>
              <option value="english">Always English</option>
              <option value="roman_urdu">Always Roman Urdu</option>
              <option value="urdu">Always Urdu</option>
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Instructions" hint="Your main briefing: goals, what to recommend, how to take orders.">
              <Textarea name="instructions" defaultValue={b.instructions} rows={5} placeholder="Always ask for the customer's area before confirming delivery. Recommend the 20kg bag for families…" />
            </Field>
          </div>
          <Field label="Always do" hint="One rule per line">
            <Textarea name="dos" defaultValue={b.dos} placeholder={"Mention free delivery above Rs 3,000\nThank the customer by name"} />
          </Field>
          <Field label="Never do" hint="One rule per line">
            <Textarea name="donts" defaultValue={b.donts} placeholder={"Never offer discounts\nNever share the owner's personal number"} />
          </Field>
          <div className="md:col-span-2">
            <Field label="Fallback message" hint="Sent if the AI is unavailable.">
              <Input name="fallbackMessage" defaultValue={b.fallbackMessage} required />
            </Field>
          </div>
        </div>
      </Card>

      <div className="flex items-center gap-4">
        <SubmitButton>Save training</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
