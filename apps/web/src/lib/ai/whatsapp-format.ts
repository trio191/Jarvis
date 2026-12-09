/**
 * Models write Markdown (**bold**, ## headings, [text](url), tables). WhatsApp has its own,
 * simpler formatting, so convert before sending.
 */
export function toWhatsAppText(text: string): string {
  return (
    text
      // Remove leftover model control tokens or reasoning tags if any slip through.
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      // **bold** / __bold__ → *bold*
      .replace(/\*\*(.+?)\*\*/g, "*$1*")
      .replace(/__(.+?)__/g, "*$1*")
      // ## Heading → *Heading*
      .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
      // [text](url) → text: url  (or just url when they are the same)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) =>
        label.trim() === url ? url : `${label.trim()}: ${url}`,
      )
      // Markdown table separator rows → removed; table pipes → dashes
      .replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*(\n|$)/gm, "")
      .replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_m, row: string) => row.split("|").map((c) => c.trim()).join(" — "))
      // Bullets "* item" → "- item" (a leading * would become bold in WhatsApp)
      .replace(/^([ \t]*)\*[ \t]+/gm, "$1- ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}
