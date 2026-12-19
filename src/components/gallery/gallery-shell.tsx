"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Grid3x3,
  HardDrive,
  Images,
  LayoutGrid,
  Loader2,
  Search,
  X,
} from "lucide-react";
import { useUserSettings } from "@/components/settings-provider";
import { MediaLightbox } from "@/components/workspace/media-lightbox";
import type { WorkspaceMediaAsset } from "@/components/workspace/types";
import type { StorageStats, VideoRetentionHours } from "@/lib/admin/settings";
import type {
  GalleryQueryResult,
  GallerySortOrder,
} from "@/lib/media/gallery";
import { resolveEffectiveKeyMode } from "@/lib/settings/types";
import { DeleteConfirmDialog } from "./delete-confirm-dialog";
import { GalleryCard } from "./gallery-card";

type GalleryTabId = "all" | "images" | "videos" | "pinned" | "expiring";
type GridDensity = "comfortable" | "compact";

interface GalleryShellProps {
  initialIsAdmin: boolean;
  initialData: GalleryQueryResult;
  initialStorage: StorageStats | null;
  initialRetentionHours: VideoRetentionHours;
  initialNowMs: number;
}

interface GalleryNotice {
  id: number;
  tone: "success" | "error" | "info";
  message: string;
  href?: string;
  actionLabel?: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.max(
    0,
    Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  );
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function isAssetExpiringSoon(asset: WorkspaceMediaAsset): boolean {
  return (
    asset.type === "video" &&
    asset.status === "active" &&
    !asset.isPinned &&
    !asset.isShowcase &&
    !asset.shareSlug &&
    asset.expiresAt !== null
  );
}

function tabToQueryParams(tab: GalleryTabId): {
  type: "all" | "image" | "video";
  pinned: boolean;
  expiringSoon: boolean;
} {
  switch (tab) {
    case "images":
      return { type: "image", pinned: false, expiringSoon: false };
    case "videos":
      return { type: "video", pinned: false, expiringSoon: false };
    case "pinned":
      return { type: "all", pinned: true, expiringSoon: false };
    case "expiring":
      return { type: "video", pinned: false, expiringSoon: true };
    default:
      return { type: "all", pinned: false, expiringSoon: false };
  }
}

export function GalleryShell({
  initialIsAdmin,
  initialData,
  initialStorage,
  initialRetentionHours,
  initialNowMs,
}: GalleryShellProps) {
  const router = useRouter();
  const { settings, effectiveReducedMotion, hasAnyByokKey, updateSettings } =
    useUserSettings();

  const [assets, setAssets] = React.useState<WorkspaceMediaAsset[]>(
    initialData.assets as WorkspaceMediaAsset[]
  );
  const [total, setTotal] = React.useState(initialData.total);
  const [page, setPage] = React.useState(initialData.page);
  const [totalPages, setTotalPages] = React.useState(initialData.totalPages);
  const [expiringSoonCount, setExpiringSoonCount] = React.useState(
    initialData.expiringSoonCount
  );
  const [showcaseEnabled, setShowcaseEnabled] = React.useState(
    initialData.showcaseEnabled
  );
  const [storage, setStorage] = React.useState<StorageStats | null>(initialStorage);

  const [activeTab, setActiveTab] = React.useState<GalleryTabId>("all");
  const [searchInput, setSearchInput] = React.useState("");
  const [debouncedQuery, setDebouncedQuery] = React.useState("");
  const [sortOrder, setSortOrder] = React.useState<GallerySortOrder>("newest");
  const [gridDensity, setGridDensity] = React.useState<GridDensity>("comfortable");

  const [loading, setLoading] = React.useState(false);
  const [lightboxAsset, setLightboxAsset] =
    React.useState<WorkspaceMediaAsset | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<WorkspaceMediaAsset | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [notice, setNotice] = React.useState<GalleryNotice | null>(null);
  const [nowMs, setNowMs] = React.useState(initialNowMs);

  const isFirstFetchRef = React.useRef(true);
  const assetsRef = React.useRef<WorkspaceMediaAsset[]>(
    initialData.assets as WorkspaceMediaAsset[]
  );
  const totalRef = React.useRef<number>(initialData.total);
  const skipNextFetchKeyRef = React.useRef<string | null>(null);
  const noticeTimerRef = React.useRef<number | null>(null);
  const noticeSeqRef = React.useRef(0);
  const requestSeqRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);

  const isShowcaseMode = !initialIsAdmin;
  const effectiveMode = resolveEffectiveKeyMode(
    initialIsAdmin,
    settings.activeKeyMode,
    hasAnyByokKey
  );
  const canAnimate =
    initialIsAdmin || (effectiveMode === "byok" && hasAnyByokKey);
  const compact = gridDensity === "compact";

  React.useEffect(() => {
    assetsRef.current = assets;
    totalRef.current = total;
  }, [assets, total]);

  // Hydration-safe ticking clock for live "Expires in Xh" countdown badges
  React.useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showNotice = React.useCallback(
    (
      tone: GalleryNotice["tone"],
      message: string,
      action?: { href: string; label: string }
    ) => {
      noticeSeqRef.current += 1;
      const nextId = noticeSeqRef.current;
      setNotice({
        id: nextId,
        tone,
        message,
        href: action?.href,
        actionLabel: action?.label,
      });
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        setNotice((curr) => (curr?.id === nextId ? null : curr));
      }, 4200);
    },
    []
  );

  // Debounce search query cleanly
  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setPage(1);
      setDebouncedQuery(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery]);

  const fetchGallery = React.useCallback(
    async (params: {
      tab: GalleryTabId;
      q: string;
      sort: GallerySortOrder;
      page: number;
    }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++requestSeqRef.current;

      const { type, pinned, expiringSoon } = tabToQueryParams(params.tab);
      const url = new URL("/api/media", window.location.origin);
      url.searchParams.set("type", type);
      if (pinned) url.searchParams.set("pinned", "true");
      if (expiringSoon) url.searchParams.set("expiringSoon", "true");
      if (params.q) url.searchParams.set("q", params.q);
      url.searchParams.set("sort", params.sort);
      url.searchParams.set("page", String(params.page));
      url.searchParams.set("pageSize", String(initialData.pageSize));

      setLoading(true);
      try {
        const res = await fetch(url.pathname + url.search, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Request failed (${res.status})`);
        }
        const data = (await res.json()) as GalleryQueryResult;
        if (seq !== requestSeqRef.current) return;
        const nextAssets = data.assets as WorkspaceMediaAsset[];
        assetsRef.current = nextAssets;
        totalRef.current = data.total;
        if (data.page !== params.page) {
          skipNextFetchKeyRef.current = `${params.tab}\0${params.q}\0${params.sort}\0${data.page}`;
        }
        setAssets(nextAssets);
        setTotal(data.total);
        setPage(data.page);
        setTotalPages(data.totalPages);
        setExpiringSoonCount(data.expiringSoonCount);
        setShowcaseEnabled(data.showcaseEnabled);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (seq !== requestSeqRef.current) return;
        showNotice("error", "Could not refresh media library. Please try again.");
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [initialData.pageSize, showNotice]
  );

  React.useEffect(() => {
    if (isFirstFetchRef.current) {
      isFirstFetchRef.current = false;
      return;
    }
    const fetchKey = `${activeTab}\0${debouncedQuery}\0${sortOrder}\0${page}`;
    if (skipNextFetchKeyRef.current === fetchKey) {
      skipNextFetchKeyRef.current = null;
      return;
    }
    skipNextFetchKeyRef.current = null;
    void fetchGallery({
      tab: activeTab,
      q: debouncedQuery,
      sort: sortOrder,
      page,
    });
  }, [activeTab, debouncedQuery, sortOrder, page, fetchGallery]);

  const refreshStorageStats = React.useCallback(async () => {
    if (!initialIsAdmin) return;
    try {
      const res = await fetch("/api/admin/storage", { cache: "no-store" });
      if (!res.ok) return;
      const stats = (await res.json()) as StorageStats;
      setStorage(stats);
    } catch {
      // Non-blocking header metric refresh
    }
  }, [initialIsAdmin]);

  const removeAssetFromCurrentPage = React.useCallback(
    (assetId: string) => {
      const currentAssets = assetsRef.current;
      if (!currentAssets.some((a) => a.id === assetId)) {
        return;
      }
      const nextAssets = currentAssets.filter((a) => a.id !== assetId);
      const remainingOnPage = nextAssets.length;
      const nextTotal = Math.max(0, totalRef.current - 1);
      const nextTotalPages =
        nextTotal === 0 ? 0 : Math.ceil(nextTotal / initialData.pageSize);

      assetsRef.current = nextAssets;
      totalRef.current = nextTotal;
      setAssets(nextAssets);
      setTotal(nextTotal);
      setTotalPages(nextTotalPages);

      if (remainingOnPage === 0 && page > 1) {
        setPage(Math.max(1, Math.min(page - 1, nextTotalPages || 1)));
      } else if (
        (page - 1) * initialData.pageSize + remainingOnPage < nextTotal
      ) {
        void fetchGallery({
          tab: activeTab,
          q: debouncedQuery,
          sort: sortOrder,
          page,
        });
      }
    },
    [
      activeTab,
      debouncedQuery,
      fetchGallery,
      initialData.pageSize,
      page,
      sortOrder,
    ]
  );

  const applyAssetUpdate = React.useCallback(
    (previous: WorkspaceMediaAsset, updated: WorkspaceMediaAsset) => {
      const wasExpiring = isAssetExpiringSoon(previous);
      const nowExpiring = isAssetExpiringSoon(updated);
      if (wasExpiring !== nowExpiring) {
        setExpiringSoonCount((curr) =>
          Math.max(0, curr + (nowExpiring ? 1 : -1))
        );
      }

      const stillMatchesTab =
        (activeTab === "pinned" && updated.isPinned) ||
        (activeTab === "expiring" && nowExpiring) ||
        (activeTab !== "pinned" && activeTab !== "expiring");

      if (stillMatchesTab) {
        if (assetsRef.current.some((a) => a.id === updated.id)) {
          assetsRef.current = assetsRef.current.map((a) =>
            a.id === updated.id ? updated : a
          );
          setAssets((prev) =>
            prev.map((a) => (a.id === updated.id ? updated : a))
          );
        } else {
          void fetchGallery({
            tab: activeTab,
            q: debouncedQuery,
            sort: sortOrder,
            page,
          });
        }
      } else {
        removeAssetFromCurrentPage(updated.id);
      }

      setLightboxAsset((curr) => (curr?.id === updated.id ? updated : curr));
    },
    [
      activeTab,
      debouncedQuery,
      fetchGallery,
      page,
      removeAssetFromCurrentPage,
      sortOrder,
    ]
  );

  const handleTogglePin = React.useCallback(
    async (asset: WorkspaceMediaAsset) => {
      if (!initialIsAdmin) return;
      try {
        const res = await fetch(`/api/media/${asset.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isPinned: !asset.isPinned }),
        });
        if (!res.ok) {
          showNotice("error", "Could not update pin status.");
          return;
        }
        const data = (await res.json()) as { asset?: WorkspaceMediaAsset };
        if (data.asset) {
          applyAssetUpdate(asset, data.asset);
          showNotice(
            "success",
            data.asset.isPinned
              ? "Pinned asset — protected from automatic expiry."
              : "Unpinned asset — retention policy resumed."
          );
        }
      } catch {
        showNotice("error", "Network error while updating pin status.");
      }
    },
    [initialIsAdmin, applyAssetUpdate, showNotice]
  );

  const handleToggleShowcase = React.useCallback(
    async (asset: WorkspaceMediaAsset) => {
      if (!initialIsAdmin) return;
      try {
        const res = await fetch(`/api/media/${asset.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isShowcase: !asset.isShowcase }),
        });
        if (!res.ok) {
          showNotice("error", "Could not update showcase visibility.");
          return;
        }
        const data = (await res.json()) as { asset?: WorkspaceMediaAsset };
        if (data.asset) {
          applyAssetUpdate(asset, data.asset);
          showNotice(
            "success",
            data.asset.isShowcase
              ? "Added to public Showcase."
              : "Removed from public Showcase."
          );
        }
      } catch {
        showNotice("error", "Network error while updating showcase status.");
      }
    },
    [initialIsAdmin, applyAssetUpdate, showNotice]
  );

  const handleCopyShareLink = React.useCallback(
    async (asset: WorkspaceMediaAsset): Promise<boolean> => {
      if (isShowcaseMode) {
        const relativeTarget = asset.shareUrl || asset.url || "/gallery";
        const fullUrl =
          typeof window !== "undefined"
            ? `${window.location.origin}${relativeTarget}`
            : relativeTarget;
        let copied = false;
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(fullUrl);
            copied = true;
          } catch {
            copied = false;
          }
        }
        showNotice(
          copied ? "success" : "info",
          copied
            ? `Copied link (${relativeTarget}).`
            : `Share link: ${fullUrl}`
        );
        return copied;
      }

      try {
        const res = await fetch("/api/share", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mediaAssetId: asset.id, showPrompt: true }),
        });
        if (!res.ok) {
          showNotice("error", "Could not generate share link.");
          return false;
        }
        const data = (await res.json()) as {
          slug: string;
          url: string;
          autoPinned: boolean;
        };
        const fullUrl =
          typeof window !== "undefined"
            ? `${window.location.origin}${data.url}`
            : data.url;
        let copied = false;
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(fullUrl);
            copied = true;
          } catch {
            copied = false;
          }
        }

        const updated: WorkspaceMediaAsset = {
          ...asset,
          shareSlug: data.slug,
          shareUrl: data.url,
          isPinned: data.autoPinned ? true : asset.isPinned,
          expiresAt: data.autoPinned ? null : asset.expiresAt,
        };
        applyAssetUpdate(asset, updated);

        showNotice(
          copied ? "success" : "info",
          copied
            ? data.autoPinned
              ? `Copied ${fullUrl} and auto-pinned asset.`
              : `Copied share link (${fullUrl}).`
            : `Share link created: ${fullUrl}`,
          { href: data.url, label: "Open Share" }
        );
        return copied;
      } catch {
        showNotice("error", "Network error while creating share link.");
        return false;
      }
    },
    [isShowcaseMode, applyAssetUpdate, showNotice]
  );

  const handleConfirmDelete = React.useCallback(
    async (asset: WorkspaceMediaAsset) => {
      if (!initialIsAdmin || deleting) return;
      setDeleting(true);
      try {
        const res = await fetch(`/api/media/${asset.id}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          showNotice("error", "Could not delete media asset.");
          return;
        }

        const wasExpiring = isAssetExpiringSoon(asset);
        removeAssetFromCurrentPage(asset.id);
        if (wasExpiring) {
          setExpiringSoonCount((curr) => Math.max(0, curr - 1));
        }
        setLightboxAsset((curr) => (curr?.id === asset.id ? null : curr));
        setDeleteTarget(null);
        showNotice(
          "success",
          asset.status === "expired"
            ? "Expired record removed."
            : "Media asset deleted from disk."
        );
        void refreshStorageStats();
      } catch {
        showNotice("error", "Network error while deleting media asset.");
      } finally {
        setDeleting(false);
      }
    },
    [
      initialIsAdmin,
      deleting,
      removeAssetFromCurrentPage,
      refreshStorageStats,
      showNotice,
    ]
  );

  const handleTabChange = (tab: GalleryTabId) => {
    setPage(1);
    setActiveTab(tab);
  };

  const handleClearFilters = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setActiveTab("all");
    setSortOrder("newest");
    setPage(1);
  };

  const hasActiveFilters =
    activeTab !== "all" || Boolean(debouncedQuery) || sortOrder !== "newest";

  const tabs: Array<{ id: GalleryTabId; label: string; amberDot?: boolean }> = [
    { id: "all", label: "All" },
    { id: "images", label: "Images" },
    { id: "videos", label: "Videos" },
    { id: "pinned", label: "Pinned" },
    ...(initialIsAdmin
      ? [
          {
            id: "expiring" as const,
            label: `Expiring Soon (${expiringSoonCount})`,
            amberDot: true,
          },
        ]
      : []),
  ];

  const gridClass = compact
    ? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6"
    : "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4";

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Header Bar (matching Stitch Media Library) */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-panel px-4 py-2.5 sm:h-14 sm:flex-nowrap sm:px-6 sm:py-0">
        {/* Left: Back link + Title + Asset Count */}
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-border bg-card px-2.5 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Workspace</span>
          </Link>
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h1 className="truncate text-[16px] font-semibold tracking-tight text-foreground">
              Media Library
            </h1>
            <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">
              {total} {total === 1 ? "asset" : "assets"}
            </span>
          </div>
        </div>

        {/* Center: Search Input */}
        <div className="order-3 w-full sm:order-2 sm:max-w-md sm:flex-1">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search prompts, styles, or models..."
              aria-label="Search prompts, styles, or models"
              className="h-8 w-full rounded-md border border-border bg-card pl-8 pr-8 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setDebouncedQuery("");
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>

        {/* Right: Poster Saver Toggle + Admin Storage Chip */}
        <div className="order-2 flex shrink-0 items-center gap-2 sm:order-3">
          <button
            type="button"
            aria-pressed={settings.lowDataMode}
            onClick={() => updateSettings({ lowDataMode: !settings.lowDataMode })}
            title="Toggle Low-Data Poster Saver (renders static poster frames instead of streaming video)"
            className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              settings.lowDataMode
                ? "border-primary/60 bg-accent text-accent-foreground"
                : "border-border bg-card text-foreground hover:bg-surface-hover"
            }`}
          >
            <Gauge className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span className="hidden md:inline">
              Poster Saver: {settings.lowDataMode ? "On" : "Off"}
            </span>
            <span className="md:hidden">
              {settings.lowDataMode ? "Saver On" : "Saver"}
            </span>
          </button>

          {initialIsAdmin && storage ? (
            <Link
              href="/settings?tab=storage"
              title="Open storage & retention settings"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 font-mono text-[12px] text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tabular-nums"
            >
              <HardDrive
                className="h-3.5 w-3.5 text-muted-foreground"
                strokeWidth={1.5}
              />
              <span>{formatBytes(storage.totalBytes)} used</span>
            </Link>
          ) : (
            <Link
              href="/settings?tab=providers"
              className="inline-flex h-8 items-center rounded-full border border-border bg-card px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              {effectiveMode === "byok" ? "BYOK Mode" : "Showcase"}
            </Link>
          )}
        </div>
      </header>

      {/* Main Container */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-4 pb-8 pt-4 sm:px-6">
        {/* Filter Pills + Sort + Density Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <div
            role="group"
            aria-label="Filter media library"
            className="flex flex-wrap items-center gap-1.5"
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleTabChange(tab.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tabular-nums ${
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                  }`}
                >
                  {tab.amberDot && (
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        selected ? "bg-primary-foreground" : "bg-status-warning"
                      }`}
                    />
                  )}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <select
              value={sortOrder}
              onChange={(e) => {
                setPage(1);
                setSortOrder(e.target.value as GallerySortOrder);
              }}
              aria-label="Sort media"
              className="h-8 rounded-md border border-border bg-card px-2.5 text-[12px] font-medium text-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              {initialIsAdmin && (
                <option value="expiring">Expiring Soonest</option>
              )}
            </select>

            <div
              role="group"
              aria-label="Grid density"
              className="inline-flex items-center overflow-hidden rounded-md border border-border bg-card"
            >
              <button
                type="button"
                aria-pressed={!compact}
                aria-label="4-column grid"
                title="Standard 4-column grid"
                onClick={() => setGridDensity("comfortable")}
                className={`inline-flex h-8 w-8 items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                  !compact
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                aria-pressed={compact}
                aria-label="Compact grid"
                title="Compact grid"
                onClick={() => setGridDensity("compact")}
                className={`inline-flex h-8 w-8 items-center justify-center border-l border-border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                  compact
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                <Grid3x3 className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </div>

        {/* Non-blocking Notice Banner */}
        {notice && (
          <div
            role="status"
            aria-live="polite"
            className={`mb-4 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-[12px] ${
              notice.tone === "error"
                ? "border-status-error/40 bg-status-error/10 text-status-error"
                : notice.tone === "success"
                  ? "border-status-ready/40 bg-status-ready/10 text-status-ready"
                  : "border-primary/40 bg-accent text-accent-foreground"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {notice.tone === "error" ? (
                <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              )}
              <span className="truncate">{notice.message}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {notice.href && notice.actionLabel && (
                <Link
                  href={notice.href}
                  className="rounded border border-current/30 px-2 py-0.5 text-[11px] font-medium hover:bg-white/10"
                >
                  {notice.actionLabel}
                </Link>
              )}
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 opacity-80 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            </div>
          </div>
        )}

        {/* Loading indicator */}
        <div className="relative flex-1">
          {loading && (
            <div
              aria-label="Loading media"
              className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center pt-2"
            >
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-panel/95 px-3 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm">
                <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.75} />
                Updating…
              </span>
            </div>
          )}

          {assets.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-panel/50 px-6 py-20 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
                <Images className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <h2 className="mt-4 text-[15px] font-semibold text-foreground">
                {!initialIsAdmin && !showcaseEnabled
                  ? "Portfolio Showcase is currently paused"
                  : hasActiveFilters
                    ? "No matching media found"
                    : initialIsAdmin
                      ? "Your media library is empty"
                      : "No showcased media yet"}
              </h2>
              <p className="mt-1.5 max-w-sm text-[13px] text-muted-foreground">
                {!initialIsAdmin && !showcaseEnabled
                  ? "Add your own free API keys in Settings (BYOK) to generate live in SlashStudio."
                  : hasActiveFilters
                    ? "Try a different search query or reset your active filters."
                    : initialIsAdmin
                      ? "Run /imagine or /video inside the Workspace to populate your library."
                      : "Curated outputs marked as Showcase will appear here."}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="rounded-md border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
                  >
                    Clear Filters
                  </button>
                )}
                <Link
                  href="/"
                  className="rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  Open Workspace
                </Link>
              </div>
            </div>
          ) : (
            <div
              className={`${gridClass} transition-opacity ${
                loading ? "opacity-70" : "opacity-100"
              }`}
            >
              {assets.map((asset, index) => (
                <GalleryCard
                  key={asset.id}
                  asset={asset}
                  index={index}
                  compact={compact}
                  isAdmin={initialIsAdmin}
                  canAnimate={canAnimate}
                  isShowcaseMode={isShowcaseMode}
                  retentionHours={initialRetentionHours}
                  lowDataMode={settings.lowDataMode}
                  videoHoverAutoplay={settings.videoHoverAutoplay}
                  videoLoop={settings.videoLoop}
                  effectiveReducedMotion={effectiveReducedMotion}
                  nowMs={nowMs}
                  onOpenLightbox={(target) => setLightboxAsset(target)}
                  onTogglePin={handleTogglePin}
                  onCopyShareLink={handleCopyShareLink}
                  onRequestDelete={(target) => setDeleteTarget(target)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <nav
            aria-label="Gallery pagination"
            className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-4"
          >
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>Previous</span>
            </button>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-45"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </nav>
        )}
      </main>

      {/* Lightbox Modal (native <dialog>) */}
      <MediaLightbox
        asset={lightboxAsset}
        isAdmin={initialIsAdmin}
        isShowcase={isShowcaseMode}
        canAnimate={canAnimate}
        videoLoop={settings.videoLoop}
        onClose={() => setLightboxAsset(null)}
        onAnimate={(target) => {
          router.push(`/?animate=${encodeURIComponent(target.id)}`);
        }}
        onTogglePin={handleTogglePin}
        onToggleShowcase={initialIsAdmin ? handleToggleShowcase : undefined}
        onCopyShareLink={handleCopyShareLink}
        onRequestDelete={
          initialIsAdmin ? (target) => setDeleteTarget(target) : undefined
        }
      />

      {/* Delete Confirmation Dialog (native <dialog>) */}
      <DeleteConfirmDialog
        asset={deleteTarget}
        deleting={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
