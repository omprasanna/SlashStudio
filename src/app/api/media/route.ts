import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, mediaAssets, shareLinks, threads } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import { getRequestAuthContext } from "@/lib/auth";
import { serializeAdminAsset, serializePublicAsset } from "@/lib/media/access";
import { getShareSlugMap } from "@/lib/showcase/service";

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
    conditions.push(inArray(mediaAssets.type, ["image", "video"]));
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
    if (!auth.isAdmin) {
      const publicThread = db
        .select({ id: threads.id })
        .from(threads)
        .where(and(eq(threads.id, threadId), eq(threads.isShowcase, true)))
        .get();
      if (!publicThread) {
        return NextResponse.json(
          { assets: [], page, pageSize, total: 0 },
          { status: 200, headers: { "Cache-Control": "no-store" } }
        );
      }
    }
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

  let shareSlugByAssetId: Map<string, string> | null = null;
  let showcaseThreadIds: Set<string> | null = null;

  if (!auth.isAdmin && pageRows.length > 0) {
    shareSlugByAssetId = getShareSlugMap(pageRows.map((a) => a.id));
    const candidateThreadIds = Array.from(
      new Set(
        pageRows
          .map((a) => a.threadId)
          .filter((tid): tid is string => Boolean(tid))
      )
    );
    if (candidateThreadIds.length > 0) {
      const rows = db
        .select({ id: threads.id })
        .from(threads)
        .where(
          and(
            inArray(threads.id, candidateThreadIds),
            eq(threads.isShowcase, true)
          )
        )
        .all();
      showcaseThreadIds = new Set(rows.map((r) => r.id));
    } else {
      showcaseThreadIds = new Set();
    }
  }

  return NextResponse.json(
    {
      assets: pageRows.map((asset) => {
        if (auth.isAdmin) {
          return serializeAdminAsset(asset);
        }
        const publicThreadId =
          asset.threadId && showcaseThreadIds?.has(asset.threadId)
            ? asset.threadId
            : null;
        return serializePublicAsset(asset, {
          shareSlug: shareSlugByAssetId?.get(asset.id) ?? null,
          publicThreadId,
          publicMessageId: publicThreadId ? asset.messageId : null,
        });
      }),
      page,
      pageSize,
      total,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
