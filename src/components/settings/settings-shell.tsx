"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Database,
  KeyRound,
  Lock,
  SlidersHorizontal,
  SunMoon,
} from "lucide-react";
import type {
  AdminSettings,
  ShowcaseThreadItem,
  StorageStats,
} from "@/lib/admin/settings";
import { useUserSettings } from "@/components/settings-provider";
import {
  getKeyModeBadgeLabel,
  resolveEffectiveKeyMode,
} from "@/lib/settings/types";
import { cn } from "@/lib/utils";
import { TabAppearance } from "./tab-appearance";
import { TabGeneration } from "./tab-generation";
import { TabProviders } from "./tab-providers";
import { TabStorage } from "./tab-storage";

export type SettingsTabId =
  | "appearance"
  | "generation"
  | "providers"
  | "storage";

interface AdminInitialData {
  settings: AdminSettings;
  storage: StorageStats;
  showcaseItems: ShowcaseThreadItem[];
}

interface SettingsShellProps {
  isAdmin: boolean;
  initialTab: SettingsTabId;
  initialAdminData: AdminInitialData | null;
}

interface TabNavItem {
  id: SettingsTabId;
  label: string;
  badge: "Local" | "Admin" | null;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

export function SettingsShell({
  isAdmin,
  initialTab,
  initialAdminData,
}: SettingsShellProps) {
  const { settings, hasAnyByokKey } = useUserSettings();

  const tabs = React.useMemo<TabNavItem[]>(() => {
    const base: TabNavItem[] = [
      {
        id: "appearance",
        label: "Appearance & Accessibility",
        badge: "Local",
        icon: SunMoon,
      },
      {
        id: "generation",
        label: "Generation & Media",
        badge: "Local",
        icon: SlidersHorizontal,
      },
      {
        id: "providers",
        label: "Providers & BYOK",
        badge: null,
        icon: KeyRound,
      },
    ];

    if (isAdmin) {
      base.push({
        id: "storage",
        label: "Storage & Showcase",
        badge: "Admin",
        icon: Database,
      });
    }

    return base;
  }, [isAdmin]);

  const safeInitialTab: SettingsTabId =
    !isAdmin && initialTab === "storage" ? "providers" : initialTab;

  const [activeTab, setActiveTab] =
    React.useState<SettingsTabId>(safeInitialTab);
  const [prevInitialTab, setPrevInitialTab] =
    React.useState<SettingsTabId>(safeInitialTab);

  if (prevInitialTab !== safeInitialTab) {
    setPrevInitialTab(safeInitialTab);
    setActiveTab(safeInitialTab);
  }

  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  const selectTab = React.useCallback((nextTab: SettingsTabId) => {
    setActiveTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) {
    let nextIndex = -1;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % tabs.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex !== -1) {
      event.preventDefault();
      const target = tabs[nextIndex];
      selectTab(target.id);
      tabRefs.current[target.id]?.focus();
    }
  }

  const effectiveMode = resolveEffectiveKeyMode(
    isAdmin,
    settings.activeKeyMode,
    hasAnyByokKey
  );
  const modeLabel = getKeyModeBadgeLabel(
    isAdmin,
    effectiveMode,
    hasAnyByokKey
  );

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Top Bar */}
      <header className="z-20 flex h-11 w-full shrink-0 items-center justify-between gap-3 border-b border-border bg-panel px-4">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] font-medium leading-[18px] text-muted-foreground transition-colors duration-100 hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Back to Workspace</span>
          </Link>
          <span className="h-4 w-px bg-border" aria-hidden="true" />
          <h1 className="text-[16px] font-semibold leading-[24px] tracking-[-0.1px] text-foreground">
            Settings
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {!isAdmin && (
            <Link
              href="/login"
              className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors duration-100 hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Admin Login
            </Link>
          )}
          <span className="inline-flex items-center rounded-full border border-primary/60 bg-accent px-3 py-0.5 font-mono text-[12px] font-medium text-accent-foreground">
            {modeLabel}
          </span>
        </div>
      </header>

      {/* Centered Container (max-width 1040px) */}
      <main className="mx-auto w-full max-w-[1040px] flex-1 px-6 py-8">
        <div className="flex flex-col items-start gap-8 md:flex-row">
          {/* Left Navigation Rail */}
          <aside className="flex w-full shrink-0 flex-col gap-1 md:w-[248px]">
            <div
              role="tablist"
              aria-label="Settings sections"
              aria-orientation="vertical"
              className="flex flex-col gap-1"
            >
              {tabs.map((tab, index) => {
                const Icon = tab.icon;
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[tab.id] = el;
                    }}
                    id={`settings-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={`settings-panel-${tab.id}`}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => selectTab(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, index)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      isSelected
                        ? "rounded-r-lg border-l-2 border-primary bg-surface-hover text-foreground"
                        : "rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          isSelected ? "text-primary" : "text-muted-foreground"
                        )}
                        strokeWidth={1.5}
                      />
                      <span className="truncate text-[13px] font-medium leading-[18px]">
                        {tab.label}
                      </span>
                    </span>

                    {tab.badge === "Local" && (
                      <span className="shrink-0 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                        Local
                      </span>
                    )}

                    {tab.badge === "Admin" && (
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium",
                          isSelected
                            ? "border-primary/60 bg-accent text-accent-foreground"
                            : "border-border bg-card text-muted-foreground"
                        )}
                      >
                        <Lock className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                        <span>Admin</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Content Panels */}
          <div className="w-full min-w-0 flex-1">
            <div
              id="settings-panel-appearance"
              role="tabpanel"
              aria-labelledby="settings-tab-appearance"
              hidden={activeTab !== "appearance"}
            >
              <TabAppearance />
            </div>

            <div
              id="settings-panel-generation"
              role="tabpanel"
              aria-labelledby="settings-tab-generation"
              hidden={activeTab !== "generation"}
            >
              <TabGeneration />
            </div>

            <div
              id="settings-panel-providers"
              role="tabpanel"
              aria-labelledby="settings-tab-providers"
              hidden={activeTab !== "providers"}
            >
              <TabProviders isAdmin={isAdmin} />
            </div>

            {isAdmin && initialAdminData && (
              <div
                id="settings-panel-storage"
                role="tabpanel"
                aria-labelledby="settings-tab-storage"
                hidden={activeTab !== "storage"}
              >
                <TabStorage
                  initialSettings={initialAdminData.settings}
                  initialStorage={initialAdminData.storage}
                  initialShowcaseItems={initialAdminData.showcaseItems}
                />
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
