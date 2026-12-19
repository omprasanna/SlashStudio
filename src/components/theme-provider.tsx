"use client";

import * as React from "react";

export type Theme = "system" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";

const STORAGE_KEY = "slashstudio-theme";

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = React.createContext<ThemeContextValue | undefined>(undefined);

function isTheme(value: string | null): value is Theme {
  return value === "system" || value === "dark" || value === "light";
}

let inMemoryTheme: Theme = "system";
let usingMemoryThemeFallback = false;

function readStoredTheme(): Theme {
  if (usingMemoryThemeFallback) {
    return inMemoryTheme;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (isTheme(raw)) {
      inMemoryTheme = raw;
      return raw;
    }
    inMemoryTheme = "system";
    return "system";
  } catch {
    return inMemoryTheme;
  }
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyThemeToDocument(theme: Theme, systemTheme: ResolvedTheme): ResolvedTheme {
  const resolved: ResolvedTheme = theme === "system" ? systemTheme : theme;
  const root = document.documentElement;

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", theme === "system" ? "light dark" : theme);
  }

  root.classList.remove("light", "dark");
  if (theme === "dark") {
    root.classList.add("dark");
  } else if (theme === "light") {
    root.classList.add("light");
  } else {
    root.classList.add(resolved);
  }

  return resolved;
}

const listeners = new Set<() => void>();

function notifyThemeListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribeTheme(callback: () => void): () => void {
  listeners.add(callback);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      usingMemoryThemeFallback = false;
      callback();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    listeners.delete(callback);
    window.removeEventListener("storage", handleStorage);
  };
}

function subscribeSystemTheme(callback: () => void): () => void {
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  mediaQuery.addEventListener("change", callback);
  return () => {
    mediaQuery.removeEventListener("change", callback);
  };
}

function getSystemThemeServerSnapshot(): ResolvedTheme {
  return "dark";
}

function getThemeServerSnapshot(): Theme {
  return "system";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = React.useSyncExternalStore(
    subscribeTheme,
    readStoredTheme,
    getThemeServerSnapshot
  );
  const systemTheme = React.useSyncExternalStore(
    subscribeSystemTheme,
    getSystemTheme,
    getSystemThemeServerSnapshot
  );

  const resolvedTheme: ResolvedTheme = theme === "system" ? systemTheme : theme;

  React.useEffect(() => {
    applyThemeToDocument(theme, systemTheme);
  }, [theme, systemTheme]);

  const setTheme = React.useCallback((nextTheme: Theme) => {
    inMemoryTheme = nextTheme;
    try {
      if (nextTheme === "system") {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, nextTheme);
      }
      usingMemoryThemeFallback = false;
    } catch {
      // Keep in-memory fallback active when storage writes fail.
      usingMemoryThemeFallback = true;
    }
    applyThemeToDocument(nextTheme, getSystemTheme());
    notifyThemeListeners();
  }, []);

  const value = React.useMemo(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
