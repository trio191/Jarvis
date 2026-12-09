export interface ModelReply {
  reply: string;
  escalate: boolean;
  reason: string;
}

/**
 * Read the model's JSON answer. Falls back gracefully when the model wraps the JSON in a code
 * fence or prose, or answers in plain text.
 */
export function parseModelReply(raw: string): ModelReply {
  const text = raw.trim();
  const candidates = [text];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const braces = text.match(/\{[\s\S]*\}/);
  if (braces) candidates.push(braces[0]);

  for (const c of candidates) {
    try {
      const obj = JSON.parse(c) as Record<string, unknown>;
      if (obj && typeof obj.reply === "string") {
        return {
          reply: obj.reply.trim(),
          escalate: obj.escalate === true || obj.escalate === "true",
          reason: typeof obj.reason === "string" ? obj.reason.trim() : "",
        };
      }
    } catch {
      // try the next candidate
    }
  }
  return { reply: text, escalate: false, reason: "" };
}
