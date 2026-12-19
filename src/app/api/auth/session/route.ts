import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, systemSettings } from "@/db";
import { getRequestAuthContext } from "@/lib/auth";

function readShowcaseEnabled(): boolean {
  try {
    const row = db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, "showcase_enabled"))
      .get();

    if (!row) return true;
    const parsed: unknown = JSON.parse(row.value);
    return typeof parsed === "boolean" ? parsed : true;
  } catch {
    return true;
  }
}

export async function GET(request: Request) {
  const ctx = await getRequestAuthContext(request);
  const showcaseEnabled = readShowcaseEnabled();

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
