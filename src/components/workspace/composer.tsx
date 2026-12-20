"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowUp,
  Loader2,
  Paperclip,
  RotateCcw,
  Sparkles,
  Square,
  Undo2,
  X,
} from "lucide-react";
import type { ByokVaultStatus, UserSettings } from "@/lib/settings/types";
import { formatProviderName } from "@/lib/workspace/byok-client";
import type { ComposerModality } from "@/lib/workspace/model-catalog";
import {
  getSlashAutocompleteSuggestions,
  parseSlashInput,
  type AutocompleteSuggestion,
} from "@/lib/workspace/slash-commands";
import { ModelPicker } from "./model-picker";
import type {
  DirectEnhanceUndoState,
  EnhancePreviewState,
  PendingAttachment,
  QuotaHudResponse,
} from "./types";

interface ComposerProps {
  input: string;
  onInputChange: (next: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  settings: UserSettings;
  vault: ByokVaultStatus;
  hud: QuotaHudResponse | null;
  isAdmin: boolean;
  useByok: boolean;
  onSelectModel: (patch: Partial<UserSettings>) => void;
  attachment: PendingAttachment | null;
  uploadingAttachment: boolean;
  onUploadFile: (file: File) => Promise<void>;
  onRemoveAttachment: () => void;
  // Enhance workflow (strictly on-demand — NEVER triggered by Send)
  enhancing: boolean;
  enhancePreview: EnhancePreviewState | null;
  onEnhanceClick: () => Promise<void>;
  onEnhancePreviewTextChange: (nextText: string) => void;
  onAcceptEnhanced: () => void;
  onKeepOriginal: () => void;
  onRegenerateEnhanced: () => Promise<void>;
  directUndo: DirectEnhanceUndoState | null;
  onUndoDirectEnhance: () => void;
  onDismissDirectUndo: () => void;
  // Submission & streaming controls
  submitting: boolean;
  isStreaming: boolean;
  onSubmit: () => Promise<void>;
  onStopStream: () => void;
}

export function Composer({
  input,
  onInputChange,
  inputRef,
  settings,
  vault,
  hud,
  isAdmin,
  useByok,
  onSelectModel,
  attachment,
  uploadingAttachment,
  onUploadFile,
  onRemoveAttachment,
  enhancing,
  enhancePreview,
  onEnhanceClick,
  onEnhancePreviewTextChange,
  onAcceptEnhanced,
  onKeepOriginal,
  onRegenerateEnhanced,
  directUndo,
  onUndoDirectEnhance,
  onDismissDirectUndo,
  submitting,
  isStreaming,
  onSubmit,
  onStopStream,
}: ComposerProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const listboxId = React.useId();

  const [caretPos, setCaretPos] = React.useState(0);
  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const [isInputFocused, setIsInputFocused] = React.useState(false);
  const [popoverDismissedFor, setPopoverDismissedFor] = React.useState<
    string | null
  >(null);
  const [isDragOver, setIsDragOver] = React.useState(false);

  const parsed = React.useMemo(
    () => parseSlashInput(input, settings),
    [input, settings]
  );

  const suggestions = React.useMemo(() => {
    if (!isInputFocused || enhancePreview || popoverDismissedFor === input) {
      return [];
    }
    return getSlashAutocompleteSuggestions(input, caretPos);
  }, [isInputFocused, enhancePreview, input, caretPos, popoverDismissedFor]);

  const showPopover = suggestions.length > 0;
  const clampedSelectedIndex = showPopover
    ? Math.min(selectedIndex, suggestions.length - 1)
    : 0;

  // Auto-resize textarea height cleanly up to 160px
  React.useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input, inputRef]);

  const applySuggestion = (suggestion: AutocompleteSuggestion) => {
    const nextValue =
      input.slice(0, suggestion.replaceStart) +
      suggestion.insertText +
      input.slice(suggestion.replaceEnd);
    const nextCaret = suggestion.replaceStart + suggestion.insertText.length;

    setPopoverDismissedFor(null);
    setSelectedIndex(0);
    onInputChange(nextValue);
    setCaretPos(nextCaret);

    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const canEnhance =
    !enhancing &&
    !submitting &&
    !uploadingAttachment &&
    (input.trim().length > 0 || Boolean(attachment));
  const canSend =
    !submitting &&
    !uploadingAttachment &&
    (input.trim().length > 0 ||
      (parsed.command === "animate" && Boolean(attachment)));

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // IME-safe guard (Modern Web Guidance: ime-safe-enter-submit)
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }

    if (showPopover) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex(
          (prev) => (prev - 1 + suggestions.length) % suggestions.length
        );
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const choice = suggestions[clampedSelectedIndex];
        if (choice) applySuggestion(choice);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setPopoverDismissedFor(input);
        return;
      }
    }

    if (e.key === "Enter") {
      const shouldSend =
        settings.sendKeybinding === "enter"
          ? !e.shiftKey && !e.ctrlKey && !e.metaKey
          : e.ctrlKey || e.metaKey;

      if (shouldSend) {
        e.preventDefault();
        if (canSend && !isStreaming) {
          void onSubmit();
        }
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void onUploadFile(file);
          return;
        }
      }
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (Array.from(e.dataTransfer.types).includes("Files")) {
      e.preventDefault();
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void onUploadFile(file);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) {
      void onUploadFile(file);
    }
  };

  const compact = settings.layoutDensity === "compact";
  const isMonoInput = input.trimStart().startsWith("/");
  const activeComposerModality: ComposerModality =
    parsed.command === "imagine"
      ? "image"
      : parsed.command === "video"
        ? "video-t2v"
        : parsed.command === "animate"
          ? "video-i2v"
          : "text";

  return (
    <div className="flex w-full flex-col gap-2.5">
      {/* 1. Inline "Original vs. Enhanced Prompt" Review Card (Preview Card mode) */}
      {enhancePreview && (
        <section
          aria-label="Original vs. Enhanced Prompt"
          className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Sparkles
                className="h-3.5 w-3.5 text-primary"
                strokeWidth={1.5}
              />
              <span className="text-[12px] font-medium text-foreground">
                Original vs. Enhanced Prompt
              </span>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">
              {formatProviderName(enhancePreview.provider)} •{" "}
              {enhancePreview.model}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {/* Original Prompt (Muted) */}
            <div className="flex flex-col gap-1 rounded border border-border bg-panel p-2.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                Original
              </span>
              <p className="break-words font-mono text-[12px] leading-relaxed text-muted-foreground">
                {enhancePreview.originalPrompt || "(Attached image frame)"}
              </p>
            </div>

            {/* Editable Enhanced Prompt */}
            <label className="flex flex-col gap-1 rounded border border-border bg-panel p-2.5 focus-within:border-primary">
              <span className="text-[11px] font-medium text-accent-foreground">
                Enhanced (editable)
              </span>
              <textarea
                rows={3}
                value={enhancePreview.enhancedPrompt}
                onChange={(e) => onEnhancePreviewTextChange(e.target.value)}
                className="w-full resize-none border-0 bg-transparent p-0 text-[13px] leading-relaxed text-foreground focus:outline-none focus:ring-0"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={enhancing}
              onClick={() => void onRegenerateEnhanced()}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-panel px-3 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
            >
              <RotateCcw
                className={`h-3.5 w-3.5 ${enhancing ? "animate-spin" : ""}`}
                strokeWidth={1.5}
              />
              <span>Regenerate</span>
            </button>
            <button
              type="button"
              onClick={onKeepOriginal}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-panel px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <span>Keep Original</span>
            </button>
            <button
              type="button"
              onClick={onAcceptEnhanced}
              className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground transition-colors hover:opacity-90"
            >
              <span>Use Enhanced</span>
            </button>
          </div>
        </section>
      )}

      {/* 2. Direct Replace Undo Pill (when Tab 2 enhanceMode === "direct") */}
      {directUndo && !enhancePreview && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-card px-3 py-2 text-xs"
        >
          <div className="flex items-center gap-2 text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" strokeWidth={1.5} />
            <span>
              Prompt enhanced via{" "}
              <span className="font-mono text-muted-foreground">
                {formatProviderName(directUndo.provider)}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onUndoDirectEnhance}
              className="inline-flex items-center gap-1 rounded border border-border bg-panel px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover"
            >
              <Undo2 className="h-3 w-3" strokeWidth={1.5} />
              <span>Undo</span>
            </button>
            <button
              type="button"
              disabled={enhancing}
              onClick={() => void onRegenerateEnhanced()}
              className="inline-flex items-center gap-1 rounded border border-border bg-panel px-2 py-1 text-[11px] text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={1.5} />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={onDismissDirectUndo}
              aria-label="Dismiss enhance notice"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      {/* 3. Composer Wrapper (Dropzone + Autocomplete Popover + Bar) */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative flex flex-col gap-2"
      >
        {/* Slash Command / Flag Autocomplete Popover */}
        {showPopover && (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Slash commands and flags"
            className="absolute bottom-full left-0 right-0 z-30 mb-2 flex max-h-60 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-panel p-1 shadow-xl"
          >
            {suggestions.map((item, idx) => {
              const selected = idx === clampedSelectedIndex;
              return (
                <button
                  key={item.id}
                  id={`${listboxId}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(item);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-[6px] border px-3 py-2 text-left transition-colors ${
                    selected
                      ? "border-border bg-surface-hover text-foreground"
                      : "border-transparent bg-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`shrink-0 font-mono text-[12.5px] font-medium ${
                        selected ? "text-primary" : "text-foreground"
                      }`}
                    >
                      {item.label}
                    </span>
                    <span className="truncate text-[12.5px]">
                      {item.description}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {item.meta}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Composer Input Bar */}
        <div
          className={`flex flex-col gap-2 rounded-lg border bg-card transition-colors focus-within:border-primary ${
            isDragOver
              ? "border-primary ring-2 ring-primary/30"
              : "border-border"
          } ${compact ? "p-2.5" : "p-3"}`}
        >
          {/* Attachment Chip Row */}
          {(attachment || uploadingAttachment) && (
            <div className="flex flex-wrap items-center gap-2">
              {uploadingAttachment ? (
                <div className="inline-flex items-center gap-2 rounded-[6px] border border-border bg-panel px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  <span>Uploading image…</span>
                </div>
              ) : (
                attachment && (
                  <div className="inline-flex items-center gap-2 rounded-[6px] border border-border bg-panel py-1 pl-1 pr-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={attachment.previewUrl}
                      alt={attachment.name}
                      className="h-6 w-6 rounded-[4px] object-cover"
                    />
                    <span className="max-w-[200px] truncate font-mono text-[11px] text-foreground">
                      {attachment.name}
                    </span>
                    <button
                      type="button"
                      onClick={onRemoveAttachment}
                      aria-label="Remove attachment"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                )
              )}
            </div>
          )}

          {/* Row 1: Full-width Prompt Textarea */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFilePick}
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
          />

          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => {
              onInputChange(e.target.value);
              setCaretPos(e.target.selectionStart ?? e.target.value.length);
              setPopoverDismissedFor(null);
            }}
            onFocus={(e) => {
              setIsInputFocused(true);
              setCaretPos(e.currentTarget.selectionStart ?? input.length);
            }}
            onBlur={() => setIsInputFocused(false)}
            onClick={(e) =>
              setCaretPos(e.currentTarget.selectionStart ?? input.length)
            }
            onKeyUp={(e) =>
              setCaretPos(e.currentTarget.selectionStart ?? input.length)
            }
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            role="combobox"
            aria-expanded={showPopover}
            aria-controls={showPopover ? listboxId : undefined}
            aria-activedescendant={
              showPopover ? `${listboxId}-${clampedSelectedIndex}` : undefined
            }
            aria-autocomplete="list"
            aria-label="Prompt or slash command"
            placeholder="Type / for commands or enter a prompt…"
            className={`max-h-40 min-h-[36px] w-full resize-none border-0 bg-transparent px-1 py-1 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-0 ${
              isMonoInput
                ? "font-mono text-[13px] leading-6"
                : "text-[length:var(--slash-font-size,15px)] leading-6"
            }`}
          />

          {/* Row 2: Bottom Action Bar (Attach + Model Picker left | Enhance + Send right) */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingAttachment}
                aria-label="Attach image for /animate"
                title="Attach image (PNG, JPG, WebP up to 10 MB)"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                <Paperclip className="h-4 w-4" strokeWidth={1.5} />
              </button>

              <ModelPicker
                modality={activeComposerModality}
                settings={settings}
                vault={vault}
                hud={hud}
                isAdmin={isAdmin}
                useByok={useByok}
                onSelectModel={onSelectModel}
              />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {/* Explicit On-Demand Enhance Button (NEVER fires automatically on submit) */}
              <button
                type="button"
                disabled={!canEnhance}
                onClick={() => void onEnhanceClick()}
                title="Enhance draft prompt on-demand via fast Auto text/vision chain"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded border border-border bg-panel px-2.5 text-[12px] font-medium text-foreground transition-colors hover:border-primary hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45"
              >
                {enhancing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                ) : (
                  <Sparkles
                    className="h-3.5 w-3.5 text-primary"
                    strokeWidth={1.5}
                  />
                )}
                <span>Enhance</span>
              </button>

              {/* Send / Stop Button */}
              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStopStream}
                  aria-label="Stop generating"
                  title="Stop generating"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={() => void onSubmit()}
                  aria-label="Send prompt"
                  title={
                    settings.sendKeybinding === "enter"
                      ? "Send (Enter)"
                      : "Send (Ctrl/Cmd + Enter)"
                  }
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowUp className="h-4 w-4" strokeWidth={1.75} />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Inline Slash-Command Flags & Validation Hint Strip */}
          {(parsed.isSlashCommand || isDragOver) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2 text-[11px]">
              {isDragOver ? (
                <span className="font-medium text-primary">
                  Drop PNG, JPEG, or WebP image to attach for /animate
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="font-mono text-muted-foreground">
                    <span className="text-primary">/{parsed.command}</span>
                    {" · "}ar {parsed.effectiveFlags.ar}
                    {!parsed.explicitFlags.ar ? " (default)" : ""}
                    {parsed.effectiveFlags.style &&
                    parsed.effectiveFlags.style !== "none"
                      ? ` · style ${parsed.effectiveFlags.style}${
                          !parsed.explicitFlags.style ? " (default)" : ""
                        }`
                      : ""}
                    {parsed.command === "imagine" && parsed.effectiveFlags.steps
                      ? ` · ${parsed.effectiveFlags.steps} steps${
                          !parsed.explicitFlags.steps ? " (default)" : ""
                        }`
                      : ""}
                  </span>

                  {parsed.command === "animate" && !attachment && (
                    <span className="inline-flex items-center gap-1 text-status-warning">
                      <AlertTriangle className="h-3 w-3" strokeWidth={1.5} />
                      <span>
                        Attach an image or click Animate on a generated photo
                      </span>
                    </span>
                  )}

                  {parsed.warnings.map((warning, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 text-status-warning"
                    >
                      <AlertTriangle className="h-3 w-3" strokeWidth={1.5} />
                      <span>{warning}</span>
                    </span>
                  ))}
                </div>
              )}

              <span className="hidden font-mono text-[10.5px] text-muted-foreground sm:inline">
                {settings.sendKeybinding === "enter"
                  ? "Enter to send · Shift+Enter newline"
                  : "Ctrl/⌘+Enter to send · Enter newline"}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
