import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { docChunks } from "@/db/schema";
import { hashPassword, readSessionToken, signSessionToken, verifyPassword } from "@/lib/auth";
import { extractText, saveDocument, UnsupportedFileError } from "@/lib/knowledge";
import { searchChunks } from "@/lib/ai/retrieval";
import { createBusiness, resetDb } from "./helpers";

describe("auth helpers", () => {
  it("hashes and verifies passwords", async () => {
    const hash = await hashPassword("s3cret-pass");
    expect(hash).not.toContain("s3cret");
    expect(await verifyPassword("s3cret-pass", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });

  it("signs session tokens and rejects tampered ones", async () => {
    const token = await signSessionToken("user-123");
    expect(await readSessionToken(token)).toBe("user-123");
    expect(await readSessionToken(`${token.slice(0, -2)}xx`)).toBeNull();
    expect(await readSessionToken(undefined)).toBeNull();
  });
});

describe("knowledge base", () => {
  beforeEach(resetDb);

  it("extracts text from PDF and plain text files", async () => {
    const pdf = await readFile(path.join(import.meta.dirname, "fixtures/price-list.pdf"));
    const text = await extractText("price-list.pdf", new Uint8Array(pdf));
    expect(text).toContain("Rs 185,000");
    expect(text).toContain("Installation is free in Lahore");

    const txt = await extractText("notes.MD", new TextEncoder().encode("# Menu\nBiryani Rs 450"));
    expect(txt).toContain("Biryani Rs 450");
  });

  it("rejects unsupported and oversized files", async () => {
    await expect(extractText("photo.png", new Uint8Array([1, 2]))).rejects.toBeInstanceOf(UnsupportedFileError);
    await expect(extractText("big.txt", new Uint8Array(6 * 1024 * 1024))).rejects.toThrow(/5 MB/);
  });

  it("indexes a document and finds the right section for a question", async () => {
    const db = getDb();
    const { business } = await createBusiness();
    const sections = [
      "Delivery: we deliver across Punjab within 2 to 3 working days. Delivery charges are Rs 250.",
      "Returns: unopened items can be returned within 7 days with the receipt.",
      "Payment: we accept cash on delivery, JazzCash and EasyPaisa.",
    ];
    // Pad each section so they land in separate chunks.
    const text = sections.map((s) => `${s}\n${"Lorem ipsum filler text. ".repeat(40)}`).join("\n\n");
    const doc = await saveDocument(db, business.id, { title: "Policies", fileName: "policies.txt", text });
    expect(doc.chunkCount).toBeGreaterThanOrEqual(3);

    const stored = await db.select().from(docChunks).where(eq(docChunks.documentId, doc.id));
    expect(stored).toHaveLength(doc.chunkCount);

    const hits = await searchChunks(db, business.id, "Kya aap JazzCash se payment lete hain?");
    expect(hits[0].content).toContain("JazzCash");
    expect(hits[0].title).toBe("Policies");

    const roman = await searchChunks(db, business.id, "return kaise hoga?");
    expect(roman[0].content).toContain("returned within 7 days");

    expect(await searchChunks(db, business.id, "???")).toEqual([]);
  });

  it("refuses an empty document", async () => {
    const { business } = await createBusiness();
    await expect(saveDocument(getDb(), business.id, { title: "x", fileName: "x.txt", text: "   " })).rejects.toBeInstanceOf(UnsupportedFileError);
  });
});
