import type { Job, Message, Thread } from "@/db";
import type { QuotaHudSnapshot } from "@/lib/providers/quota";
import type { SlashCommandName } from "@/lib/workspace/slash-commands";

export interface WorkspaceMediaAsset {
  id: string;
  threadId: string | null;
  messageId: string | null;
  sourceAssetId: string | null;
  type: "image" | "video" | "upload";
  mimeType: string;
  fileSizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  prompt: string | null;
  enhancedPrompt: string | null;
  providerUsed: string | null;
  modelUsed: string | null;
  isPinned: boolean;
  isShowcase: boolean;
  status: "active" | "expired" | "deleted";
  expiresAt: number | null;
  createdAt: number;
  url?: string;
  posterUrl?: string | null;
  /** Present when an Admin-created public share link exists (/s/[slug]). */
  shareSlug?: string | null;
  shareUrl?: string | null;
  /** Present for ephemeral Browser BYOK assets (never persisted to SQLite). */
  dataUrl?: string;
}

export type WorkspaceJob = Pick<
  Job,
  | "id"
  | "threadId"
  | "messageId"
  | "mediaAssetId"
  | "sourceAssetId"
  | "jobType"
  | "status"
  | "providerUsed"
  | "modelUsed"
  | "queuePosition"
  | "progressMessage"
  | "errorMessage"
  | "startedAt"
  | "completedAt"
  | "createdAt"
  | "updatedAt"
> & {
  /** Optional display label derived from prompt or message content. */
  promptLabel?: string | null;
};

export interface WorkspaceMessage {
  id: string;
  threadId: string | null;
  role: Message["role"];
  command: Message["command"];
  content: string;
  originalPrompt: string | null;
  enhancedPrompt: string | null;
  flagsJson: string | null;
  providerUsed: string | null;
  modelUsed: string | null;
  fallbackReason: string | null;
  createdAt: number;
  mediaAssets: WorkspaceMediaAsset[];
  job: WorkspaceJob | null;
  /** True while SSE tokens are actively streaming into this message. */
  isStreaming?: boolean;
  /** True while an image/video submission request is awaiting initial API response. */
  isPendingGeneration?: boolean;
}

export type WorkspaceThread = Thread;

export interface QuotaHudResponse extends QuotaHudSnapshot {
  mode: "admin" | "byok" | "showcase";
}

export interface PendingAttachment {
  id: string;
  name: string;
  mimeType: string;
  previewUrl: string;
  /** Admin media_assets.id (for server-stored upload or generated image). */
  sourceAssetId: string | null;
  /** BYOK ephemeral upload token if returned by /api/media/upload. */
  sourceUploadToken: string | null;
  /** Inline data URL used in BYOK mode across text/video providers. */
  dataUrl: string | null;
}

export interface EnhancePreviewState {
  originalDraft: string;
  originalPrompt: string;
  enhancedPrompt: string;
  command: SlashCommandName | null;
  provider: string;
  model: string;
  fallbackReason: string | null;
}

export interface DirectEnhanceUndoState {
  previousDraft: string;
  originalPrompt: string;
  enhancedPrompt: string;
  provider: string;
  model: string;
}

export interface WorkspaceNotice {
  id: string;
  tone: "info" | "warning" | "error" | "success";
  message: string;
  actionHref?: string;
  actionLabel?: string;
}
