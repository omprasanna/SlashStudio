"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  Info,
  Link2,
  Maximize2,
  Minimize2,
  Pause,
  Pin,
  Play,
  Repeat,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { PublicSharePayload } from "@/lib/share/service";
import {
  formatElapsedSeconds,
  formatProviderName,
} from "@/lib/workspace/byok-client";

interface PublicShareViewProps {
  share: PublicSharePayload;
  formattedDate: string;
}

interface ShareToast {
  id: number;
  tone: "success" | "info";
  message: string;
}

function getAspectRatio(
  width: number | null,
  height: number | null
): string | null {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor}`;
}

function getDownloadFormat(
  type: PublicSharePayload["type"],
  mimeType: string
): { ext: string; label: string } {
  const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  if (normalized === "video/mp4") return { ext: "mp4", label: "Download MP4" };
  if (normalized === "video/webm") return { ext: "webm", label: "Download WebM" };
  if (normalized === "video/quicktime") return { ext: "mov", label: "Download MOV" };
  if (normalized === "image/jpeg" || normalized === "image/jpg") {
    return { ext: "jpg", label: "Download JPG" };
  }
  if (normalized === "image/webp") return { ext: "webp", label: "Download WebP" };
  if (normalized === "image/gif") return { ext: "gif", label: "Download GIF" };
  return type === "video"
    ? { ext: "mp4", label: "Download MP4" }
    : { ext: "png", label: "Download PNG" };
}

function buildCommandLine(share: PublicSharePayload): string {
  const cmd = share.command ?? (share.type === "video" ? "video" : "imagine");
  const parts = [`/${cmd}`];
  const ar = share.flags?.ar ?? getAspectRatio(share.width, share.height);
  if (ar) parts.push(`--ar ${ar}`);
  if (share.flags?.style) parts.push(`--style ${share.flags.style}`);
  if (share.flags?.steps) parts.push(`--steps ${share.flags.steps}`);
  return parts.join(" ");
}

function formatProviderModelBadge(share: PublicSharePayload): string | null {
  const provider = share.providerUsed
    ? formatProviderName(share.providerUsed)
    : null;
  const model = share.modelUsed?.trim() || null;
  if (provider && model) return `${provider} • ${model}`;
  return provider ?? model;
}

export function PublicShareView({ share, formattedDate }: PublicShareViewProps) {
  const playerContainerRef = React.useRef<HTMLDivElement | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [muted, setMuted] = React.useState(true);
  const [loopEnabled, setLoopEnabled] = React.useState(true);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState<number>(share.durationSec ?? 0);

  const [linkCopied, setLinkCopied] = React.useState(false);
  const [promptCopied, setPromptCopied] = React.useState(false);
  const [toast, setToast] = React.useState<ShareToast | null>(null);

  const linkTimerRef = React.useRef<number | null>(null);
  const promptTimerRef = React.useRef<number | null>(null);
  const toastTimerRef = React.useRef<number | null>(null);
  const toastSeqRef = React.useRef(0);

  React.useEffect(() => {
    return () => {
      if (linkTimerRef.current !== null) window.clearTimeout(linkTimerRef.current);
      if (promptTimerRef.current !== null) window.clearTimeout(promptTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = React.useCallback((tone: ShareToast["tone"], message: string) => {
    toastSeqRef.current += 1;
    const id = toastSeqRef.current;
    setToast({ id, tone, message });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3200);
  }, []);

  const copyText = async (text: string): Promise<boolean> => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      return false;
    }
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const handleCopyLink = async () => {
    const sharePath = `/s/${share.slug}`;
    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${sharePath}`
        : sharePath;
    const ok = await copyText(fullUrl);
    if (ok) {
      setLinkCopied(true);
      if (linkTimerRef.current !== null) window.clearTimeout(linkTimerRef.current);
      linkTimerRef.current = window.setTimeout(() => {
        linkTimerRef.current = null;
        setLinkCopied(false);
      }, 2000);
      showToast("success", `Copied ${fullUrl}`);
    } else {
      showToast("info", `Share link: ${fullUrl}`);
    }
  };

  const handleCopyPrompt = async (text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setPromptCopied(true);
      if (promptTimerRef.current !== null) window.clearTimeout(promptTimerRef.current);
      promptTimerRef.current = window.setTimeout(() => {
        promptTimerRef.current = null;
        setPromptCopied(false);
      }, 2000);
      showToast("success", "Prompt copied to clipboard.");
    } else {
      showToast("info", "Select and copy the prompt text manually.");
    }
  };

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const toggleMute = () => {
    const el = videoRef.current;
    const next = !muted;
    setMuted(next);
    if (el) el.muted = next;
  };

  const toggleLoop = () => {
    const el = videoRef.current;
    const next = !loopEnabled;
    setLoopEnabled(next);
    if (el) el.loop = next;
  };

  const handleSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number.parseFloat(event.target.value);
    if (!Number.isFinite(nextTime)) return;
    setCurrentTime(nextTime);
    if (videoRef.current) {
      videoRef.current.currentTime = nextTime;
    }
  };

  const isVideo = share.type === "video";

  React.useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, []);

  React.useEffect(() => {
    if (!isVideo) return;
    const el = videoRef.current;
    if (!el || el.readyState < 1) return;
    const rafId = window.requestAnimationFrame(() => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isVideo, share.mediaUrl]);

  const handleFullscreen = () => {
    if (typeof document !== "undefined" && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
      return;
    }
    const container = playerContainerRef.current;
    if (container?.requestFullscreen) {
      void container.requestFullscreen().catch(() => {});
      return;
    }
    const videoEl = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    videoEl?.webkitEnterFullscreen?.();
  };

  const downloadMeta = getDownloadFormat(share.type, share.mimeType);
  const downloadFilename = `slashstudio-${share.slug}.${downloadMeta.ext}`;
  const commandLine = buildCommandLine(share);
  const providerModelBadge = formatProviderModelBadge(share);
  const effectiveDuration = duration > 0 ? duration : 0;
  const progressPercent =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100))
      : 0;

  const hasPromptComparison = Boolean(
    share.showPrompt &&
      share.enhancedPrompt &&
      share.originalPrompt &&
      share.enhancedPrompt !== share.originalPrompt
  );
  const primaryPromptText = share.showPrompt
    ? (share.enhancedPrompt ?? share.originalPrompt ?? share.prompt ?? null)
    : null;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* 1. Minimal Top Navigation Bar (56px height) */}
      <header className="sticky top-0 z-20 flex h-14 w-full shrink-0 items-center justify-between gap-3 border-b border-border bg-panel px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-sm bg-primary font-mono text-xs font-semibold text-primary-foreground">
            /
          </span>
          <span className="text-[14px] font-medium tracking-tight text-foreground">
            SlashStudio
          </span>
        </Link>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded border border-border bg-card px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>Open Studio</span>
          </Link>

          <a
            href={share.mediaUrl}
            download={downloadFilename}
            className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            <span>{downloadMeta.label}</span>
          </a>
        </div>
      </header>

      {/* 2. Centered Main Showcase Column (max-width 960px) */}
      <main className="mx-auto flex w-full max-w-[960px] flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <h1 className="sr-only">
          Shared {isVideo ? "video" : "image"}
          {primaryPromptText ? `: ${primaryPromptText.slice(0, 80)}` : ""} — SlashStudio
        </h1>
        {/* Non-blocking Confirmation Toast */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-[12px] ${
              toast.tone === "success"
                ? "border-status-ready/40 bg-status-ready/10 text-status-ready"
                : "border-primary/40 bg-accent text-accent-foreground"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {toast.tone === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              ) : (
                <Info className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              )}
              <span className="truncate">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 opacity-80 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
        )}

        {/* Hero Media Stage */}
        <section
          aria-label={isVideo ? "Shared video player" : "Shared image viewer"}
          className="relative overflow-hidden rounded-xl border border-border bg-panel"
        >
          {share.isPinned && (
            <span className="pointer-events-none absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-primary/60 bg-accent/95 px-3 py-1 font-mono text-[11px] font-medium text-accent-foreground backdrop-blur-sm">
              <Pin className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
              <span>Pinned Share</span>
            </span>
          )}

          {isVideo ? (
            <div
              ref={playerContainerRef}
              className={`flex flex-col bg-black ${
                isFullscreen ? "h-full w-full" : ""
              }`}
            >
              <div
                className={`relative flex w-full items-center justify-center bg-background ${
                  isFullscreen ? "min-h-0 flex-1 bg-black" : "aspect-video"
                }`}
              >
                <video
                  ref={videoRef}
                  src={share.mediaUrl}
                  poster={share.posterUrl ?? undefined}
                  width={share.width ?? 1280}
                  height={share.height ?? 720}
                  preload="metadata"
                  playsInline
                  muted={muted}
                  loop={loopEnabled}
                  onClick={togglePlay}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    if (Number.isFinite(el.duration) && el.duration > 0) {
                      setDuration(el.duration);
                    }
                  }}
                  onDurationChange={(e) => {
                    const el = e.currentTarget;
                    if (Number.isFinite(el.duration) && el.duration > 0) {
                      setDuration(el.duration);
                    }
                  }}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
                  className={`${
                    isFullscreen ? "h-full max-h-full" : "h-full max-h-[70dvh]"
                  } w-full cursor-pointer object-contain`}
                />
                {!isPlaying && (
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label="Play video"
                    className="absolute flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white backdrop-blur-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Play className="ml-0.5 h-6 w-6" fill="currentColor" strokeWidth={1.5} />
                  </button>
                )}
              </div>

              {/* Minimal Custom Player Controls matching Stitch */}
              <div className="flex shrink-0 items-center gap-3 border-t border-border bg-panel px-4 py-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? "Pause video" : "Play video"}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-primary text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4" strokeWidth={1.6} />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4" strokeWidth={1.6} />
                  )}
                </button>

                {/* Scrub Bar */}
                <div className="flex flex-1 items-center gap-3">
                  <div className="relative flex h-6 flex-1 items-center">
                    <input
                      type="range"
                      min={0}
                      max={effectiveDuration > 0 ? effectiveDuration : 1}
                      step={0.05}
                      value={Math.min(currentTime, effectiveDuration > 0 ? effectiveDuration : 1)}
                      disabled={effectiveDuration <= 0}
                      onChange={handleSeek}
                      aria-label="Seek video timeline"
                      className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none h-1.5 w-full overflow-hidden rounded-full bg-card peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-panel"
                    >
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">
                    {formatElapsedSeconds(currentTime)} /{" "}
                    {formatElapsedSeconds(effectiveDuration)}
                  </span>
                </div>

                {/* Mute, Loop, Fullscreen */}
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? "Unmute audio" : "Mute audio"}
                    aria-pressed={muted}
                    title={muted ? "Unmute" : "Mute"}
                    className="inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {muted ? (
                      <VolumeX className="h-4 w-4" strokeWidth={1.5} />
                    ) : (
                      <Volume2 className="h-4 w-4" strokeWidth={1.5} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={toggleLoop}
                    aria-label="Loop video"
                    aria-pressed={loopEnabled}
                    title={loopEnabled ? "Loop enabled" : "Loop disabled"}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      loopEnabled
                        ? "border-primary/60 bg-accent text-accent-foreground"
                        : "border-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                    }`}
                  >
                    <Repeat className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={handleFullscreen}
                    aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    className="inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="h-4 w-4" strokeWidth={1.5} />
                    ) : (
                      <Maximize2 className="h-4 w-4" strokeWidth={1.5} />
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-center bg-background">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={share.mediaUrl}
                alt={primaryPromptText ?? "Shared image"}
                className="max-h-[75dvh] w-full object-contain"
              />
            </div>
          )}
        </section>

        {/* Metadata & Collapsible Prompt Details Card */}
        <section
          aria-label="Generation metadata and prompt"
          className="flex flex-col gap-4 rounded-lg border border-border bg-panel p-5 sm:p-6"
        >
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded-sm border border-border bg-card px-2.5 py-1 font-mono text-[12px] text-foreground">
                {commandLine}
              </code>
              {providerModelBadge && (
                <span className="inline-flex items-center rounded-sm border border-border bg-card px-2.5 py-1 font-mono text-[12px] text-muted-foreground">
                  {providerModelBadge}
                </span>
              )}
              <span className="font-mono text-[12px] text-muted-foreground">
                {formattedDate}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded border px-3 py-1.5 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                linkCopied
                  ? "border-status-ready/50 bg-status-ready/10 text-status-ready"
                  : "border-border bg-card text-foreground hover:bg-surface-hover"
              }`}
            >
              {linkCopied ? (
                <>
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Link2
                    className="h-3.5 w-3.5 text-muted-foreground"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>Copy Link</span>
                </>
              )}
            </button>
          </div>

          {/* Collapsible Prompt Comparison (native <details> for Find-in-page + a11y) */}
          {primaryPromptText && (
            <details open className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-left text-[14px] font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <span>Prompt Details</span>
                <ChevronDown
                  className="h-4 w-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </summary>

              <div className="mt-3 flex flex-col gap-3">
                {hasPromptComparison ? (
                  <>
                    <div className="flex flex-col gap-2 rounded-md border border-border bg-card p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-accent-foreground">
                          Enhanced Prompt
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyPrompt(share.enhancedPrompt!)
                          }
                          className="inline-flex items-center gap-1.5 rounded border border-border bg-panel px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {promptCopied ? (
                            <>
                              <Check className="h-3 w-3 text-status-ready" strokeWidth={1.75} />
                              <span className="text-status-ready">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" strokeWidth={1.5} />
                              <span>Copy Prompt</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-foreground text-pretty">
                        {share.enhancedPrompt}
                      </p>
                    </div>

                    <div className="flex flex-col gap-1.5 rounded-md border border-border bg-background p-3.5">
                      <span className="text-[12px] font-medium text-muted-foreground">
                        Original Prompt
                      </span>
                      <p className="whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-muted-foreground">
                        {share.originalPrompt}
                      </p>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col gap-2 rounded-md border border-border bg-card p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-muted-foreground">
                        Prompt
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyPrompt(primaryPromptText)}
                        className="inline-flex items-center gap-1.5 rounded border border-border bg-panel px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {promptCopied ? (
                          <>
                            <Check className="h-3 w-3 text-status-ready" strokeWidth={1.75} />
                            <span className="text-status-ready">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" strokeWidth={1.5} />
                            <span>Copy Prompt</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-foreground text-pretty">
                      {primaryPromptText}
                    </p>
                  </div>
                )}
              </div>
            </details>
          )}
        </section>
      </main>

      {/* 3. Minimal Centered Footer */}
      <footer className="w-full border-t border-border bg-background px-4 py-6 text-center text-[13px] text-muted-foreground sm:px-6">
        <p>
          Generated with SlashStudio — Self-Hosted Multimodal AI Studio ·{" "}
          <Link
            href="/"
            className="rounded text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Explore Showcase
          </Link>
        </p>
      </footer>
    </div>
  );
}
