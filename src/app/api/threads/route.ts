import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ulid } from "ulid";
import { firstRow, getDb, threads } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import {
  apiErrorResponse,
  getRequestAuthContext,
  requireAdminResponse,
} from "@/lib/auth";

export async function GET(request: Request) {
  const auth = await getRequestAuthContext(request);
  const { searchParams } = new URL(request.url);
  const showcaseOnly = searchParams.get("showcaseOnly") === "true";
  const db = getDb();

  if (!auth.isAdmin) {
    const adminSettings = await getAdminSettings();
    if (!adminSettings.showcase_enabled) {
      return NextResponse.json(
        { threads: [] },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const showcaseRows = await db
      .select()
      .from(threads)
      .where(eq(threads.isShowcase, true))
      .orderBy(desc(threads.updatedAt));

    return NextResponse.json(
      { threads: showcaseRows },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rows = showcaseOnly
    ? await db
        .select()
        .from(threads)
        .where(eq(threads.isShowcase, true))
        .orderBy(desc(threads.updatedAt))
    : await db.select().from(threads).orderBy(desc(threads.updatedAt));

  return NextResponse.json(
    { threads: rows },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  let rawBody: unknown = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      rawBody = JSON.parse(text) as unknown;
    }
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return apiErrorResponse("VALIDATION_ERROR", "Expected a JSON object.", 400);
  }

  const body = rawBody as { title?: unknown; isShowcase?: unknown };

  const rawTitle = typeof body.title === "string" ? body.title.trim() : "";
  const title = rawTitle ? rawTitle.slice(0, 120) : "New Chat";
  const isShowcase =
    typeof body.isShowcase === "boolean" ? body.isShowcase : false;

  const now = Date.now();
  const id = ulid();
  const db = getDb();

  const created = firstRow(
    await db
      .insert(threads)
      .values({
        id,
        title,
        isShowcase,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
  );

  return NextResponse.json(
    { thread: created ?? null },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
