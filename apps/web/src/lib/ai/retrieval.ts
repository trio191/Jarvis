import { sql } from "drizzle-orm";
import type { DB } from "@/db";
import { tokenize } from "./text";

/**
 * Build a Postgres tsquery that ORs the meaningful words of a customer's message, with prefix
 * matching (`deliver:*` also finds "delivery"). Customers write long, chatty messages, so requiring
 * every word (AND) would rarely match anything.
 */
export function buildTsQuery(text: string, maxTerms = 12): string | null {
  const terms = [...new Set(tokenize(text))].slice(0, maxTerms);
  if (terms.length === 0) return null;
  return terms.map((t) => `${t}:*`).join(" | ");
}

export interface RetrievedChunk {
  content: string;
  title: string;
  rank: number;
}

/** Full-text search over this business's document chunks, best matches first. */
export async function searchChunks(
  db: DB,
  businessId: string,
  question: string,
  limit = 4,
): Promise<RetrievedChunk[]> {
  const query = buildTsQuery(question);
  if (!query) return [];
  const result = await db.execute<{ content: string; title: string; rank: number }>(sql`
    SELECT c.content, d.title, ts_rank(to_tsvector('simple', c.content), q) AS rank
    FROM doc_chunks c
    JOIN documents d ON d.id = c.document_id,
         to_tsquery('simple', ${query}) q
    WHERE c.business_id = ${businessId}
      AND to_tsvector('simple', c.content) @@ q
    ORDER BY rank DESC, c.position ASC
    LIMIT ${limit}
  `);
  return result.rows.map((r) => ({ content: r.content, title: r.title, rank: Number(r.rank) }));
}
