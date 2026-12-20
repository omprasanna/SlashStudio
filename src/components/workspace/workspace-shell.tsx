"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useUserSettings } from "@/components/settings-provider";
import type { JobUpdateEvent } from "@/lib/jobs/types";
import { resolveEffectiveKeyMode } from "@/lib/settings/types";
import {
  buildModalityRequestHeaders,
  getPreferredProviderParam,
} from "@/lib/workspace/byok-client";
import {
  parseSlashInput,
  rebuildDraftWithPrompt,
} from "@/lib/workspace/slash-commands";
import { ChatPane } from "./chat-pane";
import { MediaLightbox } from "./media-lightbox";
import { QuotaHudBar } from "./quota-hud-bar";
import { RightSplitPane } from "./right-split-pane";
import { ShowcaseBanner } from "./showcase-banner";
import { ThreadSidebar } from "./thread-sidebar";
import type {
  DirectEnhanceUndoState,
  EnhancePreviewState,
  PendingAttachment,
  QuotaHudResponse,
  WorkspaceJob,
  WorkspaceMediaAsset,
  WorkspaceMessage,
  WorkspaceNotice,
  WorkspaceThread,
} from "./types";

interface WorkspaceShellProps {
  initialIsAdmin: boolean;
  initialThreads: WorkspaceThread[];
  initialActiveThreadId: string | null;
  initialMessages: WorkspaceMessage[];
  initialActiveJobs: WorkspaceJob[];
  initialRecentJobs: WorkspaceJob[];
  initialAllMedia: WorkspaceMediaAsset[];
  initialShowcaseEnabled: boolean;
  initialShowcaseThreads: WorkspaceThread[];
  initialShowcaseActiveThreadId: string | null;
  initialShowcaseMessages: WorkspaceMessage[];
  initialShowcaseMedia: WorkspaceMediaAsset[];
  initialHud: QuotaHudResponse;
  initialNowMs: number;
  initialAnimateAsset?: WorkspaceMediaAsset | null;
  initialDraft?: string | null;
}

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    provider?: string | null;
    fallbackExhausted?: boolean;
  };
}

interface AcceptedEnhanceOrigin {
  draftSnapshot: string;
  originalPrompt: string;
  enhancedPrompt: string;
}

const SUPPORTED_UPLOAD_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read image file."));
      }
    };
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
}

function makeClientId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function syncThreadQueryParam(threadId: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (threadId) {
    url.searchParams.set("thread", threadId);
  } else {
    url.searchParams.delete("thread");
  }
  window.history.replaceState(null, "", url.pathname + url.search);
}

function parseSseFrames(
  buffer: string
): { frames: Array<{ event: string; data: string }>; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const frames: Array<{ event: string; data: string }> = [];
  let cursor = 0;

  while (true) {
    const sep = normalized.indexOf("\n\n", cursor);
    if (sep === -1) break;
    const rawFrame = normalized.slice(cursor, sep);
    cursor = sep + 2;

    let event = "message";
    const dataLines: string[] = [];
    for (const line of rawFrame.split("\n")) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      frames.push({ event, data: dataLines.join("\n") });
    }
  }

  return { frames, rest: normalized.slice(cursor) };
}

function mergeJobUpdate(
  current: WorkspaceJob,
  update: JobUpdateEvent
): WorkspaceJob {
  const isTerminal =
    update.status === "ready" ||
    update.status === "failed" ||
    update.status === "cancelled";

  return {
    ...current,
    status: update.status,
    providerUsed: update.providerUsed ?? current.providerUsed,
    modelUsed: update.modelUsed ?? current.modelUsed,
    queuePosition: update.queuePosition,
    progressMessage: update.progressMessage,
    mediaAssetId: update.mediaAssetId ?? current.mediaAssetId,
    errorMessage: update.errorMessage,
    startedAt: update.startedAt ?? current.startedAt,
    completedAt: isTerminal ? Date.now() : current.completedAt,
    updatedAt: Date.now(),
  };
}

export function WorkspaceShell({
  initialIsAdmin,
  initialThreads,
  initialActiveThreadId,
  initialMessages,
  initialActiveJobs,
  initialRecentJobs,
  initialAllMedia,
  initialShowcaseEnabled,
  initialShowcaseThreads,
  initialShowcaseActiveThreadId,
  initialShowcaseMessages,
  initialShowcaseMedia,
  initialHud,
  initialNowMs,
  initialAnimateAsset = null,
  initialDraft = null,
}: WorkspaceShellProps) {
  const router = useRouter();
  const {
    settings,
    vault,
    effectiveReducedMotion,
    hasAnyByokKey,
    updateSettings,
  } = useUserSettings();

  const rawEffectiveMode = resolveEffectiveKeyMode(
    initialIsAdmin,
    settings.activeKeyMode,
    hasAnyByokKey
  );
  // Non-admin visitors without BYOK keys MUST always render in Read-Only Showcase Mode.
  const viewMode =
    !initialIsAdmin && !hasAnyByokKey ? "showcase" : rawEffectiveMode;
  const isShowcaseView = viewMode === "showcase";
  const canUseInteractiveWorkspace = !isShowcaseView;
  const useByok = viewMode === "byok";

  // Pane visibility state (desktop rail + mobile drawer kept independent)
  const [desktopLeftOpen, setDesktopLeftOpen] = React.useState(true);
  const [mobileLeftOpen, setMobileLeftOpen] = React.useState(false);
  const [desktopRightOverride, setDesktopRightOverride] = React.useState<
    boolean | null
  >(null);
  const [mobileRightOpen, setMobileRightOpen] = React.useState(false);
  const desktopRightOpen =
    desktopRightOverride !== null
      ? desktopRightOverride
      : settings.autoOpenSplitPanel;

  const [rightTab, setRightTab] = React.useState<"gallery" | "queue">("gallery");
  const [galleryScope, setGalleryScope] = React.useState<"chat" | "all">("chat");

  // Core workspace state
  const [hud, setHud] = React.useState<QuotaHudResponse | null>(initialHud);
  const [hudLoading, setHudLoading] = React.useState(false);
  const [threads, setThreads] = React.useState<WorkspaceThread[]>(initialThreads);
  const [activeThreadId, setActiveThreadId] = React.useState<string | null>(
    initialActiveThreadId
  );
  const [messages, setMessages] =
    React.useState<WorkspaceMessage[]>(initialMessages);
  const [loadingMessages, setLoadingMessages] = React.useState(false);

  const [allMedia, setAllMedia] =
    React.useState<WorkspaceMediaAsset[]>(initialAllMedia);
  const [ephemeralMedia, setEphemeralMedia] = React.useState<
    WorkspaceMediaAsset[]
  >([]);
  const [galleryLoading, setGalleryLoading] = React.useState(false);

  const [activeJobs, setActiveJobs] =
    React.useState<WorkspaceJob[]>(initialActiveJobs);
  const [recentJobs, setRecentJobs] =
    React.useState<WorkspaceJob[]>(initialRecentJobs);
  const [sseConnected, setSseConnected] = React.useState(false);

  // Separate Read-Only Showcase state (strictly isolated from Admin/BYOK history)
  const [showcaseEnabled, setShowcaseEnabled] = React.useState(
    initialShowcaseEnabled
  );
  const [showcaseThreads, setShowcaseThreads] = React.useState<
    WorkspaceThread[]
  >(initialShowcaseThreads);
  const [showcaseActiveThreadId, setShowcaseActiveThreadId] = React.useState<
    string | null
  >(initialShowcaseActiveThreadId);
  const [showcaseMessages, setShowcaseMessages] = React.useState<
    WorkspaceMessage[]
  >(initialShowcaseMessages);
  const [showcaseMedia, setShowcaseMedia] = React.useState<
    WorkspaceMediaAsset[]
  >(initialShowcaseMedia);
  const [loadingShowcaseMessages, setLoadingShowcaseMessages] =
    React.useState(false);
  const showcaseActiveThreadIdRef = React.useRef<string | null>(
    initialShowcaseActiveThreadId
  );
  const showcaseRequestSeqRef = React.useRef(0);

  // Composer & enhance state
  const inputRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [input, setInput] = React.useState<string>(() => {
    if (initialAnimateAsset) {
      return initialDraft ? initialDraft : "/animate ";
    }
    return initialDraft ?? "";
  });
  const [attachment, setAttachment] = React.useState<PendingAttachment | null>(
    () => {
      if (!initialAnimateAsset) return null;
      const previewUrl =
        initialAnimateAsset.url || initialAnimateAsset.dataUrl || "";
      if (!previewUrl) return null;
      const label = initialAnimateAsset.prompt
        ? `${initialAnimateAsset.prompt.slice(0, 28).trim()}${
            initialAnimateAsset.prompt.length > 28 ? "…" : ""
          }`
        : `frame-${initialAnimateAsset.id.slice(-6)}.png`;
      return {
        id: initialAnimateAsset.id,
        name: label,
        mimeType: initialAnimateAsset.mimeType,
        previewUrl,
        sourceAssetId: initialAnimateAsset.id,
        sourceUploadToken: null,
        dataUrl: initialAnimateAsset.dataUrl ?? null,
      };
    }
  );
  const [uploadingAttachment, setUploadingAttachment] = React.useState(false);
  const [enhancing, setEnhancing] = React.useState(false);
  const [enhancePreview, setEnhancePreview] =
    React.useState<EnhancePreviewState | null>(null);
  const [directUndo, setDirectUndo] =
    React.useState<DirectEnhanceUndoState | null>(null);
  const [acceptedEnhance, setAcceptedEnhance] =
    React.useState<AcceptedEnhanceOrigin | null>(null);

  const [submitting, setSubmitting] = React.useState(false);
  const [isStreaming, setIsStreaming] = React.useState(false);
  const activeRequestAbortRef = React.useRef<AbortController | null>(null);
  const enhanceAbortRef = React.useRef<AbortController | null>(null);
  const messagesRequestSeqRef = React.useRef(0);
  const [pendingJumpTarget, setPendingJumpTarget] = React.useState<{
    threadId: string;
    mediaAssetId: string | null;
    messageId: string | null;
  } | null>(null);
  const pendingJumpTargetRef = React.useRef<{
    threadId: string;
    mediaAssetId: string | null;
    messageId: string | null;
  } | null>(null);

  const [notice, setNotice] = React.useState<WorkspaceNotice | null>(null);
  const [lightboxAsset, setLightboxAsset] =
    React.useState<WorkspaceMediaAsset | null>(null);
  const consumedHandoffRef = React.useRef(false);

  // One-shot external side effects for /gallery handoff (?animate=<id> and/or ?draft=<command>)
  React.useEffect(() => {
    if (consumedHandoffRef.current) return;
    if (!initialAnimateAsset && !initialDraft) return;
    if (!canUseInteractiveWorkspace) return;

    consumedHandoffRef.current = true;
    let cancelled = false;

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("animate") || url.searchParams.has("draft")) {
        url.searchParams.delete("animate");
        url.searchParams.delete("draft");
        window.history.replaceState(null, "", url.pathname + url.search);
      }
    }

    const focusRaf = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });

    // In BYOK mode, fetch image pixels so BYOK video providers receive dataUrl
    if (
      initialAnimateAsset &&
      !initialIsAdmin &&
      !initialAnimateAsset.dataUrl &&
      initialAnimateAsset.url
    ) {
      void fetch(initialAnimateAsset.url)
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob || cancelled) return null;
          return new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              typeof reader.result === "string"
                ? resolve(reader.result)
                : reject(new Error("Invalid data URL"));
            reader.onerror = () => reject(new Error("Read error"));
            reader.readAsDataURL(blob);
          });
        })
        .then((dataUrl) => {
          if (!dataUrl || cancelled) return;
          setAttachment((curr) =>
            curr && curr.id === initialAnimateAsset.id
              ? { ...curr, dataUrl }
              : curr
          );
        })
        .catch(() => {
          // Non-fatal: user can still re-attach manually if fetch fails
        });
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(focusRaf);
    };
  }, [
    canUseInteractiveWorkspace,
    initialAnimateAsset,
    initialDraft,
    initialIsAdmin,
  ]);

  // Live clock for processing elapsed timers (1s) and video expiry badges (60s)
  const [nowMs, setNowMs] = React.useState(initialNowMs);
  const hasProcessingJob = activeJobs.some((j) => j.status === "processing");
  React.useEffect(() => {
    const intervalMs = hasProcessingJob ? 1000 : 60_000;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [hasProcessingJob]);

  // Keep refs synced for SSE callbacks & async guards without restarting EventSource
  const activeThreadIdRef = React.useRef<string | null>(activeThreadId);
  React.useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  React.useEffect(() => {
    showcaseActiveThreadIdRef.current = showcaseActiveThreadId;
  }, [showcaseActiveThreadId]);

  const isShowcaseViewRef = React.useRef(isShowcaseView);
  React.useEffect(() => {
    isShowcaseViewRef.current = isShowcaseView;
  }, [isShowcaseView]);

  const activeJobsRef = React.useRef<WorkspaceJob[]>(activeJobs);
  React.useEffect(() => {
    activeJobsRef.current = activeJobs;
  }, [activeJobs]);

  React.useEffect(() => {
    pendingJumpTargetRef.current = pendingJumpTarget;
  }, [pendingJumpTarget]);

  // Auto-dismiss mobile drawer overlays if the viewport widens to desktop
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia("(min-width: 1024px)");
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setMobileLeftOpen(false);
        setMobileRightOpen(false);
      }
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  React.useEffect(() => {
    return () => {
      activeRequestAbortRef.current?.abort();
      activeRequestAbortRef.current = null;
      enhanceAbortRef.current?.abort();
      enhanceAbortRef.current = null;
    };
  }, []);

  const abortPendingEnhance = React.useCallback(() => {
    const pending = enhanceAbortRef.current;
    enhanceAbortRef.current = null;
    pending?.abort();
    setEnhancing(false);
  }, []);

  const showNotice = React.useCallback(
    (
      tone: WorkspaceNotice["tone"],
      message: string,
      action?: { href: string; label: string }
    ) => {
      setNotice({
        id: makeClientId("notice"),
        tone,
        message,
        actionHref: action?.href,
        actionLabel: action?.label,
      });
    },
    []
  );

  const handleApiErrorNotice = React.useCallback(
    (payload: ApiErrorPayload | null, fallbackMessage: string) => {
      const err = payload?.error;
      const msg = err?.message || fallbackMessage;
      if (err?.fallbackExhausted || err?.code === "RATE_LIMIT_EXHAUSTED") {
        showNotice("warning", msg, {
          href: "/settings?tab=providers",
          label: "Add BYOK Keys",
        });
      } else {
        showNotice("error", msg);
      }
    },
    [showNotice]
  );

  // --- Data Refresh Helpers ---
  const refreshHud = React.useCallback(async () => {
    setHudLoading(true);
    try {
      const res = await fetch("/api/quota/hud", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as QuotaHudResponse;
        setHud(data);
      }
    } catch {
      // Ignore transient HUD refresh errors
    } finally {
      setHudLoading(false);
    }
  }, []);

  const refreshThreads = React.useCallback(async () => {
    if (!initialIsAdmin) return;
    try {
      const res = await fetch("/api/threads", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { threads: WorkspaceThread[] };
        setThreads(data.threads);
      }
    } catch {
      // Ignore transient refresh failures
    }
  }, [initialIsAdmin]);

  const loadThreadMessages = React.useCallback(
    async (threadId: string, options?: { silent?: boolean }) => {
      if (!initialIsAdmin) return;
      const requestSeq = options?.silent
        ? messagesRequestSeqRef.current
        : ++messagesRequestSeqRef.current;
      if (!options?.silent) {
        setLoadingMessages(true);
      }
      try {
        const res = await fetch(`/api/threads/${threadId}/messages`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { messages: WorkspaceMessage[] };
        if (activeThreadIdRef.current === threadId) {
          if (options?.silent && activeRequestAbortRef.current !== null) {
            const byId = new Map(data.messages.map((m) => [m.id, m]));
            setMessages((prev) =>
              prev.map((m) => {
                if (m.isStreaming || m.isPendingGeneration) return m;
                return byId.get(m.id) ?? m;
              })
            );
          } else {
            setMessages(data.messages);
          }
        }
      } catch {
        // Ignore transient failures
      } finally {
        if (!options?.silent && requestSeq === messagesRequestSeqRef.current) {
          setLoadingMessages(false);
        }
      }
    },
    [initialIsAdmin]
  );

  const refreshAllMedia = React.useCallback(async () => {
    if (!initialIsAdmin) return;
    setGalleryLoading(true);
    try {
      const res = await fetch("/api/media?page=1", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { assets: WorkspaceMediaAsset[] };
        setAllMedia(
          data.assets.filter((a) => a.type === "image" || a.type === "video")
        );
      }
    } catch {
      // Ignore transient failures
    } finally {
      setGalleryLoading(false);
    }
  }, [initialIsAdmin]);

  const refreshJobs = React.useCallback(async () => {
    if (!initialIsAdmin) return;
    try {
      const res = await fetch("/api/jobs", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          activeJobs: WorkspaceJob[];
          recentJobs: WorkspaceJob[];
        };
        activeJobsRef.current = data.activeJobs;
        setActiveJobs(data.activeJobs);
        setRecentJobs(data.recentJobs);
      }
    } catch {
      // Ignore transient failures
    }
  }, [initialIsAdmin]);

  const refreshShowcaseDataRef = React.useRef<() => Promise<void>>(
    async () => {}
  );

  const refreshShowcaseData = React.useCallback(async () => {
    const requestSeq = ++showcaseRequestSeqRef.current;
    try {
      const res = await fetch("/api/showcase?includeMessages=1", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        showcaseEnabled: boolean;
        threads: WorkspaceThread[];
        mediaAssets: WorkspaceMediaAsset[];
        activeThreadId: string | null;
        messages: WorkspaceMessage[];
      };

      if (requestSeq !== showcaseRequestSeqRef.current) return;

      setShowcaseEnabled(data.showcaseEnabled);
      setShowcaseThreads(data.threads);
      setShowcaseMedia(data.mediaAssets);

      const currentId = showcaseActiveThreadIdRef.current;
      if (
        data.showcaseEnabled &&
        currentId &&
        data.threads.some((t) => t.id === currentId)
      ) {
        if (currentId === data.activeThreadId) {
          setShowcaseMessages(data.messages);
        } else {
          const threadRes = await fetch(
            `/api/showcase?threadId=${encodeURIComponent(currentId)}`,
            { cache: "no-store" }
          );
          if (!threadRes.ok) return;
          const threadData = (await threadRes.json()) as {
            showcaseEnabled: boolean;
            threads: WorkspaceThread[];
            mediaAssets: WorkspaceMediaAsset[];
            messages: WorkspaceMessage[];
          };
          if (
            requestSeq === showcaseRequestSeqRef.current &&
            showcaseActiveThreadIdRef.current === currentId
          ) {
            setShowcaseEnabled(threadData.showcaseEnabled);
            setShowcaseThreads(threadData.threads);
            setShowcaseMedia(threadData.mediaAssets);
            setShowcaseMessages(threadData.messages);
          }
        }
      } else {
        showcaseActiveThreadIdRef.current = data.activeThreadId;
        setShowcaseActiveThreadId(data.activeThreadId);
        setShowcaseMessages(data.messages);
        if (isShowcaseViewRef.current) {
          syncThreadQueryParam(data.activeThreadId);
        }
      }
    } catch {
      // Ignore transient showcase refresh failures
    } finally {
      if (requestSeq === showcaseRequestSeqRef.current) {
        setLoadingShowcaseMessages(false);
      }
    }
  }, []);

  React.useEffect(() => {
    refreshShowcaseDataRef.current = refreshShowcaseData;
  }, [refreshShowcaseData]);

  const loadShowcaseThreadMessages = React.useCallback(
    async (threadId: string) => {
      const requestSeq = ++showcaseRequestSeqRef.current;
      setLoadingShowcaseMessages(true);
      try {
        const res = await fetch(
          `/api/showcase?threadId=${encodeURIComponent(threadId)}`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          if (requestSeq === showcaseRequestSeqRef.current) {
            void refreshShowcaseDataRef.current();
          }
          return;
        }
        const data = (await res.json()) as {
          showcaseEnabled: boolean;
          threads: WorkspaceThread[];
          mediaAssets: WorkspaceMediaAsset[];
          messages: WorkspaceMessage[];
        };
        if (
          requestSeq === showcaseRequestSeqRef.current &&
          showcaseActiveThreadIdRef.current === threadId
        ) {
          setShowcaseEnabled(data.showcaseEnabled);
          setShowcaseThreads(data.threads);
          setShowcaseMedia(data.mediaAssets);
          setShowcaseMessages(data.messages);
        }
      } catch {
        // Ignore transient showcase message fetch failures
      } finally {
        if (requestSeq === showcaseRequestSeqRef.current) {
          setLoadingShowcaseMessages(false);
        }
      }
    },
    []
  );

  // Refresh curated showcase state whenever transitioning into Showcase Mode
  const prevIsShowcaseViewRef = React.useRef(isShowcaseView);
  React.useEffect(() => {
    const wasShowcase = prevIsShowcaseViewRef.current;
    prevIsShowcaseViewRef.current = isShowcaseView;
    if (!wasShowcase && isShowcaseView) {
      syncThreadQueryParam(showcaseActiveThreadIdRef.current);
      void refreshShowcaseData();
    }
  }, [isShowcaseView, refreshShowcaseData]);

  // --- Periodic HUD Refresh (every 60s) ---
  React.useEffect(() => {
    if (!canUseInteractiveWorkspace) return;
    const id = window.setInterval(() => {
      void refreshHud();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [canUseInteractiveWorkspace, refreshHud]);

  // --- Complete Cross-Thread Job Jump After Target Thread Loads ---
  React.useEffect(() => {
    if (!pendingJumpTarget) return;
    if (activeThreadId !== pendingJumpTarget.threadId || loadingMessages) {
      return;
    }

    const targetJob = pendingJumpTarget;
    const rafId = window.requestAnimationFrame(() => {
      if (activeThreadIdRef.current !== targetJob.threadId) return;
      pendingJumpTargetRef.current = null;
      setPendingJumpTarget((curr) => (curr === targetJob ? null : curr));

      const target =
        (targetJob.mediaAssetId &&
          document.getElementById(`asset-${targetJob.mediaAssetId}`)) ||
        (targetJob.messageId &&
          document.getElementById(`message-${targetJob.messageId}`));
      if (target) {
        target.scrollIntoView({
          behavior: effectiveReducedMotion ? "auto" : "smooth",
          block: "center",
        });
      } else if (targetJob.mediaAssetId) {
        const match = allMedia.find((a) => a.id === targetJob.mediaAssetId);
        if (match && match.status !== "expired") setLightboxAsset(match);
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [
    pendingJumpTarget,
    activeThreadId,
    loadingMessages,
    messages,
    allMedia,
    effectiveReducedMotion,
  ]);

  // --- Live SSE Connection to /api/jobs/stream (Admin mode) ---
  React.useEffect(() => {
    if (!initialIsAdmin || !canUseInteractiveWorkspace) return;

    const es = new EventSource("/api/jobs/stream");

    es.onopen = () => {
      setSseConnected(true);
      void refreshJobs();
    };

    es.onerror = () => {
      setSseConnected(false);
    };

    const handleJobUpdate = (event: MessageEvent<string>) => {
      let update: JobUpdateEvent;
      try {
        update = JSON.parse(event.data) as JobUpdateEvent;
      } catch {
        return;
      }

      const isTerminal =
        update.status === "ready" ||
        update.status === "failed" ||
        update.status === "cancelled";

      const existing = activeJobsRef.current.find((j) => j.id === update.id);
      const foundKnownJob = Boolean(existing);

      if (existing) {
        const merged = mergeJobUpdate(existing, update);
        if (isTerminal) {
          activeJobsRef.current = activeJobsRef.current.filter(
            (j) => j.id !== update.id
          );
          setActiveJobs((prev) => prev.filter((j) => j.id !== update.id));
          setRecentJobs((recent) =>
            [merged, ...recent.filter((r) => r.id !== merged.id)].slice(0, 20)
          );
        } else {
          activeJobsRef.current = activeJobsRef.current.map((j) =>
            j.id === update.id ? merged : j
          );
          setActiveJobs((prev) =>
            prev.map((j) => (j.id === update.id ? merged : j))
          );
        }
      } else if (isTerminal) {
        setRecentJobs((prev) => {
          const idx = prev.findIndex((j) => j.id === update.id);
          if (idx === -1) return prev;
          const copy = [...prev];
          copy[idx] = mergeJobUpdate(copy[idx], update);
          return copy;
        });
      }

      // Also update matching inline job card in the open chat thread
      setMessages((prev) => {
        let changed = false;
        const next = prev.map((msg) => {
          if (msg.job && msg.job.id === update.id) {
            changed = true;
            return { ...msg, job: mergeJobUpdate(msg.job, update) };
          }
          return msg;
        });
        return changed ? next : prev;
      });

      if (!foundKnownJob && !isTerminal) {
        void refreshJobs();
      }

      if (update.status === "ready") {
        void refreshJobs();
        void refreshAllMedia();
        void refreshHud();
        const openThreadId = activeThreadIdRef.current;
        if (
          openThreadId &&
          (!existing?.threadId || existing.threadId === openThreadId)
        ) {
          void loadThreadMessages(openThreadId, { silent: true });
        }
      } else if (update.status === "failed" || update.status === "cancelled") {
        void refreshJobs();
        void refreshHud();
      }
    };

    es.addEventListener("job_update", handleJobUpdate as EventListener);

    return () => {
      es.removeEventListener("job_update", handleJobUpdate as EventListener);
      es.close();
      setSseConnected(false);
    };
  }, [
    canUseInteractiveWorkspace,
    initialIsAdmin,
    loadThreadMessages,
    refreshAllMedia,
    refreshHud,
    refreshJobs,
  ]);

  // --- Pane Toggles ---
  const handleToggleLeftSidebar = () => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches
    ) {
      setDesktopLeftOpen((prev) => !prev);
    } else {
      setMobileRightOpen(false);
      setMobileLeftOpen((prev) => !prev);
    }
  };

  const handleToggleRightPane = () => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches
    ) {
      setDesktopRightOverride((prev) => {
        const current = prev !== null ? prev : settings.autoOpenSplitPanel;
        return !current;
      });
    } else {
      setMobileLeftOpen(false);
      setMobileRightOpen((prev) => !prev);
    }
  };

  // --- Thread Actions ---
  const handleNewChat = () => {
    if (isShowcaseView) return;
    const inFlight = activeRequestAbortRef.current;
    activeRequestAbortRef.current = null;
    inFlight?.abort();
    abortPendingEnhance();
    pendingJumpTargetRef.current = null;
    setPendingJumpTarget(null);
    messagesRequestSeqRef.current += 1;
    activeThreadIdRef.current = null;
    setLoadingMessages(false);
    setIsStreaming(false);
    setSubmitting(false);
    setActiveThreadId(null);
    setMessages([]);
    setEnhancePreview(null);
    setDirectUndo(null);
    setAcceptedEnhance(null);
    setNotice(null);
    if (!initialIsAdmin) {
      setEphemeralMedia([]);
    }
    syncThreadQueryParam(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleSelectThread = (threadId: string) => {
    if (isShowcaseView) {
      if (threadId === showcaseActiveThreadIdRef.current) return;
      showcaseActiveThreadIdRef.current = threadId;
      setShowcaseActiveThreadId(threadId);
      setNotice(null);
      syncThreadQueryParam(threadId);
      void loadShowcaseThreadMessages(threadId);
      return;
    }
    if (threadId === activeThreadId) return;
    const inFlight = activeRequestAbortRef.current;
    activeRequestAbortRef.current = null;
    inFlight?.abort();
    abortPendingEnhance();
    if (pendingJumpTargetRef.current?.threadId !== threadId) {
      pendingJumpTargetRef.current = null;
      setPendingJumpTarget(null);
    }
    activeThreadIdRef.current = threadId;
    setIsStreaming(false);
    setSubmitting(false);
    setActiveThreadId(threadId);
    setEnhancePreview(null);
    setDirectUndo(null);
    setAcceptedEnhance(null);
    syncThreadQueryParam(threadId);
    void loadThreadMessages(threadId);
  };

  const handleRenameThread = async (threadId: string, title: string) => {
    try {
      const res = await fetch(`/api/threads/${threadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        handleApiErrorNotice(payload, "Could not rename thread.");
        return;
      }
      const data = (await res.json()) as { thread: WorkspaceThread };
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? data.thread : t))
      );
      void refreshShowcaseData();
    } catch {
      showNotice("error", "Network error while renaming thread.");
    }
  };

  const handleToggleShowcase = async (
    threadId: string,
    isShowcase: boolean
  ) => {
    try {
      const res = await fetch(`/api/threads/${threadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isShowcase }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        handleApiErrorNotice(payload, "Could not update Showcase flag.");
        return;
      }
      const data = (await res.json()) as { thread: WorkspaceThread };
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? data.thread : t))
      );
      void refreshShowcaseData();
      void refreshAllMedia();
    } catch {
      showNotice("error", "Network error while updating Showcase flag.");
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    try {
      const res = await fetch(`/api/threads/${threadId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        handleApiErrorNotice(payload, "Could not delete thread.");
        return;
      }
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (activeThreadIdRef.current === threadId) {
        const inFlight = activeRequestAbortRef.current;
        activeRequestAbortRef.current = null;
        inFlight?.abort();
        abortPendingEnhance();
        pendingJumpTargetRef.current = null;
        setPendingJumpTarget(null);
        messagesRequestSeqRef.current += 1;
        activeThreadIdRef.current = null;
        setLoadingMessages(false);
        setIsStreaming(false);
        setSubmitting(false);
        setActiveThreadId(null);
        setMessages([]);
        syncThreadQueryParam(null);
      }
      void refreshJobs();
      void refreshAllMedia();
      void refreshShowcaseData();
    } catch {
      showNotice("error", "Network error while deleting thread.");
    }
  };

  const handleSignOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/login");
    router.refresh();
  };

  // --- Image Attachment Upload (Drag/Drop, Paste, Paperclip) ---
  const handleUploadFile = async (file: File) => {
    const mime = file.type.toLowerCase();
    if (!SUPPORTED_UPLOAD_MIME_TYPES.has(mime)) {
      showNotice("error", "Only PNG, JPEG, and WebP images are supported.");
      return;
    }
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      showNotice("error", "Uploaded image must be between 1 byte and 10 MB.");
      return;
    }

    setUploadingAttachment(true);
    setNotice(null);

    try {
      const dataUrl = !initialIsAdmin ? await readFileAsDataUrl(file) : null;
      const formData = new FormData();
      formData.append("file", file);
      if (initialIsAdmin && activeThreadId) {
        formData.append("threadId", activeThreadId);
      }

      const { headers } = buildModalityRequestHeaders({
        useByok: !initialIsAdmin,
        modality: "upload",
        settings,
        vault,
      });

      const res = await fetch("/api/media/upload", {
        method: "POST",
        headers,
        body: formData,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          asset?: {
            id: string;
            mimeType: string;
            url?: string;
            dataUrl?: string;
            uploadToken?: string;
          };
        };
        if (data.asset) {
          setAttachment({
            id: data.asset.id,
            name: file.name || "attached-frame.png",
            mimeType: data.asset.mimeType,
            previewUrl: data.asset.url || data.asset.dataUrl || dataUrl || "",
            sourceAssetId: initialIsAdmin ? data.asset.id : null,
            sourceUploadToken: data.asset.uploadToken ?? null,
            dataUrl: data.asset.dataUrl ?? dataUrl,
          });
          return;
        }
      }

      const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
      handleApiErrorNotice(payload, "Failed to upload image.");
    } catch {
      showNotice("error", "Failed to upload image.");
    } finally {
      setUploadingAttachment(false);
    }
  };

  // --- One-Click Animate (from Inline Card, Live Gallery, or Lightbox) ---
  const handleAnimateAsset = (asset: WorkspaceMediaAsset) => {
    const previewUrl = asset.url || asset.dataUrl || "";
    if (!previewUrl) return;

    abortPendingEnhance();
    setEnhancePreview(null);
    setDirectUndo(null);
    setAcceptedEnhance(null);
    setMobileRightOpen(false);

    const label = asset.prompt
      ? `${asset.prompt.slice(0, 28).trim()}${asset.prompt.length > 28 ? "…" : ""}`
      : `frame-${asset.id.slice(-6)}.png`;

    setAttachment({
      id: asset.id,
      name: label,
      mimeType: asset.mimeType,
      previewUrl,
      sourceAssetId: initialIsAdmin ? asset.id : null,
      sourceUploadToken: null,
      dataUrl: asset.dataUrl ?? null,
    });

    setInput((prev) => {
      const trimmed = prev.trimStart();
      if (/^\/animate\b/i.test(trimmed)) {
        return prev;
      }
      return "/animate ";
    });

    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
  };

  // --- Pin & Share Actions ---
  const syncAssetAcrossState = React.useCallback(
    (updated: WorkspaceMediaAsset) => {
      setMessages((prev) =>
        prev.map((msg) => ({
          ...msg,
          mediaAssets: msg.mediaAssets.map((a) =>
            a.id === updated.id ? updated : a
          ),
        }))
      );
      setAllMedia((prev) =>
        prev.map((a) => (a.id === updated.id ? updated : a))
      );
      setLightboxAsset((prev) => (prev?.id === updated.id ? updated : prev));
    },
    []
  );

  const handleTogglePin = async (asset: WorkspaceMediaAsset) => {
    if (!initialIsAdmin || isShowcaseView) return;
    try {
      const res = await fetch(`/api/media/${asset.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPinned: !asset.isPinned }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        handleApiErrorNotice(payload, "Could not update pin status.");
        return;
      }
      const data = (await res.json()) as { asset?: WorkspaceMediaAsset };
      if (data.asset) {
        syncAssetAcrossState(data.asset);
      }
    } catch {
      showNotice("error", "Network error while updating pin status.");
    }
  };

  const handleCopyShareLink = async (
    asset: WorkspaceMediaAsset
  ): Promise<boolean> => {
    if (isShowcaseView) {
      const relativeTarget =
        asset.shareUrl ||
        (asset.threadId
          ? `/?thread=${asset.threadId}#asset-${asset.id}`
          : asset.url || "/");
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

      if (copied) {
        showNotice("success", `Copied share link (${relativeTarget}).`);
      } else {
        showNotice("info", `Share link ready: ${fullUrl}`, {
          href: relativeTarget,
          label: "Open Link",
        });
      }
      return copied;
    }

    if (!initialIsAdmin) return false;
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaAssetId: asset.id, showPrompt: true }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        handleApiErrorNotice(payload, "Could not generate share link.");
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

      syncAssetAcrossState({
        ...asset,
        shareSlug: data.slug,
        shareUrl: data.url,
        isPinned: data.autoPinned ? true : asset.isPinned,
        expiresAt: data.autoPinned ? null : asset.expiresAt,
      });

      if (copied) {
        showNotice(
          "success",
          data.autoPinned
            ? `Copied ${fullUrl} and auto-pinned asset.`
            : `Copied ${fullUrl}.`,
          { href: data.url, label: "Open Link" }
        );
      } else {
        showNotice(
          "info",
          data.autoPinned
            ? `Share link created and asset auto-pinned: ${fullUrl}`
            : `Share link ready: ${fullUrl}`,
          { href: data.url, label: "Open Link" }
        );
      }
      return copied;
    } catch {
      showNotice("error", "Network error while creating share link.");
      return false;
    }
  };

  // --- On-Demand Prompt Enhancer (STRICTLY explicit click — NEVER on submit) ---
  const runEnhance = async (draftToEnhance: string) => {
    const parsed = parseSlashInput(draftToEnhance, settings);
    if (!parsed.prompt && !attachment) {
      showNotice("info", "Type a draft prompt or attach an image to enhance.");
      return;
    }

    const { headers, byokProvider } = buildModalityRequestHeaders({
      useByok,
      modality: "text",
      settings,
      vault,
      preferVision: Boolean(attachment),
      includeJsonContentType: true,
    });

    if (useByok && !byokProvider) {
      showNotice(
        "warning",
        "No Browser BYOK text/vision key configured. Add Gemini, Groq, OpenRouter, or OpenAI in Settings.",
        { href: "/settings?tab=providers", label: "Open Settings" }
      );
      return;
    }

    enhanceAbortRef.current?.abort();
    const abortController = new AbortController();
    enhanceAbortRef.current = abortController;
    const isEnhanceCurrent = () =>
      !abortController.signal.aborted &&
      enhanceAbortRef.current === abortController;

    setEnhancing(true);
    setNotice(null);

    try {
      const bodyPayload: Record<string, unknown> = {
        prompt: parsed.prompt,
        command: parsed.command,
        flags: parsed.isSlashCommand ? parsed.effectiveFlags : undefined,
        preferredProvider: useByok ? byokProvider : undefined,
      };

      if (attachment) {
        if (initialIsAdmin && attachment.sourceAssetId) {
          bodyPayload.sourceAssetId = attachment.sourceAssetId;
        } else if (attachment.dataUrl) {
          bodyPayload.sourceImageBase64 = attachment.dataUrl;
          bodyPayload.sourceImageMimeType = attachment.mimeType;
        } else if (attachment.sourceAssetId) {
          bodyPayload.sourceAssetId = attachment.sourceAssetId;
          if (attachment.sourceUploadToken) {
            bodyPayload.sourceUploadToken = attachment.sourceUploadToken;
          }
        }
      }

      const res = await fetch("/api/enhance", {
        method: "POST",
        headers,
        signal: abortController.signal,
        body: JSON.stringify(bodyPayload),
      });

      if (!isEnhanceCurrent()) return;

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        if (!isEnhanceCurrent()) return;
        handleApiErrorNotice(payload, "Prompt enhancement failed.");
        return;
      }

      const data = (await res.json()) as {
        originalPrompt: string;
        enhancedPrompt: string;
        provider: string;
        model: string;
        fallbackReason: string | null;
      };

      void refreshHud();
      if (!isEnhanceCurrent()) return;

      if (settings.enhanceMode === "direct") {
        const replaced = rebuildDraftWithPrompt(
          draftToEnhance,
          data.enhancedPrompt,
          settings
        );
        setEnhancePreview(null);
        setDirectUndo({
          previousDraft: draftToEnhance,
          originalPrompt: data.originalPrompt || parsed.prompt,
          enhancedPrompt: data.enhancedPrompt,
          provider: data.provider,
          model: data.model,
        });
        setAcceptedEnhance({
          draftSnapshot: replaced,
          originalPrompt: data.originalPrompt || parsed.prompt,
          enhancedPrompt: data.enhancedPrompt,
        });
        setInput(replaced);
        requestAnimationFrame(() => inputRef.current?.focus());
      } else {
        setDirectUndo(null);
        setEnhancePreview({
          originalDraft: draftToEnhance,
          originalPrompt: data.originalPrompt || parsed.prompt,
          enhancedPrompt: data.enhancedPrompt,
          command: parsed.command,
          provider: data.provider,
          model: data.model,
          fallbackReason: data.fallbackReason,
        });
      }
    } catch (error) {
      if (
        enhanceAbortRef.current !== abortController ||
        (error as Error)?.name === "AbortError"
      ) {
        return;
      }
      showNotice("error", "Network error while enhancing prompt.");
    } finally {
      if (enhanceAbortRef.current === abortController) {
        enhanceAbortRef.current = null;
        setEnhancing(false);
      }
    }
  };

  const handleEnhanceClick = async () => {
    await runEnhance(input);
  };

  const handleRegenerateEnhanced = async () => {
    const sourceDraft =
      enhancePreview?.originalDraft ?? directUndo?.previousDraft ?? input;
    await runEnhance(sourceDraft);
  };

  const handleAcceptEnhanced = () => {
    if (!enhancePreview) return;
    abortPendingEnhance();
    const replaced = rebuildDraftWithPrompt(
      enhancePreview.originalDraft,
      enhancePreview.enhancedPrompt,
      settings
    );
    setAcceptedEnhance({
      draftSnapshot: replaced,
      originalPrompt: enhancePreview.originalPrompt,
      enhancedPrompt: enhancePreview.enhancedPrompt.trim(),
    });
    setInput(replaced);
    setEnhancePreview(null);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(replaced.length, replaced.length);
      }
    });
  };

  const handleKeepOriginal = () => {
    abortPendingEnhance();
    setEnhancePreview(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleUndoDirectEnhance = () => {
    if (!directUndo) return;
    abortPendingEnhance();
    setInput(directUndo.previousDraft);
    setDirectUndo(null);
    setAcceptedEnhance(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // --- Submit Handler (Normal Chat SSE, /imagine, /video, /animate) ---
  // Hard Constraint #1: NEVER calls /api/enhance automatically on submit!
  const handleSubmit = async () => {
    if (isShowcaseView || submitting || uploadingAttachment) return;
    const rawDraft = input;
    const trimmed = rawDraft.trim();
    const parsed = parseSlashInput(rawDraft, settings);

    if (!trimmed && !(parsed.command === "animate" && attachment)) {
      return;
    }

    abortPendingEnhance();
    setNotice(null);
    setEnhancePreview(null);
    setDirectUndo(null);

    const enhancedMeta =
      acceptedEnhance && acceptedEnhance.draftSnapshot === rawDraft
        ? acceptedEnhance
        : null;
    const startingThreadId = activeThreadIdRef.current;

    // 1. /imagine (Image Generation)
    if (parsed.command === "imagine") {
      if (!parsed.prompt) {
        showNotice("info", "Add a visual description after /imagine.");
        return;
      }

      const { headers, byokProvider } = buildModalityRequestHeaders({
        useByok,
        modality: "image",
        settings,
        vault,
        includeJsonContentType: true,
      });

      if (useByok && !byokProvider) {
        showNotice(
          "warning",
          "No Browser BYOK image provider key configured. Add Cloudflare, Hugging Face, Fal, Replicate, or OpenAI in Settings.",
          { href: "/settings?tab=providers", label: "Open Settings" }
        );
        return;
      }

      if (settings.autoOpenSplitPanel) {
        setDesktopRightOverride(true);
        if (!desktopRightOpen) {
          setRightTab("gallery");
        }
      }

      const optimisticUserId = makeClientId("user");
      const optimisticAssistantId = makeClientId("img");
      const now = Date.now();
      const abortController = new AbortController();
      activeRequestAbortRef.current = abortController;
      const isRequestCurrent = () =>
        !abortController.signal.aborted &&
        activeRequestAbortRef.current === abortController;

      setInput("");
      setAcceptedEnhance(null);
      setSubmitting(true);
      setMessages((prev) => [
        ...prev,
        {
          id: optimisticUserId,
          threadId: startingThreadId,
          role: "user",
          command: "imagine",
          content: trimmed,
          originalPrompt: enhancedMeta?.originalPrompt ?? parsed.prompt,
          enhancedPrompt: enhancedMeta?.enhancedPrompt ?? null,
          flagsJson: JSON.stringify(parsed.effectiveFlags),
          providerUsed: null,
          modelUsed: null,
          fallbackReason: null,
          createdAt: now,
          mediaAssets: [],
          job: null,
        },
        {
          id: optimisticAssistantId,
          threadId: startingThreadId,
          role: "assistant",
          command: "imagine",
          content: "",
          originalPrompt: null,
          enhancedPrompt: null,
          flagsJson: JSON.stringify(parsed.effectiveFlags),
          providerUsed: null,
          modelUsed: null,
          fallbackReason: null,
          createdAt: now + 1,
          mediaAssets: [],
          job: null,
          isPendingGeneration: true,
        },
      ]);

      try {
        const res = await fetch("/api/generate/image", {
          method: "POST",
          headers,
          signal: abortController.signal,
          body: JSON.stringify({
            threadId: initialIsAdmin ? startingThreadId || undefined : undefined,
            prompt: parsed.prompt,
            originalPrompt: enhancedMeta?.originalPrompt ?? parsed.prompt,
            enhancedPrompt: enhancedMeta?.enhancedPrompt ?? undefined,
            flags: parsed.effectiveFlags,
            preferredProvider: useByok
              ? byokProvider
              : getPreferredProviderParam("image", settings),
            preferredModel:
              !useByok || byokProvider === settings.preferredImageProvider
                ? settings.preferredImageModel || undefined
                : undefined,
          }),
        });

        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
          if (!isRequestCurrent()) return;
          setMessages((prev) =>
            prev.filter(
              (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
            )
          );
          setInput((curr) => (curr === "" ? rawDraft : curr));
          handleApiErrorNotice(payload, "Image generation failed.");
          return;
        }

        const data = (await res.json()) as {
          threadId: string | null;
          message: Omit<WorkspaceMessage, "mediaAssets" | "job"> | null;
          asset: WorkspaceMediaAsset | null;
          provider: string;
          model: string;
          fallbackReason: string | null;
        };

        if (data.asset && initialIsAdmin) {
          setAllMedia((prev) => [
            data.asset!,
            ...prev.filter((a) => a.id !== data.asset!.id),
          ]);
        }
        void refreshHud();
        if (initialIsAdmin) {
          void refreshThreads();
        }

        if (!isRequestCurrent()) return;

        if (
          initialIsAdmin &&
          data.threadId &&
          data.threadId !== activeThreadIdRef.current
        ) {
          activeThreadIdRef.current = data.threadId;
          setActiveThreadId(data.threadId);
          syncThreadQueryParam(data.threadId);
        }

        const finalAssistant: WorkspaceMessage = data.message
          ? {
              ...data.message,
              mediaAssets: data.asset ? [data.asset] : [],
              job: null,
            }
          : {
              id: optimisticAssistantId,
              threadId: null,
              role: "assistant",
              command: "imagine",
              content: `Generated image for "${parsed.prompt}"`,
              originalPrompt: enhancedMeta?.originalPrompt ?? parsed.prompt,
              enhancedPrompt: enhancedMeta?.enhancedPrompt ?? null,
              flagsJson: JSON.stringify(parsed.effectiveFlags),
              providerUsed: data.provider,
              modelUsed: data.model,
              fallbackReason: data.fallbackReason,
              createdAt: Date.now(),
              mediaAssets: data.asset ? [data.asset] : [],
              job: null,
            };

        setMessages((prev) =>
          prev.map((m) => {
            if (m.id === optimisticAssistantId) return finalAssistant;
            if (m.id === optimisticUserId && data.threadId) {
              return { ...m, threadId: data.threadId };
            }
            return m;
          })
        );

        if (data.asset && !initialIsAdmin) {
          setEphemeralMedia((prev) => [data.asset!, ...prev]);
        }
      } catch (error) {
        if (activeRequestAbortRef.current !== abortController) return;
        setMessages((prev) =>
          prev.filter(
            (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
          )
        );
        if ((error as Error)?.name !== "AbortError") {
          setInput((curr) => (curr === "" ? rawDraft : curr));
          showNotice("error", "Network error while generating image.");
        }
      } finally {
        if (activeRequestAbortRef.current === abortController) {
          activeRequestAbortRef.current = null;
          setSubmitting(false);
        }
      }
      return;
    }

    // 2. /video (T2V) or /animate (I2V)
    if (parsed.command === "video" || parsed.command === "animate") {
      const mode = parsed.command === "animate" ? "i2v" : "t2v";
      if (mode === "i2v" && !attachment) {
        showNotice(
          "warning",
          "Attach an image (drag, paste, paperclip, or click Animate on a generated photo) before submitting /animate."
        );
        inputRef.current?.focus();
        return;
      }
      if (mode === "t2v" && !parsed.prompt) {
        showNotice("info", "Add a scene prompt after /video.");
        return;
      }

      const { headers, byokProvider } = buildModalityRequestHeaders({
        useByok,
        modality: "video",
        settings,
        vault,
        includeJsonContentType: true,
      });

      if (useByok && !byokProvider) {
        showNotice(
          "warning",
          "No Browser BYOK video provider key configured. Add Hugging Face, Fal, or Replicate in Settings.",
          { href: "/settings?tab=providers", label: "Open Settings" }
        );
        return;
      }

      if (settings.autoOpenSplitPanel) {
        setDesktopRightOverride(true);
        setRightTab(initialIsAdmin ? "queue" : "gallery");
      }

      const finalPrompt =
        parsed.prompt || "Subtle natural camera and subject motion";
      const attachedSnapshot = attachment;
      const optimisticUserId = makeClientId("user");
      const optimisticAssistantId = makeClientId("vid");
      const now = Date.now();
      const abortController = new AbortController();
      activeRequestAbortRef.current = abortController;
      const isRequestCurrent = () =>
        !abortController.signal.aborted &&
        activeRequestAbortRef.current === abortController;

      setInput("");
      setAttachment(null);
      setAcceptedEnhance(null);
      setSubmitting(true);

      setMessages((prev) => [
        ...prev,
        {
          id: optimisticUserId,
          threadId: startingThreadId,
          role: "user",
          command: parsed.command,
          content: trimmed || `/animate ${finalPrompt}`,
          originalPrompt: enhancedMeta?.originalPrompt ?? finalPrompt,
          enhancedPrompt: enhancedMeta?.enhancedPrompt ?? null,
          flagsJson: JSON.stringify(parsed.effectiveFlags),
          providerUsed: null,
          modelUsed: null,
          fallbackReason: null,
          createdAt: now,
          mediaAssets: [],
          job: null,
        },
        {
          id: optimisticAssistantId,
          threadId: startingThreadId,
          role: "assistant",
          command: parsed.command,
          content: "",
          originalPrompt: null,
          enhancedPrompt: null,
          flagsJson: JSON.stringify(parsed.effectiveFlags),
          providerUsed: null,
          modelUsed: null,
          fallbackReason: null,
          createdAt: now + 1,
          mediaAssets: [],
          job: null,
          isPendingGeneration: true,
        },
      ]);

      try {
        const bodyPayload: Record<string, unknown> = {
          threadId: initialIsAdmin ? startingThreadId || undefined : undefined,
          mode,
          prompt: finalPrompt,
          originalPrompt: enhancedMeta?.originalPrompt ?? finalPrompt,
          enhancedPrompt: enhancedMeta?.enhancedPrompt ?? undefined,
          flags: parsed.effectiveFlags,
          preferredProvider: useByok
            ? byokProvider
            : getPreferredProviderParam("video", settings),
          preferredModel:
            !useByok || byokProvider === settings.preferredVideoProvider
              ? (mode === "i2v"
                  ? settings.preferredVideoI2vModel
                  : settings.preferredVideoT2vModel) || undefined
              : undefined,
        };

        if (mode === "i2v" && attachedSnapshot) {
          if (initialIsAdmin && attachedSnapshot.sourceAssetId) {
            bodyPayload.sourceAssetId = attachedSnapshot.sourceAssetId;
          } else if (attachedSnapshot.dataUrl) {
            bodyPayload.sourceImageBase64 = attachedSnapshot.dataUrl;
            bodyPayload.sourceImageMimeType = attachedSnapshot.mimeType;
          } else if (attachedSnapshot.sourceAssetId) {
            bodyPayload.sourceAssetId = attachedSnapshot.sourceAssetId;
            if (attachedSnapshot.sourceUploadToken) {
              bodyPayload.sourceUploadToken = attachedSnapshot.sourceUploadToken;
            }
          }
        }

        const res = await fetch("/api/generate/video", {
          method: "POST",
          headers,
          signal: abortController.signal,
          body: JSON.stringify(bodyPayload),
        });

        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
          if (!isRequestCurrent()) return;
          setMessages((prev) =>
            prev.filter(
              (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
            )
          );
          setInput((curr) => (curr === "" ? rawDraft : curr));
          if (attachedSnapshot) {
            setAttachment((curr) => curr ?? attachedSnapshot);
          }
          handleApiErrorNotice(payload, "Video generation request failed.");
          return;
        }

        const data = (await res.json()) as {
          jobId: string;
          threadId: string | null;
          message: Omit<WorkspaceMessage, "mediaAssets" | "job"> | null;
          job: WorkspaceJob;
          asset?: WorkspaceMediaAsset;
          provider?: string;
          model?: string;
          fallbackReason?: string | null;
        };

        const labeledJob: WorkspaceJob = {
          ...data.job,
          promptLabel: finalPrompt,
        };

        if (data.asset) {
          if (initialIsAdmin) {
            setAllMedia((prev) => [
              data.asset!,
              ...prev.filter((a) => a.id !== data.asset!.id),
            ]);
          }
          setRecentJobs((prev) =>
            [labeledJob, ...prev.filter((j) => j.id !== labeledJob.id)].slice(
              0,
              20
            )
          );
        } else {
          const nextActive = [
            ...activeJobsRef.current.filter((j) => j.id !== labeledJob.id),
            labeledJob,
          ];
          activeJobsRef.current = nextActive;
          setActiveJobs((prev) => [
            ...prev.filter((j) => j.id !== labeledJob.id),
            labeledJob,
          ]);
        }

        if (initialIsAdmin) {
          void refreshThreads();
        }
        void refreshHud();

        if (!isRequestCurrent()) return;

        if (
          initialIsAdmin &&
          data.threadId &&
          data.threadId !== activeThreadIdRef.current
        ) {
          activeThreadIdRef.current = data.threadId;
          setActiveThreadId(data.threadId);
          syncThreadQueryParam(data.threadId);
        }

        const finalAssistant: WorkspaceMessage = data.message
          ? {
              ...data.message,
              mediaAssets: data.asset ? [data.asset] : [],
              job: labeledJob,
            }
          : {
              id: optimisticAssistantId,
              threadId: null,
              role: "assistant",
              command: parsed.command,
              content: data.asset
                ? `Generated video for "${finalPrompt}"`
                : `Queued video generation for "${finalPrompt}"`,
              originalPrompt: enhancedMeta?.originalPrompt ?? finalPrompt,
              enhancedPrompt: enhancedMeta?.enhancedPrompt ?? null,
              flagsJson: JSON.stringify(parsed.effectiveFlags),
              providerUsed: data.provider ?? labeledJob.providerUsed,
              modelUsed: data.model ?? labeledJob.modelUsed,
              fallbackReason: data.fallbackReason ?? null,
              createdAt: Date.now(),
              mediaAssets: data.asset ? [data.asset] : [],
              job: labeledJob,
            };

        setMessages((prev) =>
          prev.map((m) => {
            if (m.id === optimisticAssistantId) return finalAssistant;
            if (m.id === optimisticUserId && data.threadId) {
              return { ...m, threadId: data.threadId };
            }
            return m;
          })
        );

        if (data.asset && !initialIsAdmin) {
          setEphemeralMedia((prev) => [data.asset!, ...prev]);
        }
      } catch (error) {
        if (activeRequestAbortRef.current !== abortController) return;
        setMessages((prev) =>
          prev.filter(
            (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
          )
        );
        if (attachedSnapshot) {
          setAttachment((curr) => curr ?? attachedSnapshot);
        }
        if ((error as Error)?.name !== "AbortError") {
          setInput((curr) => (curr === "" ? rawDraft : curr));
          showNotice("error", "Network error while submitting video job.");
        }
      } finally {
        if (activeRequestAbortRef.current === abortController) {
          activeRequestAbortRef.current = null;
          setSubmitting(false);
        }
      }
      return;
    }

    // 3. Normal Text Chat (SSE token streaming via POST /api/chat)
    const { headers, byokProvider } = buildModalityRequestHeaders({
      useByok,
      modality: "text",
      settings,
      vault,
      includeJsonContentType: true,
    });

    if (useByok && !byokProvider) {
      showNotice(
        "warning",
        "No Browser BYOK text provider key configured. Add Gemini, Groq, OpenRouter, or OpenAI in Settings.",
        { href: "/settings?tab=providers", label: "Open Settings" }
      );
      return;
    }

    const byokHistory = !initialIsAdmin
      ? messages
          .filter(
            (m) =>
              (m.role === "user" || m.role === "assistant") &&
              m.content.trim().length > 0
          )
          .slice(-20)
          .map((m) => ({ role: m.role, content: m.content }))
      : undefined;

    const optimisticUserId = makeClientId("user");
    const optimisticAssistantId = makeClientId("chat");
    const now = Date.now();
    const abortController = new AbortController();
    activeRequestAbortRef.current = abortController;
    const isRequestCurrent = () =>
      !abortController.signal.aborted &&
      activeRequestAbortRef.current === abortController;

    setInput("");
    setAcceptedEnhance(null);
    setSubmitting(true);
    setIsStreaming(true);

    setMessages((prev) => [
      ...prev,
      {
        id: optimisticUserId,
        threadId: startingThreadId,
        role: "user",
        command: null,
        content: trimmed,
        originalPrompt: enhancedMeta?.originalPrompt ?? trimmed,
        enhancedPrompt: enhancedMeta?.enhancedPrompt ?? null,
        flagsJson: null,
        providerUsed: null,
        modelUsed: null,
        fallbackReason: null,
        createdAt: now,
        mediaAssets: [],
        job: null,
      },
      {
        id: optimisticAssistantId,
        threadId: startingThreadId,
        role: "assistant",
        command: null,
        content: "",
        originalPrompt: null,
        enhancedPrompt: null,
        flagsJson: null,
        providerUsed: null,
        modelUsed: null,
        fallbackReason: null,
        createdAt: now + 1,
        mediaAssets: [],
        job: null,
        isStreaming: true,
      },
    ]);

    let receivedMeta = false;
    let receivedAnyToken = false;
    let currentMessageId = optimisticAssistantId;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers,
        signal: abortController.signal,
        body: JSON.stringify({
          threadId: initialIsAdmin ? startingThreadId || undefined : undefined,
          message: trimmed,
          history: byokHistory,
          preferredProvider: useByok
            ? byokProvider
            : getPreferredProviderParam("text", settings),
          preferredModel:
            !useByok || byokProvider === settings.preferredTextProvider
              ? settings.preferredTextModel || undefined
              : undefined,
        }),
      });

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        if (!isRequestCurrent()) return;
        setMessages((prev) =>
          prev.filter(
            (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
          )
        );
        setInput((curr) => (curr === "" ? rawDraft : curr));
        handleApiErrorNotice(payload, "Chat request failed.");
        return;
      }

      if (!res.body) {
        if (!isRequestCurrent()) return;
        setMessages((prev) =>
          prev.filter(
            (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
          )
        );
        setInput((curr) => (curr === "" ? rawDraft : curr));
        showNotice("error", "Empty response stream from server.");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (!isRequestCurrent()) {
          void reader.cancel().catch(() => {});
          return;
        }
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const { frames, rest } = parseSseFrames(sseBuffer);
        sseBuffer = rest;

        for (const frame of frames) {
          if (!isRequestCurrent()) {
            void reader.cancel().catch(() => {});
            return;
          }
          let parsedData: Record<string, unknown>;
          try {
            parsedData = JSON.parse(frame.data) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (frame.event === "meta") {
            receivedMeta = true;
            const newThreadId =
              typeof parsedData.threadId === "string"
                ? parsedData.threadId
                : null;
            const serverMsgId =
              typeof parsedData.messageId === "string"
                ? parsedData.messageId
                : null;
            const provider =
              typeof parsedData.provider === "string"
                ? parsedData.provider
                : null;
            const model =
              typeof parsedData.model === "string" ? parsedData.model : null;
            const fallbackReason =
              typeof parsedData.fallbackReason === "string"
                ? parsedData.fallbackReason
                : null;

            if (
              initialIsAdmin &&
              newThreadId &&
              newThreadId !== activeThreadIdRef.current
            ) {
              activeThreadIdRef.current = newThreadId;
              setActiveThreadId(newThreadId);
              syncThreadQueryParam(newThreadId);
              void refreshThreads();
            }

            const targetId = currentMessageId;
            if (serverMsgId) {
              currentMessageId = serverMsgId;
            }
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id === targetId) {
                  return {
                    ...m,
                    id: serverMsgId ?? m.id,
                    threadId: newThreadId ?? m.threadId,
                    providerUsed: provider,
                    modelUsed: model,
                    fallbackReason,
                  };
                }
                if (m.id === optimisticUserId && newThreadId) {
                  return { ...m, threadId: newThreadId };
                }
                return m;
              })
            );
          } else if (frame.event === "token") {
            const delta =
              typeof parsedData.delta === "string" ? parsedData.delta : "";
            if (delta) {
              receivedAnyToken = true;
              const targetId = currentMessageId;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === targetId ? { ...m, content: m.content + delta } : m
                )
              );
            }
          } else if (frame.event === "done") {
            const targetId = currentMessageId;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId ? { ...m, isStreaming: false } : m
              )
            );
          } else if (frame.event === "error") {
            const errObj = parsedData.error as ApiErrorPayload["error"] | undefined;
            const targetId = currentMessageId;
            setMessages((prev) =>
              prev.flatMap((m) => {
                if (m.id !== targetId) return [m];
                return m.content ? [{ ...m, isStreaming: false }] : [];
              })
            );
            handleApiErrorNotice(
              { error: errObj },
              "Streaming response interrupted."
            );
          }
        }
      }

      if (!isRequestCurrent()) return;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === currentMessageId ? { ...m, isStreaming: false } : m
        )
      );
      void refreshHud();
      if (initialIsAdmin) {
        void refreshThreads();
      }
    } catch (error) {
      if (activeRequestAbortRef.current !== abortController) return;
      if ((error as Error)?.name === "AbortError") {
        if (!receivedMeta && !receivedAnyToken) {
          setMessages((prev) =>
            prev.filter(
              (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
            )
          );
          setInput((curr) => (curr === "" ? rawDraft : curr));
        } else {
          setMessages((prev) =>
            prev.flatMap((m) => {
              if (m.id !== currentMessageId && !m.isStreaming) return [m];
              return m.content ? [{ ...m, isStreaming: false }] : [];
            })
          );
        }
      } else {
        if (!receivedMeta && !receivedAnyToken) {
          setMessages((prev) =>
            prev.filter(
              (m) => m.id !== optimisticUserId && m.id !== optimisticAssistantId
            )
          );
          setInput((curr) => (curr === "" ? rawDraft : curr));
        } else {
          setMessages((prev) =>
            prev.flatMap((m) => {
              if (m.id !== currentMessageId) return [m];
              return m.content ? [{ ...m, isStreaming: false }] : [];
            })
          );
        }
        showNotice("error", "Network error while streaming response.");
      }
    } finally {
      if (activeRequestAbortRef.current === abortController) {
        activeRequestAbortRef.current = null;
        setIsStreaming(false);
        setSubmitting(false);
      }
    }
  };

  const handleStopStream = () => {
    activeRequestAbortRef.current?.abort();
  };

  // --- Job Cancel / Retry / Jump Actions ---
  const handleCancelJob = async (jobId: string) => {
    if (!initialIsAdmin) return;
    try {
      const res = await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        handleApiErrorNotice(payload, "Could not cancel job.");
        return;
      }
      void refreshJobs();
      if (activeThreadId) {
        void loadThreadMessages(activeThreadId, { silent: true });
      }
    } catch {
      showNotice("error", "Network error while cancelling job.");
    }
  };

  const handleRetryJob = async (jobId: string) => {
    if (!initialIsAdmin) return;
    const retryUseByok = viewMode === "byok";
    const { headers, byokProvider } = buildModalityRequestHeaders({
      useByok: retryUseByok,
      modality: "video",
      settings,
      vault,
    });
    if (retryUseByok && !byokProvider) {
      showNotice(
        "warning",
        "No Browser BYOK video provider key configured. Add Hugging Face, Fal, or Replicate in Settings.",
        { href: "/settings?tab=providers", label: "Open Settings" }
      );
      return;
    }
    try {
      const res = await fetch(`/api/jobs/${jobId}/retry`, {
        method: "POST",
        headers,
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorPayload | null;
        handleApiErrorNotice(payload, "Could not retry video job.");
        return;
      }
      void refreshJobs();
      if (activeThreadId) {
        void loadThreadMessages(activeThreadId, { silent: true });
      }
    } catch {
      showNotice("error", "Network error while retrying video job.");
    }
  };

  const handleJumpToJob = (job: WorkspaceJob) => {
    setMobileRightOpen(false);
    if (job.threadId && job.threadId !== activeThreadId) {
      const nextTarget = {
        threadId: job.threadId,
        mediaAssetId: job.mediaAssetId,
        messageId: job.messageId,
      };
      pendingJumpTargetRef.current = nextTarget;
      setPendingJumpTarget(nextTarget);
      handleSelectThread(job.threadId);
      return;
    }
    const target =
      (job.mediaAssetId && document.getElementById(`asset-${job.mediaAssetId}`)) ||
      (job.messageId && document.getElementById(`message-${job.messageId}`));
    if (target) {
      target.scrollIntoView({
        behavior: effectiveReducedMotion ? "auto" : "smooth",
        block: "center",
      });
    } else if (job.mediaAssetId) {
      const match = allMedia.find((a) => a.id === job.mediaAssetId);
      if (match && match.status !== "expired") setLightboxAsset(match);
    }
  };

  // Derive Live Gallery assets for "This Chat" vs "All Media"
  const chatMediaAssets = React.useMemo(() => {
    const collected: WorkspaceMediaAsset[] = [];
    const seen = new Set<string>();
    for (let i = messages.length - 1; i >= 0; i--) {
      for (const asset of messages[i].mediaAssets) {
        if (
          (asset.type === "image" || asset.type === "video") &&
          !seen.has(asset.id)
        ) {
          seen.add(asset.id);
          collected.push(asset);
        }
      }
    }
    return collected;
  }, [messages]);

  const galleryAssets = React.useMemo(() => {
    if (isShowcaseView) return showcaseMedia;
    if (!initialIsAdmin) return ephemeralMedia;
    return galleryScope === "chat" ? chatMediaAssets : allMedia;
  }, [
    isShowcaseView,
    showcaseMedia,
    initialIsAdmin,
    ephemeralMedia,
    galleryScope,
    chatMediaAssets,
    allMedia,
  ]);

  const handleSwitchToByok = () => {
    setNotice(null);
    syncThreadQueryParam(initialIsAdmin ? activeThreadIdRef.current : null);
    updateSettings({ activeKeyMode: "byok" });
  };

  const handleReturnToAdmin = () => {
    setNotice(null);
    syncThreadQueryParam(activeThreadIdRef.current);
    updateSettings({ activeKeyMode: "admin" });
  };

  const displayedThreads = isShowcaseView ? showcaseThreads : threads;
  const displayedActiveThreadId = isShowcaseView
    ? showcaseActiveThreadId
    : activeThreadId;
  const displayedMessages = isShowcaseView ? showcaseMessages : messages;
  const displayedLoadingMessages = isShowcaseView
    ? loadingShowcaseMessages
    : loadingMessages;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      {/* 0. Slim Top Showcase Banner (Read-Only Visitor Showcase Mode) */}
      {isShowcaseView && (
        <ShowcaseBanner
          isAdmin={initialIsAdmin}
          hasAnyByokKey={hasAnyByokKey}
          onSwitchToByok={handleSwitchToByok}
          onReturnToAdmin={handleReturnToAdmin}
        />
      )}

      {/* 1. Slim Top Quota HUD Bar (44px) */}
      <QuotaHudBar
        hud={hud}
        hudLoading={hudLoading}
        onRefreshHud={() => void refreshHud()}
        isAdmin={initialIsAdmin}
        effectiveMode={viewMode}
        hasAnyByokKey={hasAnyByokKey}
        settings={settings}
        vault={vault}
        leftSidebarOpen={desktopLeftOpen || mobileLeftOpen}
        onToggleLeftSidebar={handleToggleLeftSidebar}
        rightPaneOpen={desktopRightOpen || mobileRightOpen}
        onToggleRightPane={handleToggleRightPane}
        activeJobCount={isShowcaseView ? 0 : activeJobs.length}
        nowMs={nowMs}
      />

      {/* Main 3-Column Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 2. Collapsible Left Thread Sidebar */}
        <ThreadSidebar
          desktopOpen={desktopLeftOpen}
          mobileOpen={mobileLeftOpen}
          onCloseMobile={() => setMobileLeftOpen(false)}
          isAdmin={initialIsAdmin}
          isShowcase={isShowcaseView}
          density={settings.layoutDensity}
          threads={displayedThreads}
          activeThreadId={displayedActiveThreadId}
          onNewChat={handleNewChat}
          onSelectThread={handleSelectThread}
          onRenameThread={handleRenameThread}
          onToggleShowcase={handleToggleShowcase}
          onDeleteThread={handleDeleteThread}
          onSignOut={initialIsAdmin && !isShowcaseView ? handleSignOut : undefined}
        />

        {/* Dedicated Chat + Right Split Pane Container (so 100% excludes left sidebar) */}
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* 3. Center Chat Pane + Composer (or Locked Showcase CTA Bar) */}
          <ChatPane
          activeThreadId={displayedActiveThreadId}
          hasPendingJumpTarget={!isShowcaseView && Boolean(pendingJumpTarget)}
          messages={displayedMessages}
          loadingMessages={displayedLoadingMessages}
          isAdmin={initialIsAdmin}
          useByok={useByok}
          isShowcase={isShowcaseView}
          showcaseEnabled={showcaseEnabled}
          hasAnyByokKey={hasAnyByokKey}
          onSwitchToByok={handleSwitchToByok}
          settings={settings}
          vault={vault}
          hud={hud}
          onSelectModel={(patch) => updateSettings(patch)}
          effectiveReducedMotion={effectiveReducedMotion}
          nowMs={nowMs}
          notice={notice}
          onDismissNotice={() => setNotice(null)}
          input={input}
          onInputChange={(next) => {
            setInput(next);
            if (acceptedEnhance && next !== acceptedEnhance.draftSnapshot) {
              setAcceptedEnhance(null);
            }
          }}
          inputRef={inputRef}
          attachment={attachment}
          uploadingAttachment={uploadingAttachment}
          onUploadFile={handleUploadFile}
          onRemoveAttachment={() => setAttachment(null)}
          enhancing={enhancing}
          enhancePreview={enhancePreview}
          onEnhanceClick={handleEnhanceClick}
          onEnhancePreviewTextChange={(nextText) =>
            setEnhancePreview((prev) =>
              prev ? { ...prev, enhancedPrompt: nextText } : null
            )
          }
          onAcceptEnhanced={handleAcceptEnhanced}
          onKeepOriginal={handleKeepOriginal}
          onRegenerateEnhanced={handleRegenerateEnhanced}
          directUndo={directUndo}
          onUndoDirectEnhance={handleUndoDirectEnhance}
          onDismissDirectUndo={() => setDirectUndo(null)}
          submitting={submitting}
          isStreaming={isStreaming}
          onSubmit={handleSubmit}
          onStopStream={handleStopStream}
          onAnimateAsset={handleAnimateAsset}
          onTogglePin={handleTogglePin}
          onCopyShareLink={handleCopyShareLink}
          onOpenLightbox={setLightboxAsset}
          onCancelJob={handleCancelJob}
          onRetryJob={handleRetryJob}
        />

        {/* 4. Right Collapsible Split Pane (Showcase Gallery OR Live Gallery + SSE Job Queue) */}
        <RightSplitPane
          desktopOpen={desktopRightOpen}
          mobileOpen={mobileRightOpen}
          onCloseMobile={() => setMobileRightOpen(false)}
          activeTab={isShowcaseView ? "gallery" : rightTab}
          onTabChange={setRightTab}
          galleryScope={galleryScope}
          onGalleryScopeChange={(scope) => {
            setGalleryScope(scope);
            if (scope === "all" && initialIsAdmin && !isShowcaseView) {
              void refreshAllMedia();
            }
          }}
          galleryAssets={galleryAssets}
          galleryLoading={isShowcaseView ? false : galleryLoading}
          activeJobs={isShowcaseView ? [] : activeJobs}
          recentJobs={isShowcaseView ? [] : recentJobs}
          sseConnected={isShowcaseView ? false : sseConnected}
          isAdmin={initialIsAdmin}
          isShowcase={isShowcaseView}
          settings={settings}
          effectiveReducedMotion={effectiveReducedMotion}
          nowMs={nowMs}
          onAnimateAsset={handleAnimateAsset}
          onTogglePin={handleTogglePin}
          onCopyShareLink={handleCopyShareLink}
          onOpenLightbox={setLightboxAsset}
          onCancelJob={handleCancelJob}
          onRetryJob={handleRetryJob}
            onJumpToJob={handleJumpToJob}
            onWidthChange={(rightPaneWidthPx) =>
              updateSettings({ rightPaneWidthPx })
            }
          />
        </div>
      </div>

      {/* Native <dialog> Lightbox Modal */}
      <MediaLightbox
        asset={lightboxAsset}
        isAdmin={initialIsAdmin}
        isShowcase={isShowcaseView}
        videoLoop={settings.videoLoop}
        onClose={() => setLightboxAsset(null)}
        onAnimate={handleAnimateAsset}
        onTogglePin={handleTogglePin}
        onCopyShareLink={handleCopyShareLink}
      />
    </div>
  );
}
