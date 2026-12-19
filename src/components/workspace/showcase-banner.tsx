"use client";

import Link from "next/link";
import { KeyRound, Sparkles } from "lucide-react";

interface ShowcaseBannerProps {
  isAdmin: boolean;
  hasAnyByokKey: boolean;
  onSwitchToByok: () => void;
  onReturnToAdmin: () => void;
}

export function ShowcaseBanner({
  isAdmin,
  hasAnyByokKey,
  onSwitchToByok,
  onReturnToAdmin,
}: ShowcaseBannerProps) {
  return (
    <div
      role="region"
      aria-label="Portfolio Showcase notice"
      className="z-30 flex min-h-10 w-full shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-showcase-banner px-3 py-1.5 sm:px-4"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Sparkles
          className="h-3.5 w-3.5 shrink-0 text-primary"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <p className="truncate text-[13px] leading-[18px] text-foreground">
          Viewing Portfolio Showcase — Add your own free API keys (BYOK) to
          generate live.
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {hasAnyByokKey ? (
          <button
            type="button"
            onClick={onSwitchToByok}
            className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
            className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <KeyRound
              className="h-3.5 w-3.5"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>Add BYOK Keys</span>
          </Link>
        )}

        {isAdmin ? (
          <button
            type="button"
            onClick={onReturnToAdmin}
            className="inline-flex items-center rounded border border-border bg-transparent px-3 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Return to Admin Pool
          </button>
        ) : (
          <Link
            href="/login"
            className="inline-flex items-center rounded px-3 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Admin Login
          </Link>
        )}
      </div>
    </div>
  );
}
