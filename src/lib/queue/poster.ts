import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { db, mediaAssets } from "@/db";
import type { MediaDirectories } from "@/db/paths";
import { resolveSafeMediaPath } from "@/lib/media/access";
import {
  isSupportedImageMimeType,
  SUPPORTED_IMAGE_EXTENSIONS,
} from "@/lib/media/validation";
import type { ImageInput } from "@/lib/providers/types";

const execFileAsync = promisify(execFile);

export interface VideoPosterResult {
  relativePath: string;
  diskPath: string;
}

function extensionForImageMime(mimeType?: string | null): string {
  const clean = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (isSupportedImageMimeType(clean)) {
    return SUPPORTED_IMAGE_EXTENSIONS[clean];
  }
  return "jpg";
}

/**
 * Produces a dedicated poster frame for Low-Data Mode video cards.
 * - For `/animate` (I2V), writes/copies a dedicated poster from the source image
 *   so deleting the video later never deletes the original `/imagine` or upload asset.
 * - For `/video` (T2V), attempts first-frame extraction via `ffmpeg` when available,
 *   returning `null` gracefully if `ffmpeg` is not installed.
 */
export async function createVideoPoster(params: {
  assetId: string;
  videoDiskPath: string;
  sourceAssetId?: string | null;
  sourceImage?: ImageInput;
  mediaDirs: MediaDirectories;
  signal?: AbortSignal;
}): Promise<VideoPosterResult | null> {
  const {
    assetId,
    videoDiskPath,
    sourceAssetId,
    sourceImage,
    mediaDirs,
    signal,
  } = params;

  if (signal?.aborted) {
    return null;
  }

  // 1. I2V source image bytes already in memory.
  if (sourceImage?.base64) {
    const ext = extensionForImageMime(sourceImage.mimeType);
    const fileName = `${assetId}-poster.${ext}`;
    const relativePath = `videos/${fileName}`;
    const diskPath = path.join(
      /*turbopackIgnore: true*/ mediaDirs.videos,
      fileName
    );
    try {
      const buffer = Buffer.from(sourceImage.base64, "base64");
      if (buffer.length > 0) {
        await fs.writeFile(/*turbopackIgnore: true*/ diskPath, buffer);
        if (signal?.aborted) {
          await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
          return null;
        }
        return { relativePath, diskPath };
      }
    } catch {
      await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
      // Fall through to sourceAsset lookup or ffmpeg extraction.
    }
  }

  if (signal?.aborted) {
    return null;
  }

  // 2. I2V source asset on disk.
  if (sourceAssetId) {
    let copiedPath: string | null = null;
    try {
      const sourceAsset = db
        .select({
          filePath: mediaAssets.filePath,
          mimeType: mediaAssets.mimeType,
          type: mediaAssets.type,
          status: mediaAssets.status,
        })
        .from(mediaAssets)
        .where(eq(mediaAssets.id, sourceAssetId))
        .get();

      if (
        sourceAsset &&
        sourceAsset.status === "active" &&
        (sourceAsset.type === "image" || sourceAsset.type === "upload")
      ) {
        const sourceDiskPath = resolveSafeMediaPath(
          mediaDirs.root,
          sourceAsset.filePath
        );
        if (sourceDiskPath) {
          const ext = extensionForImageMime(sourceAsset.mimeType);
          const fileName = `${assetId}-poster.${ext}`;
          const relativePath = `videos/${fileName}`;
          const diskPath = path.join(
            /*turbopackIgnore: true*/ mediaDirs.videos,
            fileName
          );
          copiedPath = diskPath;
          await fs.copyFile(
            /*turbopackIgnore: true*/ sourceDiskPath,
            /*turbopackIgnore: true*/ diskPath
          );
          if (signal?.aborted) {
            await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
            return null;
          }
          return { relativePath, diskPath };
        }
      }
    } catch {
      if (copiedPath) {
        await fs.unlink(/*turbopackIgnore: true*/ copiedPath).catch(() => {});
      }
      // Fall through to ffmpeg extraction.
    }
  }

  if (signal?.aborted) {
    return null;
  }

  // 3. T2V (or fallback): best-effort first-frame extraction via ffmpeg.
  const fileName = `${assetId}-poster.jpg`;
  const relativePath = `videos/${fileName}`;
  const diskPath = path.join(
    /*turbopackIgnore: true*/ mediaDirs.videos,
    fileName
  );

  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-y",
        "-i",
        videoDiskPath,
        "-an",
        "-sn",
        "-dn",
        "-frames:v",
        "1",
        "-q:v",
        "4",
        diskPath,
      ],
      { timeout: 10_000, signal }
    );
    if (signal?.aborted) {
      await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
      return null;
    }
    const stat = await fs.stat(/*turbopackIgnore: true*/ diskPath);
    if (stat.isFile() && stat.size > 0) {
      return { relativePath, diskPath };
    }
    await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
  } catch {
    await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
  }

  return null;
}
