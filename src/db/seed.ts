try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local is optional when DATABASE_URL is provided by the environment.
}
try {
  process.loadEnvFile(".env");
} catch {
  // .env is optional when DATABASE_URL is provided by the environment.
}

import { getDb, getPool, systemSettings } from "./index";
import { bootstrapDatabase, DEFAULT_SYSTEM_SETTINGS } from "./bootstrap";

async function runSeed(): Promise<void> {
  try {
    const result = await bootstrapDatabase();

    if (!result.seeded) {
      console.error(
        "Error: `system_settings` table does not exist yet. Run `npm run db:push` or `npm run db:migrate` first."
      );
      process.exitCode = 1;
      return;
    }

    const db = getDb();
    const rows = await db.select().from(systemSettings);
    const keys = new Set(rows.map((r) => r.key));
    const missing = DEFAULT_SYSTEM_SETTINGS.filter((s) => !keys.has(s.key));

    if (missing.length > 0) {
      console.error(
        `Error: Missing expected system_settings rows: ${missing.map((m) => m.key).join(", ")}`
      );
      process.exitCode = 1;
      return;
    }

    console.log("SlashStudio Postgres bootstrap complete.");
    console.log("System settings:");
    for (const row of rows) {
      console.log(`  - ${row.key} = ${row.value}`);
    }
  } finally {
    if (process.env.DATABASE_URL?.trim()) {
      await getPool().end().catch(() => {});
    }
  }
}

runSeed().catch((err) => {
  console.error("Failed to seed database:", err);
  process.exitCode = 1;
});
