"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  Film,
  Images,
  KeyRound,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Settings,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { LayoutDensity } from "@/lib/settings/types";
import type { WorkspaceThread } from "./types";

interface ThreadSidebarProps {
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  isAdmin: boolean;
  isShowcase?: boolean;
  density: LayoutDensity;
  threads: WorkspaceThread[];
  activeThreadId: string | null;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onRenameThread: (threadId: string, title: string) => Promise<void>;
  onToggleShowcase: (threadId: string, isShowcase: boolean) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
  onSignOut?: () => Promise<void>;
}

export function ThreadSidebar({
  desktopOpen,
  mobileOpen,
  onCloseMobile,
  isAdmin,
  isShowcase = false,
  density,
  threads,
  activeThreadId,
  onNewChat,
  onSelectThread,
  onRenameThread,
  onToggleShowcase,
  onDeleteThread,
  onSignOut,
}: ThreadSidebarProps) {
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draftTitle, setDraftTitle] = React.useState("");
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null
  );
  const [busyId, setBusyId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const compact = density === "compact";

  const startRename = (thread: WorkspaceThread) => {
    setConfirmDeleteId(null);
    setEditingId(thread.id);
    setDraftTitle(thread.title);
  };

  const commitRename = async (threadId: string) => {
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    setBusyId(threadId);
    try {
      await onRenameThread(threadId, trimmed);
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleShowcase = async (thread: WorkspaceThread) => {
    setBusyId(thread.id);
    try {
      await onToggleShowcase(thread.id, !thread.isShowcase);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (threadId: string) => {
    setBusyId(threadId);
    try {
      await onDeleteThread(threadId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  if (!desktopOpen && !mobileOpen) return null;

  const sidebarContent = (
    <aside
      aria-label="Chat threads"
      className={`flex h-full w-60 shrink-0 flex-col justify-between border-r border-border bg-panel ${
        compact ? "p-2.5" : "p-3"
      }`}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        {/* + New Chat Button (hidden in Read-Only Showcase Mode) */}
        {!isShowcase ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onCloseMobile();
              }}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded border border-border bg-card text-card-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                compact ? "px-2.5 py-1.5 text-[12px]" : "px-3 py-2 text-[13px]"
              } font-medium`}
            >
              <Plus className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>New Chat</span>
            </button>

            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-border bg-card text-muted-foreground hover:text-foreground lg:hidden"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between px-2 pt-1">
            <span className="text-[12px] font-medium text-muted-foreground">
              Curated Showcase
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                {threads.length}
              </span>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close sidebar"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-card text-muted-foreground hover:text-foreground lg:hidden"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {/* Thread History (Showcase / Admin) or BYOK Ephemeral Info */}
        {isShowcase ? (
          <nav
            aria-label="Curated showcase threads"
            className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5"
          >
            {threads.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                No curated threads published yet.
              </p>
            ) : (
              threads.map((thread) => {
                const isActive = thread.id === activeThreadId;
                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => {
                      onSelectThread(thread.id);
                      onCloseMobile();
                    }}
                    title={thread.title}
                    className={`flex w-full items-center justify-between gap-2 rounded border text-left transition-colors ${
                      isActive
                        ? "border-border bg-surface-hover text-foreground"
                        : "border-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                    } ${compact ? "px-2 py-1" : "px-2 py-1.5"}`}
                  >
                    <span className="min-w-0 flex-1 truncate text-[13px]">
                      {thread.title}
                    </span>
                    {isActive && (
                      <Film
                        className="h-3.5 w-3.5 shrink-0 text-primary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })
            )}
          </nav>
        ) : isAdmin ? (
          <nav
            aria-label="Chat history"
            className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5"
          >
            <span className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Recent Sessions
            </span>

            {threads.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                No conversations yet. Start chatting or type{" "}
                <code className="font-mono text-foreground">/imagine</code>.
              </p>
            ) : (
              threads.map((thread) => {
                const isActive = thread.id === activeThreadId;
                const isEditing = editingId === thread.id;
                const isConfirmingDelete = confirmDeleteId === thread.id;
                const isBusy = busyId === thread.id;

                if (isEditing) {
                  return (
                    <div
                      key={thread.id}
                      className="flex items-center gap-1 rounded border border-primary bg-card px-2 py-1"
                    >
                      <input
                        type="text"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void commitRename(thread.id);
                          } else if (e.key === "Escape") {
                            setEditingId(null);
                          }
                        }}
                        autoFocus
                        aria-label="Rename chat thread"
                        className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void commitRename(thread.id)}
                        aria-label="Save thread title"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-status-ready hover:bg-surface-hover"
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  );
                }

                if (isConfirmingDelete) {
                  return (
                    <div
                      key={thread.id}
                      className="flex items-center justify-between gap-1.5 rounded border border-destructive/60 bg-card px-2 py-1.5 text-xs"
                    >
                      <span className="truncate font-medium text-foreground">
                        Delete thread?
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(thread.id)}
                          className="rounded bg-destructive px-2 py-0.5 text-[11px] font-medium text-destructive-foreground hover:opacity-90 disabled:opacity-50"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded border border-border bg-panel px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={thread.id}
                    className={`group flex items-center justify-between gap-1 rounded border transition-colors ${
                      isActive
                        ? "border-border bg-surface-hover text-foreground"
                        : "border-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                    } ${compact ? "px-2 py-1" : "px-2 py-1.5"}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectThread(thread.id);
                        onCloseMobile();
                      }}
                      className="min-w-0 flex-1 truncate text-left text-[13px] focus-visible:outline-none focus-visible:underline"
                      title={thread.title}
                    >
                      {thread.title}
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleShowcase(thread)}
                        aria-label={
                          thread.isShowcase
                            ? `Remove "${thread.title}" from Showcase`
                            : `Add "${thread.title}" to Showcase`
                        }
                        aria-pressed={thread.isShowcase}
                        title={
                          thread.isShowcase
                            ? "Public Showcase enabled (click to make private)"
                            : "Mark thread for Public Showcase"
                        }
                        className={`inline-flex h-6 w-6 items-center justify-center rounded transition-opacity ${
                          thread.isShowcase
                            ? "text-status-warning opacity-100"
                            : "text-muted-foreground opacity-100 [@media(hover:hover)]:opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                        }`}
                      >
                        <Star
                          className="h-3.5 w-3.5"
                          strokeWidth={1.5}
                          fill={thread.isShowcase ? "currentColor" : "none"}
                        />
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => startRename(thread)}
                        aria-label={`Rename "${thread.title}"`}
                        title="Rename thread"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-100 [@media(hover:hover)]:opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Pencil className="h-3 w-3" strokeWidth={1.5} />
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingId(null);
                          setConfirmDeleteId(thread.id);
                        }}
                        aria-label={`Delete "${thread.title}"`}
                        title="Delete thread"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-100 [@media(hover:hover)]:opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </nav>
        ) : (
          <div className="flex flex-1 flex-col gap-3">
            <div className="rounded-md border border-border bg-card p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <KeyRound className="h-3.5 w-3.5 text-primary" strokeWidth={1.5} />
                <span>Browser BYOK Session</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                Your prompts, API keys, and generated media stay in this browser
                session only and are never saved to SQLite or server disk.
              </p>
              <Link
                href="/settings?tab=providers"
                className="mt-2.5 inline-flex items-center text-xs font-medium text-primary hover:underline"
              >
                Manage Local Keys →
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Compact Links */}
      <div className="mt-3 flex flex-col gap-1 border-t border-border pt-3">
        <Link
          href="/gallery"
          prefetch={false}
          className="flex items-center gap-2 rounded px-2 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <Images className="h-4 w-4" strokeWidth={1.5} />
          <span>Media Gallery</span>
        </Link>
        {isShowcase ? (
          <>
            <Link
              href="/settings?tab=providers"
              className="flex items-center gap-2 rounded px-2 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <KeyRound className="h-4 w-4" strokeWidth={1.5} />
              <span>Configure BYOK</span>
            </Link>
            {!isAdmin && (
              <Link
                href="/login"
                className="flex items-center gap-2 rounded px-2 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <LogIn className="h-4 w-4" strokeWidth={1.5} />
                <span>Admin Login</span>
              </Link>
            )}
          </>
        ) : (
          <>
            <Link
              href="/settings"
              className="flex items-center gap-2 rounded px-2 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <Settings className="h-4 w-4" strokeWidth={1.5} />
              <span>Settings</span>
            </Link>
            {isAdmin && onSignOut ? (
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.5} />
                <span>Sign Out</span>
              </button>
            ) : (
              <Link
                href="/login"
                className="flex items-center gap-2 rounded px-2 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <LogIn className="h-4 w-4" strokeWidth={1.5} />
                <span>Admin Login</span>
              </Link>
            )}
          </>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop rail (avoid duplicate DOM/autofocus while mobile drawer is active) */}
      {desktopOpen && !mobileOpen && (
        <div className="hidden h-full shrink-0 lg:flex">{sidebarContent}</div>
      )}

      {/* Mobile / tablet drawer overlay (inset-0 adapts to banner height) */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
