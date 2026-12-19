import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { sqlite } from "@/db";
import { ensureMediaDirectories, getDataDir } from "@/db/paths";

export const dynamic = "force-dynamic";

export async function GET() {
  const timestamp = new Date().toISOString();
  let dbOk = false;
  let storageOk = false;

  try {
    sqlite.prepare("SELECT 1").get();
    dbOk = true;
  } catch {
    dbOk = false;
  }

  try {
    const dirs = ensureMediaDirectories();
    const requiredDirs = new Set([
      getDataDir(),
      dirs.root,
      dirs.images,
      dirs.videos,
      dirs.uploads,
    ]);
    for (const dir of requiredDirs) {
      await fs.access(
        /*turbopackIgnore: true*/ dir,
        fs.constants.R_OK | fs.constants.W_OK
      );
    }
    storageOk = true;
  } catch {
    storageOk = false;
  }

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
