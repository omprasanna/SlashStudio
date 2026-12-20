"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  Film,
  Images,
  Link2,
  Pin,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import {
  clampRightPaneWidth,
  MAX_RIGHT_PANE_RATIO,
  MAX_STORED_RIGHT_PANE_PX,
  MIN_CHAT_PANE_PX,
  MIN_RIGHT_PANE_PX,
  type UserSettings,
} from "@/lib/settings/types";
import {
  formatElapsedSeconds,
  formatExpiryCountdown,
  formatProviderName,
} from "@/lib/workspace/byok-client";
import type { WorkspaceJob, WorkspaceMediaAsset } from "./types";

interface RightSplitPaneProps {
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeTab: "gallery" | "queue";
  onTabChange: (tab: "gallery" | "queue") => void;
  galleryScope: "chat" | "all";
  onGalleryScopeChange: (scope: "chat" | "all") => void;
  galleryAssets: WorkspaceMediaAsset[];
  galleryLoading: boolean;
  activeJobs: WorkspaceJob[];
  recentJobs: WorkspaceJob[];
  sseConnected: boolean;
  isAdmin: boolean;
  isShowcase?: boolean;
  settings: UserSettings;
  effectiveReducedMotion: boolean;
  nowMs: number;
  onAnimateAsset: (asset: WorkspaceMediaAsset) => void;
  onTogglePin: (asset: WorkspaceMediaAsset) => Promise<void>;
  onCopyShareLink?: (asset: WorkspaceMediaAsset) => Promise<boolean>;
  onOpenLightbox: (asset: WorkspaceMediaAsset) => void;
  onCancelJob: (jobId: string) => Promise<void>;
  onRetryJob: (jobId: string) => Promise<void>;
  onJumpToJob: (job: WorkspaceJob) => void;
  onWidthChange?: (widthPx: number | null) => void;
}

function getAspectLabel(asset: WorkspaceMediaAsset): string {
  if (asset.width && asset.height) {
    const ratio = asset.width / asset.height;
    if (Math.abs(ratio - 16 / 9) < 0.15) return "16:9";
    if (Math.abs(ratio - 9 / 16) < 0.15) return "9:16";
    if (Math.abs(ratio - 4 / 3) < 0.15) return "4:3";
    if (Math.abs(ratio - 1) < 0.1) return "1:1";
  }
  return asset.type === "video" ? "16:9" : "1:1";
}

function GalleryTile({
  asset,
  isAdmin,
  isShowcase = false,
  settings,
  effectiveReducedMotion,
  nowMs,
  onAnimateAsset,
  onTogglePin,
  onCopyShareLink,
  onOpenLightbox,
}: {
  asset: WorkspaceMediaAsset;
  isAdmin: boolean;
  isShowcase?: boolean;
  settings: UserSettings;
  effectiveReducedMotion: boolean;
  nowMs: number;
  onAnimateAsset: (asset: WorkspaceMediaAsset) => void;
  onTogglePin: (asset: WorkspaceMediaAsset) => Promise<void>;
  onCopyShareLink?: (asset: WorkspaceMediaAsset) => Promise<boolean>;
  onOpenLightbox: (asset: WorkspaceMediaAsset) => void;
}) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [pinBusy, setPinBusy] = React.useState(false);
  const [shareBusy, setShareBusy] = React.useState(false);
  const [shareCopied, setShareCopied] = React.useState(false);
  const shareTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  const src = asset.url || asset.dataUrl || "";
  const isVideo = asset.type === "video";
  const isExpired = asset.status === "expired";
  const expiryText =
    !isShowcase &&
    isVideo &&
    !isExpired &&
    !asset.isPinned &&
    !asset.isShowcase &&
    !asset.shareSlug &&
    asset.expiresAt
      ? formatExpiryCountdown(asset.expiresAt, nowMs)
      : null;

  const allowHoverPlay =
    isVideo &&
    !isExpired &&
    !settings.lowDataMode &&
    settings.videoHoverAutoplay &&
    !effectiveReducedMotion;

  const handlePin = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isAdmin || isShowcase || pinBusy || isExpired) return;
    setPinBusy(true);
    try {
      await onTogglePin(asset);
    } finally {
      setPinBusy(false);
    }
  };

  const handleShare = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onCopyShareLink || shareBusy) return;
    setShareBusy(true);
    try {
      const ok = await onCopyShareLink(asset);
      if (ok) {
        if (shareTimerRef.current !== null) {
          window.clearTimeout(shareTimerRef.current);
        }
        setShareCopied(true);
        shareTimerRef.current = window.setTimeout(() => {
          shareTimerRef.current = null;
          setShareCopied(false);
        }, 1800);
      }
    } finally {
      setShareBusy(false);
    }
  };

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-md border border-border bg-card">
      {/* Thumbnail area */}
      <button
        type="button"
        disabled={isExpired}
        onClick={() => onOpenLightbox(asset)}
        className="relative block h-28 w-full overflow-hidden bg-panel text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
      >
        {isExpired ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center text-[11px] text-muted-foreground">
            <Clock className="h-4 w-4" strokeWidth={1.5} />
            <span>Expired</span>
          </div>
        ) : isVideo ? (
          settings.lowDataMode ? (
            asset.posterUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={asset.posterUrl}
                alt={asset.prompt ?? "Generated video"}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground">
                <Film className="h-5 w-5" strokeWidth={1.5} />
                <span className="font-mono text-[10px]">MP4 Video</span>
              </div>
            )
          ) : (
            <video
              ref={videoRef}
              src={src}
              poster={asset.posterUrl ?? undefined}
              muted
              playsInline
              preload="metadata"
              loop={settings.videoLoop}
              onMouseEnter={() => {
                if (allowHoverPlay && videoRef.current) {
                  void videoRef.current.play().catch(() => {});
                }
              }}
              onMouseLeave={() => {
                if (allowHoverPlay && videoRef.current) {
                  videoRef.current.pause();
                }
              }}
              className="h-full w-full object-cover"
            />
          )
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={src}
            alt={asset.prompt ?? "Generated image"}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
          />
        )}
      </button>

      {/* Top-left Amber Expiry Badge on unpinned videos */}
      {expiryText && (
        <span className="pointer-events-none absolute left-1.5 top-1.5 inline-flex items-center rounded-[5px] border border-status-warning/50 bg-[#472A00]/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#FFDDB8]">
          {expiryText}
        </span>
      )}

      {/* Top-right Pin Toggle (hidden in Showcase Mode) */}
      {!isShowcase && isAdmin && !isExpired && (
        <button
          type="button"
          disabled={pinBusy}
          onClick={(e) => void handlePin(e)}
          aria-label={asset.isPinned ? "Unpin asset" : "Pin asset"}
          aria-pressed={asset.isPinned}
          title={asset.isPinned ? "Pinned" : "Pin to protect from expiry"}
          className={`absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-[5px] border transition-opacity ${
            asset.isPinned
              ? "border-primary/60 bg-background/90 text-primary opacity-100"
              : "border-border bg-background/85 text-muted-foreground opacity-100 [@media(hover:hover)]:opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
          }`}
        >
          <Pin
            className="h-3 w-3"
            strokeWidth={1.5}
            fill={asset.isPinned ? "currentColor" : "none"}
          />
        </button>
      )}

      {/* Footer row */}
      <div className="flex items-center justify-between gap-1 border-t border-border bg-card px-2 py-1.5">
        <span className="truncate font-mono text-[10.5px] text-muted-foreground">
          {isShowcase
            ? `${isVideo ? "VID" : "IMG"} • ${getAspectLabel(asset)}`
            : `${getAspectLabel(asset)} • ${isVideo ? "VID" : "IMG"}`}
        </span>

        {isShowcase ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => onOpenLightbox(asset)}
              aria-label="View asset"
              title="View"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              disabled={shareBusy}
              onClick={(e) => void handleShare(e)}
              aria-label="Copy Share Link"
              title={shareCopied ? "Copied!" : "Copy Share Link"}
              className={`inline-flex h-6 w-6 items-center justify-center rounded-[5px] transition-colors hover:bg-surface-hover disabled:opacity-50 ${
                shareCopied
                  ? "text-status-ready"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {shareCopied ? (
                <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            {isAdmin && !isExpired && onCopyShareLink && (
              <button
                type="button"
                disabled={shareBusy}
                onClick={(e) => void handleShare(e)}
                aria-label="Copy Share Link"
                title={shareCopied ? "Copied!" : "Copy Share Link"}
                className={`inline-flex h-6 w-6 items-center justify-center rounded-[5px] transition-colors hover:bg-surface-hover disabled:opacity-50 ${
                  shareCopied
                    ? "text-status-ready"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {shareCopied ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                ) : (
                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
              </button>
            )}
            {isVideo ? (
              <Film
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.5}
              />
            ) : (
              <button
                type="button"
                onClick={() => onAnimateAsset(asset)}
                className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-border bg-panel px-1.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary"
              >
                <Sparkles className="h-3 w-3 text-primary" strokeWidth={1.5} />
                <span>Animate</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function JobRowCard({
  job,
  nowMs,
  effectiveReducedMotion,
  onCancelJob,
  onRetryJob,
  onJumpToJob,
}: {
  job: WorkspaceJob;
  nowMs: number;
  effectiveReducedMotion: boolean;
  onCancelJob: (jobId: string) => Promise<void>;
  onRetryJob: (jobId: string) => Promise<void>;
  onJumpToJob: (job: WorkspaceJob) => void;
}) {
  const [busy, setBusy] = React.useState(false);

  const isProcessing = job.status === "processing";
  const isQueued = job.status === "queued";
  const isReady = job.status === "ready";
  const isFailed = job.status === "failed";

  const elapsedSec =
    isProcessing && job.startedAt
      ? Math.max(0, Math.floor((nowMs - job.startedAt) / 1000))
      : job.startedAt && job.completedAt
        ? Math.max(0, Math.floor((job.completedAt - job.startedAt) / 1000))
        : null;

  const title =
    job.promptLabel ||
    (job.jobType === "i2v" ? "Image Animation" : "Video Generation");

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
    <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-foreground">
          {title}
        </span>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
          {job.providerUsed
            ? formatProviderName(job.providerUsed)
            : "HF ZeroGPU"}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span
          className={`truncate font-mono text-[11px] tabular-nums ${
            isProcessing
              ? "text-accent-foreground"
              : isReady
                ? "text-status-ready"
                : isFailed
                  ? "text-destructive"
                  : "text-muted-foreground"
          }`}
        >
          {isProcessing
            ? `Processing${
                job.queuePosition ? ` • Queue #${job.queuePosition}` : ""
              }${elapsedSec !== null ? ` • ${formatElapsedSeconds(elapsedSec)}` : ""}`
            : isQueued
              ? `Queued${job.queuePosition ? ` • #${job.queuePosition}` : ""}`
              : isReady
                ? `Ready${elapsedSec !== null ? ` • ${formatElapsedSeconds(elapsedSec)}` : ""}`
                : isFailed
                  ? job.errorMessage || "Failed"
                  : "Cancelled"}
        </span>

        <div className="flex shrink-0 items-center gap-1">
          {(isQueued || isProcessing) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCancel()}
              aria-label={`Cancel ${title}`}
              title="Cancel job"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-destructive disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
          {isFailed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRetry()}
              aria-label={`Retry ${title}`}
              title="Retry failed job"
              className="inline-flex items-center gap-1 rounded border border-border bg-panel px-2 py-0.5 text-[11px] font-medium text-foreground hover:border-primary disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={1.5} />
              <span>Retry</span>
            </button>
          )}
          {isReady && (
            <button
              type="button"
              onClick={() => onJumpToJob(job)}
              className="inline-flex items-center gap-1 rounded border border-border bg-panel px-2 py-0.5 text-[11px] font-medium text-foreground hover:border-primary"
            >
              <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
              <span>View</span>
            </button>
          )}
        </div>
      </div>

      {isProcessing && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel">
          <div
            className={`h-full w-2/3 rounded-full bg-primary ${
              effectiveReducedMotion ? "" : "animate-progress-pulse"
            }`}
          />
        </div>
      )}
    </div>
  );
}

export function RightSplitPane({
  desktopOpen,
  mobileOpen,
  onCloseMobile,
  activeTab,
  onTabChange,
  galleryScope,
  onGalleryScopeChange,
  galleryAssets,
  galleryLoading,
  activeJobs,
  recentJobs,
  sseConnected,
  isAdmin,
  isShowcase = false,
  settings,
  effectiveReducedMotion,
  nowMs,
  onAnimateAsset,
  onTogglePin,
  onCopyShareLink,
  onOpenLightbox,
  onCancelJob,
  onRetryJob,
  onJumpToJob,
  onWidthChange,
}: RightSplitPaneProps) {
  const [dockExpanded, setDockExpanded] = React.useState(true);
  const desktopWrapperRef = React.useRef<HTMLDivElement | null>(null);
  const dragStateRef = React.useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    containerWidth: number;
    moved: boolean;
    lastWidth: number | null;
  } | null>(null);
  const [dragWidthPx, setDragWidthPx] = React.useState<number | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [measuredBounds, setMeasuredBounds] = React.useState<{
    current: number;
    max: number;
  }>({ current: 440, max: 680 });

  const tabIdPrefix = React.useId();
  const panelAsideId = `${tabIdPrefix}-aside`;
  const galleryTabId = `${tabIdPrefix}-tab-gallery`;
  const galleryPanelId = `${tabIdPrefix}-panel-gallery`;
  const queueTabId = `${tabIdPrefix}-tab-queue`;
  const queuePanelId = `${tabIdPrefix}-panel-queue`;

  const syncMeasuredBounds = React.useCallback(() => {
    const wrapperEl = desktopWrapperRef.current;
    const parentEl = wrapperEl?.parentElement;
    if (!wrapperEl || !parentEl) return null;
    const wrapperWidth = wrapperEl.getBoundingClientRect().width;
    const containerWidth = parentEl.getBoundingClientRect().width;
    if (wrapperWidth <= 0 || containerWidth <= 0) return null;
    const maxWidth = clampRightPaneWidth(containerWidth, containerWidth);
    const current = Math.round(wrapperWidth);
    setMeasuredBounds((prev) =>
      prev.current === current && prev.max === maxWidth
        ? prev
        : { current, max: maxWidth }
    );
    return { wrapperWidth, containerWidth, maxWidth };
  }, []);

  const showDesktopPane = desktopOpen && !mobileOpen;
  const effectiveDragging = showDesktopPane && isDragging;

  React.useEffect(() => {
    if (showDesktopPane) return;
    dragStateRef.current = null;
    const raf = window.requestAnimationFrame(() => {
      setIsDragging(false);
      setDragWidthPx(null);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [showDesktopPane]);

  React.useEffect(() => {
    if (!effectiveDragging) return;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, [effectiveDragging]);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const metrics = syncMeasuredBounds();
    if (!metrics) return;

    e.preventDefault();
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: metrics.wrapperWidth,
      containerWidth: metrics.containerWidth,
      moved: false,
      lastWidth: null,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable in the current browser context.
    }
    setIsDragging(true);
  };

  const handleResizePointerMove = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const deltaX = state.startX - e.clientX;
    if (Math.abs(deltaX) >= 2) {
      state.moved = true;
    }
    const next = clampRightPaneWidth(
      state.startWidth + deltaX,
      state.containerWidth
    );
    state.lastWidth = next;
    setDragWidthPx(next);
  };

  const finishResizeDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    commit: boolean
  ) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer capture was already released by the browser.
    }
    dragStateRef.current = null;
    setIsDragging(false);

    if (commit && state.moved && state.lastWidth !== null) {
      onWidthChange?.(state.lastWidth);
    }
    setDragWidthPx(null);
  };

  const handleResizeDoubleClick = () => {
    setDragWidthPx(null);
    onWidthChange?.(null);
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === "0") {
      e.preventDefault();
      setDragWidthPx(null);
      onWidthChange?.(null);
      return;
    }

    const handled =
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "Home" ||
      e.key === "End";
    if (!handled) return;

    e.preventDefault();
    const metrics = syncMeasuredBounds();
    if (!metrics) return;

    const step = e.shiftKey ? 64 : 24;
    let next: number;
    if (e.key === "ArrowLeft") {
      next = clampRightPaneWidth(
        metrics.wrapperWidth + step,
        metrics.containerWidth
      );
    } else if (e.key === "ArrowRight") {
      next = clampRightPaneWidth(
        metrics.wrapperWidth - step,
        metrics.containerWidth
      );
    } else if (e.key === "Home") {
      next = MIN_RIGHT_PANE_PX;
    } else {
      next = metrics.maxWidth;
    }

    setMeasuredBounds({ current: next, max: metrics.maxWidth });
    onWidthChange?.(next);
  };

  if (!desktopOpen && !mobileOpen) return null;

  const compact = settings.layoutDensity === "compact";
  const activeDragWidthPx = effectiveDragging ? dragWidthPx : null;
  const activeWidthPx = activeDragWidthPx ?? settings.rightPaneWidthPx;
  const ariaValueNow = Math.max(
    MIN_RIGHT_PANE_PX,
    activeWidthPx ?? measuredBounds.current
  );
  const ariaValueMax = Math.max(measuredBounds.max, ariaValueNow);

  // Respect Tab 1 Split Ratio setting (50/50 vs 65/35) inside the dedicated Chat+Right container
  const desktopPresetWidthClass =
    settings.splitRatio === "50/50"
      ? "lg:w-1/2 lg:min-w-[320px] lg:max-w-[720px]"
      : "lg:w-[35%] lg:min-w-[300px] lg:max-w-[460px]";

  const desktopWrapperStyle: React.CSSProperties | undefined =
    activeWidthPx !== null
      ? {
          width: `${activeWidthPx}px`,
          minWidth: `${MIN_RIGHT_PANE_PX}px`,
          maxWidth: `max(${MIN_RIGHT_PANE_PX}px, min(${MAX_STORED_RIGHT_PANE_PX}px, ${MAX_RIGHT_PANE_RATIO * 100}%, calc(100% - ${MIN_CHAT_PANE_PX}px)))`,
        }
      : undefined;

  const panelBody = (
    <aside
      id={panelAsideId}
      aria-label={isShowcase ? "Showcase Gallery" : "Live gallery and job queue"}
      className="flex h-full w-full flex-col justify-between border-l border-border bg-panel"
    >
      {/* Top Header: Showcase Gallery OR 2-Tab Live Gallery + Job Queue */}
      <div className="flex min-h-0 flex-1 flex-col">
        {isShowcase ? (
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <span className="text-[13px] font-medium text-foreground">
              Showcase Gallery ({galleryAssets.length})
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-muted-foreground">
                Curated
              </span>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close showcase gallery"
                className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-surface-hover hover:text-foreground lg:hidden"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        ) : (
          <div
            className="flex items-center justify-between border-b border-border px-3 pt-2"
            role="tablist"
            aria-label="Split pane views"
          >
            <div className="flex items-center gap-4">
              <button
                id={galleryTabId}
                type="button"
                role="tab"
                aria-selected={activeTab === "gallery"}
                aria-controls={galleryPanelId}
                onClick={() => onTabChange("gallery")}
                className={`border-b-2 pb-2 text-[13px] font-medium transition-colors ${
                  activeTab === "gallery"
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                Live Gallery ({galleryAssets.length})
              </button>

              <button
                id={queueTabId}
                type="button"
                role="tab"
                aria-selected={activeTab === "queue"}
                aria-controls={queuePanelId}
                onClick={() => onTabChange("queue")}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-2 text-[13px] font-medium transition-colors ${
                  activeTab === "queue"
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    activeJobs.length > 0
                      ? "bg-status-ready"
                      : sseConnected
                        ? "bg-muted-foreground/60"
                        : "bg-status-warning"
                  }`}
                  aria-hidden="true"
                />
                <span>Job Queue ({activeJobs.length})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close split panel"
              className="mb-1.5 inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-surface-hover hover:text-foreground lg:hidden"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        )}

        {/* Tab 1: Live Gallery / Curated Showcase Gallery */}
        {isShowcase || activeTab === "gallery" ? (
          <div
            id={galleryPanelId}
            role={isShowcase ? undefined : "tabpanel"}
            aria-labelledby={isShowcase ? undefined : galleryTabId}
            className={`@container flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain ${
              compact ? "p-2.5" : "p-3"
            }`}
          >
            {/* Filter toggle: This Chat vs All Media (Admin only) */}
            {!isShowcase && isAdmin && (
              <div className="inline-flex self-start rounded border border-border bg-background p-0.5">
                <button
                  type="button"
                  onClick={() => onGalleryScopeChange("chat")}
                  aria-pressed={galleryScope === "chat"}
                  className={`rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    galleryScope === "chat"
                      ? "bg-card text-foreground shadow-xs"
                      : "bg-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  This Chat
                </button>
                <button
                  type="button"
                  onClick={() => onGalleryScopeChange("all")}
                  aria-pressed={galleryScope === "all"}
                  className={`rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    galleryScope === "all"
                      ? "bg-card text-foreground shadow-xs"
                      : "bg-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  All Media
                </button>
              </div>
            )}

            {galleryLoading ? (
              <div className="grid grid-cols-1 gap-2 @[310px]:grid-cols-2 @[540px]:grid-cols-3 @[740px]:grid-cols-4">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-36 animate-pulse rounded-md border border-border bg-card"
                  />
                ))}
              </div>
            ) : galleryAssets.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card/40 px-4 py-10 text-center">
                <Images
                  className="h-6 w-6 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <p className="text-xs font-medium text-foreground">
                  {isShowcase
                    ? "No curated showcase media yet"
                    : galleryScope === "chat"
                      ? "No media in this chat yet"
                      : "No media generated yet"}
                </p>
                {!isShowcase && (
                  <p className="text-[11px] text-muted-foreground">
                    Run <code className="font-mono text-foreground">/imagine</code>{" "}
                    or <code className="font-mono text-foreground">/video</code> to
                    populate this grid.
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 @[310px]:grid-cols-2 @[540px]:grid-cols-3 @[740px]:grid-cols-4">
                {galleryAssets.map((asset) => (
                  <GalleryTile
                    key={asset.id}
                    asset={asset}
                    isAdmin={isAdmin}
                    isShowcase={isShowcase}
                    settings={settings}
                    effectiveReducedMotion={effectiveReducedMotion}
                    nowMs={nowMs}
                    onAnimateAsset={onAnimateAsset}
                    onTogglePin={onTogglePin}
                    onCopyShareLink={onCopyShareLink}
                    onOpenLightbox={onOpenLightbox}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          /* Tab 2: Full Job Queue Panel */
          <div
            id={queuePanelId}
            role="tabpanel"
            aria-labelledby={queueTabId}
            className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain ${
              compact ? "p-2.5" : "p-3"
            }`}
          >
            <div className="flex items-center justify-between rounded border border-border bg-card px-2.5 py-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-mono text-muted-foreground">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    sseConnected ? "bg-status-ready" : "bg-status-warning"
                  }`}
                />
                {isAdmin
                  ? sseConnected
                    ? "SSE Live Connected"
                    : "Reconnecting SSE…"
                  : "Browser BYOK Direct Mode"}
              </span>
              <span className="font-mono text-muted-foreground tabular-nums">
                {activeJobs.length} active
              </span>
            </div>

            {activeJobs.length === 0 && recentJobs.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card/40 px-4 py-10 text-center">
                <Film
                  className="h-6 w-6 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <p className="text-xs font-medium text-foreground">
                  No video jobs in queue
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Use <code className="font-mono text-foreground">/video</code>{" "}
                  or click{" "}
                  <span className="font-medium text-foreground">Animate</span>{" "}
                  on an image. Jobs persist across page refreshes.
                </p>
              </div>
            ) : (
              <>
                {activeJobs.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Active Jobs
                    </span>
                    {activeJobs.map((job) => (
                      <JobRowCard
                        key={job.id}
                        job={job}
                        nowMs={nowMs}
                        effectiveReducedMotion={effectiveReducedMotion}
                        onCancelJob={onCancelJob}
                        onRetryJob={onRetryJob}
                        onJumpToJob={onJumpToJob}
                      />
                    ))}
                  </div>
                )}

                {recentJobs.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Recent Jobs
                    </span>
                    {recentJobs.map((job) => (
                      <JobRowCard
                        key={job.id}
                        job={job}
                        nowMs={nowMs}
                        effectiveReducedMotion={effectiveReducedMotion}
                        onCancelJob={onCancelJob}
                        onRetryJob={onRetryJob}
                        onJumpToJob={onJumpToJob}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Bottom Docked Collapsible Section: Async Job Queue (Admin/BYOK only) */}
      {!isShowcase && activeTab === "gallery" && (
        <section
          aria-label="Async Job Queue"
          className="shrink-0 border-t border-border bg-panel p-3"
        >
          <button
            type="button"
            onClick={() => setDockExpanded((prev) => !prev)}
            aria-expanded={dockExpanded}
            className="flex w-full items-center justify-between text-left"
          >
            <div className="flex items-center gap-2">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activeJobs.length > 0
                    ? "bg-status-ready"
                    : recentJobs[0]?.status === "failed"
                      ? "bg-status-error"
                      : "bg-muted-foreground/60"
                }`}
                aria-hidden="true"
              />
              <span className="text-[12px] font-medium text-foreground">
                Async Job Queue
              </span>
              {activeJobs.length > 0 && (
                <span className="rounded-full bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-accent-foreground tabular-nums">
                  {activeJobs.length}
                </span>
              )}
            </div>
            {dockExpanded ? (
              <ChevronDown
                className="h-4 w-4 text-muted-foreground"
                strokeWidth={1.5}
              />
            ) : (
              <ChevronUp
                className="h-4 w-4 text-muted-foreground"
                strokeWidth={1.5}
              />
            )}
          </button>

          {dockExpanded && (
            <div className="mt-2.5 flex max-h-52 flex-col gap-2 overflow-y-auto">
              {activeJobs.length === 0 ? (
                recentJobs.length > 0 ? (
                  <div className="flex items-center justify-between rounded-md border border-border bg-card px-2.5 py-2 text-xs">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {recentJobs[0].status === "ready" ? (
                        <CheckCircle2
                          className="h-3.5 w-3.5 shrink-0 text-status-ready"
                          strokeWidth={1.5}
                        />
                      ) : (
                        <AlertCircle
                          className="h-3.5 w-3.5 shrink-0 text-destructive"
                          strokeWidth={1.5}
                        />
                      )}
                      <span className="truncate text-muted-foreground">
                        Last job: {recentJobs[0].status}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onTabChange("queue")}
                      className="shrink-0 font-mono text-[11px] text-primary hover:underline"
                    >
                      History →
                    </button>
                  </div>
                ) : (
                  <p className="font-mono text-[11px] text-muted-foreground">
                    Idle • Queue ready for /video or /animate
                  </p>
                )
              ) : (
                activeJobs.map((job) => (
                  <JobRowCard
                    key={job.id}
                    job={job}
                    nowMs={nowMs}
                    effectiveReducedMotion={effectiveReducedMotion}
                    onCancelJob={onCancelJob}
                    onRetryJob={onRetryJob}
                    onJumpToJob={onJumpToJob}
                  />
                ))
              )}
            </div>
          )}
        </section>
      )}
    </aside>
  );

  return (
    <>
      {/* Desktop right pane (avoid duplicate DOM/video requests while mobile drawer is active) */}
      {showDesktopPane && (
        <div
          ref={desktopWrapperRef}
          style={desktopWrapperStyle}
          className={`relative hidden h-full shrink-0 lg:flex ${
            activeWidthPx === null ? desktopPresetWidthClass : ""
          }`}
        >
          {/* Draggable & keyboard-accessible vertical split handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={
              isShowcase
                ? "Resize showcase gallery panel"
                : "Resize live gallery and job queue panel"
            }
            aria-controls={panelAsideId}
            aria-valuemin={MIN_RIGHT_PANE_PX}
            aria-valuemax={ariaValueMax}
            aria-valuenow={ariaValueNow}
            aria-valuetext={
              activeWidthPx !== null
                ? `${activeWidthPx} pixels`
                : `Default ${settings.splitRatio} split`
            }
            tabIndex={0}
            title="Drag left or right to resize • Double-click to reset"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={(e) => finishResizeDrag(e, true)}
            onPointerCancel={(e) => finishResizeDrag(e, false)}
            onLostPointerCapture={(e) => finishResizeDrag(e, false)}
            onDoubleClick={handleResizeDoubleClick}
            onFocus={syncMeasuredBounds}
            onKeyDown={handleResizeKeyDown}
            className="group absolute inset-y-0 -left-1.5 z-20 flex w-3 cursor-col-resize touch-pan-y select-none items-center justify-center focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              className={`h-full w-[2px] transition-colors ${
                effectiveDragging
                  ? "bg-primary"
                  : "bg-transparent group-hover:bg-primary group-focus-visible:bg-primary"
              }`}
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute h-8 w-1 rounded-full transition-colors ${
                effectiveDragging
                  ? "bg-primary"
                  : "bg-border group-hover:bg-primary group-focus-visible:bg-primary group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-primary"
              }`}
            />
            {effectiveDragging && activeDragWidthPx !== null && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-0.5 right-4 mt-14 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-foreground shadow-sm tabular-nums"
              >
                {activeDragWidthPx}px
              </span>
            )}
          </div>
          {panelBody}
        </div>
      )}

      {/* Mobile / tablet slide-over panel (inset-0 adapts to banner height) */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex justify-end lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full w-[360px] max-w-[92vw]">
            {panelBody}
          </div>
        </div>
      )}
    </>
  );
}
