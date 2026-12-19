import { db, sqlite, systemSettings } from "./index";
import { BASELINE_SCHEMA_SQL } from "./migrations";
import { ensureMediaDirectories, getDatabasePath, type MediaDirectories } from "./paths";

export const DEFAULT_SYSTEM_SETTINGS = [
  {
    key: "video_retention_hours",
    value: JSON.stringify(24),
  },
  {
    key: "auto_pin_shared_links",
    value: JSON.stringify(true),
  },
  {
    key: "showcase_enabled",
    value: JSON.stringify(true),
  },
] as const;

export interface BootstrapResult {
  dbPath: string;
  mediaDirs: MediaDirectories;
  seeded: boolean;
}

export function bootstrapDatabase(): BootstrapResult {
  const mediaDirs = ensureMediaDirectories();
  const dbPath = getDatabasePath();

  // Apply the baseline schema idempotently so fresh databases have all tables
  // and existing databases are left untouched.
  sqlite.exec(BASELINE_SCHEMA_SQL);

  const now = Date.now();
  for (const setting of DEFAULT_SYSTEM_SETTINGS) {
    db.insert(systemSettings)
      .values({
        key: setting.key,
        value: setting.value,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
  }

  return { dbPath, mediaDirs, seeded: true };
}
