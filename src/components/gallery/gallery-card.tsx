"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  Download,
  Film,
  Link2,
  Pin,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { VideoRetentionHours } from "@/lib/admin/settings";
import {
  formatElapsedSeconds,
  formatExpiryCountdown,
  formatProviderName,
} from "@/lib/workspace/byok-client";
import type { WorkspaceMediaAsset } from "@/components/workspace/types";

interface GalleryCardProps {
  asset: WorkspaceMediaAsset;
  index: number;
  compact: boolean;
  isAdmin: boolean;
  canAnimate: boolean;
  isShowcaseMode: boolean;
  retentionHours: VideoRetentionHours;
  lowDataMode: boolean;
  videoHoverAutoplay: boolean;
  videoLoop: boolean;
  effectiveReducedMotion: boolean;
  nowMs: number;
  onOpenLightbox: (asset: WorkspaceMediaAsset) => void;
  onTogglePin: (asset: WorkspaceMediaAsset) => Promise<void>;
  onCopyShareLink: (asset: WorkspaceMediaAsset) => Promise<boolean>;
  onRequestDelete: (asset: WorkspaceMediaAsset) => void;
}

function formatBadgeModelLabel(asset: WorkspaceMediaAsset): string {
  const model = asset.modelUsed?.toLowerCase() ?? "";
  if (model.includes("flux-1") || model.includes("flux.1")) return "FLUX 1";
  if (model.includes("flux-2") || model.includes("flux.2")) return "FLUX 2";
  if (model.includes("wan-2.2") || model.includes("wan2.2")) return "Wan 2.2";
  if (model.includes("wan-2.1") || model.includes("wan2.1")) return "Wan 2.1";
  if (model.includes("ltx")) return "LTX Video";
  return formatProviderName(asset.providerUsed);
}

function formatVideoFormatLabel(mimeType: string | null | undefined): string {
  const normalized = mimeType?.toLowerCase().split(";")[0]?.trim() ?? "";
  if (normalized === "video/webm") return "WEBM";
  if (normalized === "video/quicktime") return "MOV";
  return "MP4";
}

function formatAspectLabel(asset: WorkspaceMediaAsset): string | null {
  if (asset.width && asset.height && asset.width > 0 && asset.height > 0) {
    const ratio = asset.width / asset.height;
    if (Math.abs(ratio - 16 / 9) < 0.08) return "16:9";
    if (Math.abs(ratio - 9 / 16) < 0.08) return "9:16";
    if (Math.abs(ratio - 1) < 0.08) return "1:1";
    if (Math.abs(ratio - 4 / 3) < 0.08) return "4:3";
    if (Math.abs(ratio - 3 / 4) < 0.08) return "3:4";
    return `${asset.width}×${asset.height}`;
  }
  return null;
}

function buildDownloadExt(asset: WorkspaceMediaAsset): string {
  const normalizedMime = asset.mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  if (normalizedMime === "video/mp4") return "mp4";
  if (normalizedMime === "video/webm") return "webm";
  if (normalizedMime === "video/quicktime") return "mov";
  if (normalizedMime === "image/jpeg" || normalizedMime === "image/jpg") return "jpg";
  if (normalizedMime === "image/webp") return "webp";
  if (normalizedMime === "image/gif") return "gif";
  return normalizedMime.startsWith("video/") ? "mp4" : "png";
}

function stripLeadingSlashCommand(prompt: string): string {
  return prompt.trim().replace(/^\/(?:video|animate|imagine)\s+/i, "").trim();
}

function buildRegenerateHref(asset: WorkspaceMediaAsset): string {
  const cleaned = asset.prompt ? stripLeadingSlashCommand(asset.prompt) : "";
  if (asset.sourceAssetId) {
    const draft = cleaned ? `/animate ${cleaned}` : "/animate ";
    return `/?animate=${encodeURIComponent(asset.sourceAssetId)}&draft=${encodeURIComponent(draft)}`;
  }
  const draft = cleaned ? `/video ${cleaned}` : "/video ";
  return `/?draft=${encodeURIComponent(draft)}`;
}

export function GalleryCard({
  asset,
  index,
  compact,
  isAdmin,
  canAnimate,
  isShowcaseMode,
  retentionHours,
  lowDataMode,
  videoHoverAutoplay,
  videoLoop,
  effectiveReducedMotion,
  nowMs,
  onOpenLightbox,
  onTogglePin,
  onCopyShareLink,
  onRequestDelete,
}: GalleryCardProps) {
  const [pinBusy, setPinBusy] = React.useState(false);
  const [shareBusy, setShareBusy] = React.useState(false);
  const [shareCopied, setShareCopied] = React.useState(false);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const shareTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  const deferredClass = index >= 8 ? "gallery-card-deferred" : "";
  const isVideo = asset.type === "video";
  const isExpired = asset.status === "expired";
  const src = asset.url || asset.dataUrl || "";

  const handlePinClick = async () => {
    if (!isAdmin || isShowcaseMode || pinBusy) return;
    setPinBusy(true);
    try {
      await onTogglePin(asset);
    } finally {
      setPinBusy(false);
    }
  };

  const handleShareClick = async () => {
    if ((!isAdmin && !isShowcaseMode) || shareBusy) return;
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

  const handleDownload = () => {
    if (!src) return;
    const ext = buildDownloadExt(asset);
    const a = document.createElement("a");
    a.href = src;
    a.download = `slashstudio-${asset.id}.${ext}`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  // --- Expired Video Placeholder Card ---
  if (isExpired) {
    const cleanPrompt = asset.prompt ? stripLeadingSlashCommand(asset.prompt) : "";
    const policyLabel =
      typeof retentionHours === "number" ? `${retentionHours}h policy` : "Retention policy";
    return (
      <article
        data-asset-id={asset.id}
        data-expired="true"
        className={`flex flex-col justify-between rounded-lg border border-border bg-panel ${
          compact ? "min-h-[200px] p-3" : "min-h-[244px] p-4"
        } ${deferredClass}`}
      >
        <div className="my-auto flex flex-col items-center gap-2 py-2 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
            <Clock className="h-[18px] w-[18px]" strokeWidth={1.5} />
          </div>
          <p className="text-[13px] font-medium text-foreground">
            Video expired to save storage
          </p>
          {cleanPrompt && (
            <p
              title={cleanPrompt}
              className="line-clamp-2 max-w-[26ch] font-mono text-[11px] leading-relaxed text-muted-foreground"
            >
              {cleanPrompt}
            </p>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[11px] text-muted-foreground">
              {policyLabel}
            </span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onRequestDelete(asset)}
                aria-label="Remove expired record"
                title="Remove expired record"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>
          <Link
            href={buildRegenerateHref(asset)}
            className="inline-flex items-center gap-1.5 rounded border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.6} />
            <span>Re-generate</span>
          </Link>
        </div>
      </article>
    );
  }

  const badgeModel = formatBadgeModelLabel(asset);
  const aspectLabel = formatAspectLabel(asset);
  const metaFormatLabel = isVideo
    ? [aspectLabel, formatVideoFormatLabel(asset.mimeType)]
        .filter(Boolean)
        .join(" • ")
    : (aspectLabel ?? "IMG");
  const expiryText =
    isVideo && !asset.isPinned && !asset.isShowcase && !asset.shareSlug && asset.expiresAt
      ? formatExpiryCountdown(asset.expiresAt, nowMs)
      : null;
  const allowHoverPlay =
    isVideo && !lowDataMode && videoHoverAutoplay && !effectiveReducedMotion;
  const mediaHeightClass = compact ? "h-36" : "h-48";

  return (
    <article
      data-asset-id={asset.id}
      data-asset-type={asset.type}
      className={`group flex flex-col overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-muted-foreground/40 ${deferredClass}`}
    >
      {/* Media Viewport */}
      <div
        className={`relative w-full shrink-0 overflow-hidden ${mediaHeightClass} ${
          isVideo ? "bg-black" : "bg-background"
        }`}
        onPointerEnter={() => {
          if (allowHoverPlay && videoRef.current) {
            void videoRef.current.play().catch(() => {});
          }
        }}
        onPointerLeave={() => {
          if (allowHoverPlay && videoRef.current) {
            videoRef.current.pause();
            if (videoRef.current.currentTime > 0) {
              videoRef.current.currentTime = 0;
            }
          }
        }}
      >
        <button
          type="button"
          onClick={() => onOpenLightbox(asset)}
          aria-label={
            isVideo
              ? `Play video: ${asset.prompt ?? asset.id}`
              : `View image: ${asset.prompt ?? asset.id}`
          }
          className="block h-full w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {isVideo ? (
            lowDataMode ? (
              asset.posterUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={asset.posterUrl}
                  alt={asset.prompt ?? "Video poster frame"}
                  loading={index >= 8 ? "lazy" : "eager"}
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-panel text-muted-foreground">
                  <Film className="h-6 w-6 opacity-70" strokeWidth={1.5} />
                  <span className="font-mono text-[10px] uppercase tracking-wider opacity-75">
                    Poster Saver
                  </span>
                </div>
              )
            ) : (
              <video
                ref={videoRef}
                src={src}
                poster={asset.posterUrl ?? undefined}
                width={asset.width ?? 640}
                height={asset.height ?? 360}
                preload={index >= 8 && asset.posterUrl ? "none" : "metadata"}
                muted
                playsInline
                loop={videoLoop}
                className="h-full w-full object-cover"
              />
            )
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={src}
              alt={asset.prompt ?? "Generated image"}
              loading={index >= 8 ? "lazy" : "eager"}
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
          )}

          {isVideo && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/10"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white backdrop-blur-sm transition-transform group-hover:scale-105">
                <Play className="ml-0.5 h-4 w-4" fill="currentColor" strokeWidth={1.5} />
              </span>
            </span>
          )}
        </button>

        {/* Top-left model/provider badge */}
        <span className="pointer-events-none absolute left-2 top-2 rounded border border-white/10 bg-[#0B0C0E]/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F3F4F6] backdrop-blur-sm">
          {badgeModel}
        </span>

        {/* Top-right status / Pin control */}
        <div className="absolute right-2 top-2 flex items-center gap-1.5">
          {asset.shareSlug ? (
            <span className="pointer-events-none rounded bg-primary/90 px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground backdrop-blur-sm">
              {asset.isPinned ? "Pinned • Shared" : "Shared"}
            </span>
          ) : expiryText ? (
            <span className="pointer-events-none inline-flex items-center gap-1 rounded border border-status-warning/40 bg-status-warning/20 px-1.5 py-0.5 font-mono text-[10px] font-medium text-status-warning backdrop-blur-sm tabular-nums">
              {expiryText}
            </span>
          ) : isVideo && asset.isPinned ? (
            <span className="pointer-events-none rounded border border-primary/50 bg-accent/90 px-1.5 py-0.5 text-[10px] font-medium text-accent-foreground backdrop-blur-sm">
              Pinned
            </span>
          ) : null}

          {!isVideo && isAdmin && !isShowcaseMode && (
            <button
              type="button"
              disabled={pinBusy}
              onClick={() => void handlePinClick()}
              aria-pressed={asset.isPinned}
              aria-label={asset.isPinned ? "Unpin image" : "Pin image"}
              title={asset.isPinned ? "Unpin image" : "Pin image"}
              className={`inline-flex h-6 w-6 items-center justify-center rounded border backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${
                asset.isPinned
                  ? "border-primary/70 bg-primary text-primary-foreground"
                  : "border-white/15 bg-[#0B0C0E]/75 text-[#D1D5DB] hover:bg-[#0B0C0E]/95 hover:text-white"
              }`}
            >
              <Pin
                className="h-3 w-3"
                strokeWidth={1.7}
                fill={asset.isPinned ? "currentColor" : "none"}
              />
            </button>
          )}

          {!isVideo && isShowcaseMode && asset.isPinned && !asset.shareSlug && (
            <span className="pointer-events-none rounded border border-primary/40 bg-accent/90 px-1.5 py-0.5 text-[10px] font-medium text-accent-foreground backdrop-blur-sm">
              Pinned
            </span>
          )}
        </div>

        {/* Bottom-left duration pill for videos */}
        {isVideo && asset.durationSec !== null && (
          <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white tabular-nums backdrop-blur-sm">
            {formatElapsedSeconds(asset.durationSec)}
          </span>
        )}
      </div>

      {/* Footer Actions */}
      <div className="mt-auto flex items-center justify-between gap-1.5 border-t border-border p-2">
        {/* Left primary slot */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {!isVideo && canAnimate ? (
            <>
              <Link
                href={`/?animate=${encodeURIComponent(asset.id)}`}
                className="inline-flex shrink-0 items-center gap-1 rounded bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Sparkles className="h-3 w-3" strokeWidth={1.6} />
                <span>Animate</span>
              </Link>
              {asset.shareUrl && (
                <Link
                  href={asset.shareUrl}
                  title={`Open shared page ${asset.shareUrl}`}
                  className="truncate font-mono text-[10.5px] text-muted-foreground transition-colors hover:text-primary"
                >
                  {asset.shareUrl}
                </Link>
              )}
            </>
          ) : asset.shareUrl ? (
            <Link
              href={asset.shareUrl}
              title={`Open shared page ${asset.shareUrl}`}
              className="block truncate font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary"
            >
              {asset.shareUrl}
            </Link>
          ) : (
            <span className="block truncate font-mono text-[11px] text-muted-foreground tabular-nums">
              {metaFormatLabel}
            </span>
          )}
        </div>

        {/* Right icon actions */}
        <div className="flex shrink-0 items-center gap-0.5">
          {isVideo && isAdmin && !isShowcaseMode && (
            <button
              type="button"
              disabled={pinBusy}
              onClick={() => void handlePinClick()}
              aria-pressed={asset.isPinned}
              aria-label={asset.isPinned ? "Unpin video" : "Pin video"}
              title={
                asset.isPinned
                  ? "Unpin video (allows expiry policy)"
                  : "Pin video (keep forever)"
              }
              className={`inline-flex h-7 w-7 items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${
                asset.isPinned
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              <Pin
                className="h-3.5 w-3.5"
                strokeWidth={1.5}
                fill={asset.isPinned ? "currentColor" : "none"}
              />
            </button>
          )}

          {(isAdmin || isShowcaseMode) && (
            <button
              type="button"
              disabled={shareBusy}
              onClick={() => void handleShareClick()}
              aria-label="Copy share link"
              title="Copy share link"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              {shareCopied ? (
                <Check className="h-3.5 w-3.5 text-status-ready" strokeWidth={1.75} />
              ) : (
                <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download media"
            title="Download"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>

          {isAdmin && !isShowcaseMode && (
            <button
              type="button"
              onClick={() => onRequestDelete(asset)}
              aria-label="Delete media"
              title="Delete"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
