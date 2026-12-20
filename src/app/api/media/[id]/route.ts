import { and, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { firstRow, getDb, mediaAssets, shareLinks } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import {
  apiErrorResponse,
  getRequestAuthContext,
  requireAdminResponse,
} from "@/lib/auth";
import { canAccessAsset, serializeAdminAsset } from "@/lib/media/access";
import {
  deleteMediaBlob,
  fetchMediaBlobRange,
  getMediaBlob,
  headMediaBlob,
} from "@/lib/media/blob-storage";
import { sanitizeServeMediaMimeType } from "@/lib/media/validation";
import { getShareSlugMap } from "@/lib/showcase/service";

const POSTER_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function getExtensionFromPathname(pathname: string): string {
  const dotIdx = pathname.lastIndexOf(".");
  if (dotIdx === -1) return "";
  return pathname.slice(dotIdx).toLowerCase();
}

function parseRangeHeader(
  header: string,
  fileSize: number
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start: number;
  let end: number;

  if (!rawStart) {
    const suffixLength = Number.parseInt(rawEnd, 10);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd ? Number.parseInt(rawEnd, 10) : fileSize - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
  }

  if (start < 0 || start >= fileSize || start > end) return null;
  end = Math.min(end, fileSize - 1);
  return { start, end };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await getRequestAuthContext(request);
  const { id } = await context.params;
  const db = getDb();

  const asset = firstRow(
    await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, id))
      .limit(1)
  );

  if (!asset || asset.status === "deleted") {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }

  const [adminSettings, shareLinkRows] = await Promise.all([
    getAdminSettings(),
    db
      .select({ id: shareLinks.id })
      .from(shareLinks)
      .where(eq(shareLinks.mediaAssetId, asset.id))
      .limit(1),
  ]);

  const authorized = canAccessAsset(asset, auth, {
    hasShareLink: shareLinkRows.length > 0,
    showcaseEnabled: adminSettings.showcase_enabled,
  });
  if (!authorized) {
    return apiErrorResponse("UNAUTHORIZED", "This media is private.", 403);
  }

  const { searchParams } = new URL(request.url);
  const wantPoster = searchParams.get("poster") === "1";

  if (wantPoster && !asset.posterPath) {
    return apiErrorResponse("NOT_FOUND", "Poster not found.", 404);
  }

  const relativePath = wantPoster ? asset.posterPath! : asset.filePath;
  const ext = getExtensionFromPathname(relativePath);
  const mimeType = wantPoster
    ? POSTER_MIME_TYPES[ext] ?? "image/jpeg"
    : sanitizeServeMediaMimeType(asset.type, asset.mimeType);
  const safeDownloadName = `${asset.id}${wantPoster ? "-poster" : ""}${ext}`.replace(
    /[^A-Za-z0-9._-]/g,
    "_"
  );

  const baseHeaders: Record<string, string> = {
    "Content-Type": mimeType,
    "Content-Disposition": `inline; filename="${safeDownloadName}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=60",
  };

  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    let totalSize =
      !wantPoster && asset.fileSizeBytes > 0 ? asset.fileSizeBytes : 0;

    if (totalSize <= 0) {
      const meta = await headMediaBlob(relativePath).catch(() => null);
      if (!meta) {
        return apiErrorResponse("NOT_FOUND", "Media file not found.", 404);
      }
      totalSize = meta.size;
    }

    const range = parseRangeHeader(rangeHeader, totalSize);
    if (!range) {
      return new Response(null, {
        status: 416,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes */${totalSize}`,
        },
      });
    }

    try {
      const rangeResponse = await fetchMediaBlobRange(relativePath, range);
      if (rangeResponse && rangeResponse.body) {
        if (rangeResponse.status === 206) {
          const contentRange =
            rangeResponse.headers.get("content-range") ??
            `bytes ${range.start}-${range.end}/${totalSize}`;
          const contentLength =
            rangeResponse.headers.get("content-length") ??
            String(range.end - range.start + 1);
          return new Response(rangeResponse.body, {
            status: 206,
            headers: {
              ...baseHeaders,
              "Content-Range": contentRange,
              "Content-Length": contentLength,
            },
          });
        }
        // Origin returned 200 instead of 206 — cancel and fall through.
        await rangeResponse.body.cancel().catch(() => {});
      }
    } catch (err) {
      console.error("[media] Range fetch failed, falling back to full stream:", err);
    }
  }

  let blobResult;
  try {
    blobResult = await getMediaBlob(relativePath);
  } catch (err) {
    console.error("[media] Failed to fetch blob:", err);
    return apiErrorResponse("PROVIDER_ERROR", "Media storage unavailable.", 502);
  }

  if (!blobResult) {
    return apiErrorResponse("NOT_FOUND", "Media file not found.", 404);
  }

  return new Response(blobResult.stream, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(blobResult.blob.size),
    },
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const db = getDb();
  const existing = firstRow(
    await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, id))
      .limit(1)
  );
  if (!existing || existing.status !== "active") {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return apiErrorResponse("VALIDATION_ERROR", "Expected a JSON object.", 400);
  }

  const body = rawBody as {
    isPinned?: unknown;
    is_pinned?: unknown;
    isShowcase?: unknown;
    is_showcase?: unknown;
  };
  const updates: {
    isPinned?: boolean;
    isShowcase?: boolean;
    expiresAt?: number | null;
  } = {};
  let hasChanges = false;

  const hasIsPinned = "isPinned" in body || "is_pinned" in body;
  if (hasIsPinned) {
    const rawPinned = "isPinned" in body ? body.isPinned : body.is_pinned;
    if (typeof rawPinned !== "boolean") {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "isPinned must be a boolean.",
        400
      );
    }
    updates.isPinned = rawPinned;
    hasChanges = true;
  }

  const hasIsShowcase = "isShowcase" in body || "is_showcase" in body;
  if (hasIsShowcase) {
    const rawShowcase =
      "isShowcase" in body ? body.isShowcase : body.is_showcase;
    if (typeof rawShowcase !== "boolean") {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "isShowcase must be a boolean.",
        400
      );
    }
    updates.isShowcase = rawShowcase;
    hasChanges = true;
  }

  if (!hasChanges) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Provide isPinned or isShowcase to update.",
      400
    );
  }

  const shareSlug = (await getShareSlugMap([id])).get(id) ?? null;

  if (existing.type === "video") {
    const nextIsPinned = updates.isPinned ?? existing.isPinned;
    const nextIsShowcase = updates.isShowcase ?? existing.isShowcase;

    if (nextIsPinned || nextIsShowcase || shareSlug) {
      updates.expiresAt = null;
    } else if (existing.expiresAt === null) {
      const retentionHours = (await getAdminSettings()).video_retention_hours;
      updates.expiresAt =
        retentionHours === null
          ? null
          : Date.now() + retentionHours * 60 * 60 * 1000;
    }
  }

  const updatedRows = await db
    .update(mediaAssets)
    .set(updates)
    .where(and(eq(mediaAssets.id, id), eq(mediaAssets.status, "active")))
    .returning();
  const updated = firstRow(updatedRows);
  if (!updated) {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }

  return NextResponse.json(
    {
      asset: serializeAdminAsset(updated, { shareSlug }),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const db = getDb();

  // Atomically mark deleted and remove share links before deleting blobs so
  // concurrent GET/share requests cannot race deletes and partial errors can
  // never leave an active DB row pointing at a removed blob.
  const claimed = await db.transaction(async (tx) => {
    const existing = firstRow(
      await tx
        .select()
        .from(mediaAssets)
        .where(and(eq(mediaAssets.id, id), ne(mediaAssets.status, "deleted")))
        .limit(1)
    );
    if (!existing) {
      return null;
    }

    await tx
      .delete(shareLinks)
      .where(eq(shareLinks.mediaAssetId, existing.id));

    const updated = await tx
      .update(mediaAssets)
      .set({ status: "deleted", fileSizeBytes: 0 })
      .where(
        and(eq(mediaAssets.id, existing.id), ne(mediaAssets.status, "deleted"))
      )
      .returning({ id: mediaAssets.id });

    return updated.length === 1 ? existing : null;
  });

  if (!claimed) {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }

  for (const relativePath of [claimed.filePath, claimed.posterPath]) {
    if (!relativePath) continue;
    try {
      await deleteMediaBlob(relativePath);
    } catch (err) {
      console.error(
        `[media] Failed to delete asset blob (${relativePath}):`,
        err
      );
    }
  }

  return NextResponse.json(
    { deleted: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
