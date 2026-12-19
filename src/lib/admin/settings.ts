import fs from "node:fs/promises";
import path from "node:path";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lte,
  notExists,
  or,
} from "drizzle-orm";
import {
  db,
  mediaAssets,
  shareLinks,
  sqlite,
  systemSettings,
  threads,
} from "@/db";
import { getMediaDirs } from "@/db/paths";

export type VideoRetentionHours = 12 | 24 | 48 | 72 | null;

export interface AdminSettings {
  video_retention_hours: VideoRetentionHours;
  auto_pin_shared_links: boolean;
  showcase_enabled: boolean;
}

export interface StorageStats {
  totalBytes: number;
  imageBytes: number;
  videoBytes: number;
  uploadBytes: number;
  quotaBytes: number;
  imageCount: number;
  videoCount: number;
  pinnedVideoCount: number;
  expiringVideoCount: number;
  mediaDir: string;
}

export interface ShowcaseThreadItem {
  id: string;
  title: string;
  isShowcase: boolean;
  typesLabel: string;
  shareSlug: string | null;
}

export const DEFAULT_ADMIN_SETTINGS: AdminSettings = {
  video_retention_hours: 24,
  auto_pin_shared_links: true,
  showcase_enabled: true,
};

const VALID_RETENTION_VALUES = new Set<VideoRetentionHours>([12, 24, 48, 72, null]);

export function isValidRetentionHours(value: unknown): value is VideoRetentionHours {
  return VALID_RETENTION_VALUES.has(value as VideoRetentionHours);
}

function parseSettingJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getAdminSettings(): AdminSettings {
  const rows = db.select().from(systemSettings).all();
  const byKey = new Map(rows.map((row) => [row.key, row.value]));

  const rawRetention = parseSettingJson<unknown>(
    byKey.get("video_retention_hours") ?? byKey.get("video_expiry_hours"),
    DEFAULT_ADMIN_SETTINGS.video_retention_hours
  );
  const video_retention_hours = isValidRetentionHours(rawRetention)
    ? rawRetention
    : DEFAULT_ADMIN_SETTINGS.video_retention_hours;

  const rawAutoPin = parseSettingJson<unknown>(
    byKey.get("auto_pin_shared_links") ?? byKey.get("auto_pin_shared"),
    DEFAULT_ADMIN_SETTINGS.auto_pin_shared_links
  );
  const auto_pin_shared_links =
    typeof rawAutoPin === "boolean"
      ? rawAutoPin
      : DEFAULT_ADMIN_SETTINGS.auto_pin_shared_links;

  const rawShowcase = parseSettingJson<unknown>(
    byKey.get("showcase_enabled"),
    DEFAULT_ADMIN_SETTINGS.showcase_enabled
  );
  const showcase_enabled =
    typeof rawShowcase === "boolean"
      ? rawShowcase
      : DEFAULT_ADMIN_SETTINGS.showcase_enabled;

  return {
    video_retention_hours,
    auto_pin_shared_links,
    showcase_enabled,
  };
}

export function updateAdminSettings(
  patch: Partial<AdminSettings>
): AdminSettings {
  const now = Date.now();
  const entries: Array<{ key: string; value: string }> = [];

  if ("video_retention_hours" in patch && patch.video_retention_hours !== undefined) {
    if (!isValidRetentionHours(patch.video_retention_hours)) {
      throw new Error("Invalid video_retention_hours value.");
    }
    entries.push({
      key: "video_retention_hours",
      value: JSON.stringify(patch.video_retention_hours),
    });
  }

  if (typeof patch.auto_pin_shared_links === "boolean") {
    entries.push({
      key: "auto_pin_shared_links",
      value: JSON.stringify(patch.auto_pin_shared_links),
    });
  }

  if (typeof patch.showcase_enabled === "boolean") {
    entries.push({
      key: "showcase_enabled",
      value: JSON.stringify(patch.showcase_enabled),
    });
  }

  if (entries.length > 0) {
    const upsertAll = sqlite.transaction(() => {
      for (const entry of entries) {
        db.insert(systemSettings)
          .values({
            key: entry.key,
            value: entry.value,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: systemSettings.key,
            set: {
              value: entry.value,
              updatedAt: now,
            },
          })
          .run();
      }
    });
    upsertAll();
  }

  return getAdminSettings();
}

async function computeDirectoryBytes(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(/*turbopackIgnore: true*/ dirPath, {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await computeDirectoryBytes(fullPath);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.stat(/*turbopackIgnore: true*/ fullPath);
          total += stat.size;
        } catch {
          // Ignore files deleted concurrently.
        }
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw err;
    }
  }
  return total;
}

export async function getStorageStats(): Promise<StorageStats> {
  const dirs = getMediaDirs();
  const [imageBytes, videoBytes, uploadBytes] = await Promise.all([
    computeDirectoryBytes(dirs.images),
    computeDirectoryBytes(dirs.videos),
    computeDirectoryBytes(dirs.uploads),
  ]);

  const activeAssets = db
    .select({
      id: mediaAssets.id,
      type: mediaAssets.type,
      isPinned: mediaAssets.isPinned,
      isShowcase: mediaAssets.isShowcase,
      expiresAt: mediaAssets.expiresAt,
    })
    .from(mediaAssets)
    .where(eq(mediaAssets.status, "active"))
    .all();

  const sharedAssetIds = new Set(
    db
      .select({ mediaAssetId: shareLinks.mediaAssetId })
      .from(shareLinks)
      .all()
      .map((s) => s.mediaAssetId)
  );

  let imageCount = 0;
  let videoCount = 0;
  let pinnedVideoCount = 0;
  let expiringVideoCount = 0;

  for (const asset of activeAssets) {
    if (asset.type === "image") {
      imageCount++;
    } else if (asset.type === "video") {
      videoCount++;
      if (asset.isPinned) {
        pinnedVideoCount++;
      } else if (
        !asset.isShowcase &&
        !sharedAssetIds.has(asset.id) &&
        asset.expiresAt !== null
      ) {
        expiringVideoCount++;
      }
    }
  }

  const configuredQuotaGb = Number(process.env.MEDIA_STORAGE_QUOTA_GB);
  const quotaGb =
    Number.isFinite(configuredQuotaGb) && configuredQuotaGb > 0
      ? configuredQuotaGb
      : 10;

  return {
    totalBytes: imageBytes + videoBytes + uploadBytes,
    imageBytes,
    videoBytes,
    uploadBytes,
    quotaBytes: Math.round(quotaGb * 1024 * 1024 * 1024),
    imageCount,
    videoCount,
    pinnedVideoCount,
    expiringVideoCount,
    mediaDir: dirs.root,
  };
}

export function getShowcaseThreads(): ShowcaseThreadItem[] {
  const recentThreads = db
    .select({
      id: threads.id,
      title: threads.title,
      isShowcase: threads.isShowcase,
    })
    .from(threads)
    .orderBy(desc(threads.isShowcase), desc(threads.updatedAt))
    .limit(20)
    .all();

  if (recentThreads.length === 0) return [];

  const threadIds = recentThreads.map((t) => t.id);

  const assets = db
    .select({
      id: mediaAssets.id,
      threadId: mediaAssets.threadId,
      type: mediaAssets.type,
      status: mediaAssets.status,
    })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.status, "active"),
        inArray(mediaAssets.threadId, threadIds)
      )
    )
    .all();

  const assetIds = assets.map((a) => a.id);
  const shares =
    assetIds.length > 0
      ? db
          .select({
            mediaAssetId: shareLinks.mediaAssetId,
            slug: shareLinks.slug,
          })
          .from(shareLinks)
          .where(inArray(shareLinks.mediaAssetId, assetIds))
          .all()
      : [];

  const shareByAssetId = new Map(shares.map((s) => [s.mediaAssetId, s.slug]));
  const threadMeta = new Map<
    string,
    { hasImg: boolean; hasVid: boolean; slug: string | null }
  >();

  for (const asset of assets) {
    if (!asset.threadId) continue;
    const current = threadMeta.get(asset.threadId) ?? {
      hasImg: false,
      hasVid: false,
      slug: null,
    };
    if (asset.type === "image") current.hasImg = true;
    if (asset.type === "video") current.hasVid = true;
    if (!current.slug) {
      current.slug = shareByAssetId.get(asset.id) ?? null;
    }
    threadMeta.set(asset.threadId, current);
  }

  return recentThreads.map((thread) => {
    const meta = threadMeta.get(thread.id);
    const parts: string[] = [];
    if (meta?.hasImg) parts.push("IMG");
    if (meta?.hasVid) parts.push("VID");
    const typesLabel = parts.length > 0 ? parts.join(" + ") : "TEXT";

    return {
      id: thread.id,
      title: thread.title,
      isShowcase: thread.isShowcase,
      typesLabel,
      shareSlug: meta?.slug ?? null,
    };
  });
}

function resolveSafeMediaPath(rootDir: string, relativePath: string): string | null {
  const resolved = path.resolve(/*turbopackIgnore: true*/ rootDir, relativePath);
  const rel = path.relative(rootDir, resolved);
  if (
    !rel ||
    rel === ".." ||
    rel.startsWith(`..${path.sep}`) ||
    path.isAbsolute(rel)
  ) {
    return null;
  }
  return resolved;
}

type GlobalWithCleanup = typeof globalThis & {
  __slashstudioActiveCleanup?: Promise<{ deletedCount: number; freedBytes: number }>;
};

const globalForCleanup = globalThis as GlobalWithCleanup;

async function executeExpiredVideoCleanup(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  const now = Date.now();
  const dirs = getMediaDirs();
  const noShareLink = () =>
    notExists(
      db
        .select({ id: shareLinks.id })
        .from(shareLinks)
        .where(eq(shareLinks.mediaAssetId, mediaAssets.id))
    );

  const activeExpiredRows = db
    .select({
      id: mediaAssets.id,
      filePath: mediaAssets.filePath,
      posterPath: mediaAssets.posterPath,
    })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.type, "video"),
        eq(mediaAssets.status, "active"),
        eq(mediaAssets.isPinned, false),
        eq(mediaAssets.isShowcase, false),
        isNotNull(mediaAssets.expiresAt),
        lte(mediaAssets.expiresAt, now),
        noShareLink()
      )
    )
    .all();

  // Recover rows that were claimed as `expired` in a previous run but whose
  // file or poster was never unlinked/cleared because the process stopped mid-way.
  const staleClaimedRows = db
    .select({
      id: mediaAssets.id,
      filePath: mediaAssets.filePath,
      posterPath: mediaAssets.posterPath,
    })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.type, "video"),
        eq(mediaAssets.status, "expired"),
        eq(mediaAssets.isPinned, false),
        eq(mediaAssets.isShowcase, false),
        or(gt(mediaAssets.fileSizeBytes, 0), isNotNull(mediaAssets.posterPath)),
        noShareLink()
      )
    )
    .all();

  const expiredRows = [
    ...staleClaimedRows.map((row) => ({ ...row, alreadyClaimed: true })),
    ...activeExpiredRows.map((row) => ({ ...row, alreadyClaimed: false })),
  ];

  if (expiredRows.length === 0) {
    return { deletedCount: 0, freedBytes: 0 };
  }

  let freedBytes = 0;
  let deletedCount = 0;

  for (const row of expiredRows) {
    const targetPath = resolveSafeMediaPath(dirs.root, row.filePath);
    if (!targetPath) {
      continue;
    }

    if (!row.alreadyClaimed) {
      // Atomically claim the row by transitioning it out of `active` before
      // touching the filesystem. Concurrent pin/share/showcase mutations only
      // operate on active rows, so they can no longer race the unlink.
      const claimed = db
        .update(mediaAssets)
        .set({ status: "expired" })
        .where(
          and(
            eq(mediaAssets.id, row.id),
            eq(mediaAssets.status, "active"),
            eq(mediaAssets.isPinned, false),
            eq(mediaAssets.isShowcase, false),
            isNotNull(mediaAssets.expiresAt),
            lte(mediaAssets.expiresAt, Date.now()),
            noShareLink()
          )
        )
        .run();

      if (claimed.changes !== 1) {
        continue;
      }
    }

    let primaryRemoved = false;
    try {
      const stat = await fs.stat(/*turbopackIgnore: true*/ targetPath);
      await fs.unlink(/*turbopackIgnore: true*/ targetPath);
      freedBytes += stat.size;
      primaryRemoved = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        primaryRemoved = true;
      } else {
        // Release a fresh claim on EACCES/EBUSY/EPERM/etc. so the row stays
        // eligible for a later cleanup retry. Stale claims remain `expired`
        // with a non-zero size so they are retried by the query above.
        if (!row.alreadyClaimed) {
          db.update(mediaAssets)
            .set({ status: "active" })
            .where(
              and(
                eq(mediaAssets.id, row.id),
                eq(mediaAssets.status, "expired")
              )
            )
            .run();
        }
        continue;
      }
    }

    let posterRemoved = true;
    if (row.posterPath) {
      const posterTargetPath = resolveSafeMediaPath(dirs.root, row.posterPath);
      if (posterTargetPath && posterTargetPath !== targetPath) {
        try {
          const stat = await fs.stat(/*turbopackIgnore: true*/ posterTargetPath);
          await fs.unlink(/*turbopackIgnore: true*/ posterTargetPath);
          freedBytes += stat.size;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code !== "ENOENT") {
            posterRemoved = false;
          }
        }
      }
    }

    if (!primaryRemoved || !posterRemoved) {
      // Primary video is already unlinked, so keep status = `expired` and
      // leave fileSizeBytes > 0 so staleClaimedRows retries poster cleanup.
      continue;
    }

    db.update(mediaAssets)
      .set({ fileSizeBytes: 0, posterPath: null })
      .where(
        and(eq(mediaAssets.id, row.id), eq(mediaAssets.status, "expired"))
      )
      .run();
    deletedCount++;
  }

  return {
    deletedCount,
    freedBytes,
  };
}

export async function runExpiredVideoCleanup(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  if (globalForCleanup.__slashstudioActiveCleanup) {
    return globalForCleanup.__slashstudioActiveCleanup;
  }

  const cleanupPromise = executeExpiredVideoCleanup().finally(() => {
    globalForCleanup.__slashstudioActiveCleanup = undefined;
  });

  globalForCleanup.__slashstudioActiveCleanup = cleanupPromise;
  return cleanupPromise;
}
