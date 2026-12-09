export function timeAgo(date: Date, now = new Date()): string {
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatTime(date: Date) {
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export const isGroupContact = (c: { externalId: string }) => c.externalId.endsWith("@g.us");

export function contactLabel(c: { name: string; externalId: string; channel: string }) {
  if (c.name) return c.name;
  if (isGroupContact(c)) return "WhatsApp group";
  if (c.channel === "whatsapp") return `+${c.externalId.split("@")[0]}`;
  return c.externalId;
}
