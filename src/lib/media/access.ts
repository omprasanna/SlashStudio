import path from "node:path";
import type { MediaAsset } from "@/db";
import { getMediaDirs } from "@/db/paths";
import type { RequestAuthContext } from "@/lib/auth/context";

export function resolveSafeMediaPath(
  rootDir: string,
  relativePath: string
): string | null {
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

export function resolveAssetFilePath(
  relativePath: string
): string | null {
  const dirs = getMediaDirs();
  return resolveSafeMediaPath(dirs.root, relativePath);
}

export function canAccessAsset(
  asset: MediaAsset,
  auth: RequestAuthContext,
  options: { hasShareLink: boolean; showcaseEnabled: boolean }
): boolean {
  if (auth.isAdmin) return true;
  if (asset.status !== "active") return false;
  if (options.showcaseEnabled && asset.isShowcase) return true;
  return options.hasShareLink;
}

export function mediaAssetUrl(id: string): string {
  return `/api/media/${id}`;
}

export type AdminMediaAsset = MediaAsset & {
  url: string;
  posterUrl: string | null;
  shareSlug: string | null;
  shareUrl: string | null;
};

export interface SerializeAdminAssetOptions {
  shareSlug?: string | null;
}

export function serializeAdminAsset(
  asset: MediaAsset,
  options?: SerializeAdminAssetOptions
): AdminMediaAsset {
  const url = mediaAssetUrl(asset.id);
  const shareSlug = options?.shareSlug ?? null;
  return {
    ...asset,
    url,
    posterUrl: asset.posterPath ? `${url}?poster=1` : null,
    shareSlug,
    shareUrl: shareSlug ? `/s/${shareSlug}` : null,
  };
}

export interface PublicMediaAsset {
  id: string;
  threadId: string | null;
  messageId: string | null;
  sourceAssetId: null;
  type: MediaAsset["type"];
  mimeType: string;
  fileSizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  prompt: string | null;
  enhancedPrompt: string | null;
  providerUsed: string | null;
  modelUsed: string | null;
  isPinned: boolean;
  isShowcase: boolean;
  status: "active";
  expiresAt: number | null;
  createdAt: number;
  url: string;
  posterUrl: string | null;
  shareSlug: string | null;
  shareUrl: string | null;
}

export interface SerializePublicAssetOptions {
  shareSlug?: string | null;
  publicThreadId?: string | null;
  publicMessageId?: string | null;
}

export function serializePublicAsset(
  asset: MediaAsset,
  options?: SerializePublicAssetOptions
): PublicMediaAsset {
  const shareSlug = options?.shareSlug ?? null;
  return {
    id: asset.id,
    threadId: options?.publicThreadId ?? null,
    messageId: options?.publicMessageId ?? null,
    sourceAssetId: null,
    type: asset.type,
    mimeType: asset.mimeType,
    fileSizeBytes: asset.fileSizeBytes,
    width: asset.width,
    height: asset.height,
    durationSec: asset.durationSec,
    prompt: asset.prompt,
    enhancedPrompt: asset.enhancedPrompt,
    providerUsed: asset.providerUsed,
    modelUsed: asset.modelUsed,
    isPinned: asset.isPinned,
    isShowcase: asset.isShowcase,
    status: "active",
    expiresAt: asset.expiresAt,
    createdAt: asset.createdAt,
    url: mediaAssetUrl(asset.id),
    posterUrl: asset.posterPath ? `${mediaAssetUrl(asset.id)}?poster=1` : null,
    shareSlug,
    shareUrl: shareSlug ? `/s/${shareSlug}` : null,
  };
}
