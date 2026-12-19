import { db, systemSettings } from "./index";
import { bootstrapDatabase, DEFAULT_SYSTEM_SETTINGS } from "./bootstrap";

function runSeed(): void {
  const result = bootstrapDatabase();

  if (!result.seeded) {
    console.error(
      "Error: `system_settings` table does not exist yet. Run `npm run db:push` or `npm run db:migrate` first."
    );
    process.exit(1);
  }

  const rows = db.select().from(systemSettings).all();
  const keys = new Set(rows.map((r) => r.key));
  const missing = DEFAULT_SYSTEM_SETTINGS.filter((s) => !keys.has(s.key));

  if (missing.length > 0) {
    console.error(
      `Error: Missing expected system_settings rows: ${missing.map((m) => m.key).join(", ")}`
    );
    process.exit(1);
  }

  console.log("SlashStudio DB bootstrap complete.");
  console.log(`Database: ${result.dbPath}`);
  console.log(`Media dirs:`);
  console.log(`  - images:  ${result.mediaDirs.images}`);
  console.log(`  - videos:  ${result.mediaDirs.videos}`);
  console.log(`  - uploads: ${result.mediaDirs.uploads}`);
  console.log("System settings:");
  for (const row of rows) {
    console.log(`  - ${row.key} = ${row.value}`);
  }
}

runSeed();
