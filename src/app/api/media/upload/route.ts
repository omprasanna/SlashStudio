import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ulid } from "ulid";
import { firstRow, getDb, mediaAssets, threads } from "@/db";
import {
  apiErrorResponse,
  getClientIp,
  getRequestAuthContext,
} from "@/lib/auth";
import { serializeAdminAsset } from "@/lib/media/access";
import { deleteMediaBlob, putMediaBlob } from "@/lib/media/blob-storage";
import { validateByokUploadCredentials } from "@/lib/media/byok-upload-validation";
import { registerEphemeralUpload } from "@/lib/media/ephemeral-uploads";
import {
  isSupportedImageMimeType,
  matchesImageMagicBytes,
  SUPPORTED_IMAGE_EXTENSIONS,
} from "@/lib/media/validation";

const IS_VERCEL = process.env.VERCEL === "1";
const MAX_UPLOAD_BYTES = (IS_VERCEL ? 4 : 10) * 1024 * 1024;
const MAX_UPLOAD_LABEL = IS_VERCEL ? "4 MB" : "10 MB";
const MAX_MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = MAX_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES;

type BodyReadResult =
  | { ok: true; body: ArrayBuffer }
  | { ok: false; tooLarge: boolean };

async function readBodyWithLimit(
  request: Request,
  limit: number
): Promise<BodyReadResult> {
  if (!request.body) {
    return { ok: true, body: new ArrayBuffer(0) };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, tooLarge: false };
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, body: body.buffer as ArrayBuffer };
}

export async function POST(request: Request) {
  const auth = await getRequestAuthContext(request);
  if (auth.mode === "showcase") {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Sign in as Admin or supply Browser BYOK keys to upload images.",
      401
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Expected multipart/form-data with a file field.",
      400
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "Invalid Content-Length header.",
        400
      );
    }
    if (contentLength > MAX_REQUEST_BYTES) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        `Uploaded image must be between 1 byte and ${MAX_UPLOAD_LABEL}.`,
        413
      );
    }
  }

  if (auth.mode === "byok") {
    const validation = await validateByokUploadCredentials(
      auth.byok,
      getClientIp(request)
    );
    if (!validation.ok) {
      return apiErrorResponse(
        validation.code,
        validation.message,
        validation.status,
        validation.retryAfterSec !== undefined
          ? { retryAfterSec: validation.retryAfterSec }
          : undefined,
        validation.retryAfterSec !== undefined
          ? {
              headers: {
                "Retry-After": String(validation.retryAfterSec),
                "Cache-Control": "no-store",
              },
            }
          : undefined
      );
    }
  }

  const readResult = await readBodyWithLimit(request, MAX_REQUEST_BYTES);
  if (!readResult.ok) {
    if (readResult.tooLarge) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        `Uploaded image must be between 1 byte and ${MAX_UPLOAD_LABEL}.`,
        413
      );
    }
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Could not read request body.",
      400
    );
  }

  let form: FormData;
  try {
    form = await new Request(request.url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: readResult.body,
    }).formData();
  } catch {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Expected multipart/form-data with a file field.",
      400
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return apiErrorResponse("VALIDATION_ERROR", "File is required.", 400);
  }

  const normalizedMime = file.type.toLowerCase();
  if (!isSupportedImageMimeType(normalizedMime)) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Only PNG, JPEG, and WebP images are supported.",
      400
    );
  }
  const ext = SUPPORTED_IMAGE_EXTENSIONS[normalizedMime];

  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      `Uploaded image must be between 1 byte and ${MAX_UPLOAD_LABEL}.`,
      400
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      `Uploaded image must be between 1 byte and ${MAX_UPLOAD_LABEL}.`,
      400
    );
  }
  if (!matchesImageMagicBytes(buffer, normalizedMime)) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Uploaded file does not match a supported image format.",
      400
    );
  }

  const now = Date.now();
  const assetId = ulid();

  if (auth.mode === "byok") {
    const mimeType = normalizedMime;
    const base64 = buffer.toString("base64");
    const registration = registerEphemeralUpload({
      id: assetId,
      byok: auth.byok,
      base64,
      mimeType,
    });
    if (!registration.ok) {
      return apiErrorResponse(
        "RATE_LIMIT_EXHAUSTED",
        registration.reason === "owner_limit"
          ? "Too many pending BYOK uploads for these credentials. Wait for older uploads to expire before uploading more."
          : "Temporary upload capacity is full. Wait for pending uploads to expire and try again.",
        429
      );
    }

    return NextResponse.json(
      {
        asset: {
          id: assetId,
          type: "upload" as const,
          mimeType,
          fileSizeBytes: buffer.length,
          dataUrl: `data:${mimeType};base64,${base64}`,
          uploadToken: registration.uploadToken,
          createdAt: now,
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  }

  const db = getDb();
  const rawThreadId = form.get("threadId");
  const threadId =
    typeof rawThreadId === "string" && rawThreadId.trim()
      ? rawThreadId.trim()
      : null;
  if (threadId) {
    const existingThread = firstRow(
      await db
        .select({ id: threads.id })
        .from(threads)
        .where(eq(threads.id, threadId))
        .limit(1)
    );
    if (!existingThread) {
      return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
    }
  }

  const fileName = `${assetId}.${ext}`;
  const relativePath = `uploads/${fileName}`;
  try {
    await putMediaBlob(relativePath, buffer, normalizedMime);
  } catch (err) {
    console.error("[media/upload] Failed to upload blob:", err);
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Failed to save uploaded image.",
      500
    );
  }

  try {
    await db.insert(mediaAssets).values({
      id: assetId,
      threadId,
      messageId: null,
      sourceAssetId: null,
      type: "upload",
      filePath: relativePath,
      posterPath: null,
      mimeType: normalizedMime,
      fileSizeBytes: buffer.length,
      width: null,
      height: null,
      durationSec: null,
      prompt: null,
      enhancedPrompt: null,
      providerUsed: null,
      modelUsed: null,
      isPinned: false,
      isShowcase: false,
      status: "active",
      expiresAt: null,
      createdAt: now,
    });
  } catch (err) {
    console.error("[media/upload] Failed to save media asset row:", err);
    await deleteMediaBlob(relativePath).catch(() => {});
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Failed to save uploaded image.",
      500
    );
  }

  const saved = firstRow(
    await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, assetId))
      .limit(1)
  );

  return NextResponse.json(
    {
      asset: saved ? serializeAdminAsset(saved) : null,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
