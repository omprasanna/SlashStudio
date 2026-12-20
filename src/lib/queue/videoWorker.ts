import { EventEmitter } from "node:events";
import { and, asc, eq } from "drizzle-orm";
import { ulid } from "ulid";
import {
  firstRow,
  getDb,
  jobs,
  mediaAssets,
  messages,
  threads,
  type Job,
} from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import type { ByokCredentials, RequestAuthContext } from "@/lib/auth/context";
import {
  parseJobPayload,
  toJobUpdateEvent,
  type JobUpdateEvent,
} from "@/lib/jobs/types";
import { deleteMediaBlob, putMediaBlob } from "@/lib/media/blob-storage";
import {
  SUPPORTED_VIDEO_EXTENSIONS,
  validateVideoPayload,
} from "@/lib/media/validation";
import { resolveImageInput } from "@/lib/providers/media-input";
import { sanitizeSecrets } from "@/lib/providers/redact";
import {
  DEFAULT_ADAPTER_REGISTRY,
  routeVideoGenerate,
} from "@/lib/providers/router";
import { normalizeProviderId } from "@/lib/providers/types";
import { createVideoPoster } from "./poster";

const JOB_UPDATE_EVENT = "job_update";

interface JobWorkerState {
  activeControllers: Map<string, AbortController>;
  emitter: EventEmitter;
}

type GlobalWithWorker = typeof globalThis & {
  __slashstudioJobWorker?: JobWorkerState;
};

const globalForWorker = globalThis as GlobalWithWorker;

function createEmitter(): EventEmitter {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);
  return emitter;
}

function getWorkerState(): JobWorkerState {
  if (!globalForWorker.__slashstudioJobWorker) {
    globalForWorker.__slashstudioJobWorker = {
      activeControllers: new Map(),
      emitter: createEmitter(),
    };
  }
  return globalForWorker.__slashstudioJobWorker;
}

export function getJobWorkerEmitter(): EventEmitter {
  return getWorkerState().emitter;
}

function broadcastEvent(event: JobUpdateEvent): void {
  const emitter = getWorkerState().emitter;
  for (const listener of emitter.rawListeners(JOB_UPDATE_EVENT)) {
    try {
      (listener as (ev: JobUpdateEvent) => void)(event);
    } catch {
      // A disconnected listener must never break job processing.
    }
  }
}

export function emitJobUpdate(job: Job): void {
  broadcastEvent(toJobUpdateEvent(job));
}

export function abortJobExecution(jobId: string): boolean {
  const controller = getWorkerState().activeControllers.get(jobId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export async function refreshQueuePositions(): Promise<void> {
  try {
    const db = getDb();
    const queued = await db
      .select()
      .from(jobs)
      .where(eq(jobs.status, "queued"))
      .orderBy(asc(jobs.createdAt), asc(jobs.id));
    const now = Date.now();

    for (let index = 0; index < queued.length; index++) {
      const position = index + 1;
      const job = queued[index];
      if (job.queuePosition === position) continue;
      await db
        .update(jobs)
        .set({ queuePosition: position, updatedAt: now })
        .where(eq(jobs.id, job.id));
      broadcastEvent(toJobUpdateEvent({ ...job, queuePosition: position }));
    }
  } catch {
    // Queue position metadata is best-effort.
  }
}

function formatProgressWithElapsed(
  rawMessage: string | undefined,
  queuePosition: number | null | undefined,
  startedAt: number | null
): string | undefined {
  if (!rawMessage) return undefined;
  const elapsedSec =
    typeof startedAt === "number"
      ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
      : 0;
  const parts: string[] = [rawMessage];
  if (
    typeof queuePosition === "number" &&
    queuePosition > 0 &&
    !rawMessage.includes("#")
  ) {
    parts.push(`queue #${queuePosition}`);
  }
  if (elapsedSec > 0) {
    parts.push(`${elapsedSec}s elapsed`);
  }
  return parts.join(" · ");
}

/**
 * Claims and executes a single queued video job inside a Fluid Compute
 * `after()` callback. BYOK credentials are passed directly in memory and are
 * never written to Postgres or Blob storage.
 */
export async function processSpecificJob(
  jobId: string,
  byok?: ByokCredentials | null
): Promise<void> {
  const db = getDb();
  const state = getWorkerState();
  const nowStart = Date.now();

  const claimed = firstRow(
    await db
      .update(jobs)
      .set({
        status: "processing",
        startedAt: nowStart,
        updatedAt: nowStart,
        queuePosition: null,
        progressMessage: "Starting video generation...",
        errorMessage: null,
      })
      .where(and(eq(jobs.id, jobId), eq(jobs.status, "queued")))
      .returning()
  );

  if (!claimed) {
    return;
  }

  emitJobUpdate(claimed);
  await refreshQueuePositions();

  const controller = new AbortController();
  state.activeControllers.set(claimed.id, controller);
  let uploadedVideoPath: string | null = null;
  let uploadedPosterPath: string | null = null;
  const activeByok = byok ?? null;
  let progressChain: Promise<void> = Promise.resolve();

  try {
    const payload = parseJobPayload(claimed.payloadJson);
    if (!payload || !payload.prompt.trim()) {
      throw new Error("Video job payload is invalid.");
    }

    const normalizedPreferred = normalizeProviderId(payload.preferredProvider);
    const preferredNeedsByok = Boolean(
      normalizedPreferred &&
        normalizedPreferred !== "auto" &&
        DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred] &&
        !DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred]!.adminPoolEligible
    );
    if ((payload.requiresByok || preferredNeedsByok) && !activeByok) {
      const target = payload.byokProvider || normalizedPreferred || "BYOK";
      throw new Error(
        `BYOK credentials for ${target} are no longer available in memory. Submit a new request with your BYOK key.`
      );
    }

    const auth: RequestAuthContext = {
      mode: "admin",
      isAdmin: true,
      session: { role: "admin", iat: 0, exp: 0, jti: "job-worker" },
      byok: activeByok,
    };

    let sourceImage;
    if (claimed.jobType === "i2v") {
      sourceImage = await resolveImageInput({
        auth,
        sourceAssetId: payload.sourceAssetId ?? claimed.sourceAssetId ?? null,
        sourceImageBase64: payload.sourceImageBase64 ?? null,
        sourceImageMimeType: payload.sourceImageMimeType ?? null,
      });
      if (!sourceImage) {
        throw new Error("Source image is required for image-to-video jobs.");
      }
    }

    const output = await routeVideoGenerate({
      auth,
      request: {
        mode: claimed.jobType === "i2v" ? "i2v" : "t2v",
        prompt: payload.prompt,
        flags: payload.flags,
        sourceImage,
        signal: controller.signal,
        onProgress: (update) => {
          if (controller.signal.aborted) return;
          progressChain = progressChain
            .then(async () => {
              if (controller.signal.aborted) return;
              const live = firstRow(
                await db
                  .select()
                  .from(jobs)
                  .where(eq(jobs.id, claimed.id))
                  .limit(1)
              );
              if (!live || live.status !== "processing") {
                controller.abort();
                return;
              }

              const now = Date.now();
              const updates: {
                updatedAt: number;
                progressMessage?: string;
                queuePosition?: number | null;
                modelUsed?: string;
              } = { updatedAt: now };

              const formattedMessage = formatProgressWithElapsed(
                update.message,
                update.queuePosition,
                live.startedAt
              );
              if (formattedMessage !== undefined) {
                updates.progressMessage = formattedMessage;
              }
              if (update.queuePosition !== undefined) {
                updates.queuePosition = update.queuePosition ?? null;
              }
              if (update.model) {
                updates.modelUsed = update.model;
              }

              const updated = firstRow(
                await db
                  .update(jobs)
                  .set(updates)
                  .where(
                    and(
                      eq(jobs.id, claimed.id),
                      eq(jobs.status, "processing")
                    )
                  )
                  .returning()
              );
              if (updated) emitJobUpdate(updated);
            })
            .catch(() => {
              // Progress persistence is best-effort.
            });
        },
      },
      preferredProvider: payload.preferredProvider ?? null,
      preferredModel: payload.preferredModel ?? null,
    });

    await progressChain;

    const afterGeneration = firstRow(
      await db.select().from(jobs).where(eq(jobs.id, claimed.id)).limit(1)
    );
    if (
      !afterGeneration ||
      afterGeneration.status !== "processing" ||
      controller.signal.aborted
    ) {
      return;
    }

    const validatedMime = validateVideoPayload(output.buffer, output.mimeType);
    if (!validatedMime) {
      throw new Error("Provider returned an invalid or empty video payload.");
    }

    const now = Date.now();
    const assetId = ulid();
    const fileName = `${assetId}.${SUPPORTED_VIDEO_EXTENSIONS[validatedMime]}`;
    const relativePath = `videos/${fileName}`;

    await putMediaBlob(relativePath, output.buffer, validatedMime);
    uploadedVideoPath = relativePath;

    const sourceAssetId = payload.sourceAssetId ?? claimed.sourceAssetId ?? null;
    const poster = await createVideoPoster({
      assetId,
      sourceAssetId,
      sourceImage,
      signal: controller.signal,
    });
    if (poster) {
      uploadedPosterPath = poster.relativePath;
    }

    const beforeCommit = firstRow(
      await db.select().from(jobs).where(eq(jobs.id, claimed.id)).limit(1)
    );
    if (
      !beforeCommit ||
      beforeCommit.status !== "processing" ||
      controller.signal.aborted
    ) {
      await deleteMediaBlob(uploadedVideoPath).catch(() => {});
      if (uploadedPosterPath) {
        await deleteMediaBlob(uploadedPosterPath).catch(() => {});
      }
      uploadedVideoPath = null;
      uploadedPosterPath = null;
      return;
    }

    const retentionHours = (await getAdminSettings()).video_retention_hours;
    const expiresAt =
      retentionHours === null
        ? null
        : now + retentionHours * 60 * 60 * 1000;
    const enhancedPrompt =
      typeof payload.enhancedPrompt === "string" &&
      payload.enhancedPrompt.trim()
        ? payload.enhancedPrompt.trim()
        : null;

    const committed = await db.transaction(async (tx) => {
      const still = firstRow(
        await tx.select().from(jobs).where(eq(jobs.id, claimed.id)).limit(1)
      );
      if (!still || still.status !== "processing") return null;

      await tx.insert(mediaAssets).values({
        id: assetId,
        threadId: claimed.threadId,
        messageId: claimed.messageId,
        sourceAssetId,
        type: "video",
        filePath: relativePath,
        posterPath: poster?.relativePath ?? null,
        mimeType: validatedMime,
        fileSizeBytes: output.buffer.length,
        width: output.width,
        height: output.height,
        durationSec: output.durationSec,
        prompt: payload.prompt,
        enhancedPrompt,
        providerUsed: output.provider,
        modelUsed: output.model,
        isPinned: false,
        isShowcase: false,
        status: "active",
        expiresAt,
        createdAt: now,
      });

      const completedJob = firstRow(
        await tx
          .update(jobs)
          .set({
            status: "ready",
            mediaAssetId: assetId,
            providerUsed: output.provider,
            modelUsed: output.model,
            progressMessage: "Video ready",
            errorMessage: null,
            queuePosition: null,
            completedAt: now,
            updatedAt: now,
          })
          .where(eq(jobs.id, claimed.id))
          .returning()
      );

      if (claimed.messageId) {
        await tx
          .update(messages)
          .set({
            content: `Generated ${
              claimed.jobType === "i2v" ? "animation" : "video"
            } for "${payload.prompt}"`,
            providerUsed: output.provider,
            modelUsed: output.model,
            fallbackReason: output.fallbackReason,
          })
          .where(eq(messages.id, claimed.messageId));
      }

      await tx
        .update(threads)
        .set({ updatedAt: now })
        .where(eq(threads.id, claimed.threadId));

      return completedJob ?? null;
    });

    if (!committed) {
      await deleteMediaBlob(uploadedVideoPath).catch(() => {});
      if (uploadedPosterPath) {
        await deleteMediaBlob(uploadedPosterPath).catch(() => {});
      }
      uploadedVideoPath = null;
      uploadedPosterPath = null;
      return;
    }

    uploadedVideoPath = null;
    uploadedPosterPath = null;
    emitJobUpdate(committed);
  } catch (error) {
    await progressChain;

    if (uploadedVideoPath) {
      await deleteMediaBlob(uploadedVideoPath).catch(() => {});
      uploadedVideoPath = null;
    }
    if (uploadedPosterPath) {
      await deleteMediaBlob(uploadedPosterPath).catch(() => {});
      uploadedPosterPath = null;
    }

    const current = firstRow(
      await db.select().from(jobs).where(eq(jobs.id, claimed.id)).limit(1)
    );
    if (
      !current ||
      current.status === "cancelled" ||
      controller.signal.aborted
    ) {
      return;
    }

    const message = sanitizeSecrets(
      error instanceof Error ? error.message : "Video generation failed.",
      [activeByok?.apiKey, activeByok?.accountId]
    );
    const now = Date.now();
    const failedJob = firstRow(
      await db
        .update(jobs)
        .set({
          status: "failed",
          errorMessage: message,
          progressMessage: "Failed",
          queuePosition: null,
          completedAt: now,
          updatedAt: now,
        })
        .where(and(eq(jobs.id, claimed.id), eq(jobs.status, "processing")))
        .returning()
    );

    if (failedJob) {
      if (claimed.messageId) {
        await db
          .update(messages)
          .set({
            content: `Video generation failed: ${message}`,
            fallbackReason: message.slice(0, 500),
          })
          .where(eq(messages.id, claimed.messageId));
      }
      emitJobUpdate(failedJob);
    }
  } finally {
    state.activeControllers.delete(claimed.id);
    await refreshQueuePositions();
  }
}
