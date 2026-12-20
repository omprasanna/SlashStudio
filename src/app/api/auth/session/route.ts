import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { firstRow, getDb, systemSettings } from "@/db";
import { getRequestAuthContext } from "@/lib/auth";

async function readShowcaseEnabled(): Promise<boolean> {
  try {
    const db = getDb();
    const row = firstRow(
      await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, "showcase_enabled"))
        .limit(1)
    );

    if (!row) return true;
    const parsed: unknown = JSON.parse(row.value);
    return typeof parsed === "boolean" ? parsed : true;
  } catch {
    return true;
  }
}

export async function GET(request: Request) {
  const ctx = await getRequestAuthContext(request);
  const showcaseEnabled = await readShowcaseEnabled();

  return NextResponse.json(
    {
      mode: ctx.isAdmin ? "admin" : "showcase",
      showcaseEnabled,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
