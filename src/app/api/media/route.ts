import {
  and,
  count,
  desc,
  eq,
  isNotNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, mediaAssets, shareLinks } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import { getRequestAuthContext } from "@/lib/auth";
import { serializeAdminAsset, serializePublicAsset } from "@/lib/media/access";

const DEFAULT_PAGE_SIZE = 24;
const MAX_PAGE = 1_000_000_000;

export async function GET(request: Request) {
  const auth = await getRequestAuthContext(request);
  const { searchParams } = new URL(request.url);

  const adminSettings = getAdminSettings();
  if (!auth.isAdmin && !adminSettings.showcase_enabled) {
    return NextResponse.json(
      { assets: [], page: 1, pageSize: DEFAULT_PAGE_SIZE, total: 0 },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const typeParam = searchParams.get("type") ?? "all";
  const filterParam = searchParams.get("filter") ?? "all";
  const threadId = searchParams.get("threadId");
  const query = searchParams.get("q")?.trim().toLowerCase() ?? "";
  const parsedPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const page =
    Number.isSafeInteger(parsedPage) && parsedPage > 0
      ? Math.min(parsedPage, MAX_PAGE)
      : 1;
  const pageSize = DEFAULT_PAGE_SIZE;

  const conditions = [
    auth.isAdmin
      ? ne(mediaAssets.status, "deleted")
      : eq(mediaAssets.status, "active"),
  ];

  if (!auth.isAdmin) {
    conditions.push(eq(mediaAssets.isShowcase, true));
  }

  if (typeParam !== "all") {
    if (
      typeParam === "image" ||
      typeParam === "video" ||
      typeParam === "upload"
    ) {
      conditions.push(eq(mediaAssets.type, typeParam));
    } else {
      conditions.push(sql`0`);
    }
  }

  if (filterParam === "pinned") {
    conditions.push(eq(mediaAssets.isPinned, true));
  } else if (filterParam === "expiring") {
    conditions.push(eq(mediaAssets.type, "video"));
    conditions.push(eq(mediaAssets.status, "active"));
    conditions.push(eq(mediaAssets.isPinned, false));
    conditions.push(eq(mediaAssets.isShowcase, false));
    conditions.push(isNotNull(mediaAssets.expiresAt));
    conditions.push(
      notExists(
        db
          .select({ id: shareLinks.id })
          .from(shareLinks)
          .where(eq(shareLinks.mediaAssetId, mediaAssets.id))
      )
    );
  }

  if (threadId) {
    conditions.push(eq(mediaAssets.threadId, threadId));
  }

  if (query) {
    conditions.push(
      or(
        sql`instr(unicode_lower(coalesce(${mediaAssets.prompt}, '')), ${query}) > 0`,
        sql`instr(unicode_lower(coalesce(${mediaAssets.enhancedPrompt}, '')), ${query}) > 0`
      )!
    );
  }

  const where = and(...conditions);
  const countRow = db
    .select({ total: count() })
    .from(mediaAssets)
    .where(where)
    .get();
  const total = countRow?.total ?? 0;
  const start = (page - 1) * pageSize;
  const pageRows = db
    .select()
    .from(mediaAssets)
    .where(where)
    .orderBy(desc(mediaAssets.createdAt))
    .limit(pageSize)
    .offset(start)
    .all();

  return NextResponse.json(
    {
      assets: pageRows.map((asset) =>
        auth.isAdmin ? serializeAdminAsset(asset) : serializePublicAsset(asset)
      ),
      page,
      pageSize,
      total,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
