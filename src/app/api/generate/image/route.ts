import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ulid } from "ulid";
import { db, mediaAssets, messages, sqlite, threads } from "@/db";
import { ensureMediaDirectories } from "@/db/paths";
import { apiErrorResponse, getRequestAuthContext } from "@/lib/auth";
import { serializeAdminAsset } from "@/lib/media/access";
import { handleProviderRouteError } from "@/lib/providers/http";
import { detectImageExtension } from "@/lib/providers/image/utils";
import { routeImageGenerate } from "@/lib/providers/router";
import {
  parseGenerationFlags,
  type GenerationFlags,
} from "@/lib/providers/types";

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

  if (!isEphemeralByok && auth.isAdmin && threadId) {
    const existing = db
      .select({ id: threads.id })
      .from(threads)
      .where(eq(threads.id, threadId))
      .get();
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

  const dirs = ensureMediaDirectories();
  const ext = detectImageExtension(routed.mimeType);
  const fileName = `${assetId}.${ext}`;
  const relativePath = `images/${fileName}`;
  const diskPath = path.join(/*turbopackIgnore: true*/ dirs.images, fileName);

  await fs.writeFile(/*turbopackIgnore: true*/ diskPath, routed.buffer);

  const userMessageId = ulid();
  const assistantMessageId = ulid();
  const flagsJson = flags ? JSON.stringify(flags) : null;

  const persistAll = sqlite.transaction(() => {
    if (!threadId) {
      threadId = ulid();
      const title =
        originalPrompt.length > 48
          ? `${originalPrompt.slice(0, 48).trim()}...`
          : originalPrompt;
      db.insert(threads)
        .values({
          id: threadId,
          title,
          isShowcase: false,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } else {
      const existingThread = db
        .select({ id: threads.id })
        .from(threads)
        .where(eq(threads.id, threadId))
        .get();
      if (!existingThread) {
        return false;
      }
      db.update(threads)
        .set({ updatedAt: now })
        .where(eq(threads.id, threadId))
        .run();
    }

    db.insert(messages)
      .values({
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
      })
      .run();

    db.insert(messages)
      .values({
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
      })
      .run();

    db.insert(mediaAssets)
      .values({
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
      })
      .run();
    return true;
  });

  try {
    const persisted = persistAll();
    if (!persisted) {
      await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
      return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
    }
  } catch {
    await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Failed to save generated image.",
      500
    );
  }

  const savedMessage = db
    .select()
    .from(messages)
    .where(eq(messages.id, assistantMessageId))
    .get();
  const savedAsset = db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.id, assetId))
    .get();

  return NextResponse.json(
    {
      threadId,
      message: savedMessage,
      asset: savedAsset ? serializeAdminAsset(savedAsset) : null,
      provider: routed.provider,
      model: routed.model,
      fallbackReason: routed.fallbackReason,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
