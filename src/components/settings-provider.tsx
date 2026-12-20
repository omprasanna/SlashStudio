"use client";

import * as React from "react";
import type { ByokProvider } from "@/lib/auth/constants";
import {
  extractLegacyByokMigrationPayload,
  hasAnyByokKey as checkAnyByokKey,
} from "@/lib/byok";
import {
  BYOK_VAULT_STORAGE_KEY,
  DEFAULT_USER_SETTINGS,
  EMPTY_BYOK_VAULT_STATUS,
  parseByokVault,
  parseUserSettings,
  USER_SETTINGS_STORAGE_KEY,
  type ByokVaultStatus,
  type UserSettings,
} from "@/lib/settings/types";

export interface VaultMutationResult {
  ok: boolean;
  error?: string;
  vault?: ByokVaultStatus;
}

interface SettingsContextValue {
  settings: UserSettings;
  vault: ByokVaultStatus;
  vaultLoading: boolean;
  effectiveReducedMotion: boolean;
  hasAnyByokKey: boolean;
  updateSettings: (patch: Partial<UserSettings>) => void;
  refreshVault: () => Promise<ByokVaultStatus | null>;
  saveProviderKey: (
    provider: ByokProvider,
    entry: { apiKey?: string; accountId?: string },
    options?: { persistent?: boolean }
  ) => Promise<VaultMutationResult>;
  removeProviderKey: (provider: ByokProvider) => Promise<VaultMutationResult>;
  setVaultPersistence: (persistent: boolean) => Promise<VaultMutationResult>;
  wipeAllKeys: () => Promise<VaultMutationResult>;
  resetSettings: () => void;
}

const VAULT_BROADCAST_CHANNEL = "slashstudio-byok-vault";
const VAULT_API_PATH = "/api/byok/vault";

const SettingsContext = React.createContext<SettingsContextValue | undefined>(
  undefined
);

const settingsListeners = new Set<() => void>();

let cachedSettingsRaw: string | null | undefined = undefined;
let cachedSettingsValue: UserSettings = DEFAULT_USER_SETTINGS;
let settingsMemoryFallback = false;

function notifySettingsListeners() {
  for (const listener of settingsListeners) {
    listener();
  }
}

function getSettingsSnapshot(): UserSettings {
  if (settingsMemoryFallback) {
    return cachedSettingsValue;
  }
  try {
    const raw = window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY);
    if (raw !== cachedSettingsRaw) {
      cachedSettingsRaw = raw;
      cachedSettingsValue = parseUserSettings(raw);
    }
    return cachedSettingsValue;
  } catch {
    return cachedSettingsValue;
  }
}

function getSettingsServerSnapshot(): UserSettings {
  return DEFAULT_USER_SETTINGS;
}

function subscribeSettings(callback: () => void): () => void {
  settingsListeners.add(callback);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === USER_SETTINGS_STORAGE_KEY || event.key === null) {
      settingsMemoryFallback = false;
      cachedSettingsRaw = undefined;
      callback();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    settingsListeners.delete(callback);
    window.removeEventListener("storage", handleStorage);
  };
}

function subscribeOsReducedMotion(callback: () => void): () => void {
  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  mediaQuery.addEventListener("change", callback);
  return () => {
    mediaQuery.removeEventListener("change", callback);
  };
}

function getOsReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getOsReducedMotionServerSnapshot(): boolean {
  return false;
}

function isVaultStatusPayload(value: unknown): value is ByokVaultStatus {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.available === "boolean" &&
    typeof record.persistent === "boolean" &&
    Boolean(record.providers && typeof record.providers === "object")
  );
}

async function readApiErrorMessage(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await response.json()) as {
      error?: { message?: string };
    } | null;
    if (data?.error?.message && typeof data.error.message === "string") {
      return data.error.message;
    }
  } catch {
    // ignore invalid JSON
  }
  return fallback;
}

function postVaultBroadcast() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return;
  }
  try {
    const channel = new BroadcastChannel(VAULT_BROADCAST_CHANNEL);
    channel.postMessage({ type: "updated", ts: Date.now() });
    channel.close();
  } catch {
    // Ignore environments where BroadcastChannel is unavailable.
  }
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const settings = React.useSyncExternalStore(
    subscribeSettings,
    getSettingsSnapshot,
    getSettingsServerSnapshot
  );

  const osReducedMotion = React.useSyncExternalStore(
    subscribeOsReducedMotion,
    getOsReducedMotionSnapshot,
    getOsReducedMotionServerSnapshot
  );

  const [vault, setVault] = React.useState<ByokVaultStatus>(
    EMPTY_BYOK_VAULT_STATUS
  );
  const [vaultLoading, setVaultLoading] = React.useState(true);
  const vaultQueueRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const vaultMutationSeqRef = React.useRef(0);

  const enqueueVaultOp = React.useCallback(
    <T,>(op: () => Promise<T>): Promise<T> => {
      const next = vaultQueueRef.current.then(op, op);
      vaultQueueRef.current = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    []
  );

  const effectiveReducedMotion =
    settings.reducedMotion === "system"
      ? osReducedMotion
      : settings.reducedMotion === "on";

  React.useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = settings.layoutDensity;
    root.dataset.reducedMotion = String(effectiveReducedMotion);
    root.style.setProperty("--slash-font-size", `${settings.fontScale}px`);
  }, [settings.layoutDensity, settings.fontScale, effectiveReducedMotion]);

  const refreshVault = React.useCallback(async (): Promise<ByokVaultStatus | null> => {
    const seqAtStart = vaultMutationSeqRef.current;
    try {
      const response = await fetch(VAULT_API_PATH, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) return null;
      const data: unknown = await response.json();
      if (!isVaultStatusPayload(data)) return null;
      if (seqAtStart !== vaultMutationSeqRef.current) {
        return null;
      }
      setVault(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    async function initVault() {
      await enqueueVaultOp(async () => {
        if (cancelled) return;
        let migratedStatus: ByokVaultStatus | null = null;

        try {
          const legacyRaw = window.localStorage.getItem(BYOK_VAULT_STORAGE_KEY);
          if (legacyRaw !== null) {
            const parsedLegacy = parseByokVault(legacyRaw);
            const payload = extractLegacyByokMigrationPayload(parsedLegacy);
            const hasLegacyKeys = Object.keys(payload).length > 0;

            if (!hasLegacyKeys) {
              try {
                window.localStorage.removeItem(BYOK_VAULT_STORAGE_KEY);
              } catch {
                // ignore storage errors
              }
            } else {
              try {
                vaultMutationSeqRef.current += 1;
                const migrateRes = await fetch(VAULT_API_PATH, {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  credentials: "same-origin",
                  cache: "no-store",
                  body: JSON.stringify({
                    providers: payload,
                    persistent: false,
                    migrateOnlyIfEmpty: true,
                  }),
                });
                if (migrateRes.ok) {
                  const data: unknown = await migrateRes.json();
                  if (isVaultStatusPayload(data)) {
                    migratedStatus = data;
                  }
                  try {
                    window.localStorage.removeItem(BYOK_VAULT_STORAGE_KEY);
                  } catch {
                    // ignore storage errors
                  }
                  postVaultBroadcast();
                }
              } catch {
                // Leave legacy entry until vault endpoint is reachable so keys aren't silently lost.
              }
            }
          }
        } catch {
          // Ignore localStorage access errors (e.g., strict privacy mode).
        }

        if (cancelled) return;

        if (migratedStatus) {
          setVault(migratedStatus);
          setVaultLoading(false);
          return;
        }

        const seqAtStart = vaultMutationSeqRef.current;
        try {
          const response = await fetch(VAULT_API_PATH, {
            method: "GET",
            cache: "no-store",
            credentials: "same-origin",
          });
          if (!cancelled && response.ok) {
            const data: unknown = await response.json();
            if (
              !cancelled &&
              seqAtStart === vaultMutationSeqRef.current &&
              isVaultStatusPayload(data)
            ) {
              setVault(data);
            }
          }
        } catch {
          // Keep empty status until next refresh.
        } finally {
          if (!cancelled) {
            setVaultLoading(false);
          }
        }
      });
    }

    void initVault();

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(VAULT_BROADCAST_CHANNEL);
        channel.onmessage = () => {
          void refreshVault();
        };
      } catch {
        channel = null;
      }
    }

    return () => {
      cancelled = true;
      channel?.close();
    };
  }, [enqueueVaultOp, refreshVault]);

  const mutateVault = React.useCallback(
    (
      body: Record<string, unknown>,
      fallbackError: string
    ): Promise<VaultMutationResult> =>
      enqueueVaultOp(async () => {
        vaultMutationSeqRef.current += 1;
        try {
          const response = await fetch(VAULT_API_PATH, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            cache: "no-store",
            body: JSON.stringify(body),
          });

          if (!response.ok) {
            const error = await readApiErrorMessage(response, fallbackError);
            return { ok: false, error };
          }

          const data: unknown = await response.json();
          if (!isVaultStatusPayload(data)) {
            return { ok: false, error: fallbackError };
          }

          setVault(data);
          postVaultBroadcast();
          return { ok: true, vault: data };
        } catch {
          return { ok: false, error: fallbackError };
        }
      }),
    [enqueueVaultOp]
  );

  const saveProviderKey = React.useCallback(
    async (
      provider: ByokProvider,
      entry: { apiKey?: string; accountId?: string },
      options?: { persistent?: boolean }
    ): Promise<VaultMutationResult> => {
      const payload: Record<string, unknown> = {
        providers: { [provider]: entry },
      };
      if (typeof options?.persistent === "boolean") {
        payload.persistent = options.persistent;
      }
      return mutateVault(payload, `Failed to save ${provider} key.`);
    },
    [mutateVault]
  );

  const removeProviderKey = React.useCallback(
    async (provider: ByokProvider): Promise<VaultMutationResult> => {
      return mutateVault(
        { providers: { [provider]: null } },
        `Failed to remove ${provider} key.`
      );
    },
    [mutateVault]
  );

  const setVaultPersistence = React.useCallback(
    async (persistent: boolean): Promise<VaultMutationResult> => {
      return mutateVault(
        { persistent },
        "Failed to update vault cookie lifetime."
      );
    },
    [mutateVault]
  );

  const wipeAllKeys = React.useCallback(
    (): Promise<VaultMutationResult> =>
      enqueueVaultOp(async () => {
        vaultMutationSeqRef.current += 1;
        try {
          window.localStorage.removeItem(BYOK_VAULT_STORAGE_KEY);
        } catch {
          // ignore storage errors
        }

        try {
          const response = await fetch(VAULT_API_PATH, {
            method: "DELETE",
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) {
            const error = await readApiErrorMessage(
              response,
              "Failed to clear encrypted BYOK vault."
            );
            return { ok: false, error };
          }
          const data: unknown = await response.json();
          const nextStatus = isVaultStatusPayload(data)
            ? data
            : EMPTY_BYOK_VAULT_STATUS;
          setVault(nextStatus);
          postVaultBroadcast();
          return { ok: true, vault: nextStatus };
        } catch {
          return { ok: false, error: "Failed to clear encrypted BYOK vault." };
        }
      }),
    [enqueueVaultOp]
  );

  const updateSettings = React.useCallback((patch: Partial<UserSettings>) => {
    const current = getSettingsSnapshot();
    const next: UserSettings = { ...current, ...patch };
    const serialized = JSON.stringify(next);
    cachedSettingsRaw = serialized;
    cachedSettingsValue = next;
    try {
      window.localStorage.setItem(USER_SETTINGS_STORAGE_KEY, serialized);
      settingsMemoryFallback = false;
    } catch {
      // Keep in-memory state when storage writes fail.
      settingsMemoryFallback = true;
    }
    notifySettingsListeners();
  }, []);

  const resetSettings = React.useCallback(() => {
    cachedSettingsRaw = null;
    cachedSettingsValue = DEFAULT_USER_SETTINGS;
    try {
      window.localStorage.removeItem(USER_SETTINGS_STORAGE_KEY);
      settingsMemoryFallback = false;
    } catch {
      settingsMemoryFallback = true;
    }
    notifySettingsListeners();
  }, []);

  const hasAnyByokKey = React.useMemo(() => checkAnyByokKey(vault), [vault]);

  const value = React.useMemo<SettingsContextValue>(
    () => ({
      settings,
      vault,
      vaultLoading,
      effectiveReducedMotion,
      hasAnyByokKey,
      updateSettings,
      refreshVault,
      saveProviderKey,
      removeProviderKey,
      setVaultPersistence,
      wipeAllKeys,
      resetSettings,
    }),
    [
      settings,
      vault,
      vaultLoading,
      effectiveReducedMotion,
      hasAnyByokKey,
      updateSettings,
      refreshVault,
      saveProviderKey,
      removeProviderKey,
      setVaultPersistence,
      wipeAllKeys,
      resetSettings,
    ]
  );

  return (
    <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
  );
}

export function useUserSettings(): SettingsContextValue {
  const ctx = React.useContext(SettingsContext);
  if (!ctx) {
    throw new Error("useUserSettings must be used within a SettingsProvider");
  }
  return ctx;
}
