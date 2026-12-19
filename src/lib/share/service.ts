import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { ulid } from "ulid";
import {
  db,
  mediaAssets,
  shareLinks,
  sqlite,
  type MediaAsset,
} from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";

export interface PublicSharePayload {
  type: MediaAsset["type"];
  mediaUrl: string;
  posterUrl: string | null;
  prompt?: string | null;
  providerUsed: string | null;
  modelUsed: string | null;
  width: number | null;
  height: number | null;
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

function generateSlug(): string {
  return crypto.randomBytes(6).toString("base64url").slice(0, 8);
}

function autoPinSharedAsset(mediaAssetId: string, enabled: boolean): boolean {
  if (!enabled) return false;

  db.update(mediaAssets)
    .set({ isPinned: true, expiresAt: null })
    .where(
      and(
        eq(mediaAssets.id, mediaAssetId),
        eq(mediaAssets.status, "active")
      )
    )
    .run();
  return true;
}

export function createOrGetShareLink(params: {
  mediaAssetId: string;
  showPrompt: boolean;
}): CreateShareLinkResult {
  const create = sqlite.transaction((): CreateShareLinkResult => {
    const asset = db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, params.mediaAssetId))
      .get();

    if (!asset || asset.status === "deleted") {
      return { ok: false, reason: "not_found" };
    }
    if (asset.status !== "active") {
      return { ok: false, reason: "inactive" };
    }

    const settings = getAdminSettings();
    const existing = db
      .select()
      .from(shareLinks)
      .where(eq(shareLinks.mediaAssetId, params.mediaAssetId))
      .get();

    if (existing) {
      if (existing.showPrompt !== params.showPrompt) {
        db.update(shareLinks)
          .set({ showPrompt: params.showPrompt })
          .where(eq(shareLinks.id, existing.id))
          .run();
      }
      const autoPinned = autoPinSharedAsset(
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
      const candidate = generateSlug();
      const collision = db
        .select({ id: shareLinks.id })
        .from(shareLinks)
        .where(eq(shareLinks.slug, candidate))
        .get();
      if (!collision) {
        slug = candidate;
        break;
      }
    }
    if (!slug) {
      throw new Error("Could not generate a unique share slug.");
    }

    db.insert(shareLinks)
      .values({
        id: ulid(),
        slug,
        mediaAssetId: params.mediaAssetId,
        showPrompt: params.showPrompt,
        viewCount: 0,
        createdAt: Date.now(),
      })
      .run();

    const autoPinned = autoPinSharedAsset(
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

  return create();
}

export function getPublicShareBySlug(
  slug: string,
  options: { incrementView?: boolean } = {}
): PublicSharePayload | null {
  const normalizedSlug = slug.trim();
  if (!normalizedSlug) return null;

  const lookup = sqlite.transaction((): PublicSharePayload | null => {
    const link = db
      .select()
      .from(shareLinks)
      .where(eq(shareLinks.slug, normalizedSlug))
      .get();
    if (!link) return null;

    const asset = db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, link.mediaAssetId))
      .get();
    if (!asset || asset.status !== "active") return null;

    if (options.incrementView) {
      db.update(shareLinks)
        .set({ viewCount: sql`${shareLinks.viewCount} + 1` })
        .where(eq(shareLinks.id, link.id))
        .run();
    }

    const mediaUrl = `/api/media/${asset.id}`;
    const payload: PublicSharePayload = {
      type: asset.type,
      mediaUrl,
      posterUrl: asset.posterPath ? `${mediaUrl}?poster=1` : null,
      providerUsed: asset.providerUsed,
      modelUsed: asset.modelUsed,
      width: asset.width,
      height: asset.height,
      createdAt: asset.createdAt,
    };
    if (link.showPrompt) {
      payload.prompt = asset.prompt;
    }
    return payload;
  });

  return lookup();
}
