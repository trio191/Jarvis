export interface ChunkOptions {
  /** Target characters per chunk. */
  size?: number;
  /** Characters repeated from the end of the previous chunk, so facts split across a boundary are not lost. */
  overlap?: number;
}

/** Normalise whitespace from PDFs / pasted text while keeping paragraph breaks. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Split a document into overlapping chunks for retrieval. Splits on paragraphs first, then on
 * sentences, and only cuts mid-sentence when a single sentence is longer than the chunk size.
 */
export function chunkText(text: string, { size = 900, overlap = 150 }: ChunkOptions = {}): string[] {
  const clean = cleanText(text);
  if (!clean) return [];
  if (overlap >= size) throw new Error("overlap must be smaller than size");

  // Break into pieces no longer than `size`.
  const pieces: string[] = [];
  for (const para of clean.split(/\n{2,}/)) {
    if (para.length <= size) {
      pieces.push(para);
      continue;
    }
    for (const sentence of para.split(/(?<=[.!?۔؟])\s+/)) {
      if (sentence.length <= size) pieces.push(sentence);
      else for (let i = 0; i < sentence.length; i += size) pieces.push(sentence.slice(i, i + size));
    }
  }

  // Pack pieces into chunks.
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const candidate = current ? `${current}\n${piece}` : piece;
    if (candidate.length <= size) {
      current = candidate;
      continue;
    }
    if (current) chunks.push(current);
    const tail = current ? current.slice(-overlap) : "";
    const startAt = tail.indexOf(" ");
    const carried = startAt >= 0 ? tail.slice(startAt + 1) : "";
    current = carried && carried.length + 1 + piece.length <= size ? `${carried}\n${piece}` : piece;
  }
  if (current) chunks.push(current);
  return chunks;
}
