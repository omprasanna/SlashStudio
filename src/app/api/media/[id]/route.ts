import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { and, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, mediaAssets, shareLinks, sqlite } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import {
  apiErrorResponse,
  getRequestAuthContext,
  requireAdminResponse,
} from "@/lib/auth";
import {
  canAccessAsset,
  resolveAssetFilePath,
  serializeAdminAsset,
} from "@/lib/media/access";
import { sanitizeServeMediaMimeType } from "@/lib/media/validation";
import { getShareSlugMap } from "@/lib/showcase/service";

const POSTER_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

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

  const asset = db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.id, id))
    .get();

  if (!asset || asset.status === "deleted") {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }

  const adminSettings = getAdminSettings();
  const shareLink = db
    .select({ id: shareLinks.id })
    .from(shareLinks)
    .where(eq(shareLinks.mediaAssetId, asset.id))
    .get();

  const authorized = canAccessAsset(asset, auth, {
    hasShareLink: Boolean(shareLink),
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
  const filePath = resolveAssetFilePath(relativePath);
  if (!filePath) {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }

  let stat;
  try {
    stat = await fs.stat(/*turbopackIgnore: true*/ filePath);
  } catch {
    return apiErrorResponse("NOT_FOUND", "Media file not found.", 404);
  }
  if (!stat.isFile()) {
    return apiErrorResponse("NOT_FOUND", "Media file not found.", 404);
  }

  const fileSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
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
    const range = parseRangeHeader(rangeHeader, fileSize);
    if (!range) {
      return new Response(null, {
        status: 416,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes */${fileSize}`,
        },
      });
    }

    const stream = createReadStream(/*turbopackIgnore: true*/ filePath, {
      start: range.start,
      end: range.end,
    });
    return new Response(
      Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>,
      {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes ${range.start}-${range.end}/${fileSize}`,
          "Content-Length": String(range.end - range.start + 1),
        },
      }
    );
  }

  const stream = createReadStream(/*turbopackIgnore: true*/ filePath);
  return new Response(
    Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>,
    {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(fileSize),
      },
    }
  );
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
  const existing = db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.id, id))
    .get();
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

  const shareSlug = getShareSlugMap([id]).get(id) ?? null;

  if (existing.type === "video") {
    const nextIsPinned = updates.isPinned ?? existing.isPinned;
    const nextIsShowcase = updates.isShowcase ?? existing.isShowcase;

    if (nextIsPinned || nextIsShowcase || shareSlug) {
      updates.expiresAt = null;
    } else if (existing.expiresAt === null) {
      const retentionHours = getAdminSettings().video_retention_hours;
      updates.expiresAt =
        retentionHours === null
          ? null
          : Date.now() + retentionHours * 60 * 60 * 1000;
    }
  }

  const result = db
    .update(mediaAssets)
    .set(updates)
    .where(and(eq(mediaAssets.id, id), eq(mediaAssets.status, "active")))
    .run();
  if (result.changes !== 1) {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }
  const updated = db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.id, id))
    .get();

  return NextResponse.json(
    {
      asset: updated
        ? serializeAdminAsset(updated, { shareSlug })
        : null,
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

  // Atomically mark deleted and remove share links before touching disk so
  // concurrent GET/share requests cannot race unlinks and partial unlink
  // errors can never leave an active DB row pointing at a removed file.
  const claimDeleted = sqlite.transaction(() => {
    const existing = db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), ne(mediaAssets.status, "deleted")))
      .get();
    if (!existing) {
      return null;
    }

    db.delete(shareLinks)
      .where(eq(shareLinks.mediaAssetId, existing.id))
      .run();
    const updated = db
      .update(mediaAssets)
      .set({ status: "deleted", fileSizeBytes: 0 })
      .where(
        and(eq(mediaAssets.id, existing.id), ne(mediaAssets.status, "deleted"))
      )
      .run();

    return updated.changes === 1 ? existing : null;
  });

  const claimed = claimDeleted();
  if (!claimed) {
    return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
  }

  for (const relativePath of [claimed.filePath, claimed.posterPath]) {
    if (!relativePath) continue;
    const filePath = resolveAssetFilePath(relativePath);
    if (!filePath) continue;
    try {
      await fs.unlink(/*turbopackIgnore: true*/ filePath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        console.error(
          `[media] Failed to unlink deleted asset file (${relativePath}):`,
          err
        );
      }
    }
  }

  return NextResponse.json(
    { deleted: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
