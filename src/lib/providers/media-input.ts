import { eq } from "drizzle-orm";
import { firstRow, getDb, mediaAssets } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import type { RequestAuthContext } from "@/lib/auth/context";
import { readMediaBlobBuffer } from "@/lib/media/blob-storage";
import { getEphemeralUpload } from "@/lib/media/ephemeral-uploads";
import {
  decodeStrictBase64,
  detectImageMimeFromMagicBytes,
  isSupportedImageMimeType,
} from "@/lib/media/validation";
import type { ImageInput } from "./types";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export class MediaInputError extends Error {
  readonly status: number;
  readonly code: "VALIDATION_ERROR" | "UNAUTHORIZED" | "PROVIDER_ERROR";

  constructor(
    message: string,
    options: {
      status?: number;
      code?: "VALIDATION_ERROR" | "UNAUTHORIZED" | "PROVIDER_ERROR";
    } = {}
  ) {
    super(message);
    this.name = "MediaInputError";
    this.status = options.status ?? 400;
    this.code = options.code ?? "VALIDATION_ERROR";
  }
}

export async function resolveImageInput(params: {
  auth: RequestAuthContext;
  sourceAssetId?: string | null;
  sourceUploadToken?: string | null;
  sourceImageBase64?: string | null;
  sourceImageMimeType?: string | null;
}): Promise<ImageInput | undefined> {
  if (
    params.sourceImageBase64 != null &&
    typeof params.sourceImageBase64 !== "string"
  ) {
    throw new MediaInputError("sourceImageBase64 must be a string.");
  }
  if (
    params.sourceImageMimeType != null &&
    typeof params.sourceImageMimeType !== "string"
  ) {
    throw new MediaInputError("sourceImageMimeType must be a string.");
  }
  if (
    params.sourceAssetId != null &&
    typeof params.sourceAssetId !== "string"
  ) {
    throw new MediaInputError("sourceAssetId must be a string.");
  }
  if (
    params.sourceUploadToken != null &&
    typeof params.sourceUploadToken !== "string"
  ) {
    throw new MediaInputError("sourceUploadToken must be a string.");
  }

  const rawBase64 = params.sourceImageBase64?.trim();
  if (rawBase64) {
    let declaredMime = params.sourceImageMimeType?.trim().toLowerCase() || null;
    let base64 = rawBase64;

    const dataUriMatch = rawBase64.match(
      /^data:([^;,]+);base64,([\s\S]+)$/i
    );
    if (dataUriMatch) {
      declaredMime = dataUriMatch[1].trim().toLowerCase();
      base64 = dataUriMatch[2];
    }

    if (declaredMime && !isSupportedImageMimeType(declaredMime)) {
      throw new MediaInputError(
        "Only PNG, JPEG, and WebP images are supported."
      );
    }

    const decoded = decodeStrictBase64(base64);
    if (!decoded || decoded.length === 0 || decoded.length > MAX_IMAGE_BYTES) {
      throw new MediaInputError(
        "Attached image must be valid base64 between 1 byte and 10 MB."
      );
    }

    const detectedMime = detectImageMimeFromMagicBytes(decoded);
    if (!detectedMime) {
      throw new MediaInputError(
        "Attached image does not match a supported PNG, JPEG, or WebP format."
      );
    }
    if (declaredMime && declaredMime !== detectedMime) {
      throw new MediaInputError(
        "Attached image content does not match the declared MIME type."
      );
    }

    return {
      base64: decoded.toString("base64"),
      mimeType: detectedMime,
    };
  }

  const assetId = params.sourceAssetId?.trim();
  if (!assetId) return undefined;

  const db = getDb();
  const asset = firstRow(
    await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, assetId))
      .limit(1)
  );

  if (!asset || asset.status !== "active") {
    const ephemeral = getEphemeralUpload(
      assetId,
      params.auth.byok,
      params.sourceUploadToken
    );
    if (ephemeral) {
      return ephemeral;
    }
    throw new MediaInputError("Referenced source asset was not found.");
  }

  if (
    !params.auth.isAdmin &&
    !(asset.isShowcase && (await getAdminSettings()).showcase_enabled)
  ) {
    throw new MediaInputError("Forbidden: source asset is not accessible.", {
      status: 403,
      code: "UNAUTHORIZED",
    });
  }

  if (asset.type !== "image" && asset.type !== "upload") {
    throw new MediaInputError(
      "Source asset must be an image or uploaded frame."
    );
  }

  let buf: Buffer | null;
  try {
    buf = await readMediaBlobBuffer(asset.filePath);
  } catch (error) {
    console.error("Failed to read source asset blob:", error);
    throw new MediaInputError("Source asset file is unavailable.", {
      status: 500,
      code: "PROVIDER_ERROR",
    });
  }

  if (!buf) {
    throw new MediaInputError("Source asset file is unavailable.", {
      status: 500,
      code: "PROVIDER_ERROR",
    });
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    throw new MediaInputError("Source asset exceeds 10 MB limit.");
  }

  return {
    base64: buf.toString("base64"),
    mimeType: ALLOWED_MIME_TYPES.has(asset.mimeType)
      ? asset.mimeType
      : "image/png",
  };
}
