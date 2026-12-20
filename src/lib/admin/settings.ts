import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lt,
  lte,
  notExists,
  or,
} from "drizzle-orm";
import {
  firstRow,
  getDb,
  jobs,
  mediaAssets,
  messages,
  shareLinks,
  systemSettings,
  threads,
} from "@/db";
import { deleteMediaBlob } from "@/lib/media/blob-storage";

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

const VALID_RETENTION_VALUES = new Set<VideoRetentionHours>([
  12,
  24,
  48,
  72,
  null,
]);

export function isValidRetentionHours(
  value: unknown
): value is VideoRetentionHours {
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

export async function getAdminSettings(): Promise<AdminSettings> {
  const db = getDb();
  const rows = await db.select().from(systemSettings);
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

export async function updateAdminSettings(
  patch: Partial<AdminSettings>
): Promise<AdminSettings> {
  const now = Date.now();
  const entries: Array<{ key: string; value: string }> = [];

  if (
    "video_retention_hours" in patch &&
    patch.video_retention_hours !== undefined
  ) {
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
    const db = getDb();
    await db.transaction(async (tx) => {
      for (const entry of entries) {
        await tx
          .insert(systemSettings)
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
          });
      }
    });
  }

  return getAdminSettings();
}

export async function getStorageStats(): Promise<StorageStats> {
  const db = getDb();
  const [activeAssets, shareLinkRows] = await Promise.all([
    db
      .select({
        id: mediaAssets.id,
        type: mediaAssets.type,
        fileSizeBytes: mediaAssets.fileSizeBytes,
        isPinned: mediaAssets.isPinned,
        isShowcase: mediaAssets.isShowcase,
        expiresAt: mediaAssets.expiresAt,
      })
      .from(mediaAssets)
      .where(eq(mediaAssets.status, "active")),
    db.select({ mediaAssetId: shareLinks.mediaAssetId }).from(shareLinks),
  ]);

  const sharedAssetIds = new Set(shareLinkRows.map((s) => s.mediaAssetId));

  let imageBytes = 0;
  let videoBytes = 0;
  let uploadBytes = 0;
  let imageCount = 0;
  let videoCount = 0;
  let pinnedVideoCount = 0;
  let expiringVideoCount = 0;

  for (const asset of activeAssets) {
    const size = Number(asset.fileSizeBytes) || 0;
    if (asset.type === "image") {
      imageBytes += size;
      imageCount++;
    } else if (asset.type === "video") {
      videoBytes += size;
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
    } else if (asset.type === "upload") {
      uploadBytes += size;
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
    mediaDir: "vercel-blob",
  };
}

export async function getShowcaseThreads(): Promise<ShowcaseThreadItem[]> {
  const db = getDb();
  const recentThreads = await db
    .select({
      id: threads.id,
      title: threads.title,
      isShowcase: threads.isShowcase,
    })
    .from(threads)
    .orderBy(desc(threads.isShowcase), desc(threads.updatedAt))
    .limit(20);

  if (recentThreads.length === 0) return [];

  const threadIds = recentThreads.map((t) => t.id);

  const assets = await db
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
    );

  const assetIds = assets.map((a) => a.id);
  const shares =
    assetIds.length > 0
      ? await db
          .select({
            mediaAssetId: shareLinks.mediaAssetId,
            slug: shareLinks.slug,
          })
          .from(shareLinks)
          .where(inArray(shareLinks.mediaAssetId, assetIds))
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

/**
 * Marks jobs stuck in `processing` beyond `staleAfterMs` (default 6 min) as
 * `failed` so interrupted serverless invocations never hang forever in the UI.
 */
export async function recoverStaleProcessingJobs(
  staleAfterMs = 6 * 60 * 1000
): Promise<{ recoveredCount: number }> {
  const db = getDb();
  const now = Date.now();
  const cutoff = now - staleAfterMs;
  const message = "Video generation timed out or server restarted.";

  const staleJobs = await db
    .update(jobs)
    .set({
      status: "failed",
      errorMessage: message,
      progressMessage: "Failed",
      queuePosition: null,
      completedAt: now,
      updatedAt: now,
    })
    .where(and(eq(jobs.status, "processing"), lt(jobs.updatedAt, cutoff)))
    .returning({ id: jobs.id, messageId: jobs.messageId });

  for (const job of staleJobs) {
    if (!job.messageId) continue;
    await db
      .update(messages)
      .set({
        content: `Video generation failed: ${message}`,
        fallbackReason: message,
      })
      .where(eq(messages.id, job.messageId));
  }

  return { recoveredCount: staleJobs.length };
}

type GlobalWithCleanup = typeof globalThis & {
  __slashstudioActiveCleanup?: Promise<{
    deletedCount: number;
    freedBytes: number;
  }>;
};

const globalForCleanup = globalThis as GlobalWithCleanup;

async function executeExpiredVideoCleanup(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  const db = getDb();
  const now = Date.now();
  const noShareLink = () =>
    notExists(
      db
        .select({ id: shareLinks.id })
        .from(shareLinks)
        .where(eq(shareLinks.mediaAssetId, mediaAssets.id))
    );

  const [activeExpiredRows, staleClaimedRows] = await Promise.all([
    db
      .select({
        id: mediaAssets.id,
        filePath: mediaAssets.filePath,
        posterPath: mediaAssets.posterPath,
        fileSizeBytes: mediaAssets.fileSizeBytes,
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
      ),
    // Recover rows claimed as `expired` in a previous run whose blob or poster
    // cleanup did not finish before the invocation exited.
    db
      .select({
        id: mediaAssets.id,
        filePath: mediaAssets.filePath,
        posterPath: mediaAssets.posterPath,
        fileSizeBytes: mediaAssets.fileSizeBytes,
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
      ),
  ]);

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
    let reclaimedBytes = Number(row.fileSizeBytes) || 0;

    if (!row.alreadyClaimed) {
      const claimed = firstRow(
        await db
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
          .returning({
            id: mediaAssets.id,
            fileSizeBytes: mediaAssets.fileSizeBytes,
          })
      );

      if (!claimed) {
        continue;
      }
      reclaimedBytes = Number(claimed.fileSizeBytes) || reclaimedBytes;
    }

    let primaryRemoved = false;
    try {
      await deleteMediaBlob(row.filePath);
      primaryRemoved = true;
    } catch (err) {
      console.error(`[cleanup] Failed to delete blob (${row.filePath}):`, err);
      if (!row.alreadyClaimed) {
        await db
          .update(mediaAssets)
          .set({ status: "active" })
          .where(
            and(
              eq(mediaAssets.id, row.id),
              eq(mediaAssets.status, "expired")
            )
          );
      }
      continue;
    }

    let posterRemoved = true;
    if (row.posterPath && row.posterPath !== row.filePath) {
      try {
        await deleteMediaBlob(row.posterPath);
      } catch (err) {
        console.error(
          `[cleanup] Failed to delete poster blob (${row.posterPath}):`,
          err
        );
        posterRemoved = false;
      }
    }

    if (!primaryRemoved || !posterRemoved) {
      continue;
    }

    await db
      .update(mediaAssets)
      .set({ fileSizeBytes: 0, posterPath: null })
      .where(
        and(eq(mediaAssets.id, row.id), eq(mediaAssets.status, "expired"))
      );
    freedBytes += reclaimedBytes;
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
