import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  getDb,
  mediaAssets,
  messages,
  shareLinks,
  threads,
  type Message,
  type Thread,
} from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import { serializePublicAsset, type PublicMediaAsset } from "@/lib/media/access";

export interface ShowcaseMessage extends Message {
  mediaAssets: PublicMediaAsset[];
  job: null;
}

export interface ShowcasePayload {
  showcaseEnabled: boolean;
  threads: Thread[];
  mediaAssets: PublicMediaAsset[];
  activeThreadId: string | null;
  messages: ShowcaseMessage[];
}

export async function getShareSlugMap(
  assetIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (assetIds.length === 0) return map;

  const db = getDb();
  const rows = await db
    .select({
      mediaAssetId: shareLinks.mediaAssetId,
      slug: shareLinks.slug,
    })
    .from(shareLinks)
    .where(inArray(shareLinks.mediaAssetId, assetIds));

  for (const row of rows) {
    map.set(row.mediaAssetId, row.slug);
  }
  return map;
}

export async function getShowcaseData(options?: {
  threadId?: string | null;
  includeMessages?: boolean;
}): Promise<ShowcasePayload> {
  const { showcase_enabled } = await getAdminSettings();
  if (!showcase_enabled) {
    return {
      showcaseEnabled: false,
      threads: [],
      mediaAssets: [],
      activeThreadId: null,
      messages: [],
    };
  }

  const db = getDb();
  const [showcaseThreads, assetRows] = await Promise.all([
    db
      .select()
      .from(threads)
      .where(eq(threads.isShowcase, true))
      .orderBy(desc(threads.updatedAt)),
    db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.isShowcase, true),
          eq(mediaAssets.status, "active"),
          inArray(mediaAssets.type, ["image", "video"])
        )
      )
      .orderBy(desc(mediaAssets.createdAt)),
  ]);

  const showcaseThreadIds = new Set(showcaseThreads.map((t) => t.id));
  const shareSlugByAssetId = await getShareSlugMap(assetRows.map((a) => a.id));

  const serializedAssets: PublicMediaAsset[] = assetRows.map((asset) => {
    const publicThreadId =
      asset.threadId && showcaseThreadIds.has(asset.threadId)
        ? asset.threadId
        : null;
    const publicMessageId = publicThreadId ? asset.messageId : null;
    return serializePublicAsset(asset, {
      shareSlug: shareSlugByAssetId.get(asset.id) ?? null,
      publicThreadId,
      publicMessageId,
    });
  });

  const requestedThreadId = options?.threadId?.trim() || null;
  const activeThreadId =
    requestedThreadId && showcaseThreadIds.has(requestedThreadId)
      ? requestedThreadId
      : (showcaseThreads[0]?.id ?? null);

  let showcaseMessages: ShowcaseMessage[] = [];
  if (options?.includeMessages && activeThreadId) {
    const threadMsgs = await db
      .select()
      .from(messages)
      .where(eq(messages.threadId, activeThreadId))
      .orderBy(asc(messages.createdAt));

    const assetsByMessageId = new Map<string, PublicMediaAsset[]>();
    for (const asset of serializedAssets) {
      if (asset.threadId !== activeThreadId || !asset.messageId) continue;
      const list = assetsByMessageId.get(asset.messageId) ?? [];
      list.push(asset);
      assetsByMessageId.set(asset.messageId, list);
    }

    showcaseMessages = threadMsgs.map((msg) => ({
      ...msg,
      mediaAssets: assetsByMessageId.get(msg.id) ?? [],
      job: null,
    }));
  }

  return {
    showcaseEnabled: true,
    threads: showcaseThreads,
    mediaAssets: serializedAssets,
    activeThreadId,
    messages: showcaseMessages,
  };
}
