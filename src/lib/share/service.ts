import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { ulid } from "ulid";
import {
  firstRow,
  getDb,
  mediaAssets,
  messages,
  shareLinks,
  type MediaAsset,
} from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";

export interface PublicShareFlags {
  ar?: string;
  style?: string;
  steps?: number;
}

export interface PublicSharePayload {
  slug: string;
  type: "image" | "video";
  mimeType: string;
  mediaUrl: string;
  posterUrl: string | null;
  showPrompt: boolean;
  prompt: string | null;
  originalPrompt: string | null;
  enhancedPrompt: string | null;
  command: "imagine" | "video" | "animate" | null;
  flags: PublicShareFlags | null;
  providerUsed: string | null;
  modelUsed: string | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  isPinned: boolean;
  viewCount: number;
  createdAt: number;
}

export type CreateShareLinkResult =
  | {
      ok: true;
      slug: string;
      url: string;
      autoPinned: boolean;
      created: boolean;
    }
  | { ok: false; reason: "not_found" | "inactive" };

const SLUG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

const SLUG_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "in",
  "on",
  "of",
  "at",
  "to",
  "for",
  "with",
  "over",
  "from",
  "and",
  "by",
  "as",
  "is",
  "into",
]);

function randomAlnum(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += SLUG_ALPHABET[crypto.randomInt(0, SLUG_ALPHABET.length)];
  }
  return out;
}

function buildSlugPrefix(
  asset: Pick<MediaAsset, "type" | "prompt">,
  showPrompt: boolean
): { prefix: string; isGeneric: boolean } {
  const genericPrefix = asset.type === "video" ? "clip" : "shot";
  if (!showPrompt) {
    return { prefix: genericPrefix, isGeneric: true };
  }

  const raw = (asset.prompt ?? "")
    .trim()
    .replace(/^\/(?:imagine|video|animate)\b/i, " ")
    .replace(/--(?:ar|style|steps)\s+\S+/gi, " ")
    .toLowerCase();

  const words = raw
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !SLUG_STOP_WORDS.has(w));

  const chosen: string[] = [];
  let length = 0;
  for (const word of words) {
    if (chosen.length >= 3) break;
    const clipped = word.slice(0, 12);
    const nextLen = length + (chosen.length > 0 ? 1 : 0) + clipped.length;
    if (chosen.length > 0 && nextLen > 20) break;
    chosen.push(clipped);
    length = nextLen;
  }

  if (chosen.length === 0) {
    return { prefix: genericPrefix, isGeneric: true };
  }
  return { prefix: chosen.join("-"), isGeneric: false };
}

function generateSlug(
  asset: Pick<MediaAsset, "type" | "prompt">,
  showPrompt: boolean,
  extraLength = 0
): string {
  const { prefix, isGeneric } = buildSlugPrefix(asset, showPrompt);
  const suffixLength = (isGeneric ? 8 : 6) + extraLength;
  return `${prefix}-${randomAlnum(suffixLength)}`;
}

function parseSafeFlags(
  flagsJson: string | null | undefined
): PublicShareFlags | null {
  if (!flagsJson) return null;
  try {
    const raw = JSON.parse(flagsJson) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const result: PublicShareFlags = {};
    if (
      typeof raw.ar === "string" &&
      raw.ar.trim().length > 0 &&
      raw.ar.length <= 16
    ) {
      result.ar = raw.ar.trim();
    }
    if (
      typeof raw.style === "string" &&
      raw.style.trim().length > 0 &&
      raw.style.trim().toLowerCase() !== "none" &&
      raw.style.length <= 32
    ) {
      result.style = raw.style.trim();
    }
    if (
      typeof raw.steps === "number" &&
      Number.isFinite(raw.steps) &&
      raw.steps > 0
    ) {
      result.steps = Math.round(raw.steps);
    }
    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

export async function createOrGetShareLink(params: {
  mediaAssetId: string;
  showPrompt: boolean;
}): Promise<CreateShareLinkResult> {
  const db = getDb();
  const settings = await getAdminSettings();

  return db.transaction(async (tx): Promise<CreateShareLinkResult> => {
    const asset = firstRow(
      await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, params.mediaAssetId))
        .limit(1)
    );

    if (!asset || asset.status === "deleted") {
      return { ok: false, reason: "not_found" };
    }
    if (asset.status !== "active" || asset.type === "upload") {
      return { ok: false, reason: "inactive" };
    }

    const autoPinSharedAsset = async (
      mediaAssetId: string,
      enabled: boolean
    ): Promise<boolean> => {
      if (!enabled) return false;
      await tx
        .update(mediaAssets)
        .set({ isPinned: true, expiresAt: null })
        .where(
          and(
            eq(mediaAssets.id, mediaAssetId),
            eq(mediaAssets.status, "active")
          )
        );
      return true;
    };

    const existing = firstRow(
      await tx
        .select()
        .from(shareLinks)
        .where(eq(shareLinks.mediaAssetId, params.mediaAssetId))
        .limit(1)
    );

    if (existing) {
      if (existing.showPrompt !== params.showPrompt) {
        await tx
          .update(shareLinks)
          .set({ showPrompt: params.showPrompt })
          .where(eq(shareLinks.id, existing.id));
      }
      const autoPinned = await autoPinSharedAsset(
        params.mediaAssetId,
        settings.auto_pin_shared_links
      );
      return {
        ok: true,
        slug: existing.slug,
        url: `/s/${existing.slug}`,
        autoPinned,
        created: false,
      };
    }

    let slug = "";
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = generateSlug(
        asset,
        params.showPrompt,
        attempt < 6 ? 0 : 2
      );
      const collision = firstRow(
        await tx
          .select({ id: shareLinks.id })
          .from(shareLinks)
          .where(eq(shareLinks.slug, candidate))
          .limit(1)
      );
      if (!collision) {
        slug = candidate;
        break;
      }
    }
    if (!slug) {
      throw new Error("Could not generate a unique share slug.");
    }

    await tx.insert(shareLinks).values({
      id: ulid(),
      slug,
      mediaAssetId: params.mediaAssetId,
      showPrompt: params.showPrompt,
      viewCount: 0,
      createdAt: Date.now(),
    });

    const autoPinned = await autoPinSharedAsset(
      params.mediaAssetId,
      settings.auto_pin_shared_links
    );

    return {
      ok: true,
      slug,
      url: `/s/${slug}`,
      autoPinned,
      created: true,
    };
  });
}

export async function getPublicShareBySlug(
  slug: string,
  options: { incrementView?: boolean } = {}
): Promise<PublicSharePayload | null> {
  const normalizedSlug = slug.trim();
  if (!normalizedSlug) return null;

  const db = getDb();

  return db.transaction(async (tx): Promise<PublicSharePayload | null> => {
    const link = firstRow(
      await tx
        .select()
        .from(shareLinks)
        .where(eq(shareLinks.slug, normalizedSlug))
        .limit(1)
    );
    if (!link) return null;

    const asset = firstRow(
      await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, link.mediaAssetId))
        .limit(1)
    );
    if (
      !asset ||
      asset.status !== "active" ||
      (asset.type !== "image" && asset.type !== "video")
    ) {
      return null;
    }

    let viewCount = link.viewCount;
    if (options.incrementView) {
      await tx
        .update(shareLinks)
        .set({ viewCount: sql`${shareLinks.viewCount} + 1` })
        .where(eq(shareLinks.id, link.id));
      viewCount += 1;
    }

    // Fetch strictly safe metadata fields from the originating message if present.
    // Never select or return threadId, messageId, content, or internal paths.
    const messageMeta = asset.messageId
      ? (firstRow(
          await tx
            .select({
              command: messages.command,
              originalPrompt: messages.originalPrompt,
              enhancedPrompt: messages.enhancedPrompt,
              flagsJson: messages.flagsJson,
            })
            .from(messages)
            .where(eq(messages.id, asset.messageId))
            .limit(1)
        ) ?? null)
      : null;

    const command: PublicSharePayload["command"] =
      messageMeta?.command ??
      (asset.type === "video"
        ? asset.sourceAssetId
          ? "animate"
          : "video"
        : "imagine");

    const flags = parseSafeFlags(messageMeta?.flagsJson);

    let prompt: string | null = null;
    let originalPrompt: string | null = null;
    let enhancedPrompt: string | null = null;

    if (link.showPrompt) {
      const rawEnhanced =
        (asset.enhancedPrompt ?? messageMeta?.enhancedPrompt ?? "").trim() ||
        null;
      const rawOriginal = (messageMeta?.originalPrompt ?? "").trim() || null;
      const effectivePrompt =
        (asset.prompt ?? "").trim() || rawEnhanced || rawOriginal || null;

      prompt = effectivePrompt;
      if (rawEnhanced && rawEnhanced !== (rawOriginal ?? effectivePrompt)) {
        enhancedPrompt = rawEnhanced;
        originalPrompt =
          rawOriginal ??
          (effectivePrompt !== rawEnhanced ? effectivePrompt : null);
      } else {
        enhancedPrompt = null;
        originalPrompt = rawOriginal ?? effectivePrompt;
      }
    }

    const mediaUrl = `/api/media/${asset.id}`;
    return {
      slug: link.slug,
      type: asset.type,
      mimeType: asset.mimeType,
      mediaUrl,
      posterUrl: asset.posterPath ? `${mediaUrl}?poster=1` : null,
      showPrompt: link.showPrompt,
      prompt,
      originalPrompt,
      enhancedPrompt,
      command,
      flags,
      providerUsed: asset.providerUsed,
      modelUsed: asset.modelUsed,
      width: asset.width,
      height: asset.height,
      durationSec: asset.durationSec,
      isPinned: asset.isPinned,
      viewCount,
      createdAt: asset.createdAt,
    };
  });
}
