"use client";

import * as React from "react";
import { hasAnyByokKey as checkAnyByokKey } from "@/lib/byok";
import {
  BYOK_VAULT_STORAGE_KEY,
  DEFAULT_USER_SETTINGS,
  EMPTY_BYOK_VAULT,
  parseByokVault,
  parseUserSettings,
  USER_SETTINGS_STORAGE_KEY,
  type ByokKeyVault,
  type UserSettings,
} from "@/lib/settings/types";

interface SettingsContextValue {
  settings: UserSettings;
  vault: ByokKeyVault;
  effectiveReducedMotion: boolean;
  hasAnyByokKey: boolean;
  updateSettings: (patch: Partial<UserSettings>) => void;
  updateVault: (patch: Partial<ByokKeyVault>) => void;
  wipeAllKeys: () => void;
  resetSettings: () => void;
}

const SettingsContext = React.createContext<SettingsContextValue | undefined>(
  undefined
);

const settingsListeners = new Set<() => void>();
const vaultListeners = new Set<() => void>();

let cachedSettingsRaw: string | null | undefined = undefined;
let cachedSettingsValue: UserSettings = DEFAULT_USER_SETTINGS;
let settingsMemoryFallback = false;

let cachedVaultRaw: string | null | undefined = undefined;
let cachedVaultValue: ByokKeyVault = EMPTY_BYOK_VAULT;
let vaultMemoryFallback = false;

function notifySettingsListeners() {
  for (const listener of settingsListeners) {
    listener();
  }
}

function notifyVaultListeners() {
  for (const listener of vaultListeners) {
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

function getVaultSnapshot(): ByokKeyVault {
  if (vaultMemoryFallback) {
    return cachedVaultValue;
  }
  try {
    const raw = window.localStorage.getItem(BYOK_VAULT_STORAGE_KEY);
    if (raw !== cachedVaultRaw) {
      cachedVaultRaw = raw;
      cachedVaultValue = parseByokVault(raw);
    }
    return cachedVaultValue;
  } catch {
    return cachedVaultValue;
  }
}

function getVaultServerSnapshot(): ByokKeyVault {
  return EMPTY_BYOK_VAULT;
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

function subscribeVault(callback: () => void): () => void {
  vaultListeners.add(callback);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === BYOK_VAULT_STORAGE_KEY || event.key === null) {
      vaultMemoryFallback = false;
      cachedVaultRaw = undefined;
      callback();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    vaultListeners.delete(callback);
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

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const settings = React.useSyncExternalStore(
    subscribeSettings,
    getSettingsSnapshot,
    getSettingsServerSnapshot
  );

  const vault = React.useSyncExternalStore(
    subscribeVault,
    getVaultSnapshot,
    getVaultServerSnapshot
  );

  const osReducedMotion = React.useSyncExternalStore(
    subscribeOsReducedMotion,
    getOsReducedMotionSnapshot,
    getOsReducedMotionServerSnapshot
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

  const updateVault = React.useCallback((patch: Partial<ByokKeyVault>) => {
    const current = getVaultSnapshot();
    const next: ByokKeyVault = { ...current, ...patch };
    const serialized = JSON.stringify(next);
    cachedVaultRaw = serialized;
    cachedVaultValue = next;
    try {
      window.localStorage.setItem(BYOK_VAULT_STORAGE_KEY, serialized);
      vaultMemoryFallback = false;
    } catch {
      // Keep in-memory state when storage writes fail.
      vaultMemoryFallback = true;
    }
    notifyVaultListeners();
  }, []);

  const wipeAllKeys = React.useCallback(() => {
    cachedVaultRaw = null;
    cachedVaultValue = EMPTY_BYOK_VAULT;
    try {
      window.localStorage.removeItem(BYOK_VAULT_STORAGE_KEY);
      vaultMemoryFallback = false;
    } catch {
      vaultMemoryFallback = true;
    }
    notifyVaultListeners();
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
      effectiveReducedMotion,
      hasAnyByokKey,
      updateSettings,
      updateVault,
      wipeAllKeys,
      resetSettings,
    }),
    [
      settings,
      vault,
      effectiveReducedMotion,
      hasAnyByokKey,
      updateSettings,
      updateVault,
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
