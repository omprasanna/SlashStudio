"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldAlert,
} from "lucide-react";

type ErrorState =
  | {
      kind: "error";
      message: string;
      remainingAttempts?: number;
    }
  | {
      kind: "rate_limit";
      message: string;
      retryAfterSec: number;
      unlockAt: number;
    };

function formatCooldown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

export function LoginForm() {
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const [passphrase, setPassphrase] = React.useState("");
  const [showPassphrase, setShowPassphrase] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorState, setErrorState] = React.useState<ErrorState | null>(null);
  const shouldRefocusRef = React.useRef(false);

  const isRateLimited =
    errorState?.kind === "rate_limit" && errorState.retryAfterSec > 0;

  React.useEffect(() => {
    if (!isRateLimited) return;

    const syncCooldown = () => {
      setErrorState((prev) => {
        if (!prev || prev.kind !== "rate_limit") return prev;
        const remaining = Math.ceil((prev.unlockAt - Date.now()) / 1000);
        if (remaining <= 0) {
          return null;
        }
        if (remaining === prev.retryAfterSec) {
          return prev;
        }
        return {
          ...prev,
          retryAfterSec: remaining,
        };
      });
    };

    const timer = window.setInterval(syncCooldown, 1000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        syncCooldown();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [isRateLimited]);

  React.useEffect(() => {
    if (!isSubmitting && errorState?.kind === "error" && shouldRefocusRef.current) {
      shouldRefocusRef.current = false;
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isSubmitting, errorState]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || isRateLimited) return;

    if (!passphrase) {
      shouldRefocusRef.current = true;
      setErrorState({
        kind: "error",
        message: "Please enter the admin passphrase.",
      });
      return;
    }

    setIsSubmitting(true);
    setErrorState(null);
    let didSucceed = false;

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ passphrase }),
      });

      if (response.ok) {
        didSucceed = true;
        router.replace("/");
        router.refresh();
        return;
      }

      let data: {
        error?: {
          code?: string;
          message?: string;
          remainingAttempts?: number;
          retryAfterSec?: number;
        };
      } | null = null;

      try {
        data = await response.json();
      } catch {
        data = null;
      }

      const err = data?.error;
      const headerRetry = Number(response.headers.get("Retry-After"));
      const parsedRetry =
        typeof err?.retryAfterSec === "number" && err.retryAfterSec > 0
          ? err.retryAfterSec
          : Number.isFinite(headerRetry) && headerRetry > 0
            ? headerRetry
            : 0;

      if (
        response.status === 429 ||
        err?.code === "RATE_LIMIT_EXHAUSTED" ||
        err?.remainingAttempts === 0 ||
        parsedRetry > 0
      ) {
        const retryAfterSec = parsedRetry > 0 ? parsedRetry : 900;
        setErrorState({
          kind: "rate_limit",
          message:
            err?.message ??
            "Too many failed login attempts. Please wait before trying again.",
          retryAfterSec,
          unlockAt: Date.now() + retryAfterSec * 1000,
        });
      } else {
        shouldRefocusRef.current = true;
        setErrorState({
          kind: "error",
          message: err?.message ?? "Invalid passphrase.",
          remainingAttempts:
            typeof err?.remainingAttempts === "number"
              ? err.remainingAttempts
              : undefined,
        });
      }
    } catch {
      shouldRefocusRef.current = true;
      setErrorState({
        kind: "error",
        message: "Network error while signing in. Please try again.",
      });
    } finally {
      if (!didSucceed) {
        setIsSubmitting(false);
      }
    }
  }

  return (
    <section
      aria-label="Admin login"
      className="relative z-10 flex w-full max-w-[400px] flex-col gap-6 rounded-2xl border border-border bg-panel p-8 shadow-sm"
    >
      {/* Header: 44px Slash Logo Badge + Heading + Subtitle */}
      <header className="flex flex-col items-center gap-3 text-center">
        <div
          aria-hidden="true"
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#4F46E5] font-mono text-[18px] font-semibold leading-[26px] text-white"
        >
          /
        </div>

        <div className="flex flex-col gap-1">
          <h1 className="text-[24px] font-semibold leading-[32px] tracking-[-0.3px] text-foreground">
            Admin Access
          </h1>
          <p className="text-pretty text-[14px] leading-[21px] text-muted-foreground">
            Enter your server passphrase to unlock the free API pool, storage
            controls, and showcase manager.
          </p>
        </div>
      </header>

      {/* Form */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-2">
          <label
            htmlFor="admin-passphrase-input"
            className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground"
          >
            Admin Passphrase
          </label>
          <div className="relative flex items-center">
            <input
              ref={inputRef}
              id="admin-passphrase-input"
              name="passphrase"
              type={showPassphrase ? "text" : "password"}
              value={passphrase}
              onChange={(event) => {
                setPassphrase(event.target.value);
                if (errorState?.kind === "error") {
                  setErrorState(null);
                }
              }}
              placeholder="••••••••••••"
              autoComplete="current-password"
              enterKeyHint="done"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              required
              disabled={isSubmitting}
              aria-invalid={Boolean(errorState)}
              aria-describedby={errorState ? "login-error-alert" : undefined}
              className="w-full rounded-lg border border-border bg-card py-2.5 pl-3 pr-10 font-mono text-[13px] font-medium leading-[18px] text-foreground placeholder:text-muted-foreground transition-colors duration-100 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus:border-destructive aria-[invalid=true]:focus:ring-destructive"
            />
            <button
              type="button"
              onClick={() => setShowPassphrase((prev) => !prev)}
              aria-pressed={showPassphrase}
              aria-label={showPassphrase ? "Hide passphrase" : "Show passphrase"}
              className="absolute right-2 rounded-md p-1.5 text-muted-foreground transition-colors duration-100 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {showPassphrase ? (
                <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {errorState && (
          <div
            id="login-error-alert"
            role="alert"
            aria-live="polite"
            className={
              errorState.kind === "rate_limit"
                ? "flex items-start gap-2.5 rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2.5 text-[13px] leading-[18px] text-foreground"
                : "flex items-start gap-2.5 rounded-lg border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-[13px] leading-[18px] text-foreground"
            }
          >
            {errorState.kind === "rate_limit" ? (
              <ShieldAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-status-warning"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-status-error"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            <div className="flex flex-col gap-0.5">
              {errorState.kind === "rate_limit" ? (
                <>
                  <span className="font-medium">Too many failed attempts</span>
                  <span className="text-[12px] text-muted-foreground">
                    Try again in{" "}
                    <span className="font-mono font-medium text-foreground">
                      {formatCooldown(errorState.retryAfterSec)}
                    </span>
                    .
                  </span>
                </>
              ) : (
                <>
                  <span>{errorState.message}</span>
                  {typeof errorState.remainingAttempts === "number" &&
                    errorState.remainingAttempts > 0 && (
                      <span className="text-[12px] text-muted-foreground">
                        {`${errorState.remainingAttempts} ${
                          errorState.remainingAttempts === 1 ? "attempt" : "attempts"
                        } remaining.`}
                      </span>
                    )}
                </>
              )}
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting || isRateLimited}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#4F46E5] px-4 py-2.5 text-[13px] font-medium leading-[18px] text-white transition-colors duration-100 hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting ? (
            <>
              <Loader2
                className="h-4 w-4 animate-spin motion-reduce:animate-none"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>Verifying...</span>
            </>
          ) : (
            <span>Sign In to SlashStudio</span>
          )}
        </button>

        {/* Subtle Inline Security Hint */}
        <div className="flex items-center justify-center gap-1.5 text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="text-[13px] leading-[18px]">
            Session uses signed HttpOnly cookie. Rate-limited.
          </span>
        </div>
      </form>

      {/* Bottom Divider + Centered Ghost Text Link */}
      <footer className="flex justify-center border-t border-border pt-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-muted-foreground transition-colors duration-100 hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          <span>Back to Portfolio Showcase</span>
        </Link>
      </footer>
    </section>
  );
}
