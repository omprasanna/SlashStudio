import { getDb, getPool, systemSettings } from "./index";
import { BASELINE_SCHEMA_STATEMENTS } from "./migrations";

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
  seeded: boolean;
}

export async function bootstrapDatabase(): Promise<BootstrapResult> {
  const pool = getPool();
  for (const statement of BASELINE_SCHEMA_STATEMENTS) {
    await pool.query(statement);
  }

  const db = getDb();
  const now = Date.now();
  for (const setting of DEFAULT_SYSTEM_SETTINGS) {
    await db
      .insert(systemSettings)
      .values({
        key: setting.key,
        value: setting.value,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  return { seeded: true };
}
