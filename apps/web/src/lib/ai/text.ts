/** Small text helpers shared by chunking, retrieval and FAQ/product ranking. */

const STOP_WORDS = new Set([
  // English
  "the", "a", "an", "is", "are", "was", "were", "be", "to", "of", "and", "or", "in", "on", "at",
  "for", "with", "do", "does", "did", "you", "your", "i", "me", "my", "we", "our", "it", "this",
  "that", "what", "how", "can", "could", "please", "hi", "hello", "hey", "there", "have", "has",
  // Roman Urdu fillers
  "kya", "ka", "ki", "ke", "ko", "se", "hai", "hain", "ho", "me", "mein", "main", "aur", "bhi",
  "yeh", "ye", "wo", "woh", "ap", "aap", "kar", "kr", "krna", "karna", "tha", "thi", "ne", "na",
  "nahi", "nai", "bhai", "sir", "jee", "ji",
]);

/** Lower-cased word tokens (letters/digits in any script), stop words and 1-letter words removed. */
export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

/** Score how many of the query's words appear in a candidate text. */
export function overlapScore(queryTokens: string[], candidate: string): number {
  if (queryTokens.length === 0) return 0;
  const words = new Set(tokenize(candidate));
  let score = 0;
  for (const t of new Set(queryTokens)) {
    if (words.has(t)) score += 1;
    else if (t.length >= 4 && [...words].some((w) => w.startsWith(t) || t.startsWith(w))) score += 0.5;
  }
  return score;
}

/**
 * Keep every item when the list is small; otherwise keep the `limit` items that best match the
 * question (ties keep their original order). Keeps the prompt short for big catalogues.
 */
export function pickRelevant<T>(items: T[], query: string, toText: (item: T) => string, limit: number): T[] {
  if (items.length <= limit) return items;
  const q = tokenize(query);
  return items
    .map((item, i) => ({ item, i, score: overlapScore(q, toText(item)) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.item);
}
