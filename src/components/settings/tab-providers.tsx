"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { BYOK_HEADER_ACCOUNT_ID, type ByokProvider } from "@/lib/auth/constants";
import {
  buildByokHeaders,
  buildDraftByokHeaders,
  hasAnyByokKey as checkAnyByokKey,
  hasProviderKey,
} from "@/lib/byok";
import {
  resolveEffectiveKeyMode,
  type ActiveKeyMode,
  type PreferredImageProvider,
  type PreferredTextProvider,
  type PreferredVideoProvider,
} from "@/lib/settings/types";
import { useUserSettings } from "@/components/settings-provider";
import { cn } from "@/lib/utils";
import { SegmentedControl, ToggleSwitch } from "./controls";

interface TestStatus {
  status: "testing" | "connected" | "error" | "saved";
  message: string;
  latencyMs?: number;
}

interface KeyRowConfig {
  provider: Exclude<ByokProvider, "cloudflare">;
  label: string;
  placeholder: string;
}

const FREE_KEY_ROWS: KeyRowConfig[] = [
  {
    provider: "gemini",
    label: "Google AI Studio (Gemini)",
    placeholder: "AIza...",
  },
  {
    provider: "groq",
    label: "Groq API",
    placeholder: "gsk_...",
  },
  {
    provider: "openrouter",
    label: "OpenRouter",
    placeholder: "sk-or-v1-...",
  },
  {
    provider: "hf",
    label: "Hugging Face Token",
    placeholder: "hf_...",
  },
];

const PAID_KEY_ROWS: KeyRowConfig[] = [
  {
    provider: "fal",
    label: "Fal.ai",
    placeholder: "fal_key_...",
  },
  {
    provider: "replicate",
    label: "Replicate",
    placeholder: "r8_...",
  },
  {
    provider: "openai",
    label: "OpenAI",
    placeholder: "sk-proj-...",
  },
];

export function TabProviders({ isAdmin }: { isAdmin: boolean }) {
  const {
    settings,
    vault,
    vaultLoading,
    hasAnyByokKey,
    updateSettings,
    saveProviderKey,
    removeProviderKey,
    setVaultPersistence,
    wipeAllKeys,
  } = useUserSettings();

  const [drafts, setDrafts] = React.useState<
    Partial<Record<ByokProvider, string>>
  >({});
  const [cfAccountIdDraft, setCfAccountIdDraft] = React.useState("");
  const [rememberDraft, setRememberDraft] = React.useState(false);
  const [savingProvider, setSavingProvider] = React.useState<
    Partial<Record<ByokProvider, boolean>>
  >({});
  const [updatingPersistence, setUpdatingPersistence] = React.useState(false);
  const [wipingAll, setWipingAll] = React.useState(false);
  const [vaultError, setVaultError] = React.useState<string | null>(null);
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

  const rememberKeys = hasAnyByokKey ? vault.persistent : rememberDraft;
  const isConfirmingWipe = confirmWipe && hasAnyByokKey;

  const effectiveKeyMode: ActiveKeyMode = resolveEffectiveKeyMode(
    isAdmin,
    settings.activeKeyMode,
    hasAnyByokKey
  );

  const savedPaidCount =
    (vault.providers.fal?.configured ? 1 : 0) +
    (vault.providers.replicate?.configured ? 1 : 0) +
    (vault.providers.openai?.configured ? 1 : 0);

  function cancelPendingTest(provider: ByokProvider) {
    requestSeqRef.current[provider] = (requestSeqRef.current[provider] ?? 0) + 1;
    controllersRef.current[provider]?.abort();
    delete controllersRef.current[provider];
  }

  function clearStatus(provider: ByokProvider) {
    setTestStatuses((prev) => {
      if (!prev[provider]) return prev;
      const next = { ...prev };
      delete next[provider];
      return next;
    });
  }

  async function handlePersistenceToggle(nextPersistent: boolean) {
    setVaultError(null);
    setWipedFeedback(false);

    if (!hasAnyByokKey) {
      setRememberDraft(nextPersistent);
      return;
    }

    setUpdatingPersistence(true);
    const result = await setVaultPersistence(nextPersistent);
    setUpdatingPersistence(false);

    if (!result.ok) {
      setVaultError(result.error ?? "Failed to update cookie lifetime.");
      return;
    }
    setRememberDraft(nextPersistent);
  }

  async function handleSaveSingleKey(provider: Exclude<ByokProvider, "cloudflare">) {
    const draft = drafts[provider]?.trim() ?? "";
    if (!draft) {
      setTestStatuses((prev) => ({
        ...prev,
        [provider]: { status: "error", message: "Enter an API key first." },
      }));
      return;
    }

    setVaultError(null);
    setConfirmWipe(false);
    setWipedFeedback(false);
    setSavingProvider((prev) => ({ ...prev, [provider]: true }));

    const result = await saveProviderKey(
      provider,
      { apiKey: draft },
      { persistent: rememberKeys }
    );

    setSavingProvider((prev) => ({ ...prev, [provider]: false }));

    if (!result.ok) {
      setTestStatuses((prev) => ({
        ...prev,
        [provider]: {
          status: "error",
          message: result.error ?? "Failed to save key.",
        },
      }));
      return;
    }

    setDrafts((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setTestStatuses((prev) => ({
      ...prev,
      [provider]: { status: "saved", message: "Saved to vault" },
    }));

    if (!isAdmin && !hasAnyByokKey && settings.activeKeyMode === "showcase") {
      updateSettings({ activeKeyMode: "byok" });
    }
  }

  async function handleSaveCloudflare() {
    const tokenDraft = drafts.cloudflare?.trim() ?? "";
    const accountIdDraft = cfAccountIdDraft.trim();
    const isSaved = hasProviderKey("cloudflare", vault);

    if (!tokenDraft && !accountIdDraft) {
      setTestStatuses((prev) => ({
        ...prev,
        cloudflare: {
          status: "error",
          message: "Enter a Cloudflare API Token and Account ID.",
        },
      }));
      return;
    }

    if (!isSaved && (!tokenDraft || !accountIdDraft)) {
      setTestStatuses((prev) => ({
        ...prev,
        cloudflare: {
          status: "error",
          message: "Both Cloudflare API Token and Account ID are required.",
        },
      }));
      return;
    }

    const entry: { apiKey?: string; accountId?: string } = {};
    if (tokenDraft) entry.apiKey = tokenDraft;
    if (accountIdDraft) entry.accountId = accountIdDraft;

    setVaultError(null);
    setConfirmWipe(false);
    setWipedFeedback(false);
    setSavingProvider((prev) => ({ ...prev, cloudflare: true }));

    const result = await saveProviderKey("cloudflare", entry, {
      persistent: rememberKeys,
    });

    setSavingProvider((prev) => ({ ...prev, cloudflare: false }));

    if (!result.ok) {
      setTestStatuses((prev) => ({
        ...prev,
        cloudflare: {
          status: "error",
          message: result.error ?? "Failed to save Cloudflare credentials.",
        },
      }));
      return;
    }

    setDrafts((prev) => {
      const next = { ...prev };
      delete next.cloudflare;
      return next;
    });
    setCfAccountIdDraft("");
    setTestStatuses((prev) => ({
      ...prev,
      cloudflare: { status: "saved", message: "Saved to vault" },
    }));

    if (!isAdmin && !hasAnyByokKey && settings.activeKeyMode === "showcase") {
      updateSettings({ activeKeyMode: "byok" });
    }
  }

  async function handleRemoveKey(provider: ByokProvider) {
    cancelPendingTest(provider);
    setVaultError(null);
    setConfirmWipe(false);
    setWipedFeedback(false);
    setSavingProvider((prev) => ({ ...prev, [provider]: true }));

    const result = await removeProviderKey(provider);

    setSavingProvider((prev) => ({ ...prev, [provider]: false }));

    if (!result.ok) {
      setTestStatuses((prev) => ({
        ...prev,
        [provider]: {
          status: "error",
          message: result.error ?? "Failed to remove key.",
        },
      }));
      return;
    }

    setDrafts((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    if (provider === "cloudflare") {
      setCfAccountIdDraft("");
    }
    if (result.vault && !checkAnyByokKey(result.vault)) {
      setRememberDraft(false);
    }
    clearStatus(provider);
  }

  async function handleTestKey(provider: ByokProvider) {
    const draftKey = drafts[provider]?.trim() ?? "";
    const isSaved = hasProviderKey(provider, vault);

    let headers: Record<string, string> = {};
    if (draftKey) {
      headers = buildDraftByokHeaders(
        provider,
        draftKey,
        provider === "cloudflare" ? cfAccountIdDraft : undefined
      );
      if (provider === "cloudflare" && !headers[BYOK_HEADER_ACCOUNT_ID] && !isSaved) {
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
    } else if (isSaved) {
      headers = buildByokHeaders(provider, vault);
      const accountDraft =
        provider === "cloudflare" ? cfAccountIdDraft.trim() : "";
      if (accountDraft) {
        headers = { ...headers, [BYOK_HEADER_ACCOUNT_ID]: accountDraft };
      }
    } else {
      cancelPendingTest(provider);
      setTestStatuses((prev) => ({
        ...prev,
        [provider]: {
          status: "error",
          message: "Enter or save an API key first.",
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
        credentials: "same-origin",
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

  async function handleWipeKeys() {
    if (!hasAnyByokKey && !isConfirmingWipe) return;
    if (!isConfirmingWipe) {
      setConfirmWipe(true);
      setWipedFeedback(false);
      setVaultError(null);
      return;
    }
    for (const key of Object.keys(controllersRef.current) as ByokProvider[]) {
      cancelPendingTest(key);
    }

    setWipingAll(true);
    setVaultError(null);
    const result = await wipeAllKeys();
    setWipingAll(false);

    if (!result.ok) {
      setVaultError(result.error ?? "Failed to clear encrypted vault.");
      return;
    }

    setDrafts({});
    setCfAccountIdDraft("");
    setRememberDraft(false);
    setTestStatuses({});
    setConfirmWipe(false);
    setWipedFeedback(true);
  }

  function renderSavedBadge(provider: ByokProvider) {
    const status = vault.providers[provider];
    if (!status?.configured) return null;

    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-status-ready/10 px-2 py-0.5 font-mono text-[11px] text-status-ready">
        <span
          className="h-1.5 w-1.5 rounded-full bg-status-ready"
          aria-hidden="true"
        />
        <span>{status.last4 ? `Saved ••••${status.last4}` : "Saved"}</span>
        {provider === "cloudflare" && status.accountIdLast4 && (
          <span className="text-muted-foreground">
            Acct ••••{status.accountIdLast4}
          </span>
        )}
      </span>
    );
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

    if (state.status === "saved") {
      return (
        <span
          role="status"
          className="inline-flex items-center gap-1 rounded-full border border-border bg-panel px-2 py-0.5 font-mono text-[11px] text-status-ready"
        >
          <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{state.message}</span>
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

  function renderSingleKeyRow(row: KeyRowConfig) {
    const draftValue = drafts[row.provider] ?? "";
    const isSaved = hasProviderKey(row.provider, vault);
    const isTesting = testStatuses[row.provider]?.status === "testing";
    const isSaving = Boolean(savingProvider[row.provider]);
    const hasDraft = draftValue.trim().length > 0;

    return (
      <div
        key={row.provider}
        className="flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center"
      >
        <div className="flex min-w-[220px] flex-wrap items-center gap-2">
          <label
            htmlFor={`byok-input-${row.provider}`}
            className="text-[14px] font-medium leading-[20px] text-foreground"
          >
            {row.label}
          </label>
          {renderSavedBadge(row.provider)}
          {renderStatusBadge(row.provider)}
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
          <input
            id={`byok-input-${row.provider}`}
            type="password"
            value={draftValue}
            onChange={(event) => {
              cancelPendingTest(row.provider);
              setDrafts((prev) => ({
                ...prev,
                [row.provider]: event.target.value,
              }));
              setConfirmWipe(false);
              setWipedFeedback(false);
              clearStatus(row.provider);
            }}
            placeholder={isSaved ? "Enter new key to replace" : row.placeholder}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            aria-label={`${row.label} API Key`}
            className="min-w-[180px] flex-1 rounded-lg border border-border bg-panel px-3 py-2 font-mono text-[12px] leading-[16px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />

          <button
            type="button"
            disabled={vaultLoading || !vault.available || isSaving || !hasDraft}
            onClick={() => void handleSaveSingleKey(row.provider)}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-primary/50 bg-accent px-3 py-2 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-accent-foreground transition-colors duration-100 hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSaving ? "Saving..." : isSaved ? "Replace" : "Save"}
          </button>

          <button
            type="button"
            disabled={isTesting || isSaving || (!hasDraft && !isSaved)}
            onClick={() => void handleTestKey(row.provider)}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-panel px-3 py-2 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isTesting ? "Testing..." : "Test Key"}
          </button>

          {isSaved && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleRemoveKey(row.provider)}
              aria-label={`Remove ${row.label} key`}
              className="inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-panel px-2.5 py-2 text-[12px] font-medium leading-[16px] text-muted-foreground transition-colors duration-100 hover:border-status-error/50 hover:bg-status-error/10 hover:text-status-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error disabled:cursor-not-allowed disabled:opacity-50"
            >
              Remove
            </button>
          )}
        </div>
      </div>
    );
  }

  const cfSaved = hasProviderKey("cloudflare", vault);
  const cfTokenDraft = drafts.cloudflare ?? "";
  const cfHasTokenDraft = cfTokenDraft.trim().length > 0;
  const cfHasAccountDraft = cfAccountIdDraft.trim().length > 0;
  const cfSaving = Boolean(savingProvider.cloudflare);
  const cfTesting = testStatuses.cloudflare?.status === "testing";
  const cfCanSave =
    !vaultLoading &&
    vault.available &&
    !cfSaving &&
    (cfSaved
      ? cfHasTokenDraft || cfHasAccountDraft
      : cfHasTokenDraft && cfHasAccountDraft);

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
          <strong className="font-medium text-foreground">
            Encrypted <code className="font-mono text-[12px]">HttpOnly</code> Cookie Vault
          </strong>{" "}
          — Keys are sealed with AES-256-GCM inside an{" "}
          <code className="font-mono text-[12px] text-foreground">HttpOnly</code>{" "}
          browser cookie, hidden from client JavaScript, and never written to{" "}
          <code className="font-mono text-[12px] text-foreground">
            localStorage
          </code>
          , SQLite, or server logs. Saved keys are write-only and cannot be revealed.
        </p>
      </div>

      {/* Unconfigured Vault Warning Banner */}
      {!vaultLoading && !vault.available && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-status-warning/50 bg-status-warning/10 p-3.5"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-status-warning"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <p className="text-[13px] leading-[18px] text-foreground">
            Encrypted BYOK vault is disabled on this server because neither{" "}
            <code className="font-mono text-[12px]">BYOK_VAULT_SECRET</code> nor{" "}
            <code className="font-mono text-[12px]">SESSION_SECRET</code> is set.
            Configure one of them and restart the server to save keys.
          </p>
        </div>
      )}

      {vaultError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-status-error/40 bg-status-error/10 p-3 text-[13px] leading-[18px] text-status-error"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{vaultError}</span>
        </div>
      )}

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
            Add free-tier or personal provider keys. Saved keys stay masked inside your encrypted cookie vault.
          </p>
        </div>

        {/* Toggle Switch: Cookie Lifetime */}
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-card p-3.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-[14px] font-medium leading-[20px] text-foreground">
              Remember keys for 30 days
            </span>
            <span className="text-[13px] leading-[18px] text-muted-foreground">
              When off (default), keys are stored in a session-only cookie and cleared when you close your browser.
            </span>
          </div>
          <ToggleSwitch
            id="toggle-byok-remember"
            checked={rememberKeys}
            disabled={vaultLoading || !vault.available || updatingPersistence}
            onCheckedChange={(checked) => void handlePersistenceToggle(checked)}
            ariaLabel="Remember keys for 30 days"
          />
        </div>

        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {FREE_KEY_ROWS.slice(0, 3).map(renderSingleKeyRow)}

          {/* Row 4: Cloudflare Workers AI (Dual Token + Account ID) */}
          <div className="flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center">
            <div className="flex min-w-[220px] flex-wrap items-center gap-2">
              <label
                htmlFor="byok-input-cloudflare"
                className="text-[14px] font-medium leading-[20px] text-foreground"
              >
                Cloudflare Workers AI
              </label>
              {renderSavedBadge("cloudflare")}
              {renderStatusBadge("cloudflare")}
            </div>

            <div className="flex flex-1 flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
              <input
                id="byok-input-cloudflare"
                type="password"
                value={cfTokenDraft}
                onChange={(event) => {
                  cancelPendingTest("cloudflare");
                  setDrafts((prev) => ({
                    ...prev,
                    cloudflare: event.target.value,
                  }));
                  setConfirmWipe(false);
                  setWipedFeedback(false);
                  clearStatus("cloudflare");
                }}
                placeholder={cfSaved ? "New API Token" : "API Token"}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                aria-label="Cloudflare API Token"
                className="min-w-[140px] flex-1 rounded-lg border border-border bg-panel px-3 py-2 font-mono text-[12px] leading-[16px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <input
                type="password"
                value={cfAccountIdDraft}
                onChange={(event) => {
                  cancelPendingTest("cloudflare");
                  setCfAccountIdDraft(event.target.value);
                  setConfirmWipe(false);
                  setWipedFeedback(false);
                  clearStatus("cloudflare");
                }}
                placeholder={cfSaved ? "New Account ID" : "Account ID"}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                aria-label="Cloudflare Account ID"
                className="w-36 shrink-0 rounded-lg border border-border bg-panel px-3 py-2 font-mono text-[12px] leading-[16px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                type="button"
                disabled={!cfCanSave}
                onClick={() => void handleSaveCloudflare()}
                className="inline-flex shrink-0 items-center justify-center rounded-lg border border-primary/50 bg-accent px-3 py-2 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-accent-foreground transition-colors duration-100 hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                {cfSaving ? "Saving..." : cfSaved ? "Replace" : "Save"}
              </button>
              <button
                type="button"
                disabled={cfTesting || cfSaving || (!cfHasTokenDraft && !cfSaved)}
                onClick={() => void handleTestKey("cloudflare")}
                className="inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-panel px-3 py-2 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                {cfTesting ? "Testing..." : "Test Key"}
              </button>
              {cfSaved && (
                <button
                  type="button"
                  disabled={cfSaving}
                  onClick={() => void handleRemoveKey("cloudflare")}
                  aria-label="Remove Cloudflare credentials"
                  className="inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-panel px-2.5 py-2 text-[12px] font-medium leading-[16px] text-muted-foreground transition-colors duration-100 hover:border-status-error/50 hover:bg-status-error/10 hover:text-status-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Remove
                </button>
              )}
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
            ? "All BYOK credentials cleared from the encrypted HttpOnly cookie vault."
            : isConfirmingWipe
              ? "Click again to permanently clear all keys from your encrypted cookie vault."
              : "Clear all saved credentials from your encrypted HttpOnly cookie vault."}
        </span>

        <div className="flex items-center gap-2">
          {isConfirmingWipe && (
            <button
              type="button"
              disabled={wipingAll}
              onClick={() => setConfirmWipe(false)}
              className="rounded-lg border border-border bg-panel px-3 py-2 text-[13px] font-medium leading-[18px] text-muted-foreground transition-colors duration-100 hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={wipingAll || (!hasAnyByokKey && !isConfirmingWipe)}
            onClick={() => void handleWipeKeys()}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-4 py-2 text-[13px] font-medium leading-[18px] transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error disabled:cursor-not-allowed disabled:opacity-50",
              isConfirmingWipe
                ? "border-status-error bg-status-error text-white"
                : "border-status-error bg-background text-status-error hover:bg-status-error/15"
            )}
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>
              {wipingAll
                ? "Wiping..."
                : isConfirmingWipe
                  ? "Confirm Wipe Keys"
                  : "Wipe All Vault Keys"}
            </span>
          </button>
        </div>
      </footer>
    </div>
  );
}
