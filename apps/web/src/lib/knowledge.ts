import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { docChunks, documents } from "@/db/schema";
import { chunkText } from "./ai/chunk";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_DOCUMENT_CHARS = 200_000;
const TEXT_EXTENSIONS = ["txt", "md", "csv", "json"];

export class UnsupportedFileError extends Error {}

/** Pull plain text out of an uploaded file (PDF, TXT, MD, CSV, JSON). */
export async function extractText(fileName: string, bytes: Uint8Array): Promise<string> {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new UnsupportedFileError("File is larger than 5 MB.");
  if (ext === "pdf") {
    const { extractText: extractPdf, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractPdf(pdf, { mergePages: true });
    return text;
  }
  if (TEXT_EXTENSIONS.includes(ext)) return new TextDecoder("utf-8").decode(bytes);
  throw new UnsupportedFileError("Only PDF, TXT, MD, CSV or JSON files are supported.");
}

/** Store a document and its retrieval chunks in one transaction. */
export async function saveDocument(
  db: DB,
  businessId: string,
  { title, fileName, text }: { title: string; fileName: string; text: string },
) {
  const content = text.slice(0, MAX_DOCUMENT_CHARS);
  const chunks = chunkText(content);
  if (chunks.length === 0) throw new UnsupportedFileError("No readable text found in this file.");

  return db.transaction(async (tx) => {
    const [doc] = await tx
      .insert(documents)
      .values({ businessId, title: title.trim() || fileName, fileName, charCount: content.length, chunkCount: chunks.length })
      .returning();
    await tx.insert(docChunks).values(
      chunks.map((chunk, position) => ({ documentId: doc.id, businessId, position, content: chunk })),
    );
    return doc;
  });
}

export async function listDocuments(db: DB, businessId: string) {
  return db.select().from(documents).where(eq(documents.businessId, businessId)).orderBy(documents.createdAt);
}
