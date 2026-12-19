"use client";

import * as React from "react";
import {
  Check,
  Clock,
  Download,
  Film,
  Link2,
  Pin,
  Play,
  Sparkles,
} from "lucide-react";
import type { UserSettings } from "@/lib/settings/types";
import {
  formatExpiryCountdown,
  formatProviderName,
} from "@/lib/workspace/byok-client";
import type { WorkspaceMediaAsset } from "./types";

interface MediaCardProps {
  asset: WorkspaceMediaAsset;
  flagsJson?: string | null;
  isAdmin: boolean;
  isShowcase?: boolean;
  settings: UserSettings;
  effectiveReducedMotion: boolean;
  nowMs: number;
  onAnimate: (asset: WorkspaceMediaAsset) => void;
  onTogglePin: (asset: WorkspaceMediaAsset) => Promise<void>;
  onCopyShareLink: (asset: WorkspaceMediaAsset) => Promise<boolean>;
  onOpenLightbox: (asset: WorkspaceMediaAsset) => void;
}

function getAssetSourceUrl(asset: WorkspaceMediaAsset): string {
  return asset.url || asset.dataUrl || "";
}

function parseStepsFromFlags(flagsJson: string | null | undefined): number | null {
  if (!flagsJson) return null;
  try {
    const parsed = JSON.parse(flagsJson) as { steps?: unknown };
    return typeof parsed.steps === "number" ? parsed.steps : null;
  } catch {
    return null;
  }
}

export function MediaCard({
  asset,
  flagsJson,
  isAdmin,
  isShowcase = false,
  settings,
  effectiveReducedMotion,
  nowMs,
  onAnimate,
  onTogglePin,
  onCopyShareLink,
  onOpenLightbox,
}: MediaCardProps) {
  const [pinBusy, setPinBusy] = React.useState(false);
  const [shareCopied, setShareCopied] = React.useState(false);
  const [shareBusy, setShareBusy] = React.useState(false);
  const [streamRequested, setStreamRequested] = React.useState(false);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const shareTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  const src = getAssetSourceUrl(asset);
  const isVideo = asset.type === "video";
  const isExpired = asset.status === "expired";
  const showLowDataPoster = isVideo && settings.lowDataMode && !streamRequested;
  const allowHoverPlay =
    isVideo &&
    !showLowDataPoster &&
    settings.videoHoverAutoplay &&
    !effectiveReducedMotion;

  const expiryText =
    isVideo &&
    !isExpired &&
    !asset.isPinned &&
    !asset.isShowcase &&
    asset.expiresAt
      ? formatExpiryCountdown(asset.expiresAt, nowMs)
      : null;

  const steps = parseStepsFromFlags(flagsJson);
  const providerMetaParts = [
    formatProviderName(asset.providerUsed),
    steps ? `${steps} steps` : null,
    asset.width && asset.height ? `${asset.width}×${asset.height}` : null,
  ].filter(Boolean);

  const handlePinClick = async () => {
    if (!isAdmin || isShowcase || pinBusy) return;
    setPinBusy(true);
    try {
      await onTogglePin(asset);
    } finally {
      setPinBusy(false);
    }
  };

  const handleShareClick = async () => {
    if ((!isAdmin && !isShowcase) || shareBusy) return;
    setShareBusy(true);
    try {
      const copied = await onCopyShareLink(asset);
      if (copied) {
        if (shareTimerRef.current !== null) {
          window.clearTimeout(shareTimerRef.current);
        }
        setShareCopied(true);
        shareTimerRef.current = window.setTimeout(() => {
          shareTimerRef.current = null;
          setShareCopied(false);
        }, 2000);
      }
    } finally {
      setShareBusy(false);
    }
  };

  const handleDownload = () => {
    if (!src) return;
    const normalizedMime = asset.mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
    const ext =
      normalizedMime === "video/mp4"
        ? "mp4"
        : normalizedMime === "video/webm"
          ? "webm"
          : normalizedMime === "video/quicktime"
            ? "mov"
            : normalizedMime === "image/jpeg" || normalizedMime === "image/jpg"
              ? "jpg"
              : normalizedMime === "image/webp"
                ? "webp"
                : normalizedMime === "image/gif"
                  ? "gif"
                  : normalizedMime.startsWith("video/")
                    ? "mp4"
                    : "png";
    const anchor = document.createElement("a");
    anchor.href = src;
    anchor.download = `slashstudio-${asset.id}.${ext}`;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const handleVideoMouseEnter = () => {
    if (!allowHoverPlay || !videoRef.current) return;
    videoRef.current.muted = true;
    void videoRef.current.play().catch(() => {});
  };

  const handleVideoMouseLeave = () => {
    if (!allowHoverPlay || !videoRef.current) return;
    videoRef.current.pause();
  };

  if (isExpired) {
    return (
      <article className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-panel px-4 py-10 text-center">
          <Clock className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} />
          <p className="text-sm font-medium text-foreground">
            Video expired to save storage
          </p>
          <p className="max-w-md text-xs text-muted-foreground">
            Unpinned videos are automatically cleared based on your retention
            setting. Pin videos or copy a share link to keep them permanently.
          </p>
          {asset.prompt && (
            <p className="mt-1 max-w-lg rounded border border-border bg-card px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
              {asset.prompt}
            </p>
          )}
        </div>
      </article>
    );
  }

  return (
    <article
      id={`asset-${asset.id}`}
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3"
    >
      {/* Visual Frame */}
      <div className="relative overflow-hidden rounded-md border border-border bg-panel">
        {isVideo ? (
          showLowDataPoster ? (
            <button
              type="button"
              onClick={() => setStreamRequested(true)}
              aria-label="Stream video"
              className="group relative flex aspect-video w-full items-center justify-center bg-panel text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {asset.posterUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={asset.posterUrl}
                  alt={asset.prompt ?? "Video poster frame"}
                  className="h-full w-full object-cover opacity-90 transition-opacity group-hover:opacity-100"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-muted-foreground">
                  <Film className="h-7 w-7" strokeWidth={1.5} />
                  <span className="font-mono text-xs">
                    Low-Data Poster Mode
                  </span>
                </div>
              )}
              <span className="absolute inset-0 flex items-center justify-center bg-black/35 transition-colors group-hover:bg-black/25">
                <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-black/75 px-4 py-2 text-xs font-medium text-white shadow-lg">
                  <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} />
                  <span>Click to stream MP4</span>
                </span>
              </span>
            </button>
          ) : (
            <video
              ref={videoRef}
              src={src}
              poster={asset.posterUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              loop={settings.videoLoop}
              onMouseEnter={handleVideoMouseEnter}
              onMouseLeave={handleVideoMouseLeave}
              className="max-h-[460px] w-full bg-black object-contain"
            />
          )
        ) : (
          <button
            type="button"
            onClick={() => onOpenLightbox(asset)}
            aria-label="Inspect generated image"
            className="block w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={asset.prompt ?? "Generated image"}
              loading="lazy"
              className="max-h-[500px] w-full object-contain bg-panel"
            />
          </button>
        )}

        {/* Top-left Amber Expiry Badge for unpinned active videos */}
        {expiryText && (
          <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-[6px] border border-status-warning/50 bg-[#472A00]/90 px-2 py-0.5 font-mono text-[11px] font-medium text-[#FFDDB8]">
            <Clock className="h-3 w-3" strokeWidth={1.5} />
            {expiryText}
          </span>
        )}
      </div>

      {/* Action Footer matching Stitch design */}
      <footer className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {!isShowcase && !isVideo && (
            <button
              type="button"
              onClick={() => onAnimate(asset)}
              className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Sparkles className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Animate</span>
            </button>
          )}

          {!isShowcase && isAdmin && (
            <button
              type="button"
              disabled={pinBusy}
              onClick={() => void handlePinClick()}
              aria-label={asset.isPinned ? "Unpin asset" : "Pin asset"}
              aria-pressed={asset.isPinned}
              title={
                asset.isPinned
                  ? "Pinned — protected from expiry"
                  : "Pin to prevent expiry"
              }
              className={`inline-flex h-8 w-8 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                asset.isPinned
                  ? "border-primary/60 bg-accent text-accent-foreground"
                  : "border-border bg-panel text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              <Pin
                className="h-3.5 w-3.5"
                strokeWidth={1.5}
                fill={asset.isPinned ? "currentColor" : "none"}
              />
            </button>
          )}

          {(isShowcase || isAdmin) && (
            <button
              type="button"
              disabled={shareBusy}
              onClick={() => void handleShareClick()}
              aria-label="Copy share link"
              title={shareCopied ? "Share link copied!" : "Copy Share Link"}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded border px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                shareCopied
                  ? "border-status-ready/60 bg-panel text-status-ready"
                  : "border-border bg-panel text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              {shareCopied ? (
                <>
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span className="text-[11px] font-medium">Copied</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  {isShowcase && (
                    <span className="text-[12px] font-medium">
                      Copy Share Link
                    </span>
                  )}
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            aria-label={isVideo ? "Download video" : "Download image"}
            title="Download"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            {isShowcase && (
              <span className="text-[12px] font-medium">
                {(() => {
                  if (!isVideo) return "Download";
                  const normalizedMime =
                    asset.mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
                  if (normalizedMime === "video/webm") return "Download WebM";
                  if (normalizedMime === "video/quicktime") return "Download MOV";
                  return "Download MP4";
                })()}
              </span>
            )}
          </button>
        </div>

        <span className="inline-flex items-center rounded-[6px] border border-border bg-panel px-2 py-1 font-mono text-[11px] text-muted-foreground">
          {providerMetaParts.length > 0
            ? providerMetaParts.join(" • ")
            : isVideo
              ? "Video"
              : "Image"}
        </span>
      </footer>
    </article>
  );
}
