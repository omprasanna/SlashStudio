import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ulid } from "ulid";
import { firstRow, getDb, mediaAssets, messages, threads } from "@/db";
import { apiErrorResponse, getRequestAuthContext } from "@/lib/auth";
import { serializeAdminAsset } from "@/lib/media/access";
import { deleteMediaBlob, putMediaBlob } from "@/lib/media/blob-storage";
import { handleProviderRouteError } from "@/lib/providers/http";
import { detectImageExtension } from "@/lib/providers/image/utils";
import { routeImageGenerate } from "@/lib/providers/router";
import {
  parseGenerationFlags,
  type GenerationFlags,
} from "@/lib/providers/types";

export const maxDuration = 60;

interface GenerateImageBody {
  threadId?: string | null;
  prompt?: string;
  originalPrompt?: string | null;
  enhancedPrompt?: string | null;
  flags?: GenerationFlags;
  preferredProvider?: string | null;
  preferredModel?: string | null;
}

export async function POST(request: Request) {
  const auth = await getRequestAuthContext(request);
  if (auth.mode === "showcase") {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Sign in as Admin or supply Browser BYOK keys to generate images.",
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

  const body = rawBody as GenerateImageBody;
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Image prompt is required.",
      400
    );
  }

  if (body.threadId != null && typeof body.threadId !== "string") {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "threadId must be a string.",
      400
    );
  }

  const parsedFlags = parseGenerationFlags(body.flags);
  if (!parsedFlags.ok) {
    return apiErrorResponse("VALIDATION_ERROR", parsedFlags.message, 400);
  }
  const flags = parsedFlags.flags;

  const isEphemeralByok = auth.mode === "byok";
  let threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
  const db = getDb();

  if (!isEphemeralByok && auth.isAdmin && threadId) {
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

  let routed;
  try {
    routed = await routeImageGenerate({
      auth,
      request: {
        prompt,
        flags,
        signal: request.signal,
      },
      preferredProvider: body.preferredProvider,
      preferredModel: body.preferredModel,
    });
  } catch (error) {
    return handleProviderRouteError(error, [
      auth.byok?.apiKey,
      auth.byok?.accountId,
    ]);
  }

  const now = Date.now();
  const assetId = ulid();
  const originalPrompt =
    typeof body.originalPrompt === "string" && body.originalPrompt.trim()
      ? body.originalPrompt.trim()
      : prompt;
  const enhancedPrompt =
    typeof body.enhancedPrompt === "string" && body.enhancedPrompt.trim()
      ? body.enhancedPrompt.trim()
      : null;

  if (isEphemeralByok || !auth.isAdmin) {
    const dataUrl = `data:${routed.mimeType};base64,${routed.buffer.toString("base64")}`;
    return NextResponse.json(
      {
        threadId: null,
        message: null,
        asset: {
          id: assetId,
          type: "image" as const,
          mimeType: routed.mimeType,
          fileSizeBytes: routed.buffer.length,
          width: routed.width,
          height: routed.height,
          prompt,
          enhancedPrompt,
          providerUsed: routed.provider,
          modelUsed: routed.model,
          isPinned: false,
          isShowcase: false,
          status: "active" as const,
          dataUrl,
          createdAt: now,
        },
        provider: routed.provider,
        model: routed.model,
        fallbackReason: routed.fallbackReason,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  }

  const ext = detectImageExtension(routed.mimeType);
  const fileName = `${assetId}.${ext}`;
  const relativePath = `images/${fileName}`;

  try {
    await putMediaBlob(relativePath, routed.buffer, routed.mimeType);
  } catch (err) {
    console.error("[generate/image] Failed to upload image blob:", err);
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Failed to save generated image.",
      500
    );
  }

  const userMessageId = ulid();
  const assistantMessageId = ulid();
  const flagsJson = flags ? JSON.stringify(flags) : null;

  let persisted: boolean;
  try {
    persisted = await db.transaction(async (tx) => {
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
          return false;
        }
        await tx
          .update(threads)
          .set({ updatedAt: now })
          .where(eq(threads.id, threadId));
      }

      await tx.insert(messages).values({
        id: userMessageId,
        threadId,
        role: "user",
        command: "imagine",
        content: `/imagine ${originalPrompt}`,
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
        command: "imagine",
        content: `Generated image for "${prompt}"`,
        originalPrompt,
        enhancedPrompt,
        flagsJson,
        providerUsed: routed.provider,
        modelUsed: routed.model,
        fallbackReason: routed.fallbackReason,
        createdAt: now + 1,
      });

      await tx.insert(mediaAssets).values({
        id: assetId,
        threadId,
        messageId: assistantMessageId,
        sourceAssetId: null,
        type: "image",
        filePath: relativePath,
        posterPath: null,
        mimeType: routed.mimeType,
        fileSizeBytes: routed.buffer.length,
        width: routed.width,
        height: routed.height,
        durationSec: null,
        prompt,
        enhancedPrompt,
        providerUsed: routed.provider,
        modelUsed: routed.model,
        isPinned: false,
        isShowcase: false,
        status: "active",
        expiresAt: null,
        createdAt: now + 1,
      });
      return true;
    });
  } catch (err) {
    console.error("[generate/image] Failed to persist image metadata:", err);
    await deleteMediaBlob(relativePath).catch(() => {});
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Failed to save generated image.",
      500
    );
  }

  if (!persisted) {
    await deleteMediaBlob(relativePath).catch(() => {});
    return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
  }

  const [savedMessage, savedAsset] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(eq(messages.id, assistantMessageId))
      .limit(1)
      .then(firstRow),
    db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, assetId))
      .limit(1)
      .then(firstRow),
  ]);

  return NextResponse.json(
    {
      threadId,
      message: savedMessage ?? null,
      asset: savedAsset ? serializeAdminAsset(savedAsset) : null,
      provider: routed.provider,
      model: routed.model,
      fallbackReason: routed.fallbackReason,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
