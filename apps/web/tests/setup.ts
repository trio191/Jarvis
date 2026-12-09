import path from "node:path";
import { afterAll, beforeAll } from "vitest";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/jarvis_test";
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
process.env.GATEWAY_SECRET = "test-gateway-secret";
process.env.GATEWAY_URL = "http://gateway.test";

beforeAll(async () => {
  const { getDb } = await import("@/db");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  await migrate(getDb(), { migrationsFolder: path.resolve(import.meta.dirname, "../drizzle") });
});

afterAll(async () => {
  const { closeDb } = await import("@/db");
  await closeDb();
});
