"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Eye,
  Images,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Settings,
  X,
} from "lucide-react";
import type { ModalityHealth, ModalityHudSummary } from "@/lib/providers/quota";
import {
  getKeyModeBadgeLabel,
  type ActiveKeyMode,
  type ByokKeyVault,
  type UserSettings,
} from "@/lib/settings/types";
import {
  formatCompactNumber,
  formatProviderName,
  selectByokProviderForModality,
} from "@/lib/workspace/byok-client";
import type { QuotaHudResponse } from "./types";

interface QuotaHudBarProps {
  hud: QuotaHudResponse | null;
  hudLoading: boolean;
  onRefreshHud: () => void;
  isAdmin: boolean;
  effectiveMode: ActiveKeyMode;
  hasAnyByokKey: boolean;
  settings: UserSettings;
  vault: ByokKeyVault;
  leftSidebarOpen: boolean;
  onToggleLeftSidebar: () => void;
  rightPaneOpen: boolean;
  onToggleRightPane: () => void;
  activeJobCount: number;
  nowMs: number;
}

function healthDotClass(status: ModalityHealth | "byok"): string {
  switch (status) {
    case "ready":
    case "byok":
      return "bg-status-ready";
    case "fallback":
      return "bg-status-warning";
    case "exhausted":
      return "bg-status-error";
  }
}

function formatShowcaseProviderLabel(
  modality: "text" | "image" | "video",
  summary: ModalityHudSummary | undefined
): { text: string; status: ModalityHealth } {
  const prefix =
    modality === "text" ? "Text" : modality === "image" ? "Image" : "Video";
  if (modality === "text") {
    return {
      text: `${prefix}: ${formatProviderName(summary?.primaryProvider ?? "gemini")}`,
      status: "ready",
    };
  }
  if (modality === "image") {
    const provider = summary?.primaryProvider ?? "cloudflare";
    const label =
      provider === "cloudflare"
        ? "Cloudflare FLUX"
        : formatProviderName(provider);
    return {
      text: `${prefix}: ${label}`,
      status: "ready",
    };
  }
  const provider = summary?.primaryProvider ?? "hf-zerogpu";
  return {
    text: `${prefix}: ${
      provider === "hf-zerogpu" ? "HF ZeroGPU" : formatProviderName(provider)
    }`,
    status: "ready",
  };
}

function formatModalityPillLabel(
  modality: "text" | "image" | "video",
  summary: ModalityHudSummary | undefined,
  useByok: boolean,
  settings: UserSettings,
  vault: ByokKeyVault
): { text: string; status: ModalityHealth | "byok"; mono: boolean } {
  if (useByok) {
    const provider = selectByokProviderForModality({
      modality,
      settings,
      vault,
    });
    const prefix =
      modality === "text" ? "Text" : modality === "image" ? "Image" : "Video";
    if (provider) {
      return {
        text: `${prefix}: ${formatProviderName(provider)} (BYOK)`,
        status: "byok",
        mono: false,
      };
    }
    return {
      text: `${prefix}: No BYOK key`,
      status: "exhausted",
      mono: false,
    };
  }

  if (!summary) {
    const prefix =
      modality === "text" ? "Text" : modality === "image" ? "Image" : "Video";
    return { text: `${prefix}: Loading…`, status: "fallback", mono: false };
  }

  const activeEntry =
    summary.providers.find((p) => p.provider === summary.activeProvider) ??
    summary.providers[0];
  const providerName = formatProviderName(
    activeEntry?.provider ?? summary.primaryProvider
  );

  if (modality === "text") {
    return {
      text: `Text: ${summary.activeProvider ? providerName : "Exhausted"}`,
      status: summary.status,
      mono: false,
    };
  }

  if (modality === "image") {
    if (!summary.activeProvider || !activeEntry) {
      return {
        text: "Image: Exhausted",
        status: "exhausted",
        mono: true,
      };
    }
    if (activeEntry.unitType === "seconds") {
      return {
        text: `Image: ${providerName} ${Math.round(activeEntry.remaining)}s/${activeEntry.cap}s`,
        status: summary.status,
        mono: true,
      };
    }
    return {
      text: `Image: ${providerName} ${formatCompactNumber(Math.round(activeEntry.remaining))}/${formatCompactNumber(activeEntry.cap)}`,
      status: summary.status,
      mono: true,
    };
  }

  if (!summary.activeProvider || !activeEntry) {
    return {
      text: "Video: Exhausted",
      status: "exhausted",
      mono: true,
    };
  }
  return {
    text: `Video: ${providerName} ${Math.round(activeEntry.remaining)}s/${activeEntry.cap}s`,
    status: summary.status,
    mono: true,
  };
}

function formatResetTime(
  resetAtIso: string | undefined,
  nowMs: number
): string {
  if (!resetAtIso) return "00:00 UTC";
  const target = Date.parse(resetAtIso);
  if (!Number.isFinite(target)) return "00:00 UTC";
  const diffMs = Math.max(0, target - nowMs);
  const hours = Math.floor(diffMs / (60 * 60 * 1000));
  const minutes = Math.floor((diffMs % (60 * 60 * 1000)) / (60 * 1000));
  return `${hours}h ${minutes}m (00:00 UTC)`;
}

function formatRelativeTime(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

export function QuotaHudBar({
  hud,
  hudLoading,
  onRefreshHud,
  isAdmin,
  effectiveMode,
  hasAnyByokKey,
  settings,
  vault,
  leftSidebarOpen,
  onToggleLeftSidebar,
  rightPaneOpen,
  onToggleRightPane,
  activeJobCount,
  nowMs,
}: QuotaHudBarProps) {
  const popoverId = React.useId();
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const lastTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const [fallbackOpen, setFallbackOpen] = React.useState(false);

  const useByok = effectiveMode === "byok";
  const isShowcase = effectiveMode === "showcase";
  const badgeLabel = isShowcase
    ? "Showcase Mode"
    : getKeyModeBadgeLabel(isAdmin, effectiveMode, hasAnyByokKey);

  const textPill = isShowcase
    ? {
        ...formatShowcaseProviderLabel("text", hud?.modalities.text),
        mono: false,
      }
    : formatModalityPillLabel(
        "text",
        hud?.modalities.text,
        useByok,
        settings,
        vault
      );
  const imagePill = isShowcase
    ? {
        ...formatShowcaseProviderLabel("image", hud?.modalities.image),
        mono: true,
      }
    : formatModalityPillLabel(
        "image",
        hud?.modalities.image,
        useByok,
        settings,
        vault
      );
  const videoPill = isShowcase
    ? {
        ...formatShowcaseProviderLabel("video", hud?.modalities.video),
        mono: true,
      }
    : formatModalityPillLabel(
        "video",
        hud?.modalities.video,
        useByok,
        settings,
        vault
      );

  const supportsNativePopover = () =>
    typeof HTMLElement !== "undefined" &&
    Object.hasOwn(HTMLElement.prototype, "popover");

  // Native `popoverTarget` establishes the implicit CSS anchor and toggles natively.
  // Only toggle React fallback state on older browsers lacking the Popover API.
  const handleTriggerClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    lastTriggerRef.current = event.currentTarget;
    if (supportsNativePopover()) return;
    setFallbackOpen((prev) => !prev);
  };

  const handleCloseClick = () => {
    if (!supportsNativePopover()) {
      setFallbackOpen(false);
    }
    requestAnimationFrame(() => lastTriggerRef.current?.focus());
  };

  const closePopover = () => {
    const el = popoverRef.current;
    if (el && supportsNativePopover()) {
      try {
        el.hidePopover();
      } catch {
        // Ignore if already closed.
      }
    }
    setFallbackOpen(false);
  };

  React.useEffect(() => {
    if (!fallbackOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFallbackOpen(false);
        lastTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest("[data-hud-popover-trigger]")) return;
      setFallbackOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [fallbackOpen]);

  return (
    <header className="relative z-20 flex h-11 w-full shrink-0 items-center justify-between gap-2 border-b border-border bg-panel px-3 sm:gap-3 sm:px-4">
      {/* Left: Logo + Wordmark + Sidebar Toggle */}
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <Link
          href="/"
          className="flex items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-primary font-mono text-xs font-semibold text-primary-foreground">
            /
          </span>
          <span className="text-[14px] font-medium tracking-tight text-foreground">
            SlashStudio
          </span>
        </Link>

        <button
          type="button"
          onClick={onToggleLeftSidebar}
          aria-label="Toggle left sidebar"
          aria-expanded={leftSidebarOpen}
          title={leftSidebarOpen ? "Hide sidebar" : "Show sidebar"}
          className={`inline-flex h-8 w-8 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            leftSidebarOpen
              ? "border-border bg-surface-hover text-foreground"
              : "border-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          }`}
        >
          <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>

      {/* Center: Live Provider Status Pills (respects settings.showQuotaHud) */}
      {settings.showQuotaHud ? (
        <div className="hidden min-w-0 items-center gap-2 overflow-x-auto md:flex">
          <button
            type="button"
            popoverTarget={popoverId}
            data-hud-popover-trigger="true"
            onClick={handleTriggerClick}
            title="View provider quota details & failovers"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${healthDotClass(textPill.status)}`}
              aria-hidden="true"
            />
            <span className="text-[12px] font-medium text-card-foreground">
              {textPill.text}
            </span>
          </button>

          <button
            type="button"
            popoverTarget={popoverId}
            data-hud-popover-trigger="true"
            onClick={handleTriggerClick}
            title="View provider quota details & failovers"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${healthDotClass(imagePill.status)}`}
              aria-hidden="true"
            />
            <span
              className={`text-[12px] font-medium text-card-foreground tabular-nums ${
                imagePill.mono ? "font-mono" : ""
              }`}
            >
              {imagePill.text}
            </span>
          </button>

          <button
            type="button"
            popoverTarget={popoverId}
            data-hud-popover-trigger="true"
            onClick={handleTriggerClick}
            title="View provider quota details & failovers"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${healthDotClass(videoPill.status)}`}
              aria-hidden="true"
            />
            <span
              className={`text-[12px] font-medium text-card-foreground tabular-nums ${
                videoPill.mono ? "font-mono" : ""
              }`}
            >
              {videoPill.text}
            </span>
          </button>
        </div>
      ) : (
        <div className="hidden flex-1 md:block" />
      )}

      {/* Right: Active Mode Badge + Quick Icon Buttons */}
      <div className="flex shrink-0 items-center gap-1">
        {settings.showQuotaHud && (
          <button
            type="button"
            popoverTarget={popoverId}
            data-hud-popover-trigger="true"
            onClick={handleTriggerClick}
            aria-label="Provider quota status"
            title="Provider quota status"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-2 text-xs text-foreground md:hidden"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${healthDotClass(textPill.status)}`}
            />
            <span
              className={`h-1.5 w-1.5 rounded-full ${healthDotClass(imagePill.status)}`}
            />
            <span
              className={`h-1.5 w-1.5 rounded-full ${healthDotClass(videoPill.status)}`}
            />
          </button>
        )}

        <Link
          href="/settings?tab=providers"
          role="status"
          title={
            isShowcase
              ? "Read-only Showcase Mode — add BYOK keys to generate live"
              : "Active provider pool mode — open Provider Settings"
          }
          className={
            isShowcase
              ? "mr-1 inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 font-mono text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover"
              : "mr-1 inline-flex items-center rounded-full border border-primary/60 bg-accent px-2.5 py-0.5 font-mono text-[12px] font-medium text-accent-foreground transition-colors hover:border-primary"
          }
        >
          {isShowcase && (
            <Eye
              className="h-3.5 w-3.5 text-muted-foreground"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
          <span>{badgeLabel}</span>
        </Link>

        <Link
          href="/gallery"
          prefetch={false}
          aria-label="Media Library"
          title="Media Library"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Images className="h-4 w-4" strokeWidth={1.5} />
        </Link>

        <Link
          href="/settings"
          aria-label="Settings"
          title="Settings"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Settings className="h-4 w-4" strokeWidth={1.5} />
        </Link>

        <button
          type="button"
          onClick={onToggleRightPane}
          aria-label="Toggle right split panel"
          aria-expanded={rightPaneOpen}
          title={rightPaneOpen ? "Hide Split Panel" : "Show Split Panel"}
          className={`relative inline-flex h-8 w-8 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            rightPaneOpen
              ? "border-border bg-surface-hover text-foreground"
              : "border-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          }`}
        >
          <PanelRight className="h-4 w-4" strokeWidth={1.5} />
          {!rightPaneOpen && activeJobCount > 0 && (
            <span
              className="absolute right-1 top-1 h-2 w-2 rounded-full bg-status-ready"
              aria-label={`${activeJobCount} active jobs`}
            />
          )}
        </button>
      </div>

      {/* Provider Quota & Health Detail Popover */}
      <div
        id={popoverId}
        ref={popoverRef}
        popover="auto"
        data-fallback-open={fallbackOpen ? "true" : undefined}
        style={
          {
            "--hud-popover-top": isShowcase ? "92px" : "52px",
          } as React.CSSProperties
        }
        className={`hud-anchored-popover w-[min(92vw,420px)] rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-2xl ${
          fallbackOpen
            ? `fixed left-1/2 z-50 block -translate-x-1/2 ${
                isShowcase ? "top-[92px]" : "top-13"
              }`
            : ""
        }`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {isShowcase
                ? "Supported Free-Tier Stack"
                : "Provider Health & Daily Quotas"}
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
              {isShowcase
                ? "Read-only showcase — configure BYOK keys to run live"
                : useByok
                  ? "Using Browser BYOK keys — Admin daily caps bypassed"
                  : `Admin Pool • Resets in ${formatResetTime(hud?.resetAt, nowMs)}`}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {!isShowcase && (
              <button
                type="button"
                onClick={onRefreshHud}
                disabled={hudLoading}
                aria-label="Refresh quota status"
                title="Refresh quota status"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-panel text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${hudLoading ? "animate-spin" : ""}`}
                  strokeWidth={1.5}
                />
              </button>
            )}
            <button
              type="button"
              popoverTarget={popoverId}
              popoverTargetAction="hide"
              onClick={handleCloseClick}
              aria-label="Close quota popover"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-panel text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-3">
          {(["text", "image", "video"] as const).map((modality) => {
            const summary = hud?.modalities[modality];
            return (
              <div
                key={modality}
                className="rounded-md border border-border bg-panel p-2.5"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {modality}
                  </span>
                  {summary && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-foreground">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isShowcase
                            ? "bg-status-ready"
                            : healthDotClass(summary.status)
                        }`}
                      />
                      {isShowcase
                        ? "Available"
                        : summary.status === "ready"
                          ? "Primary Ready"
                          : summary.status === "fallback"
                            ? "Failover Active"
                            : "Exhausted"}
                    </span>
                  )}
                </div>

                {summary ? (
                  isShowcase ? (
                    <div className="flex flex-col gap-1.5">
                      {summary.providers.map((entry) => (
                        <div
                          key={entry.provider}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="flex items-center gap-1.5 truncate text-foreground">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                summary.primaryProvider === entry.provider
                                  ? "bg-status-ready"
                                  : "bg-muted-foreground/50"
                              }`}
                            />
                            <span className="truncate">{entry.label}</span>
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {summary.primaryProvider === entry.provider
                              ? "Primary"
                              : "Fallback"}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {summary.providers.map((entry) => {
                        const pct =
                          entry.cap > 0
                            ? Math.min(
                                100,
                                Math.round((entry.remaining / entry.cap) * 100)
                              )
                            : 0;
                        const isActive =
                          summary.activeProvider === entry.provider;
                        return (
                          <div
                            key={entry.provider}
                            className="flex flex-col gap-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="flex items-center gap-1.5 truncate text-foreground">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                    !entry.configured || entry.exhausted
                                      ? "bg-status-error"
                                      : isActive
                                        ? "bg-status-ready"
                                        : "bg-muted-foreground/50"
                                  }`}
                                />
                                <span className="truncate">{entry.label}</span>
                                {!entry.configured && (
                                  <span className="rounded bg-card px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                                    No key
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                                {entry.unitType === "seconds"
                                  ? `${Math.round(entry.remaining)}s / ${entry.cap}s`
                                  : `${formatCompactNumber(Math.round(entry.remaining))} / ${formatCompactNumber(entry.cap)}`}
                              </span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-card">
                              <div
                                className={`h-full rounded-full ${
                                  !entry.configured || entry.exhausted
                                    ? "bg-status-error/60"
                                    : pct < 20
                                      ? "bg-status-warning"
                                      : "bg-primary"
                                }`}
                                style={{
                                  width: `${entry.configured ? pct : 0}%`,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <p className="font-mono text-xs text-muted-foreground">
                    Fetching live usage…
                  </p>
                )}
              </div>
            );
          })}

          {!isShowcase && hud && hud.recentFailovers.length > 0 && (
            <div className="rounded-md border border-status-warning/40 bg-panel p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-status-warning">
                <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Recent Failovers</span>
              </div>
              <ul className="flex flex-col gap-1">
                {hud.recentFailovers.slice(0, 4).map((item, idx) => (
                  <li
                    key={`${item.provider}-${item.modality}-${idx}`}
                    className="flex items-center justify-between font-mono text-[11px] text-muted-foreground"
                  >
                    <span>
                      {formatProviderName(item.provider)} ({item.modality}) •{" "}
                      {item.errorCode}
                    </span>
                    <span className="tabular-nums">
                      {formatRelativeTime(item.at, nowMs)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
          <span className="text-[11px] text-muted-foreground">
            {isShowcase
              ? "Add your own browser-only keys to run live."
              : "Hit a free limit? Bring your own key."}
          </span>
          <Link
            href="/settings?tab=providers"
            onClick={closePopover}
            className="rounded border border-primary/50 bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground transition-colors hover:border-primary"
          >
            {isShowcase ? "Configure BYOK Keys" : "Provider Settings"}
          </Link>
        </div>
      </div>
    </header>
  );
}
