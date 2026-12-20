"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  Loader2,
  LogOut,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type {
  AdminSettings,
  ShowcaseThreadItem,
  StorageStats,
  VideoRetentionHours,
} from "@/lib/admin/settings";
import { SegmentedControl, ToggleSwitch } from "./controls";

interface TabStorageProps {
  initialSettings: AdminSettings;
  initialStorage: StorageStats;
  initialShowcaseItems: ShowcaseThreadItem[];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.max(
    0,
    Math.min(
      units.length - 1,
      Math.floor(Math.log(bytes) / Math.log(1024))
    )
  );
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function TabStorage({
  initialSettings,
  initialStorage,
  initialShowcaseItems,
}: TabStorageProps) {
  const router = useRouter();

  const [adminSettings, setAdminSettings] =
    React.useState<AdminSettings>(initialSettings);
  const [storage, setStorage] = React.useState<StorageStats>(initialStorage);
  const [showcaseItems, setShowcaseItems] =
    React.useState<ShowcaseThreadItem[]>(initialShowcaseItems);
  const [saveState, setSaveState] = React.useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const [isCleaning, setIsCleaning] = React.useState(false);
  const [cleanupResult, setCleanupResult] = React.useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [signOutError, setSignOutError] = React.useState<string | null>(null);

  const saveSeqRef = React.useRef(0);
  const confirmedSettingsRef = React.useRef<AdminSettings>(initialSettings);

  async function patchAdminSettings(patch: Partial<AdminSettings>) {
    const seq = ++saveSeqRef.current;
    setAdminSettings((prev) => ({ ...prev, ...patch }));
    setSaveState("saving");
    setSaveError(null);

    try {
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? "Failed to update setting.");
      }

      const data = (await response.json()) as { settings: AdminSettings };
      confirmedSettingsRef.current = data.settings;

      if (saveSeqRef.current === seq) {
        setAdminSettings(data.settings);
        setSaveState("saved");
      }
    } catch (err) {
      if (saveSeqRef.current === seq) {
        const confirmed = confirmedSettingsRef.current;
        setAdminSettings((prev) => ({
          ...prev,
          ...("video_retention_hours" in patch
            ? { video_retention_hours: confirmed.video_retention_hours }
            : {}),
          ...("auto_pin_shared_links" in patch
            ? { auto_pin_shared_links: confirmed.auto_pin_shared_links }
            : {}),
          ...("showcase_enabled" in patch
            ? { showcase_enabled: confirmed.showcase_enabled }
            : {}),
        }));
        setSaveState("error");
        setSaveError(
          err instanceof Error ? err.message : "Failed to save admin settings."
        );
      }
    }
  }

  async function handleRunCleanup() {
    if (isCleaning) return;
    setIsCleaning(true);
    setCleanupResult(null);

    try {
      const cleanupRes = await fetch("/api/admin/cleanup", { method: "POST" });
      if (!cleanupRes.ok) {
        const body = (await cleanupRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? "Cleanup failed.");
      }
      const result = (await cleanupRes.json()) as {
        deletedCount: number;
        freedBytes: number;
      };

      const settingsRes = await fetch("/api/admin/settings");
      if (settingsRes.ok) {
        const data = (await settingsRes.json()) as {
          settings: AdminSettings;
          storage: StorageStats;
          showcaseItems: ShowcaseThreadItem[];
        };
        setStorage(data.storage);
        setShowcaseItems(data.showcaseItems);
      } else {
        const storageRes = await fetch("/api/admin/storage");
        if (storageRes.ok) {
          const nextStorage = (await storageRes.json()) as StorageStats;
          setStorage(nextStorage);
        }
      }

      setCleanupResult(
        result.deletedCount === 0
          ? "No expired unpinned videos found."
          : `Cleaned ${result.deletedCount} expired ${
              result.deletedCount === 1 ? "video" : "videos"
            } (${formatBytes(result.freedBytes)} freed).`
      );
    } catch (err) {
      setCleanupResult(
        err instanceof Error
          ? err.message
          : "Unable to complete cleanup right now."
      );
    } finally {
      setIsCleaning(false);
    }
  }

  async function handleSignOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setSignOutError(null);
    let didNavigate = false;
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (response.ok || response.status === 401) {
        didNavigate = true;
        router.push("/login");
        router.refresh();
        return;
      }

      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setSignOutError(
        body?.error?.message ?? `Failed to sign out (HTTP ${response.status}).`
      );
    } catch {
      setSignOutError("Network error while signing out. Please try again.");
    } finally {
      if (!didNavigate) {
        setIsSigningOut(false);
      }
    }
  }

  const usedPercent =
    storage.quotaBytes > 0
      ? Math.min(100, Math.round((storage.totalBytes / storage.quotaBytes) * 100))
      : 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Save Feedback Status Bar */}
      {(saveState !== "idle" || saveError) && (
        <div
          role="status"
          className={
            saveState === "error"
              ? "flex items-center gap-2 rounded-lg border border-status-error/40 bg-status-error/10 px-3.5 py-2 text-[13px] text-foreground"
              : "flex items-center gap-2 rounded-lg border border-border bg-panel px-3.5 py-2 text-[13px] text-muted-foreground"
          }
        >
          {saveState === "saving" && (
            <>
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>Saving to Postgres...</span>
            </>
          )}
          {saveState === "saved" && (
            <>
              <Check className="h-3.5 w-3.5 text-status-ready" aria-hidden="true" />
              <span>Admin setting persisted to Postgres.</span>
            </>
          )}
          {saveState === "error" && (
            <>
              <AlertCircle
                className="h-3.5 w-3.5 text-status-error"
                aria-hidden="true"
              />
              <span>{saveError}</span>
            </>
          )}
        </div>
      )}

      {/* Card 1: Video Retention Policy */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Video Retention Policy
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Configure automatic cleanup for unpinned generated video clips in Vercel Blob.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground">
            Unpinned Video Auto-Expiry
          </span>
          <SegmentedControl<string>
            ariaLabel="Unpinned Video Auto-Expiry"
            mono
            value={
              adminSettings.video_retention_hours === null
                ? "never"
                : String(adminSettings.video_retention_hours)
            }
            onChange={(val) => {
              const parsed: VideoRetentionHours =
                val === "never" ? null : (Number(val) as 12 | 24 | 48 | 72);
              patchAdminSettings({ video_retention_hours: parsed });
            }}
            options={[
              { value: "12", label: "12h" },
              { value: "24", label: "24h" },
              { value: "48", label: "48h" },
              { value: "72", label: "72h" },
              { value: "never", label: "Never" },
            ]}
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
          <div className="flex flex-col gap-0.5">
            <span className="text-[14px] font-medium leading-[20px] text-foreground">
              Auto-Pin Shared Links
            </span>
            <span className="text-[13px] leading-[18px] text-muted-foreground">
              Shared{" "}
              <code className="font-mono text-[12px] text-foreground">
                /s/[slug]
              </code>{" "}
              links are pinned automatically and never expire.
            </span>
          </div>
          <ToggleSwitch
            checked={adminSettings.auto_pin_shared_links}
            onCheckedChange={(auto_pin_shared_links) =>
              patchAdminSettings({ auto_pin_shared_links })
            }
            ariaLabel="Auto-Pin Shared Links"
          />
        </div>
      </section>

      {/* Card 2: Blob Storage Usage & Cleanup */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
              Blob Storage Usage &amp; Cleanup
            </h2>
            <p className="font-mono text-[12px] leading-[16px] text-muted-foreground tabular-nums">
              {formatBytes(storage.totalBytes)} / {formatBytes(storage.quotaBytes)}{" "}
              used in {storage.mediaDir}
            </p>
          </div>

          <button
            type="button"
            disabled={isCleaning}
            onClick={handleRunCleanup}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-panel px-3 py-2 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-foreground transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isCleaning ? (
              <Loader2
                className="h-4 w-4 animate-spin text-muted-foreground motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <Sparkles
                className="h-4 w-4 text-muted-foreground"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            )}
            <span>{isCleaning ? "Cleaning..." : "Run Cleanup Now"}</span>
          </button>
        </div>

        <div
          role="progressbar"
          aria-label="Media storage usage"
          aria-valuenow={usedPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2 w-full overflow-hidden rounded-full border border-border bg-panel"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-200"
            style={{ width: `${Math.max(usedPercent, storage.totalBytes > 0 ? 2 : 0)}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-md border border-border bg-panel px-2.5 py-1 font-mono text-[12px] text-foreground tabular-nums">
            {storage.imageCount} Images ({formatBytes(storage.imageBytes)})
          </span>
          <span className="inline-flex items-center rounded-md border border-border bg-panel px-2.5 py-1 font-mono text-[12px] text-foreground tabular-nums">
            {storage.videoCount} Videos ({formatBytes(storage.videoBytes)})
          </span>
          <span className="inline-flex items-center rounded-md border border-border bg-panel px-2.5 py-1 font-mono text-[12px] text-foreground tabular-nums">
            {storage.pinnedVideoCount} Pinned
          </span>
          {storage.uploadBytes > 0 && (
            <span className="inline-flex items-center rounded-md border border-border bg-panel px-2.5 py-1 font-mono text-[12px] text-foreground tabular-nums">
              {formatBytes(storage.uploadBytes)} Uploads
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-md bg-status-warning/15 px-2.5 py-1 font-mono text-[12px] text-status-warning tabular-nums">
            <span
              className="h-1.5 w-1.5 rounded-full bg-status-warning"
              aria-hidden="true"
            />
            {storage.expiringVideoCount} Expiring Videos
          </span>
        </div>

        {cleanupResult && (
          <p className="text-[12px] text-muted-foreground">{cleanupResult}</p>
        )}
      </section>

      {/* Card 3: Public Showcase Controls */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
              Public Showcase Controls
            </h2>
            <p className="text-[13px] leading-[18px] text-muted-foreground">
              Allow unauthenticated visitors to browse curated threads in read-only mode.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-[12px] font-medium leading-[16px] text-foreground">
              Enable Read-Only Showcase for Visitors
            </span>
            <ToggleSwitch
              checked={adminSettings.showcase_enabled}
              onCheckedChange={(showcase_enabled) =>
                patchAdminSettings({ showcase_enabled })
              }
              ariaLabel="Enable Read-Only Showcase for Visitors"
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-md border border-border bg-panel">
          {showcaseItems.length === 0 ? (
            <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
              No chat threads or showcase items yet. Threads marked as Showcase will appear here.
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border">
                  <th className="px-3 py-2 text-[12px] font-medium text-muted-foreground">
                    Thread / Asset
                  </th>
                  <th className="px-3 py-2 text-[12px] font-medium text-muted-foreground">
                    Type
                  </th>
                  <th className="px-3 py-2 text-[12px] font-medium text-muted-foreground">
                    Slug
                  </th>
                  <th className="px-3 py-2 text-right text-[12px] font-medium text-muted-foreground">
                    Showcase
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {showcaseItems.map((item) => (
                  <tr key={item.id}>
                    <td className="px-3 py-2 text-[13px] text-foreground">
                      {item.title}
                    </td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted-foreground">
                      {item.typesLabel}
                    </td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted-foreground">
                      {item.shareSlug ? `/s/${item.shareSlug}` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <span
                        className={
                          item.isShowcase
                            ? "inline-flex items-center rounded-full bg-status-ready/15 px-2 py-0.5 font-mono text-[11px] text-status-ready"
                            : "inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                        }
                      >
                        {item.isShowcase ? "Public" : "Private"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Card 4: Admin Session */}
      <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-panel text-status-ready">
              <ShieldCheck className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-0.5">
              <h2 className="text-[16px] font-semibold leading-[24px] tracking-[-0.1px] text-foreground">
                Admin Session
              </h2>
              <p className="text-[13px] leading-[18px] text-muted-foreground">
                Signed in via{" "}
                <code className="font-mono text-[12px] text-foreground">.env</code>{" "}
                passphrase
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSigningOut}
            onClick={handleSignOut}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-panel px-3 py-2 text-[12px] font-medium leading-[16px] text-foreground transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <LogOut
              className="h-4 w-4 text-muted-foreground"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>{isSigningOut ? "Signing out..." : "Sign Out"}</span>
          </button>
        </div>

        {signOutError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-status-error/40 bg-status-error/10 px-3 py-2 text-[12px] text-foreground"
          >
            <AlertCircle
              className="h-3.5 w-3.5 shrink-0 text-status-error"
              aria-hidden="true"
            />
            <span>{signOutError}</span>
          </div>
        )}
      </section>
    </div>
  );
}
