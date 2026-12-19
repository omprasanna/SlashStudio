import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { ulid } from "ulid";
import { db, jobs, mediaAssets, messages, sqlite, threads } from "@/db";
import { apiErrorResponse, requireAdminResponse } from "@/lib/auth";
import { parseJobPayload } from "@/lib/jobs/types";
import {
  emitJobUpdate,
  refreshQueuePositions,
  registerJobByokCredentials,
  wakeJobWorker,
} from "@/lib/queue/videoWorker";
import { DEFAULT_ADAPTER_REGISTRY } from "@/lib/providers/router";
import { normalizeProviderId } from "@/lib/providers/types";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const existing = db.select().from(jobs).where(eq(jobs.id, id)).get();
  if (!existing) {
    return apiErrorResponse("NOT_FOUND", "Job not found.", 404);
  }

  if (existing.status !== "failed") {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Only failed jobs can be retried.",
      409
    );
  }

  const payload = parseJobPayload(existing.payloadJson);
  if (!payload) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Failed job payload is invalid and cannot be retried.",
      400
    );
  }

  if (auth.context.byok) {
    const normalizedByok = normalizeProviderId(auth.context.byok.provider);
    if (
      !normalizedByok ||
      normalizedByok === "auto" ||
      !DEFAULT_ADAPTER_REGISTRY.video[normalizedByok]
    ) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        `Provider "${auth.context.byok.provider}" does not support video generation.`,
        400
      );
    }
  } else {
    const normalizedPreferred = normalizeProviderId(payload.preferredProvider);
    const preferredNeedsByok = Boolean(
      normalizedPreferred &&
        normalizedPreferred !== "auto" &&
        DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred] &&
        !DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred]!.adminPoolEligible
    );
    if (payload.requiresByok || preferredNeedsByok) {
      const target = payload.byokProvider || normalizedPreferred || "BYOK";
      return apiErrorResponse(
        "VALIDATION_ERROR",
        `Provider "${target}" requires Browser BYOK headers to retry.`,
        400
      );
    }
  }

  const retryCount =
    typeof payload.retryCount === "number" && Number.isFinite(payload.retryCount)
      ? payload.retryCount + 1
      : 1;
  const now = Date.now();
  const newJobId = ulid();

  type RetryTxResult =
    | { ok: true; jobId: string }
    | {
        ok: false;
        status: number;
        code: "NOT_FOUND" | "VALIDATION_ERROR";
        message: string;
      };

  const retryTx = sqlite.transaction((): RetryTxResult => {
    const live = db.select().from(jobs).where(eq(jobs.id, id)).get();
    if (!live) {
      return { ok: false, status: 404, code: "NOT_FOUND", message: "Job not found." };
    }
    if (live.status !== "failed") {
      return {
        ok: false,
        status: 409,
        code: "VALIDATION_ERROR",
        message: "Only failed jobs can be retried.",
      };
    }

    if (live.messageId) {
      const activeForMessage = db
        .select({ id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.messageId, live.messageId),
            inArray(jobs.status, ["queued", "processing"])
          )
        )
        .get();
      if (activeForMessage) {
        return {
          ok: false,
          status: 409,
          code: "VALIDATION_ERROR",
          message: "A retry for this video is already queued or processing.",
        };
      }
    }

    if (live.jobType === "i2v") {
      const sourceId = live.sourceAssetId;
      if (!sourceId) {
        return {
          ok: false,
          status: 400,
          code: "VALIDATION_ERROR",
          message: "Source image asset is no longer available for retry.",
        };
      }
      const sourceAsset = db
        .select({ status: mediaAssets.status, type: mediaAssets.type })
        .from(mediaAssets)
        .where(eq(mediaAssets.id, sourceId))
        .get();
      if (
        !sourceAsset ||
        sourceAsset.status !== "active" ||
        (sourceAsset.type !== "image" && sourceAsset.type !== "upload")
      ) {
        return {
          ok: false,
          status: 400,
          code: "VALIDATION_ERROR",
          message: "Source image asset is no longer active for retry.",
        };
      }
    }

    const retryPayload = {
      ...payload,
      requiresByok: Boolean(auth.context.byok),
      byokProvider: auth.context.byok?.provider ?? null,
      retryCount,
      sourceAssetId: live.sourceAssetId,
    };
    const queuedCount = db
      .select({ id: jobs.id })
      .from(jobs)
      .where(eq(jobs.status, "queued"))
      .all().length;

    db.insert(jobs)
      .values({
        id: newJobId,
        threadId: live.threadId,
        messageId: live.messageId,
        mediaAssetId: null,
        sourceAssetId: live.sourceAssetId,
        jobType: live.jobType,
        status: "queued",
        providerUsed: null,
        modelUsed: null,
        queuePosition: queuedCount + 1,
        progressMessage: "Queued for retry",
        errorMessage: null,
        payloadJson: JSON.stringify(retryPayload),
        startedAt: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    if (live.messageId) {
      db.update(messages)
        .set({
          content: `Queued ${
            live.jobType === "i2v" ? "animation" : "video"
          } retry for "${payload.prompt}"`,
          fallbackReason: null,
        })
        .where(eq(messages.id, live.messageId))
        .run();
    }

    db.update(threads)
      .set({ updatedAt: now })
      .where(eq(threads.id, live.threadId))
      .run();

    return { ok: true, jobId: newJobId };
  });

  const txResult = retryTx();
  if (!txResult.ok) {
    return apiErrorResponse(txResult.code, txResult.message, txResult.status);
  }

  if (auth.context.byok) {
    registerJobByokCredentials(txResult.jobId, auth.context.byok);
  }

  refreshQueuePositions();
  const saved = db
    .select()
    .from(jobs)
    .where(eq(jobs.id, txResult.jobId))
    .get();
  if (saved) emitJobUpdate(saved);
  wakeJobWorker();

  return NextResponse.json(
    { job: saved, retriedFrom: existing.id },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
