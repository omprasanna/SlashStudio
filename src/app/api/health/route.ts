import { NextResponse } from "next/server";
import { getPool } from "@/db";
import { isBlobStorageConfigured } from "@/lib/media/blob-storage";

export const dynamic = "force-dynamic";

export async function GET() {
  const timestamp = new Date().toISOString();
  let dbOk = false;
  let storageOk = false;

  try {
    await getPool().query("SELECT 1");
    dbOk = true;
  } catch (err) {
    console.error("[health] Postgres check failed:", err);
    dbOk = false;
  }

  storageOk = isBlobStorageConfigured();

  const healthy = dbOk && storageOk;
  return NextResponse.json(
    {
      status: healthy ? "ok" : "error",
      db: dbOk ? "ok" : "unavailable",
      storage: storageOk ? "ok" : "unavailable",
      timestamp,
    },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
