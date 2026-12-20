import { and, count, eq, inArray } from "drizzle-orm";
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
import { apiErrorResponse, requireAdminResponse } from "@/lib/auth";
import { parseJobPayload } from "@/lib/jobs/types";
import { DEFAULT_ADAPTER_REGISTRY } from "@/lib/providers/router";
import { normalizeProviderId } from "@/lib/providers/types";
import {
  emitJobUpdate,
  processSpecificJob,
  refreshQueuePositions,
} from "@/lib/queue/videoWorker";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const db = getDb();
  const existing = firstRow(
    await db.select().from(jobs).where(eq(jobs.id, id)).limit(1)
  );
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

  const txResult = await db.transaction(async (tx): Promise<RetryTxResult> => {
    const live = firstRow(
      await tx.select().from(jobs).where(eq(jobs.id, id)).limit(1)
    );
    if (!live) {
      return {
        ok: false,
        status: 404,
        code: "NOT_FOUND",
        message: "Job not found.",
      };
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
      const activeForMessage = firstRow(
        await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(
            and(
              eq(jobs.messageId, live.messageId),
              inArray(jobs.status, ["queued", "processing"])
            )
          )
          .limit(1)
      );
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
      const sourceAsset = firstRow(
        await tx
          .select({ status: mediaAssets.status, type: mediaAssets.type })
          .from(mediaAssets)
          .where(eq(mediaAssets.id, sourceId))
          .limit(1)
      );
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
    const countRow = firstRow(
      await tx
        .select({ total: count() })
        .from(jobs)
        .where(eq(jobs.status, "queued"))
    );
    const queuedCount = Number(countRow?.total ?? 0);

    await tx.insert(jobs).values({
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
    });

    if (live.messageId) {
      await tx
        .update(messages)
        .set({
          content: `Queued ${
            live.jobType === "i2v" ? "animation" : "video"
          } retry for "${payload.prompt}"`,
          fallbackReason: null,
        })
        .where(eq(messages.id, live.messageId));
    }

    await tx
      .update(threads)
      .set({ updatedAt: now })
      .where(eq(threads.id, live.threadId));

    return { ok: true, jobId: newJobId };
  });

  if (!txResult.ok) {
    return apiErrorResponse(txResult.code, txResult.message, txResult.status);
  }

  await refreshQueuePositions();
  const saved = firstRow(
    await db.select().from(jobs).where(eq(jobs.id, txResult.jobId)).limit(1)
  );
  if (saved) emitJobUpdate(saved);

  const jobByok = auth.context.byok;
  after(async () => {
    await processSpecificJob(txResult.jobId, jobByok);
  });

  return NextResponse.json(
    { job: saved, retriedFrom: existing.id },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
