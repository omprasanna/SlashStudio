import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  firstRow,
  getDb,
  mediaAssets,
  shareLinks,
  threads,
} from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import {
  serializeAdminAsset,
  serializePublicAsset,
  type AdminMediaAsset,
  type PublicMediaAsset,
} from "@/lib/media/access";
import { getShareSlugMap } from "@/lib/showcase/service";

export type GalleryTypeFilter = "all" | "image" | "video" | "upload";
export type GalleryScopeFilter = "all" | "pinned" | "expiring";
export type GallerySortOrder = "newest" | "oldest" | "expiring";

export const DEFAULT_GALLERY_PAGE_SIZE = 24;
export const MAX_GALLERY_PAGE_SIZE = 60;
const MAX_GALLERY_PAGE = 1_000_000_000;

export interface GalleryQueryParams {
  isAdmin: boolean;
  type?: GalleryTypeFilter;
  filter?: GalleryScopeFilter;
  pinned?: boolean;
  expiringSoon?: boolean;
  threadId?: string | null;
  q?: string;
  sort?: GallerySortOrder;
  page?: number;
  pageSize?: number;
}

export interface GalleryQueryResult {
  assets: Array<AdminMediaAsset | PublicMediaAsset>;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  expiringSoonCount: number;
  showcaseEnabled: boolean;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function buildExpiringSoonPredicate(): SQL {
  const db = getDb();
  return and(
    eq(mediaAssets.type, "video"),
    eq(mediaAssets.status, "active"),
    eq(mediaAssets.isPinned, false),
    eq(mediaAssets.isShowcase, false),
    isNotNull(mediaAssets.expiresAt),
    notExists(
      db
        .select({ id: shareLinks.id })
        .from(shareLinks)
        .where(eq(shareLinks.mediaAssetId, mediaAssets.id))
    )
  )!;
}

async function getAdminExpiringSoonCount(): Promise<number> {
  const db = getDb();
  const row = firstRow(
    await db
      .select({ total: count() })
      .from(mediaAssets)
      .where(buildExpiringSoonPredicate())
  );
  return Number(row?.total ?? 0);
}

export function normalizeGalleryType(
  raw: string | null | undefined
): GalleryTypeFilter {
  if (raw === "image" || raw === "video" || raw === "upload") {
    return raw;
  }
  return "all";
}

export function normalizeGalleryScopeFilter(
  raw: string | null | undefined
): GalleryScopeFilter {
  if (raw === "pinned") return "pinned";
  if (raw === "expiring" || raw === "expiringSoon") return "expiring";
  return "all";
}

export function normalizeGallerySort(
  raw: string | null | undefined
): GallerySortOrder {
  if (raw === "oldest") return "oldest";
  if (raw === "expiring") return "expiring";
  return "newest";
}

export async function queryGalleryMedia(
  params: GalleryQueryParams
): Promise<GalleryQueryResult> {
  const db = getDb();
  const adminSettings = await getAdminSettings();
  const showcaseEnabled = adminSettings.showcase_enabled;

  const page =
    typeof params.page === "number" &&
    Number.isSafeInteger(params.page) &&
    params.page > 0
      ? Math.min(params.page, MAX_GALLERY_PAGE)
      : 1;
  const pageSize =
    typeof params.pageSize === "number" &&
    Number.isSafeInteger(params.pageSize) &&
    params.pageSize > 0
      ? Math.min(params.pageSize, MAX_GALLERY_PAGE_SIZE)
      : DEFAULT_GALLERY_PAGE_SIZE;

  const type = params.type ?? "all";
  const wantPinned = params.filter === "pinned" || params.pinned === true;
  const wantExpiring =
    params.filter === "expiring" || params.expiringSoon === true;
  const sort: GallerySortOrder = params.isAdmin
    ? (params.sort ?? "newest")
    : params.sort === "oldest"
      ? "oldest"
      : "newest";
  const query = params.q?.trim() ?? "";

  if (!params.isAdmin && !showcaseEnabled) {
    return {
      assets: [],
      page: 1,
      pageSize,
      total: 0,
      totalPages: 0,
      expiringSoonCount: 0,
      showcaseEnabled: false,
    };
  }

  const expiringSoonCount = params.isAdmin
    ? await getAdminExpiringSoonCount()
    : 0;

  // Non-admins can never see raw uploads or expiring videos.
  if (!params.isAdmin && (type === "upload" || wantExpiring)) {
    return {
      assets: [],
      page: 1,
      pageSize,
      total: 0,
      totalPages: 0,
      expiringSoonCount: 0,
      showcaseEnabled,
    };
  }

  const conditions: SQL[] = [
    params.isAdmin
      ? ne(mediaAssets.status, "deleted")
      : eq(mediaAssets.status, "active"),
  ];

  if (!params.isAdmin) {
    conditions.push(eq(mediaAssets.isShowcase, true));
  }

  if (type === "all") {
    conditions.push(inArray(mediaAssets.type, ["image", "video"]));
  } else {
    conditions.push(eq(mediaAssets.type, type));
  }

  if (wantPinned) {
    conditions.push(eq(mediaAssets.isPinned, true));
  }

  if (wantExpiring) {
    conditions.push(buildExpiringSoonPredicate());
  }

  if (params.threadId) {
    if (!params.isAdmin) {
      const publicThread = firstRow(
        await db
          .select({ id: threads.id })
          .from(threads)
          .where(
            and(
              eq(threads.id, params.threadId),
              eq(threads.isShowcase, true)
            )
          )
          .limit(1)
      );
      if (!publicThread) {
        return {
          assets: [],
          page: 1,
          pageSize,
          total: 0,
          totalPages: 0,
          expiringSoonCount: 0,
          showcaseEnabled,
        };
      }
    }
    conditions.push(eq(mediaAssets.threadId, params.threadId));
  }

  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    conditions.push(
      or(
        ilike(mediaAssets.prompt, pattern),
        ilike(mediaAssets.enhancedPrompt, pattern),
        ilike(mediaAssets.providerUsed, pattern),
        ilike(mediaAssets.modelUsed, pattern)
      )!
    );
  }

  const where = and(...conditions);
  const countRow = firstRow(
    await db
      .select({ total: count() })
      .from(mediaAssets)
      .where(where)
  );
  const total = Number(countRow?.total ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const effectivePage = totalPages === 0 ? 1 : Math.min(page, totalPages);
  const start = (effectivePage - 1) * pageSize;

  const orderByClauses =
    sort === "oldest"
      ? [asc(mediaAssets.createdAt), asc(mediaAssets.id)]
      : sort === "expiring"
        ? [
            sql`CASE WHEN ${mediaAssets.status} = 'active' AND ${mediaAssets.type} = 'video' AND ${mediaAssets.isPinned} = false AND ${mediaAssets.isShowcase} = false AND ${mediaAssets.expiresAt} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM share_links WHERE share_links.media_asset_id = ${mediaAssets.id}) THEN 0 ELSE 1 END ASC`,
            asc(mediaAssets.expiresAt),
            desc(mediaAssets.createdAt),
            desc(mediaAssets.id),
          ]
        : [desc(mediaAssets.createdAt), desc(mediaAssets.id)];

  const pageRows = await db
    .select()
    .from(mediaAssets)
    .where(where)
    .orderBy(...orderByClauses)
    .limit(pageSize)
    .offset(start);

  const shareSlugByAssetId =
    pageRows.length > 0
      ? await getShareSlugMap(pageRows.map((a) => a.id))
      : new Map<string, string>();

  let showcaseThreadIds: Set<string> | null = null;
  if (!params.isAdmin && pageRows.length > 0) {
    const candidateThreadIds = Array.from(
      new Set(
        pageRows
          .map((a) => a.threadId)
          .filter((tid): tid is string => Boolean(tid))
      )
    );
    if (candidateThreadIds.length > 0) {
      const rows = await db
        .select({ id: threads.id })
        .from(threads)
        .where(
          and(
            inArray(threads.id, candidateThreadIds),
            eq(threads.isShowcase, true)
          )
        );
      showcaseThreadIds = new Set(rows.map((r) => r.id));
    } else {
      showcaseThreadIds = new Set();
    }
  }

  const assets = pageRows.map((asset) => {
    const shareSlug = shareSlugByAssetId.get(asset.id) ?? null;
    if (params.isAdmin) {
      return serializeAdminAsset(asset, { shareSlug });
    }
    const publicThreadId =
      asset.threadId && showcaseThreadIds?.has(asset.threadId)
        ? asset.threadId
        : null;
    return serializePublicAsset(asset, {
      shareSlug,
      publicThreadId,
      publicMessageId: publicThreadId ? asset.messageId : null,
    });
  });

  return {
    assets,
    page: effectivePage,
    pageSize,
    total,
    totalPages,
    expiringSoonCount,
    showcaseEnabled,
  };
}
