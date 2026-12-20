"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  Film,
  GitCompare,
  ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import type { ByokVaultStatus, UserSettings } from "@/lib/settings/types";
import {
  formatElapsedSeconds,
  formatProviderName,
} from "@/lib/workspace/byok-client";
import { Composer } from "./composer";
import { MarkdownContent } from "./markdown-content";
import { MediaCard } from "./media-card";
import type {
  DirectEnhanceUndoState,
  EnhancePreviewState,
  PendingAttachment,
  QuotaHudResponse,
  WorkspaceJob,
  WorkspaceMediaAsset,
  WorkspaceMessage,
  WorkspaceNotice,
} from "./types";

interface ChatPaneProps {
  activeThreadId: string | null;
  hasPendingJumpTarget?: boolean;
  messages: WorkspaceMessage[];
  loadingMessages: boolean;
  isAdmin: boolean;
  useByok?: boolean;
  isShowcase?: boolean;
  showcaseEnabled?: boolean;
  hasAnyByokKey?: boolean;
  onSwitchToByok?: () => void;
  settings: UserSettings;
  vault: ByokVaultStatus;
  hud: QuotaHudResponse | null;
  onSelectModel: (patch: Partial<UserSettings>) => void;
  effectiveReducedMotion: boolean;
  nowMs: number;
  notice: WorkspaceNotice | null;
  onDismissNotice: () => void;
  // Composer props
  input: string;
  onInputChange: (next: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  attachment: PendingAttachment | null;
  uploadingAttachment: boolean;
  onUploadFile: (file: File) => Promise<void>;
  onRemoveAttachment: () => void;
  enhancing: boolean;
  enhancePreview: EnhancePreviewState | null;
  onEnhanceClick: () => Promise<void>;
  onEnhancePreviewTextChange: (next: string) => void;
  onAcceptEnhanced: () => void;
  onKeepOriginal: () => void;
  onRegenerateEnhanced: () => Promise<void>;
  directUndo: DirectEnhanceUndoState | null;
  onUndoDirectEnhance: () => void;
  onDismissDirectUndo: () => void;
  submitting: boolean;
  isStreaming: boolean;
  onSubmit: () => Promise<void>;
  onStopStream: () => void;
  // Media & job actions
  onAnimateAsset: (asset: WorkspaceMediaAsset) => void;
  onTogglePin: (asset: WorkspaceMediaAsset) => Promise<void>;
  onCopyShareLink: (asset: WorkspaceMediaAsset) => Promise<boolean>;
  onOpenLightbox: (asset: WorkspaceMediaAsset) => void;
  onCancelJob: (jobId: string) => Promise<void>;
  onRetryJob: (jobId: string) => Promise<void>;
}

const STARTER_PROMPTS = [
  {
    icon: ImageIcon,
    label: "/imagine",
    text: "/imagine neon rain alley in Tokyo --ar 16:9 --style anime",
    hint: "Generate an image",
  },
  {
    icon: Film,
    label: "/video",
    text: "/video slow cinematic drone flight over misty alpine ridges --ar 16:9",
    hint: "Queue async video",
  },
  {
    icon: MessageSquare,
    label: "Text Chat",
    text: "Explain how HTTP 206 byte-range video streaming works with a short TypeScript example.",
    hint: "Streaming Markdown + code",
  },
];

function InlineJobCard({
  job,
  nowMs,
  effectiveReducedMotion,
  onCancelJob,
  onRetryJob,
}: {
  job: WorkspaceJob;
  nowMs: number;
  effectiveReducedMotion: boolean;
  onCancelJob: (jobId: string) => Promise<void>;
  onRetryJob: (jobId: string) => Promise<void>;
}) {
  const [busy, setBusy] = React.useState(false);

  const elapsedSec =
    job.status === "processing" && job.startedAt
      ? Math.max(0, Math.floor((nowMs - job.startedAt) / 1000))
      : null;

  const isProcessing = job.status === "processing";
  const isQueued = job.status === "queued";
  const isFailed = job.status === "failed";
  const isCancelled = job.status === "cancelled";

  const handleCancel = async () => {
    setBusy(true);
    try {
      await onCancelJob(job.id);
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async () => {
    setBusy(true);
    try {
      await onRetryJob(job.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          {isProcessing || isQueued ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          ) : isFailed ? (
            <AlertCircle className="h-3.5 w-3.5 text-destructive" />
          ) : (
            <Film className="h-3.5 w-3.5 text-muted-foreground" />
          )}
          <span>
            {job.jobType === "i2v"
              ? "Image-to-Video Animation"
              : "Text-to-Video Generation"}
          </span>
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">
          {job.providerUsed
            ? formatProviderName(job.providerUsed)
            : "HF ZeroGPU"}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`font-mono text-[12px] tabular-nums ${
            isFailed
              ? "text-destructive"
              : isProcessing
                ? "text-accent-foreground"
                : "text-muted-foreground"
          }`}
        >
          {isProcessing
            ? `Processing${
                job.queuePosition ? ` • Queue #${job.queuePosition}` : ""
              }${elapsedSec !== null ? ` • ${formatElapsedSeconds(elapsedSec)}` : ""}${
                job.progressMessage && job.progressMessage !== "Processing"
                  ? ` — ${job.progressMessage}`
                  : ""
              }`
            : isQueued
              ? `Queued${job.queuePosition ? ` • Position #${job.queuePosition}` : ""}`
              : isFailed
                ? job.errorMessage || "Video generation failed."
                : isCancelled
                  ? "Cancelled"
                  : job.progressMessage || "Finalizing video…"}
        </span>

        <div className="flex items-center gap-1.5">
          {(isQueued || isProcessing) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCancel()}
              className="inline-flex items-center gap-1 rounded border border-border bg-panel px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive disabled:opacity-50"
            >
              <X className="h-3 w-3" strokeWidth={1.5} />
              <span>Cancel</span>
            </button>
          )}
          {isFailed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRetry()}
              className="inline-flex items-center gap-1 rounded border border-border bg-panel px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary hover:bg-surface-hover disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={1.5} />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>

      {(isQueued || isProcessing) && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel">
          <div
            className={`h-full rounded-full bg-primary ${
              isProcessing ? "w-2/3" : "w-1/4"
            } ${effectiveReducedMotion ? "" : "animate-progress-pulse"}`}
          />
        </div>
      )}
    </div>
  );
}

function PromptDiffToggle({
  originalPrompt,
  enhancedPrompt,
}: {
  originalPrompt: string;
  enhancedPrompt: string;
}) {
  const [expanded, setExpanded] = React.useState(false);

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="inline-flex self-start items-center gap-1.5 rounded border border-border bg-panel px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GitCompare
          className="h-3.5 w-3.5 text-primary"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span>View Original vs. Enhanced Prompt</span>
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform duration-150 ${
            expanded ? "rotate-180" : ""
          }`}
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="grid grid-cols-1 gap-2.5 rounded-md border border-border bg-card p-3 md:grid-cols-2">
          <div className="flex flex-col gap-1 rounded border border-border bg-panel p-2.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              Original
            </span>
            <p className="break-words font-mono text-[12px] leading-relaxed text-muted-foreground">
              {originalPrompt}
            </p>
          </div>
          <div className="flex flex-col gap-1 rounded border border-border bg-panel p-2.5">
            <span className="text-[11px] font-medium text-accent-foreground">
              Enhanced
            </span>
            <p className="break-words text-[13px] leading-relaxed text-foreground">
              {enhancedPrompt}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export function ChatPane({
  activeThreadId,
  hasPendingJumpTarget = false,
  messages,
  loadingMessages,
  isAdmin,
  useByok = false,
  isShowcase = false,
  showcaseEnabled = true,
  hasAnyByokKey = false,
  onSwitchToByok,
  vault,
  hud,
  settings,
  onSelectModel,
  effectiveReducedMotion,
  nowMs,
  notice,
  onDismissNotice,
  input,
  onInputChange,
  inputRef,
  attachment,
  uploadingAttachment,
  onUploadFile,
  onRemoveAttachment,
  enhancing,
  enhancePreview,
  onEnhanceClick,
  onEnhancePreviewTextChange,
  onAcceptEnhanced,
  onKeepOriginal,
  onRegenerateEnhanced,
  directUndo,
  onUndoDirectEnhance,
  onDismissDirectUndo,
  submitting,
  isStreaming,
  onSubmit,
  onStopStream,
  onAnimateAsset,
  onTogglePin,
  onCopyShareLink,
  onOpenLightbox,
  onCancelJob,
  onRetryJob,
}: ChatPaneProps) {
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = React.useRef(true);
  const lastScrollKeyRef = React.useRef("");
  const prevThreadIdRef = React.useRef<string | null>(activeThreadId);
  const compact = settings.layoutDensity === "compact";

  const lastMessage = messages[messages.length - 1];
  const lastContentLen = lastMessage?.content.length ?? 0;
  const lastAssetCount = lastMessage?.mediaAssets.length ?? 0;

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom <= 96;
  };

  React.useEffect(() => {
    if (loadingMessages) {
      return;
    }

    const threadChanged = prevThreadIdRef.current !== activeThreadId;
    prevThreadIdRef.current = activeThreadId;

    const scrollKey = `${isShowcase ? "s" : "w"}:${activeThreadId ?? ""}:${messages.length}:${lastMessage?.id ?? ""}:${lastContentLen}:${lastAssetCount}`;
    if (scrollKey === lastScrollKeyRef.current) {
      return;
    }
    lastScrollKeyRef.current = scrollKey;

    if (hasPendingJumpTarget) {
      isNearBottomRef.current = false;
      return;
    }

    const el = scrollContainerRef.current;
    if (!el) return;

    if (isShowcase) {
      const rafId = window.requestAnimationFrame(() => {
        const hash = typeof window !== "undefined" ? window.location.hash : "";
        if (hash.startsWith("#asset-") || hash.startsWith("#message-")) {
          const target = document.getElementById(hash.slice(1));
          if (target) {
            target.scrollIntoView({
              behavior: effectiveReducedMotion ? "auto" : "smooth",
              block: "center",
            });
            return;
          }
        }
        el.scrollTop = 0;
      });
      return () => window.cancelAnimationFrame(rafId);
    }

    const forceBottom =
      threadChanged ||
      Boolean(lastMessage?.isPendingGeneration) ||
      Boolean(lastMessage?.isStreaming && lastContentLen === 0) ||
      lastMessage?.role === "user";

    if (!forceBottom && !isNearBottomRef.current) {
      return;
    }

    if (forceBottom) {
      isNearBottomRef.current = true;
    }

    if (isStreaming || effectiveReducedMotion || threadChanged) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [
    isShowcase,
    activeThreadId,
    loadingMessages,
    messages.length,
    lastMessage?.id,
    lastMessage?.role,
    lastMessage?.isPendingGeneration,
    lastMessage?.isStreaming,
    lastContentLen,
    lastAssetCount,
    hasPendingJumpTarget,
    isStreaming,
    effectiveReducedMotion,
  ]);

  const applyStarter = (text: string) => {
    onInputChange(text);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(text.length, text.length);
      }
    });
  };

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* Scrollable Conversation Thread */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className={`flex-1 overflow-y-auto ${
          compact ? "px-3 py-4 sm:px-5" : "px-4 py-6 sm:px-6"
        }`}
      >
        <div
          className={`mx-auto flex w-full max-w-[740px] flex-col ${
            compact ? "gap-3.5" : "gap-5"
          }`}
        >
          {loadingMessages ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span>Loading thread…</span>
            </div>
          ) : isShowcase && !showcaseEnabled ? (
            <div className="flex flex-col items-center justify-center py-16 text-center sm:py-24">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
                <Lock className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <h1 className="mt-4 text-lg font-semibold tracking-tight text-foreground">
                Portfolio Showcase is currently disabled
              </h1>
              <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                Add your own free API keys (BYOK) locally in your browser to
                chat and generate live, or sign in as Admin to re-enable the
                public showcase.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {hasAnyByokKey && onSwitchToByok ? (
                  <button
                    type="button"
                    onClick={onSwitchToByok}
                    className="inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                  >
                    <KeyRound className="h-4 w-4" strokeWidth={1.5} />
                    <span>Switch to BYOK Mode</span>
                  </button>
                ) : (
                  <Link
                    href="/settings?tab=providers"
                    className="inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                  >
                    <KeyRound className="h-4 w-4" strokeWidth={1.5} />
                    <span>Add BYOK Keys</span>
                  </Link>
                )}
                {!isAdmin && (
                  <Link
                    href="/login"
                    className="inline-flex items-center rounded border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
                  >
                    Admin Login
                  </Link>
                )}
              </div>
            </div>
          ) : isShowcase && messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center sm:py-24">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary font-mono text-lg font-semibold text-primary-foreground shadow-sm">
                /
              </div>
              <h1 className="mt-4 text-lg font-semibold tracking-tight text-foreground">
                No curated showcase threads yet
              </h1>
              <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                Browse any published items in the Showcase Gallery on the right,
                or add your own free API keys (BYOK) to generate live.
              </p>
              <div className="mt-5">
                {hasAnyByokKey && onSwitchToByok ? (
                  <button
                    type="button"
                    onClick={onSwitchToByok}
                    className="inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                  >
                    <KeyRound className="h-4 w-4" strokeWidth={1.5} />
                    <span>Switch to BYOK Mode</span>
                  </button>
                ) : (
                  <Link
                    href="/settings?tab=providers"
                    className="inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                  >
                    <KeyRound className="h-4 w-4" strokeWidth={1.5} />
                    <span>Add BYOK Keys</span>
                  </Link>
                )}
              </div>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center sm:py-20">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary font-mono text-lg font-semibold text-primary-foreground shadow-sm">
                /
              </div>
              <h1 className="mt-4 text-lg font-semibold tracking-tight text-foreground">
                SlashStudio Workspace
              </h1>
              <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                Chat normally for streaming Markdown, or type{" "}
                <code className="rounded bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">
                  /imagine
                </code>
                ,{" "}
                <code className="rounded bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">
                  /video
                </code>
                , or{" "}
                <code className="rounded bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">
                  /animate
                </code>
                . Use the <span className="font-medium text-foreground">Enhance</span>{" "}
                button whenever you want to expand a prompt.
              </p>

              <div className="mt-6 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-3">
                {STARTER_PROMPTS.map((starter) => {
                  const Icon = starter.icon;
                  return (
                    <button
                      key={starter.label}
                      type="button"
                      onClick={() => applyStarter(starter.text)}
                      className="flex flex-col items-start gap-1.5 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/60 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-center gap-1.5 font-mono text-xs font-medium text-primary">
                        <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>{starter.label}</span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {starter.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              const isCommandMsg = Boolean(
                msg.command || msg.content.trimStart().startsWith("/")
              );

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div
                      className={`max-w-2xl rounded-lg border border-border bg-card ${
                        compact ? "px-3 py-2" : "px-4 py-3"
                      }`}
                    >
                      {isCommandMsg ? (
                        <code className="block whitespace-pre-wrap break-words font-mono text-[13px] font-medium leading-relaxed text-card-foreground">
                          {msg.content}
                        </code>
                      ) : (
                        <p className="whitespace-pre-wrap break-words text-[length:var(--slash-font-size,15px)] leading-relaxed text-card-foreground">
                          {msg.content}
                        </p>
                      )}
                      {!isShowcase && msg.enhancedPrompt && (
                        <div className="mt-1.5 flex items-center gap-1 font-mono text-[11px] text-primary">
                          <Sparkles className="h-3 w-3" strokeWidth={1.5} />
                          <span>Prompt enhanced before send</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              }

              // Assistant message: optional prompt diff toggle, media cards, active job card, or streaming markdown
              const hasMedia = msg.mediaAssets.length > 0;
              const showJobCard =
                !isShowcase &&
                Boolean(msg.job) &&
                !hasMedia &&
                msg.job?.status !== "ready";
              const showPromptDiff = Boolean(
                msg.enhancedPrompt &&
                  msg.originalPrompt &&
                  msg.originalPrompt.trim() !== msg.enhancedPrompt.trim()
              );

              return (
                <div
                  key={msg.id}
                  id={`message-${msg.id}`}
                  className="flex flex-col gap-2"
                >
                  {showPromptDiff && msg.originalPrompt && msg.enhancedPrompt && (
                    <PromptDiffToggle
                      originalPrompt={msg.originalPrompt}
                      enhancedPrompt={msg.enhancedPrompt}
                    />
                  )}
                  {msg.isPendingGeneration ? (
                    <div className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-4 py-4 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin text-primary" />
                      <span>
                        {msg.command === "imagine"
                          ? "Generating image…"
                          : "Submitting video job…"}
                      </span>
                    </div>
                  ) : hasMedia ? (
                    <div className="flex flex-col gap-3">
                      {msg.mediaAssets.map((asset) => (
                        <MediaCard
                          key={asset.id}
                          asset={asset}
                          flagsJson={msg.flagsJson}
                          isAdmin={isAdmin}
                          isShowcase={isShowcase}
                          settings={settings}
                          effectiveReducedMotion={effectiveReducedMotion}
                          nowMs={nowMs}
                          onAnimate={onAnimateAsset}
                          onTogglePin={onTogglePin}
                          onCopyShareLink={onCopyShareLink}
                          onOpenLightbox={onOpenLightbox}
                        />
                      ))}
                    </div>
                  ) : showJobCard && msg.job ? (
                    <InlineJobCard
                      job={msg.job}
                      nowMs={nowMs}
                      effectiveReducedMotion={effectiveReducedMotion}
                      onCancelJob={onCancelJob}
                      onRetryJob={onRetryJob}
                    />
                  ) : (
                    <div
                      className={`rounded-lg border border-border/70 bg-panel/60 ${
                        compact ? "px-3.5 py-3" : "px-4 py-3.5"
                      }`}
                    >
                      <MarkdownContent
                        content={msg.content}
                        isStreaming={msg.isStreaming}
                      />
                    </div>
                  )}

                  {/* Subtle Provider / Failover Metadata Footer for text & fallback notices */}
                  {!hasMedia &&
                    (msg.providerUsed || msg.fallbackReason) &&
                    !msg.isPendingGeneration && (
                      <div className="flex flex-wrap items-center gap-2 px-1 font-mono text-[11px] text-muted-foreground">
                        {msg.providerUsed && (
                          <span>
                            {formatProviderName(msg.providerUsed)}
                            {msg.modelUsed ? ` • ${msg.modelUsed}` : ""}
                          </span>
                        )}
                        {msg.fallbackReason && (
                          <span className="inline-flex items-center gap-1 text-status-warning">
                            <AlertTriangle
                              className="h-3 w-3"
                              strokeWidth={1.5}
                            />
                            <span>{msg.fallbackReason}</span>
                          </span>
                        )}
                      </div>
                    )}

                  {hasMedia && msg.fallbackReason && (
                    <div className="flex items-center gap-1.5 px-1 font-mono text-[11px] text-status-warning">
                      <AlertTriangle className="h-3 w-3" strokeWidth={1.5} />
                      <span>{msg.fallbackReason}</span>
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div className="h-1" />
        </div>
      </div>

      {/* Bottom Pinned Notice + Composer */}
      <div
        className={`shrink-0 border-t border-border/60 bg-background ${
          compact ? "px-3 py-2.5 sm:px-5" : "px-4 py-3.5 sm:px-6"
        }`}
      >
        <div className="mx-auto flex w-full max-w-[740px] flex-col gap-2.5">
          {notice && (
            <div
              role={notice.tone === "error" ? "alert" : "status"}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
                notice.tone === "error"
                  ? "border-destructive/50 bg-destructive/10 text-foreground"
                  : notice.tone === "warning"
                    ? "border-status-warning/50 bg-status-warning/10 text-foreground"
                    : notice.tone === "success"
                      ? "border-status-ready/50 bg-status-ready/10 text-foreground"
                      : "border-border bg-card text-foreground"
              }`}
            >
              <span className="flex-1">{notice.message}</span>
              <div className="flex items-center gap-2">
                {notice.actionHref && notice.actionLabel && (
                  <Link
                    href={notice.actionHref}
                    className="rounded border border-primary/60 bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-foreground hover:border-primary"
                  >
                    {notice.actionLabel}
                  </Link>
                )}
                <button
                  type="button"
                  onClick={onDismissNotice}
                  aria-label="Dismiss message"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
              </div>
            </div>
          )}

          {isShowcase ? (
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-panel p-3">
              {/* Inline Lock CTA Bar matching Stitch */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-card px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Lock
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span className="text-[13px] text-muted-foreground">
                    Read-only showcase. Add your browser-only BYOK keys to chat
                    &amp; generate.
                  </span>
                </div>
                {hasAnyByokKey && onSwitchToByok ? (
                  <button
                    type="button"
                    onClick={onSwitchToByok}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <KeyRound
                      className="h-3.5 w-3.5"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>Switch to BYOK Mode</span>
                  </button>
                ) : (
                  <Link
                    href="/settings?tab=providers"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <KeyRound
                      className="h-3.5 w-3.5"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>Configure BYOK</span>
                  </Link>
                )}
              </div>

              {/* Dimmed Locked Input Row */}
              <div
                className="pointer-events-none flex select-none items-center gap-2 opacity-50"
                aria-disabled="true"
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted-foreground">
                  <Paperclip className="h-4 w-4" strokeWidth={1.5} />
                </span>
                <span className="flex-1 truncate font-mono text-[12.5px] text-muted-foreground">
                  /imagine, /video, or /animate disabled in showcase mode...
                </span>
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.5} />
                </span>
              </div>
            </div>
          ) : (
            <Composer
              input={input}
              onInputChange={onInputChange}
              inputRef={inputRef}
              settings={settings}
              vault={vault}
              hud={hud}
              isAdmin={isAdmin}
              useByok={useByok}
              onSelectModel={onSelectModel}
              attachment={attachment}
              uploadingAttachment={uploadingAttachment}
              onUploadFile={onUploadFile}
              onRemoveAttachment={onRemoveAttachment}
              enhancing={enhancing}
              enhancePreview={enhancePreview}
              onEnhanceClick={onEnhanceClick}
              onEnhancePreviewTextChange={onEnhancePreviewTextChange}
              onAcceptEnhanced={onAcceptEnhanced}
              onKeepOriginal={onKeepOriginal}
              onRegenerateEnhanced={onRegenerateEnhanced}
              directUndo={directUndo}
              onUndoDirectEnhance={onUndoDirectEnhance}
              onDismissDirectUndo={onDismissDirectUndo}
              submitting={submitting}
              isStreaming={isStreaming}
              onSubmit={onSubmit}
              onStopStream={onStopStream}
            />
          )}
        </div>
      </div>
    </main>
  );
}
