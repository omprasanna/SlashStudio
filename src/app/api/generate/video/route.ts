import { count, eq } from "drizzle-orm";
import { after, NextResponse } from "next/server";
import { ulid } from "ulid";
import {
  firstRow,
  getDb,
  jobs,
  mediaAssets,
  messages,
  threads,
} from "@/db";
import { apiErrorResponse, getRequestAuthContext } from "@/lib/auth";
import type { VideoJobPayload } from "@/lib/jobs/types";
import { deleteMediaBlob, putMediaBlob } from "@/lib/media/blob-storage";
import { handleProviderRouteError } from "@/lib/providers/http";
import {
  MediaInputError,
  resolveImageInput,
} from "@/lib/providers/media-input";
import {
  DEFAULT_ADAPTER_REGISTRY,
  routeVideoGenerate,
} from "@/lib/providers/router";
import {
  normalizeProviderId,
  parseGenerationFlags,
  type GenerationFlags,
  type ImageInput,
} from "@/lib/providers/types";
import {
  emitJobUpdate,
  processSpecificJob,
  refreshQueuePositions,
} from "@/lib/queue/videoWorker";

export const maxDuration = 300;

interface GenerateVideoBody {
  threadId?: string | null;
  mode?: string;
  prompt?: string;
  originalPrompt?: string | null;
  enhancedPrompt?: string | null;
  sourceAssetId?: string | null;
  sourceUploadToken?: string | null;
  sourceImageBase64?: string | null;
  sourceImageMimeType?: string | null;
  flags?: GenerationFlags;
  preferredProvider?: string | null;
  preferredModel?: string | null;
}

function mediaInputErrorResponse(error: MediaInputError): NextResponse {
  return apiErrorResponse(error.code, error.message, error.status);
}

function imageExtensionForMime(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

export async function POST(request: Request) {
  const auth = await getRequestAuthContext(request);
  if (auth.mode === "showcase") {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Sign in as Admin or supply Browser BYOK keys to generate videos.",
      401
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return apiErrorResponse("VALIDATION_ERROR", "Expected a JSON object.", 400);
  }

  const body = rawBody as GenerateVideoBody;
  const mode = body.mode;
  if (mode !== "t2v" && mode !== "i2v") {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      'mode must be either "t2v" or "i2v".',
      400
    );
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return apiErrorResponse("VALIDATION_ERROR", "Video prompt is required.", 400);
  }

  const parsedFlags = parseGenerationFlags(body.flags);
  if (!parsedFlags.ok) {
    return apiErrorResponse("VALIDATION_ERROR", parsedFlags.message, 400);
  }

  if (
    body.sourceAssetId !== undefined &&
    body.sourceAssetId !== null &&
    typeof body.sourceAssetId !== "string"
  ) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "sourceAssetId must be a string.",
      400
    );
  }

  const originalPrompt =
    typeof body.originalPrompt === "string" && body.originalPrompt.trim()
      ? body.originalPrompt.trim()
      : prompt;
  const enhancedPrompt =
    typeof body.enhancedPrompt === "string" && body.enhancedPrompt.trim()
      ? body.enhancedPrompt.trim()
      : null;
  const flags = parsedFlags.flags;
  const preferredProvider =
    typeof body.preferredProvider === "string" &&
    body.preferredProvider.trim()
      ? body.preferredProvider.trim()
      : null;
  const preferredModel =
    typeof body.preferredModel === "string" && body.preferredModel.trim()
      ? body.preferredModel.trim()
      : null;
  const sourceAssetId =
    typeof body.sourceAssetId === "string" && body.sourceAssetId.trim()
      ? body.sourceAssetId.trim()
      : null;
  const sourceImageBase64 =
    typeof body.sourceImageBase64 === "string" &&
    body.sourceImageBase64.trim()
      ? body.sourceImageBase64.trim()
      : null;
  const sourceImageMimeType =
    typeof body.sourceImageMimeType === "string" &&
    body.sourceImageMimeType.trim()
      ? body.sourceImageMimeType.trim()
      : null;

  const sourceUploadToken =
    typeof body.sourceUploadToken === "string" && body.sourceUploadToken.trim()
      ? body.sourceUploadToken.trim()
      : request.headers.get("x-byok-upload-token")?.trim() || null;

  if (auth.mode === "byok") {
    let sourceImage: ImageInput | undefined;
    try {
      sourceImage = await resolveImageInput({
        auth,
        sourceAssetId,
        sourceUploadToken,
        sourceImageBase64,
        sourceImageMimeType,
      });
    } catch (error) {
      if (error instanceof MediaInputError) {
        return mediaInputErrorResponse(error);
      }
      return apiErrorResponse(
        "PROVIDER_ERROR",
        "Unable to process the attached image.",
        500
      );
    }

    if (mode === "i2v" && !sourceImage) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "sourceAssetId is required for image-to-video (i2v) generation.",
        400
      );
    }

    let routed;
    try {
      routed = await routeVideoGenerate({
        auth,
        request: {
          mode,
          prompt,
          flags,
          sourceImage,
          signal: request.signal,
        },
        preferredProvider,
        preferredModel,
      });
    } catch (error) {
      return handleProviderRouteError(error, [
        auth.byok?.apiKey,
        auth.byok?.accountId,
      ]);
    }

    const now = Date.now();
    const assetId = ulid();
    const jobId = ulid();
    const payload: VideoJobPayload = {
      prompt,
      originalPrompt,
      enhancedPrompt,
      flags,
      preferredProvider,
      preferredModel,
      requiresByok: true,
      byokProvider: auth.byok.provider,
      retryCount: 0,
      sourceAssetId,
    };

    return NextResponse.json(
      {
        jobId,
        threadId: null,
        message: null,
        job: {
          id: jobId,
          threadId: null,
          messageId: null,
          mediaAssetId: assetId,
          sourceAssetId,
          jobType: mode,
          status: "ready" as const,
          providerUsed: routed.provider,
          modelUsed: routed.model,
          queuePosition: null,
          progressMessage: "Video ready",
          errorMessage: null,
          payloadJson: JSON.stringify(payload),
          startedAt: now,
          completedAt: now,
          createdAt: now,
          updatedAt: now,
        },
        asset: {
          id: assetId,
          threadId: null,
          messageId: null,
          sourceAssetId,
          type: "video" as const,
          mimeType: routed.mimeType,
          fileSizeBytes: routed.buffer.length,
          width: routed.width,
          height: routed.height,
          durationSec: routed.durationSec,
          prompt,
          enhancedPrompt,
          providerUsed: routed.provider,
          modelUsed: routed.model,
          isPinned: false,
          isShowcase: false,
          status: "active" as const,
          dataUrl: `data:${routed.mimeType};base64,${routed.buffer.toString("base64")}`,
          createdAt: now,
        },
        provider: routed.provider,
        model: routed.model,
        fallbackReason: routed.fallbackReason,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!auth.isAdmin) {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Authentication or BYOK headers required.",
      401
    );
  }

  if (auth.byok) {
    const normalizedByok = normalizeProviderId(auth.byok.provider);
    if (
      !normalizedByok ||
      normalizedByok === "auto" ||
      !DEFAULT_ADAPTER_REGISTRY.video[normalizedByok]
    ) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        `Provider "${auth.byok.provider}" does not support video generation.`,
        400
      );
    }
  } else if (preferredProvider) {
    const normalizedPreferred = normalizeProviderId(preferredProvider);
    if (
      normalizedPreferred &&
      normalizedPreferred !== "auto" &&
      DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred] &&
      !DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred]!.adminPoolEligible
    ) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        `Provider "${normalizedPreferred}" requires Browser BYOK headers.`,
        400
      );
    }
  }

  if (body.threadId != null && typeof body.threadId !== "string") {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "threadId must be a string.",
      400
    );
  }
  let threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";

  const db = getDb();

  if (threadId) {
    const existing = firstRow(
      await db
        .select({ id: threads.id })
        .from(threads)
        .where(eq(threads.id, threadId))
        .limit(1)
    );
    if (!existing) {
      return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
    }
  }

  let resolvedSourceAssetId: string | null = null;
  let pendingSourceUpload: {
    id: string;
    relativePath: string;
    mimeType: string;
    fileSizeBytes: number;
  } | null = null;

  if (mode === "i2v") {
    if (sourceImageBase64) {
      let sourceImage: ImageInput | undefined;
      try {
        sourceImage = await resolveImageInput({
          auth,
          sourceImageBase64,
          sourceImageMimeType,
        });
      } catch (error) {
        if (error instanceof MediaInputError) {
          return mediaInputErrorResponse(error);
        }
        return apiErrorResponse(
          "PROVIDER_ERROR",
          "Unable to process the attached image.",
          500
        );
      }
      if (!sourceImage) {
        return apiErrorResponse(
          "VALIDATION_ERROR",
          "A source image is required for image-to-video (i2v) generation.",
          400
        );
      }

      const uploadId = ulid();
      const extension = imageExtensionForMime(sourceImage.mimeType);
      const fileName = `${uploadId}.${extension}`;
      const relativePath = `uploads/${fileName}`;
      const buffer = Buffer.from(sourceImage.base64, "base64");

      try {
        await putMediaBlob(relativePath, buffer, sourceImage.mimeType);
      } catch (err) {
        console.error("[generate/video] Failed to upload source image:", err);
        return apiErrorResponse(
          "PROVIDER_ERROR",
          "Failed to save source image.",
          500
        );
      }

      pendingSourceUpload = {
        id: uploadId,
        relativePath,
        mimeType: sourceImage.mimeType,
        fileSizeBytes: buffer.length,
      };
      resolvedSourceAssetId = uploadId;
    } else if (sourceAssetId) {
      const sourceAsset = firstRow(
        await db
          .select()
          .from(mediaAssets)
          .where(eq(mediaAssets.id, sourceAssetId))
          .limit(1)
      );
      if (!sourceAsset || sourceAsset.status !== "active") {
        return apiErrorResponse(
          "VALIDATION_ERROR",
          "Referenced source asset was not found.",
          400
        );
      }
      if (sourceAsset.type !== "image" && sourceAsset.type !== "upload") {
        return apiErrorResponse(
          "VALIDATION_ERROR",
          "Source asset must be an image or uploaded frame.",
          400
        );
      }
      resolvedSourceAssetId = sourceAssetId;
    } else {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "sourceAssetId is required for image-to-video (i2v) generation.",
        400
      );
    }
  }

  const now = Date.now();
  const jobId = ulid();
  const userMessageId = ulid();
  const assistantMessageId = ulid();
  const command = mode === "i2v" ? "animate" : "video";
  const flagsJson = flags ? JSON.stringify(flags) : null;

  const payload: VideoJobPayload = {
    prompt,
    originalPrompt,
    enhancedPrompt,
    flags,
    preferredProvider,
    preferredModel,
    requiresByok: Boolean(auth.byok),
    byokProvider: auth.byok?.provider ?? null,
    retryCount: 0,
    sourceAssetId: resolvedSourceAssetId,
  };

  type EnqueueTxResult =
    | { ok: true }
    | {
        ok: false;
        status: number;
        code: "NOT_FOUND" | "VALIDATION_ERROR";
        message: string;
      };

  let persisted: EnqueueTxResult;
  try {
    persisted = await db.transaction(async (tx): Promise<EnqueueTxResult> => {
      if (!threadId) {
        threadId = ulid();
        const title =
          originalPrompt.length > 48
            ? `${originalPrompt.slice(0, 48).trim()}...`
            : originalPrompt;
        await tx.insert(threads).values({
          id: threadId,
          title,
          isShowcase: false,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        const existingThread = firstRow(
          await tx
            .select({ id: threads.id })
            .from(threads)
            .where(eq(threads.id, threadId))
            .limit(1)
        );
        if (!existingThread) {
          return {
            ok: false,
            status: 404,
            code: "NOT_FOUND",
            message: "Thread not found.",
          };
        }
        await tx
          .update(threads)
          .set({ updatedAt: now })
          .where(eq(threads.id, threadId));
      }

      if (mode === "i2v" && !pendingSourceUpload && resolvedSourceAssetId) {
        const liveSource = firstRow(
          await tx
            .select({ status: mediaAssets.status, type: mediaAssets.type })
            .from(mediaAssets)
            .where(eq(mediaAssets.id, resolvedSourceAssetId))
            .limit(1)
        );
        if (
          !liveSource ||
          liveSource.status !== "active" ||
          (liveSource.type !== "image" && liveSource.type !== "upload")
        ) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: "Referenced source asset was not found.",
          };
        }
      }

      if (pendingSourceUpload) {
        await tx.insert(mediaAssets).values({
          id: pendingSourceUpload.id,
          threadId,
          messageId: null,
          sourceAssetId: null,
          type: "upload",
          filePath: pendingSourceUpload.relativePath,
          posterPath: null,
          mimeType: pendingSourceUpload.mimeType,
          fileSizeBytes: pendingSourceUpload.fileSizeBytes,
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
      }

      await tx.insert(messages).values({
        id: userMessageId,
        threadId,
        role: "user",
        command,
        content: `/${command} ${originalPrompt}`,
        originalPrompt,
        enhancedPrompt,
        flagsJson,
        providerUsed: null,
        modelUsed: null,
        fallbackReason: null,
        createdAt: now,
      });

      await tx.insert(messages).values({
        id: assistantMessageId,
        threadId,
        role: "assistant",
        command,
        content: `Queued ${
          mode === "i2v" ? "animation" : "video"
        } generation for "${prompt}"`,
        originalPrompt,
        enhancedPrompt,
        flagsJson,
        providerUsed: null,
        modelUsed: null,
        fallbackReason: null,
        createdAt: now + 1,
      });

      const countRow = firstRow(
        await tx
          .select({ total: count() })
          .from(jobs)
          .where(eq(jobs.status, "queued"))
      );
      const queuedCount = Number(countRow?.total ?? 0);

      await tx.insert(jobs).values({
        id: jobId,
        threadId,
        messageId: assistantMessageId,
        mediaAssetId: null,
        sourceAssetId: resolvedSourceAssetId,
        jobType: mode,
        status: "queued",
        providerUsed: null,
        modelUsed: null,
        queuePosition: queuedCount + 1,
        progressMessage: "Queued",
        errorMessage: null,
        payloadJson: JSON.stringify(payload),
        startedAt: null,
        completedAt: null,
        createdAt: now + 1,
        updatedAt: now + 1,
      });
      return { ok: true };
    });
  } catch (err) {
    console.error("[generate/video] Failed to enqueue video job:", err);
    if (pendingSourceUpload) {
      await deleteMediaBlob(pendingSourceUpload.relativePath).catch(() => {});
    }
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Failed to enqueue video generation job.",
      500
    );
  }

  if (!persisted.ok) {
    if (pendingSourceUpload) {
      await deleteMediaBlob(pendingSourceUpload.relativePath).catch(() => {});
    }
    return apiErrorResponse(
      persisted.code,
      persisted.message,
      persisted.status
    );
  }

  await refreshQueuePositions();

  const [finalJob, savedMessage] = await Promise.all([
    db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1).then(firstRow),
    db
      .select()
      .from(messages)
      .where(eq(messages.id, assistantMessageId))
      .limit(1)
      .then(firstRow),
  ]);

  if (finalJob) emitJobUpdate(finalJob);

  const jobByok = auth.byok;
  const targetJobId = finalJob?.id ?? jobId;
  after(async () => {
    await processSpecificJob(targetJobId, jobByok);
  });

  return NextResponse.json(
    {
      jobId: targetJobId,
      job: finalJob ?? null,
      message: savedMessage ?? null,
      threadId,
    },
    { status: 202, headers: { "Cache-Control": "no-store" } }
  );
}
