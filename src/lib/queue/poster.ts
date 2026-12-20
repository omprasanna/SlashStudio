import { eq } from "drizzle-orm";
import { firstRow, getDb, mediaAssets } from "@/db";
import {
  deleteMediaBlob,
  putMediaBlob,
  readMediaBlobBuffer,
} from "@/lib/media/blob-storage";
import {
  isSupportedImageMimeType,
  SUPPORTED_IMAGE_EXTENSIONS,
} from "@/lib/media/validation";
import type { ImageInput } from "@/lib/providers/types";

export interface VideoPosterResult {
  relativePath: string;
}

function extensionForImageMime(mimeType?: string | null): string {
  const clean = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (isSupportedImageMimeType(clean)) {
    return SUPPORTED_IMAGE_EXTENSIONS[clean];
  }
  return "jpg";
}

function contentTypeForExtension(ext: string): string {
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return "image/jpeg";
}

/**
 * Produces a dedicated poster blob for Low-Data Mode video cards.
 * - For `/animate` (I2V), stores a dedicated copy of the source image in
 *   Vercel Blob so deleting the video later never deletes the original asset.
 * - For `/video` (T2V), returns `null` gracefully because `ffmpeg` is not
 *   available in standard Vercel Functions.
 */
export async function createVideoPoster(params: {
  assetId: string;
  sourceAssetId?: string | null;
  sourceImage?: ImageInput;
  signal?: AbortSignal;
}): Promise<VideoPosterResult | null> {
  const { assetId, sourceAssetId, sourceImage, signal } = params;

  if (signal?.aborted) {
    return null;
  }

  // 1. I2V source image bytes already in memory.
  if (sourceImage?.base64) {
    const ext = extensionForImageMime(sourceImage.mimeType);
    const relativePath = `videos/${assetId}-poster.${ext}`;
    try {
      const buffer = Buffer.from(sourceImage.base64, "base64");
      if (buffer.length > 0) {
        await putMediaBlob(
          relativePath,
          buffer,
          contentTypeForExtension(ext)
        );
        if (signal?.aborted) {
          await deleteMediaBlob(relativePath).catch(() => {});
          return null;
        }
        return { relativePath };
      }
    } catch {
      await deleteMediaBlob(relativePath).catch(() => {});
    }
  }

  if (signal?.aborted) {
    return null;
  }

  // 2. I2V source asset stored in Vercel Blob.
  if (sourceAssetId) {
    let uploadedPath: string | null = null;
    try {
      const db = getDb();
      const sourceAsset = firstRow(
        await db
          .select({
            filePath: mediaAssets.filePath,
            mimeType: mediaAssets.mimeType,
            type: mediaAssets.type,
            status: mediaAssets.status,
          })
          .from(mediaAssets)
          .where(eq(mediaAssets.id, sourceAssetId))
          .limit(1)
      );

      if (
        sourceAsset &&
        sourceAsset.status === "active" &&
        (sourceAsset.type === "image" || sourceAsset.type === "upload")
      ) {
        const buffer = await readMediaBlobBuffer(sourceAsset.filePath);
        if (buffer && buffer.length > 0) {
          const ext = extensionForImageMime(sourceAsset.mimeType);
          const relativePath = `videos/${assetId}-poster.${ext}`;
          uploadedPath = relativePath;
          await putMediaBlob(
            relativePath,
            buffer,
            contentTypeForExtension(ext)
          );
          if (signal?.aborted) {
            await deleteMediaBlob(relativePath).catch(() => {});
            return null;
          }
          return { relativePath };
        }
      }
    } catch {
      if (uploadedPath) {
        await deleteMediaBlob(uploadedPath).catch(() => {});
      }
    }
  }

  // 3. T2V without ffmpeg returns null gracefully.
  return null;
}
