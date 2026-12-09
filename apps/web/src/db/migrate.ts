import "dotenv/config";
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDb, getDb } from "./index";

async function main() {
  await migrate(getDb(), { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  console.log("✅ Database migrated");
  await closeDb();
}

main().catch(async (err) => {
  console.error("❌ Migration failed", err);
  await closeDb();
  process.exit(1);
});
