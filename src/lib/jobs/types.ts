import type { Job } from "@/db";
import type { GenerationFlags } from "@/lib/providers/types";

export interface VideoJobPayload {
  prompt: string;
  originalPrompt?: string | null;
  enhancedPrompt?: string | null;
  flags?: GenerationFlags;
  preferredProvider?: string | null;
  preferredModel?: string | null;
  requiresByok?: boolean;
  byokProvider?: string | null;
  retryCount?: number;
  sourceAssetId?: string | null;
  sourceImageBase64?: string | null;
  sourceImageMimeType?: string | null;
}

export interface JobUpdateEvent {
  id: string;
  status: Job["status"];
  providerUsed: string | null;
  modelUsed: string | null;
  queuePosition: number | null;
  progressMessage: string | null;
  mediaAssetId: string | null;
  errorMessage: string | null;
  startedAt: number | null;
  elapsedSec: number | null;
}

export function parseJobPayload(raw: string): VideoJobPayload | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const payload = parsed as Partial<VideoJobPayload>;
    if (typeof payload.prompt !== "string") {
      return null;
    }
    return payload as VideoJobPayload;
  } catch {
    return null;
  }
}

export function toJobUpdateEvent(
  job: Pick<
    Job,
    | "id"
    | "status"
    | "providerUsed"
    | "modelUsed"
    | "queuePosition"
    | "progressMessage"
    | "mediaAssetId"
    | "errorMessage"
    | "startedAt"
    | "completedAt"
  >
): JobUpdateEvent {
  const endMs = job.completedAt ?? Date.now();
  const elapsedSec =
    typeof job.startedAt === "number"
      ? Math.max(0, Math.floor((endMs - job.startedAt) / 1000))
      : null;

  return {
    id: job.id,
    status: job.status,
    providerUsed: job.providerUsed,
    modelUsed: job.modelUsed,
    queuePosition: job.queuePosition,
    progressMessage: job.progressMessage,
    mediaAssetId: job.mediaAssetId,
    errorMessage: job.errorMessage,
    startedAt: job.startedAt,
    elapsedSec,
  };
}
