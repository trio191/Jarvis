/** Phone-number parsing for broadcasts. No server imports, so the form can use it in the browser too. */

export const MAX_RECIPIENTS = 200;
export const MAX_BROADCAST_CHARS = 2000;

/**
 * Turn whatever the owner pasted (one per line, commas, spaces, +92 / 0092 / 03xx formats) into
 * international numbers without "+". Pakistani local numbers (03001234567) become 923001234567.
 */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/[^\d+]/g, "");
  if (!digits) return null;
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("03") && digits.length === 11) digits = `92${digits.slice(1)}`;
  else if (digits.startsWith("3") && digits.length === 10) digits = `92${digits}`;
  digits = digits.replace(/\+/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

export function parseNumbers(text: string) {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const piece of text.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean)) {
    const phone = normalizePhone(piece);
    if (!phone) invalid.push(piece);
    else if (!valid.includes(phone)) valid.push(phone);
  }
  return { valid, invalid };
}
