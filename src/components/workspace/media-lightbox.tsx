"use client";

import * as React from "react";
import { Check, Download, Link2, Pin, Sparkles, Star, Trash2, X } from "lucide-react";
import { formatProviderName } from "@/lib/workspace/byok-client";
import type { WorkspaceMediaAsset } from "./types";

interface MediaLightboxProps {
  asset: WorkspaceMediaAsset | null;
  isAdmin: boolean;
  isShowcase?: boolean;
  canAnimate?: boolean;
  videoLoop: boolean;
  onClose: () => void;
  onAnimate: (asset: WorkspaceMediaAsset) => void;
  onTogglePin: (asset: WorkspaceMediaAsset) => Promise<void>;
  onCopyShareLink: (asset: WorkspaceMediaAsset) => Promise<boolean>;
  onToggleShowcase?: (asset: WorkspaceMediaAsset) => Promise<void>;
  onRequestDelete?: (asset: WorkspaceMediaAsset) => void;
}

export function MediaLightbox({
  asset,
  isAdmin,
  isShowcase = false,
  canAnimate,
  videoLoop,
  onClose,
  onAnimate,
  onTogglePin,
  onCopyShareLink,
  onToggleShowcase,
  onRequestDelete,
}: MediaLightboxProps) {
  const dialogRef = React.useRef<HTMLDialogElement | null>(null);
  const titleId = React.useId();
  const [pinBusy, setPinBusy] = React.useState(false);
  const [showcaseBusy, setShowcaseBusy] = React.useState(false);
  const [shareBusy, setShareBusy] = React.useState(false);
  const [copiedAssetId, setCopiedAssetId] = React.useState<string | null>(null);
  const shareTimerRef = React.useRef<number | null>(null);
  const shareCopied = Boolean(asset && copiedAssetId === asset.id);

  React.useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (asset) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [asset]);

  // Fallback click-outside dismissal for browsers without native `closedby="any"`
  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if ("closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  const showAnimate = canAnimate ?? !isShowcase;
  const src = asset ? asset.url || asset.dataUrl || "" : "";

  const handleDownload = () => {
    if (!asset || !src) return;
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
    const a = document.createElement("a");
    a.href = src;
    a.download = `slashstudio-${asset.id}.${ext}`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleTogglePin = async () => {
    if (!asset || !isAdmin || isShowcase || pinBusy) return;
    setPinBusy(true);
    try {
      await onTogglePin(asset);
    } finally {
      setPinBusy(false);
    }
  };

  const handleToggleShowcase = async () => {
    if (!asset || !isAdmin || isShowcase || !onToggleShowcase || showcaseBusy) {
      return;
    }
    setShowcaseBusy(true);
    try {
      await onToggleShowcase(asset);
    } finally {
      setShowcaseBusy(false);
    }
  };

  const handleShare = async () => {
    if (!asset || (!isAdmin && !isShowcase) || shareBusy) return;
    const targetAssetId = asset.id;
    setShareBusy(true);
    try {
      const ok = await onCopyShareLink(asset);
      if (ok) {
        if (shareTimerRef.current !== null) {
          window.clearTimeout(shareTimerRef.current);
        }
        setCopiedAssetId(targetAssetId);
        shareTimerRef.current = window.setTimeout(() => {
          shareTimerRef.current = null;
          setCopiedAssetId((curr) => (curr === targetAssetId ? null : curr));
        }, 1800);
      }
    } finally {
      setShareBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = "";
        }
        onClose();
      }}
      {...({ closedby: "any" } as Record<string, string>)}
      className="m-auto max-h-[90dvh] w-[min(94vw,960px)] overflow-hidden rounded-xl border border-border bg-panel p-0 text-foreground shadow-2xl open:flex open:flex-col"
    >
      {asset && (
        <>
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <h2
                id={titleId}
                className="truncate text-sm font-semibold text-foreground"
              >
                {asset.type === "video" ? "Generated Video" : "Generated Image"}
              </h2>
              <p className="font-mono text-[11px] text-muted-foreground">
                {formatProviderName(asset.providerUsed)}
                {asset.modelUsed ? ` • ${asset.modelUsed}` : ""}
                {asset.width && asset.height
                  ? ` • ${asset.width}×${asset.height}`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              autoFocus
              onClick={() => dialogRef.current?.close()}
              aria-label="Close lightbox"
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-border bg-card text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background p-4">
            {asset.type === "video" ? (
              <video
                src={src}
                poster={asset.posterUrl ?? undefined}
                width={asset.width ?? 640}
                height={asset.height ?? 360}
                controls
                playsInline
                loop={videoLoop}
                className="max-h-[65dvh] max-w-full rounded-md border border-border bg-black"
              />
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={src}
                alt={asset.prompt ?? "Generated image preview"}
                className="max-h-[65dvh] max-w-full rounded-md border border-border object-contain"
              />
            )}
          </div>

          <div className="flex flex-col gap-3 border-t border-border bg-panel px-4 py-3">
            {asset.prompt && (
              <p className="line-clamp-3 font-mono text-xs text-muted-foreground">
                {asset.prompt}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {showAnimate && asset.type !== "video" && (
                  <button
                    type="button"
                    onClick={() => {
                      onAnimate(asset);
                      dialogRef.current?.close();
                    }}
                    className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                  >
                    <Sparkles className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>One-Click Animate</span>
                  </button>
                )}

                {!isShowcase && isAdmin && (
                  <button
                    type="button"
                    disabled={pinBusy}
                    onClick={() => void handleTogglePin()}
                    aria-pressed={asset.isPinned}
                    className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-60 ${
                      asset.isPinned
                        ? "border-primary/60 bg-accent text-accent-foreground"
                        : "border-border bg-card text-foreground hover:bg-surface-hover"
                    }`}
                  >
                    <Pin
                      className="h-3.5 w-3.5"
                      strokeWidth={1.5}
                      fill={asset.isPinned ? "currentColor" : "none"}
                    />
                    <span>{asset.isPinned ? "Pinned" : "Pin"}</span>
                  </button>
                )}

                {!isShowcase && isAdmin && onToggleShowcase && (
                  <button
                    type="button"
                    disabled={showcaseBusy}
                    onClick={() => void handleToggleShowcase()}
                    aria-pressed={asset.isShowcase}
                    className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-60 ${
                      asset.isShowcase
                        ? "border-primary/60 bg-accent text-accent-foreground"
                        : "border-border bg-card text-foreground hover:bg-surface-hover"
                    }`}
                  >
                    <Star
                      className="h-3.5 w-3.5"
                      strokeWidth={1.5}
                      fill={asset.isShowcase ? "currentColor" : "none"}
                    />
                    <span>{asset.isShowcase ? "In Showcase" : "Showcase"}</span>
                  </button>
                )}

                {(isShowcase || isAdmin) && (
                  <button
                    type="button"
                    disabled={shareBusy}
                    onClick={() => void handleShare()}
                    className="inline-flex items-center gap-1.5 rounded border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-60"
                  >
                    {shareCopied ? (
                      <>
                        <Check
                          className="h-3.5 w-3.5 text-status-ready"
                          strokeWidth={1.75}
                        />
                        <span className="text-status-ready">Link Copied</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Copy Share Link</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 rounded border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Download</span>
                </button>
                {!isShowcase && isAdmin && onRequestDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = asset;
                      dialogRef.current?.close();
                      onRequestDelete(target);
                    }}
                    className="inline-flex items-center gap-1.5 rounded border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </dialog>
  );
}
