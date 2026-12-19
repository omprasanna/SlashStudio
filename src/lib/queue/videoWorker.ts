import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { ulid } from "ulid";
import {
  db,
  jobs,
  mediaAssets,
  messages,
  sqlite,
  threads,
  type Job,
} from "@/db";
import { ensureMediaDirectories } from "@/db/paths";
import { getAdminSettings } from "@/lib/admin/settings";
import type { ByokCredentials, RequestAuthContext } from "@/lib/auth/context";
import {
  parseJobPayload,
  toJobUpdateEvent,
  type JobUpdateEvent,
} from "@/lib/jobs/types";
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
  initialized: boolean;
  running: boolean;
  scheduled: boolean;
  activeControllers: Map<string, AbortController>;
  jobByokCredentials: Map<string, ByokCredentials>;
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
      initialized: false,
      running: false,
      scheduled: false,
      activeControllers: new Map(),
      jobByokCredentials: new Map(),
      emitter: createEmitter(),
    };
  } else {
    if (!globalForWorker.__slashstudioJobWorker.jobByokCredentials) {
      globalForWorker.__slashstudioJobWorker.jobByokCredentials = new Map();
    }
    if (!globalForWorker.__slashstudioJobWorker.emitter) {
      globalForWorker.__slashstudioJobWorker.emitter = createEmitter();
    }
  }
  return globalForWorker.__slashstudioJobWorker;
}

export function getJobWorkerEmitter(): EventEmitter {
  return getWorkerState().emitter;
}

/**
 * Holds BYOK credentials strictly in RAM for an Admin+BYOK queued job.
 * Never persisted to SQLite or disk, and wiped as soon as the job ends.
 */
export function registerJobByokCredentials(
  jobId: string,
  byok: ByokCredentials
): void {
  getWorkerState().jobByokCredentials.set(jobId, byok);
}

export function clearJobByokCredentials(jobId: string): void {
  getWorkerState().jobByokCredentials.delete(jobId);
}

function broadcastEvent(event: JobUpdateEvent): void {
  const emitter = getWorkerState().emitter;
  for (const listener of emitter.rawListeners(JOB_UPDATE_EVENT)) {
    try {
      (listener as (ev: JobUpdateEvent) => void)(event);
    } catch {
      // A disconnected SSE client must never break job processing.
    }
  }
}

export function emitJobUpdate(job: Job): void {
  broadcastEvent(toJobUpdateEvent(job));
}

export function subscribeToJobUpdates(
  listener: (event: JobUpdateEvent) => void
): () => void {
  const emitter = getWorkerState().emitter;
  emitter.on(JOB_UPDATE_EVENT, listener);
  return () => {
    emitter.off(JOB_UPDATE_EVENT, listener);
  };
}

function initializeWorkerStateOnce(): void {
  const state = getWorkerState();
  if (state.initialized) return;
  state.initialized = true;

  // Recover jobs that were left in `processing` after a process restart.
  try {
    const now = Date.now();
    const processingJobs = db
      .select()
      .from(jobs)
      .where(eq(jobs.status, "processing"))
      .all();

    for (const job of processingJobs) {
      if (state.activeControllers.has(job.id)) continue;
      db.update(jobs)
        .set({
          status: "queued",
          startedAt: null,
          queuePosition: null,
          progressMessage: "Requeued after server restart",
          updatedAt: now,
        })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, "processing")))
        .run();
    }
  } catch {
    // Ignore recovery failures during early startup (e.g. missing tables).
  }
}

export function refreshQueuePositions(): void {
  try {
    const queued = db
      .select()
      .from(jobs)
      .where(eq(jobs.status, "queued"))
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
      .all();
    const now = Date.now();

    for (let index = 0; index < queued.length; index++) {
      const position = index + 1;
      const job = queued[index];
      if (job.queuePosition === position) continue;
      db.update(jobs)
        .set({ queuePosition: position, updatedAt: now })
        .where(eq(jobs.id, job.id))
        .run();
      broadcastEvent(toJobUpdateEvent({ ...job, queuePosition: position }));
    }
  } catch {
    // Queue position metadata is best-effort.
  }
}

export function initializeJobWorker(): void {
  initializeWorkerStateOnce();
  refreshQueuePositions();
  wakeJobWorker();
}

export function wakeJobWorker(): void {
  initializeWorkerStateOnce();
  const state = getWorkerState();
  if (state.running || state.scheduled) return;
  state.scheduled = true;

  setTimeout(() => {
    state.scheduled = false;
    void processQueue();
  }, 0);
}

export function abortJobExecution(jobId: string): boolean {
  const state = getWorkerState();
  state.jobByokCredentials.delete(jobId);
  const controller = state.activeControllers.get(jobId);
  if (!controller) return false;
  controller.abort();
  return true;
}

function claimNextQueuedJob(): Job | null {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = db
      .select()
      .from(jobs)
      .where(eq(jobs.status, "queued"))
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
      .limit(1)
      .get();
    if (!candidate) return null;

    const now = Date.now();
    const claimed = db
      .update(jobs)
      .set({
        status: "processing",
        startedAt: now,
        updatedAt: now,
        queuePosition: null,
        progressMessage: "Starting video generation...",
        errorMessage: null,
      })
      .where(and(eq(jobs.id, candidate.id), eq(jobs.status, "queued")))
      .run();

    if (claimed.changes !== 1) continue;

    const job = db
      .select()
      .from(jobs)
      .where(eq(jobs.id, candidate.id))
      .get();
    if (!job) return null;

    emitJobUpdate(job);
    refreshQueuePositions();
    return job;
  }
  return null;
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
  if (typeof queuePosition === "number" && queuePosition > 0 && !rawMessage.includes("#")) {
    parts.push(`queue #${queuePosition}`);
  }
  if (elapsedSec > 0) {
    parts.push(`${elapsedSec}s elapsed`);
  }
  return parts.join(" · ");
}

async function processJob(job: Job): Promise<void> {
  const state = getWorkerState();
  const controller = new AbortController();
  state.activeControllers.set(job.id, controller);
  let diskPath: string | null = null;
  let posterDiskPath: string | null = null;
  let activeByok: ByokCredentials | null = null;

  try {
    const payload = parseJobPayload(job.payloadJson);
    if (!payload || !payload.prompt.trim()) {
      throw new Error("Video job payload is invalid.");
    }

    const current = db.select().from(jobs).where(eq(jobs.id, job.id)).get();
    if (!current || current.status !== "processing") return;

    const inMemoryByok = state.jobByokCredentials.get(job.id) ?? null;
    activeByok = inMemoryByok;
    const normalizedPreferred = normalizeProviderId(payload.preferredProvider);
    const preferredNeedsByok = Boolean(
      normalizedPreferred &&
        normalizedPreferred !== "auto" &&
        DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred] &&
        !DEFAULT_ADAPTER_REGISTRY.video[normalizedPreferred]!.adminPoolEligible
    );
    if ((payload.requiresByok || preferredNeedsByok) && !inMemoryByok) {
      const target = payload.byokProvider || normalizedPreferred || "BYOK";
      throw new Error(
        `BYOK credentials for ${target} are no longer available in memory. Submit a new request with your BYOK key.`
      );
    }

    const auth: RequestAuthContext = {
      mode: "admin",
      isAdmin: true,
      session: { role: "admin", iat: 0, exp: 0, jti: "job-worker" },
      byok: inMemoryByok,
    };

    let sourceImage;
    if (job.jobType === "i2v") {
      sourceImage = await resolveImageInput({
        auth,
        sourceAssetId: payload.sourceAssetId ?? job.sourceAssetId ?? null,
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
        mode: job.jobType === "i2v" ? "i2v" : "t2v",
        prompt: payload.prompt,
        flags: payload.flags,
        sourceImage,
        signal: controller.signal,
        onProgress: (update) => {
          if (controller.signal.aborted) return;
          const live = db
            .select()
            .from(jobs)
            .where(eq(jobs.id, job.id))
            .get();
          if (!live || live.status !== "processing") return;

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

          db.update(jobs)
            .set(updates)
            .where(and(eq(jobs.id, job.id), eq(jobs.status, "processing")))
            .run();
          const updated = db
            .select()
            .from(jobs)
            .where(eq(jobs.id, job.id))
            .get();
          if (updated) emitJobUpdate(updated);
        },
      },
      preferredProvider: payload.preferredProvider ?? null,
      preferredModel: payload.preferredModel ?? null,
    });

    const afterGeneration = db
      .select()
      .from(jobs)
      .where(eq(jobs.id, job.id))
      .get();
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
    const dirs = ensureMediaDirectories();
    const fileName = `${assetId}.${SUPPORTED_VIDEO_EXTENSIONS[validatedMime]}`;
    const relativePath = `videos/${fileName}`;
    diskPath = path.join(/*turbopackIgnore: true*/ dirs.videos, fileName);
    await fs.writeFile(/*turbopackIgnore: true*/ diskPath, output.buffer);

    const sourceAssetId = payload.sourceAssetId ?? job.sourceAssetId ?? null;
    const poster = await createVideoPoster({
      assetId,
      videoDiskPath: diskPath,
      sourceAssetId,
      sourceImage,
      mediaDirs: dirs,
      signal: controller.signal,
    });
    if (poster) {
      posterDiskPath = poster.diskPath;
    }

    const beforeCommit = db
      .select()
      .from(jobs)
      .where(eq(jobs.id, job.id))
      .get();
    if (
      !beforeCommit ||
      beforeCommit.status !== "processing" ||
      controller.signal.aborted
    ) {
      await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
      if (posterDiskPath) {
        await fs.unlink(/*turbopackIgnore: true*/ posterDiskPath).catch(() => {});
      }
      diskPath = null;
      posterDiskPath = null;
      return;
    }

    const retentionHours = getAdminSettings().video_retention_hours;
    const expiresAt =
      retentionHours === null
        ? null
        : now + retentionHours * 60 * 60 * 1000;
    const enhancedPrompt =
      typeof payload.enhancedPrompt === "string" &&
      payload.enhancedPrompt.trim()
        ? payload.enhancedPrompt.trim()
        : null;

    const persist = sqlite.transaction(() => {
      const still = db.select().from(jobs).where(eq(jobs.id, job.id)).get();
      if (!still || still.status !== "processing") return false;

      db.insert(mediaAssets)
        .values({
          id: assetId,
          threadId: job.threadId,
          messageId: job.messageId,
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
        })
        .run();

      db.update(jobs)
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
        .where(eq(jobs.id, job.id))
        .run();

      if (job.messageId) {
        db.update(messages)
          .set({
            content: `Generated ${
              job.jobType === "i2v" ? "animation" : "video"
            } for "${payload.prompt}"`,
            providerUsed: output.provider,
            modelUsed: output.model,
            fallbackReason: output.fallbackReason,
          })
          .where(eq(messages.id, job.messageId))
          .run();
      }

      db.update(threads)
        .set({ updatedAt: now })
        .where(eq(threads.id, job.threadId))
        .run();

      return true;
    });

    const committed = persist();
    if (!committed) {
      await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
      if (posterDiskPath) {
        await fs.unlink(/*turbopackIgnore: true*/ posterDiskPath).catch(() => {});
      }
      diskPath = null;
      posterDiskPath = null;
      return;
    }
    diskPath = null;
    posterDiskPath = null;

    const completed = db
      .select()
      .from(jobs)
      .where(eq(jobs.id, job.id))
      .get();
    if (completed) emitJobUpdate(completed);
  } catch (error) {
    if (diskPath) {
      await fs.unlink(/*turbopackIgnore: true*/ diskPath).catch(() => {});
      diskPath = null;
    }
    if (posterDiskPath) {
      await fs.unlink(/*turbopackIgnore: true*/ posterDiskPath).catch(() => {});
      posterDiskPath = null;
    }

    const current = db.select().from(jobs).where(eq(jobs.id, job.id)).get();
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
    const failedUpdate = db
      .update(jobs)
      .set({
        status: "failed",
        errorMessage: message,
        progressMessage: "Failed",
        queuePosition: null,
        completedAt: now,
        updatedAt: now,
      })
      .where(and(eq(jobs.id, job.id), eq(jobs.status, "processing")))
      .run();

    if (failedUpdate.changes === 1) {
      if (job.messageId) {
        db.update(messages)
          .set({
            content: `Video generation failed: ${message}`,
            fallbackReason: message.slice(0, 500),
          })
          .where(eq(messages.id, job.messageId))
          .run();
      }
      const failed = db
        .select()
        .from(jobs)
        .where(eq(jobs.id, job.id))
        .get();
      if (failed) emitJobUpdate(failed);
    }
  } finally {
    state.jobByokCredentials.delete(job.id);
    state.activeControllers.delete(job.id);
    refreshQueuePositions();
  }
}

async function processQueue(): Promise<void> {
  const state = getWorkerState();
  if (state.running) return;
  state.running = true;

  try {
    while (true) {
      const nextJob = claimNextQueuedJob();
      if (!nextJob) break;
      await processJob(nextJob);
    }
  } finally {
    state.running = false;
  }

  try {
    const pending = db
      .select({ id: jobs.id })
      .from(jobs)
      .where(eq(jobs.status, "queued"))
      .limit(1)
      .get();
    if (pending) wakeJobWorker();
  } catch {
    // Ignore polling errors.
  }
}
