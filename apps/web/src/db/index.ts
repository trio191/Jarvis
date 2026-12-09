import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as { __jarvisPool?: Pool; __jarvisDb?: DB };

function createDb(): DB {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const pool =
    globalForDb.__jarvisPool ??
    new Pool({
      connectionString,
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      ssl: /sslmode=require|neon\.tech|supabase/.test(connectionString)
        ? { rejectUnauthorized: false }
        : undefined,
    });
  globalForDb.__jarvisPool = pool;
  return drizzle(pool, { schema });
}

/** Lazily created so `next build` works without a database. Re-used across hot reloads. */
export function getDb(): DB {
  if (!globalForDb.__jarvisDb) globalForDb.__jarvisDb = createDb();
  return globalForDb.__jarvisDb;
}

export async function closeDb() {
  await globalForDb.__jarvisPool?.end();
  globalForDb.__jarvisPool = undefined;
  globalForDb.__jarvisDb = undefined;
}

export { schema };
