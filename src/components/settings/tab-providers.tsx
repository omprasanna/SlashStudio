"use client";

import * as React from "react";
import {
  AlertCircle,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { ByokProvider } from "@/lib/auth/constants";
import {
  buildByokHeaders,
  hasAnyByokKey as checkAnyByokKey,
  hasAnyVaultInput,
} from "@/lib/byok";
import {
  resolveEffectiveKeyMode,
  type ActiveKeyMode,
  type ByokKeyVault,
  type PreferredImageProvider,
  type PreferredTextProvider,
  type PreferredVideoProvider,
} from "@/lib/settings/types";
import { useUserSettings } from "@/components/settings-provider";
import { cn } from "@/lib/utils";
import { SegmentedControl, ToggleSwitch } from "./controls";

interface TestStatus {
  status: "testing" | "connected" | "error";
  message: string;
  latencyMs?: number;
}

interface KeyRowConfig {
  provider: ByokProvider;
  label: string;
  vaultField: keyof ByokKeyVault;
  placeholder: string;
}

const FREE_KEY_ROWS: KeyRowConfig[] = [
  {
    provider: "gemini",
    label: "Google AI Studio (Gemini)",
    vaultField: "gemini",
    placeholder: "AIza...",
  },
  {
    provider: "groq",
    label: "Groq API",
    vaultField: "groq",
    placeholder: "gsk_...",
  },
  {
    provider: "openrouter",
    label: "OpenRouter",
    vaultField: "openrouter",
    placeholder: "sk-or-v1-...",
  },
  {
    provider: "hf",
    label: "Hugging Face Token",
    vaultField: "hf",
    placeholder: "hf_...",
  },
];

const PAID_KEY_ROWS: KeyRowConfig[] = [
  {
    provider: "fal",
    label: "Fal.ai",
    vaultField: "fal",
    placeholder: "fal_key_...",
  },
  {
    provider: "replicate",
    label: "Replicate",
    vaultField: "replicate",
    placeholder: "r8_...",
  },
  {
    provider: "openai",
    label: "OpenAI",
    vaultField: "openai",
    placeholder: "sk-proj-...",
  },
];

export function TabProviders({ isAdmin }: { isAdmin: boolean }) {
  const {
    settings,
    vault,
    hasAnyByokKey,
    updateSettings,
    updateVault,
    wipeAllKeys,
  } = useUserSettings();

  const [revealed, setRevealed] = React.useState<Record<string, boolean>>({});
  const [testStatuses, setTestStatuses] = React.useState<
    Partial<Record<ByokProvider, TestStatus>>
  >({});
  const [paidExpanded, setPaidExpanded] = React.useState(false);
  const [confirmWipe, setConfirmWipe] = React.useState(false);
  const [wipedFeedback, setWipedFeedback] = React.useState(false);

  const controllersRef = React.useRef<
    Partial<Record<ByokProvider, AbortController>>
  >({});
  const requestSeqRef = React.useRef<Partial<Record<ByokProvider, number>>>({});

  React.useEffect(() => {
    const controllers = controllersRef.current;
    return () => {
      for (const controller of Object.values(controllers)) {
        controller?.abort();
      }
    };
  }, []);

  const anyVaultInput = hasAnyVaultInput(vault);
  const isConfirmingWipe = confirmWipe && anyVaultInput;

  const effectiveKeyMode: ActiveKeyMode = resolveEffectiveKeyMode(
    isAdmin,
    settings.activeKeyMode,
    hasAnyByokKey
  );

  const savedPaidCount =
    (vault.fal.trim() ? 1 : 0) +
    (vault.replicate.trim() ? 1 : 0) +
    (vault.openai.trim() ? 1 : 0);

  function cancelPendingTest(provider: ByokProvider) {
    requestSeqRef.current[provider] = (requestSeqRef.current[provider] ?? 0) + 1;
    controllersRef.current[provider]?.abort();
    delete controllersRef.current[provider];
  }

  function toggleReveal(key: string) {
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleTestKey(provider: ByokProvider) {
    const headers = buildByokHeaders(provider, vault);
    if (!headers["x-byok-key"]) {
      cancelPendingTest(provider);
      setTestStatuses((prev) => ({
        ...prev,
        [provider]: {
          status: "error",
          message: "Enter an API key first.",
        },
      }));
      return;
    }

    if (provider === "cloudflare" && !headers["x-byok-account-id"]) {
      cancelPendingTest(provider);
      setTestStatuses((prev) => ({
        ...prev,
        [provider]: {
          status: "error",
          message: "Enter your Cloudflare Account ID.",
        },
      }));
      return;
    }

    cancelPendingTest(provider);
    const seq = requestSeqRef.current[provider] ?? 1;
    const controller = new AbortController();
    controllersRef.current[provider] = controller;

    setTestStatuses((prev) => ({
      ...prev,
      [provider]: { status: "testing", message: "Testing..." },
    }));

    try {
      const response = await fetch("/api/providers/test-key", {
        method: "POST",
        headers,
        signal: controller.signal,
      });

      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        latencyMs?: number;
        message?: string;
        error?: { message?: string };
      } | null;

      if (requestSeqRef.current[provider] !== seq) {
        return;
      }

      if (data?.ok) {
        setTestStatuses((prev) => ({
          ...prev,
          [provider]: {
            status: "connected",
            message: "Connected",
            latencyMs: data.latencyMs,
          },
        }));
      } else {
        setTestStatuses((prev) => ({
          ...prev,
          [provider]: {
            status: "error",
            message:
              data?.error?.message ??
              data?.message ??
              `Key check failed (HTTP ${response.status}).`,
          },
        }));
      }
    } catch (error) {
      if (
        (error instanceof DOMException && error.name === "AbortError") ||
        requestSeqRef.current[provider] !== seq
      ) {
        return;
      }
      setTestStatuses((prev) => ({
        ...prev,
        [provider]: {
          status: "error",
          message: "Network error testing key.",
        },
      }));
    } finally {
      if (controllersRef.current[provider] === controller) {
        delete controllersRef.current[provider];
      }
    }
  }

  function handleWipeKeys() {
    if (!anyVaultInput && !isConfirmingWipe) return;
    if (!isConfirmingWipe) {
      setConfirmWipe(true);
      setWipedFeedback(false);
      return;
    }
    for (const key of Object.keys(controllersRef.current) as ByokProvider[]) {
      cancelPendingTest(key);
    }
    wipeAllKeys();
    setTestStatuses({});
    setRevealed({});
    setConfirmWipe(false);
    setWipedFeedback(true);
  }

  function renderStatusBadge(provider: ByokProvider) {
    const state = testStatuses[provider];
    if (!state) return null;

    if (state.status === "testing") {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-panel px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
          <Loader2
            className="h-3 w-3 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>Testing</span>
        </span>
      );
    }

    if (state.status === "connected") {
      return (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 rounded-full bg-status-ready/15 px-2.5 py-0.5 font-mono text-[11px] text-status-ready"
        >
          <span
            className="h-1.5 w-1.5 rounded-full bg-status-ready"
            aria-hidden="true"
          />
          <span>
            Connected
            {typeof state.latencyMs === "number" ? ` (${state.latencyMs}ms)` : ""}
          </span>
        </span>
      );
    }

    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 rounded-full bg-status-error/15 px-2.5 py-0.5 font-mono text-[11px] text-status-error"
      >
        <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{state.message}</span>
      </span>
    );
  }

  function updateVaultField(patch: Partial<ByokKeyVault>) {
    updateVault(patch);
    if (!isAdmin && !hasAnyByokKey && settings.activeKeyMode === "showcase") {
      const nextVault: ByokKeyVault = { ...vault, ...patch };
      if (checkAnyByokKey(nextVault)) {
        updateSettings({ activeKeyMode: "byok" });
      }
    }
  }

  function renderSingleKeyRow(row: KeyRowConfig) {
    const isShown = Boolean(revealed[row.provider]);
    const value = vault[row.vaultField];
    const isTesting = testStatuses[row.provider]?.status === "testing";

    return (
      <div
        key={row.provider}
        className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
      >
        <div className="flex min-w-[210px] flex-wrap items-center gap-2">
          <label
            htmlFor={`byok-input-${row.provider}`}
            className="text-[14px] font-medium leading-[20px] text-foreground"
          >
            {row.label}
          </label>
          {renderStatusBadge(row.provider)}
        </div>

        <div className="flex max-w-md flex-1 items-center gap-2">
          <div className="relative flex flex-1 items-center">
            <input
              id={`byok-input-${row.provider}`}
              type={isShown ? "text" : "password"}
              value={value}
              onChange={(event) => {
                cancelPendingTest(row.provider);
                updateVaultField({ [row.vaultField]: event.target.value });
                setConfirmWipe(false);
                setWipedFeedback(false);
                setTestStatuses((prev) => {
                  const next = { ...prev };
                  delete next[row.provider];
                  return next;
                });
              }}
              placeholder={row.placeholder}
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              aria-label={`${row.label} API Key`}
              className="w-full rounded-lg border border-border bg-panel py-2 pl-3 pr-9 font-mono text-[12px] leading-[16px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              type="button"
              onClick={() => toggleReveal(row.provider)}
              aria-pressed={isShown}
              aria-label={isShown ? `Hide ${row.label} key` : `Show ${row.label} key`}
              className="absolute right-2 rounded p-1 text-muted-foreground transition-colors duration-100 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {isShown ? (
                <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
          </div>
          <button
            type="button"
            disabled={isTesting}
            onClick={() => handleTestKey(row.provider)}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-panel px-3 py-2 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isTesting ? "Testing..." : "Test Key"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Security Callout Strip */}
      <div className="flex items-start gap-3 rounded-lg border border-border bg-panel p-3.5">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-status-ready"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          <strong className="font-medium text-foreground">Browser-Only BYOK</strong>{" "}
          — Keys are stored exclusively in your browser&apos;s{" "}
          <code className="font-mono text-[12px] text-foreground">
            localStorage
          </code>
          , sent per request over HTTPS headers, and never saved to the server
          database or logs.
        </p>
      </div>

      {/* Section 1: Active Key Mode */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Active Key Mode
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Select which credential source handles inference requests in this session.
          </p>
        </div>

        <SegmentedControl<ActiveKeyMode>
          ariaLabel="Active Key Mode"
          value={effectiveKeyMode}
          onChange={(activeKeyMode) => updateSettings({ activeKeyMode })}
          options={[
            { value: "showcase", label: "Showcase (Read-Only)" },
            ...(isAdmin
              ? [{ value: "admin" as const, label: "Admin Free Pool" }]
              : []),
            { value: "byok", label: "Browser BYOK" },
          ]}
        />
      </section>

      {/* Section 2: Key Vault */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Key Vault
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Add free-tier or personal provider keys. Test connectivity before routing.
          </p>
        </div>

        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {FREE_KEY_ROWS.slice(0, 3).map(renderSingleKeyRow)}

          {/* Row 4: Cloudflare Workers AI (Dual Token + Account ID) */}
          <div className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
            <div className="flex min-w-[210px] flex-wrap items-center gap-2">
              <label
                htmlFor="byok-input-cloudflare"
                className="text-[14px] font-medium leading-[20px] text-foreground"
              >
                Cloudflare Workers AI
              </label>
              {renderStatusBadge("cloudflare")}
            </div>

            <div className="flex max-w-md flex-1 flex-wrap items-center gap-2 sm:flex-nowrap">
              <div className="relative flex min-w-[140px] flex-1 items-center">
                <input
                  id="byok-input-cloudflare"
                  type={revealed.cloudflare ? "text" : "password"}
                  value={vault.cloudflareToken}
                  onChange={(event) => {
                    cancelPendingTest("cloudflare");
                    updateVaultField({ cloudflareToken: event.target.value });
                    setConfirmWipe(false);
                    setWipedFeedback(false);
                    setTestStatuses((prev) => {
                      const next = { ...prev };
                      delete next.cloudflare;
                      return next;
                    });
                  }}
                  placeholder="API Token"
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  aria-label="Cloudflare API Token"
                  className="w-full rounded-lg border border-border bg-panel py-2 pl-3 pr-9 font-mono text-[12px] leading-[16px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <button
                  type="button"
                  onClick={() => toggleReveal("cloudflare")}
                  aria-pressed={Boolean(revealed.cloudflare)}
                  aria-label={
                    revealed.cloudflare
                      ? "Hide Cloudflare token"
                      : "Show Cloudflare token"
                  }
                  className="absolute right-2 rounded p-1 text-muted-foreground transition-colors duration-100 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {revealed.cloudflare ? (
                    <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                  )}
                </button>
              </div>
              <input
                type="text"
                value={vault.cloudflareAccountId}
                onChange={(event) => {
                  cancelPendingTest("cloudflare");
                  updateVaultField({ cloudflareAccountId: event.target.value });
                  setConfirmWipe(false);
                  setWipedFeedback(false);
                  setTestStatuses((prev) => {
                    const next = { ...prev };
                    delete next.cloudflare;
                    return next;
                  });
                }}
                placeholder="Account ID"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                aria-label="Cloudflare Account ID"
                className="w-32 shrink-0 rounded-lg border border-border bg-panel px-3 py-2 font-mono text-[12px] leading-[16px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                type="button"
                disabled={testStatuses.cloudflare?.status === "testing"}
                onClick={() => handleTestKey("cloudflare")}
                className="inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-panel px-3 py-2 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                {testStatuses.cloudflare?.status === "testing"
                  ? "Testing..."
                  : "Test Key"}
              </button>
            </div>
          </div>

          {renderSingleKeyRow(FREE_KEY_ROWS[3])}
        </div>

        {/* Collapsible Optional Paid BYOK Adapters */}
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <button
            type="button"
            aria-expanded={paidExpanded}
            aria-controls="paid-adapters-panel"
            onClick={() => setPaidExpanded((prev) => !prev)}
            className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="flex items-center gap-2 text-[13px] font-medium leading-[18px] text-foreground">
              <span>Optional Paid BYOK Adapters (Fal, Replicate, OpenAI)</span>
              {savedPaidCount > 0 && (
                <span className="rounded-full border border-primary/50 bg-accent px-2 py-0.5 font-mono text-[11px] font-medium text-accent-foreground">
                  {savedPaidCount} saved
                </span>
              )}
            </span>
            <ChevronDown
              className={cn(
                "h-4 w-4 text-muted-foreground transition-transform duration-150",
                paidExpanded && "rotate-180"
              )}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </button>

          <div
            id="paid-adapters-panel"
            hidden={!paidExpanded}
            className="divide-y divide-border border-t border-border"
          >
            {PAID_KEY_ROWS.map(renderSingleKeyRow)}
          </div>
        </div>
      </section>

      {/* Section 3: Preferred Provider Override */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Preferred Provider Override
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Pin a specific backend per modality or rely on the automatic fallback chain.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground">
              Text
            </span>
            <select
              value={settings.preferredTextProvider}
              onChange={(event) =>
                updateSettings({
                  preferredTextProvider: event.target.value as PreferredTextProvider,
                  preferredTextModel: "",
                })
              }
              className="rounded-lg border border-border bg-card py-2 pl-3 pr-8 text-[13px] leading-[18px] text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="auto">Auto-Fallback Chain (Recommended)</option>
              <option value="gemini">Google AI Studio (Gemini)</option>
              <option value="groq">Groq</option>
              <option value="openrouter">OpenRouter</option>
              <option value="openai">OpenAI (BYOK)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground">
              Image
            </span>
            <select
              value={settings.preferredImageProvider}
              onChange={(event) =>
                updateSettings({
                  preferredImageProvider: event.target
                    .value as PreferredImageProvider,
                  preferredImageModel: "",
                })
              }
              className="rounded-lg border border-border bg-card py-2 pl-3 pr-8 text-[13px] leading-[18px] text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="auto">Auto-Fallback Chain (Recommended)</option>
              <option value="cloudflare">Cloudflare FLUX.1</option>
              <option value="hf">HF ZeroGPU Image</option>
              <option value="pollinations">Pollinations</option>
              <option value="fal">Fal.ai (BYOK)</option>
              <option value="replicate">Replicate (BYOK)</option>
              <option value="openai">OpenAI Image (BYOK)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground">
              Video
            </span>
            <select
              value={settings.preferredVideoProvider}
              onChange={(event) =>
                updateSettings({
                  preferredVideoProvider: event.target
                    .value as PreferredVideoProvider,
                  preferredVideoT2vModel: "",
                  preferredVideoI2vModel: "",
                })
              }
              className="rounded-lg border border-border bg-card py-2 pl-3 pr-8 text-[13px] leading-[18px] text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="auto">Auto-Fallback Chain (Recommended)</option>
              <option value="hf">HF ZeroGPU (Wan / LTX)</option>
              <option value="fal">Fal.ai (BYOK)</option>
              <option value="replicate">Replicate (BYOK)</option>
            </select>
          </label>
        </div>

        {/* Toggle Switch: Show Top Quota HUD */}
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-card p-3.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-[14px] font-medium leading-[20px] text-foreground">
              Show Top Quota HUD
            </span>
            <span className="text-[13px] leading-[18px] text-muted-foreground">
              Display live provider health dots and remaining quota counters in the workspace header.
            </span>
          </div>
          <ToggleSwitch
            id="toggle-quota-hud"
            checked={settings.showQuotaHud}
            onCheckedChange={(showQuotaHud) => updateSettings({ showQuotaHud })}
            ariaLabel="Show Top Quota HUD"
          />
        </div>
      </section>

      {/* Footer Danger Row */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <span className="text-[13px] leading-[18px] text-muted-foreground">
          {wipedFeedback
            ? "All local BYOK credentials removed from browser localStorage."
            : isConfirmingWipe
              ? "Click again to permanently clear all keys from browser localStorage."
              : "Clear all browser-stored credentials from localStorage."}
        </span>

        <div className="flex items-center gap-2">
          {isConfirmingWipe && (
            <button
              type="button"
              onClick={() => setConfirmWipe(false)}
              className="rounded-lg border border-border bg-panel px-3 py-2 text-[13px] font-medium leading-[18px] text-muted-foreground transition-colors duration-100 hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={!anyVaultInput && !isConfirmingWipe}
            onClick={handleWipeKeys}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-4 py-2 text-[13px] font-medium leading-[18px] transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error disabled:cursor-not-allowed disabled:opacity-50",
              isConfirmingWipe
                ? "border-status-error bg-status-error text-white"
                : "border-status-error bg-background text-status-error hover:bg-status-error/15"
            )}
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>{isConfirmingWipe ? "Confirm Wipe Keys" : "Wipe All Local Keys"}</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
