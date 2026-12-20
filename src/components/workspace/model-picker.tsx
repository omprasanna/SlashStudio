"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Film,
  ImageIcon,
  MessageSquare,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { sanitizeHfSpaceId, sanitizeModelId } from "@/lib/providers/types";
import type { ByokVaultStatus, UserSettings } from "@/lib/settings/types";
import {
  buildSettingsPatchForModelSelection,
  getComposerModalityTitle,
  getCustomModelProvidersForModality,
  getPresetsForModality,
  isProviderAvailableInCurrentMode,
  resolveActiveModelSelection,
  type CatalogProviderKey,
  type ComposerModality,
} from "@/lib/workspace/model-catalog";
import type { QuotaHudResponse } from "./types";

interface ModelPickerProps {
  modality: ComposerModality;
  settings: UserSettings;
  vault: ByokVaultStatus;
  hud: QuotaHudResponse | null;
  isAdmin: boolean;
  useByok: boolean;
  onSelectModel: (patch: Partial<UserSettings>) => void;
}

function ModalityIcon({ modality }: { modality: ComposerModality }) {
  switch (modality) {
    case "image":
      return (
        <ImageIcon
          className="h-3.5 w-3.5 shrink-0 text-primary"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      );
    case "video-t2v":
      return (
        <Film
          className="h-3.5 w-3.5 shrink-0 text-primary"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      );
    case "video-i2v":
      return (
        <Sparkles
          className="h-3.5 w-3.5 shrink-0 text-primary"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      );
    case "text":
    default:
      return (
        <MessageSquare
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      );
  }
}

export function ModelPicker({
  modality,
  settings,
  vault,
  hud,
  isAdmin,
  useByok,
  onSelectModel,
}: ModelPickerProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const customInputRef = React.useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = React.useState(false);
  const [showCustom, setShowCustom] = React.useState(false);
  const [customProvider, setCustomProvider] = React.useState<
    Exclude<CatalogProviderKey, "auto"> | ""
  >("");
  const [customModelInput, setCustomModelInput] = React.useState("");
  const [customError, setCustomError] = React.useState<string | null>(null);

  const active = React.useMemo(
    () => resolveActiveModelSelection(modality, settings),
    [modality, settings]
  );

  const presets = React.useMemo(
    () => getPresetsForModality(modality),
    [modality]
  );

  const customProviderOptions = React.useMemo(
    () => getCustomModelProvidersForModality(modality),
    [modality]
  );

  const availableCustomProviders = React.useMemo(
    () =>
      customProviderOptions.filter((opt) =>
        isProviderAvailableInCurrentMode({
          provider: opt.provider,
          modality,
          useByok,
          isAdmin,
          hud,
          vault,
          byokOnly: opt.byokOnly,
        }).available
      ),
    [customProviderOptions, modality, useByok, isAdmin, hud, vault]
  );

  const resolvedCustomProvider = React.useMemo(() => {
    if (
      customProvider &&
      availableCustomProviders.some((p) => p.provider === customProvider)
    ) {
      return customProvider;
    }
    return availableCustomProviders[0]?.provider ?? "";
  }, [customProvider, availableCustomProviders]);

  const activeCustomOption = availableCustomProviders.find(
    (p) => p.provider === resolvedCustomProvider
  );

  // Close on outside click or Escape key
  React.useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleSelectPreset = (
    provider: CatalogProviderKey,
    model: string | null
  ) => {
    onSelectModel(
      buildSettingsPatchForModelSelection(modality, provider, model, settings)
    );
    setOpen(false);
    setShowCustom(false);
    setCustomError(null);
  };

  const handleApplyCustom = () => {
    if (!resolvedCustomProvider) {
      setCustomError("Configure a provider key in Settings first.");
      return;
    }
    const clean =
      resolvedCustomProvider === "hf"
        ? sanitizeHfSpaceId(customModelInput)
        : sanitizeModelId(customModelInput);
    if (!clean) {
      setCustomError(
        resolvedCustomProvider === "hf"
          ? "Expected a Hugging Face Space ID in owner/space format."
          : "Use letters, numbers, and . _ : / @ - only (no spaces or ..)."
      );
      return;
    }
    setCustomError(null);
    onSelectModel(
      buildSettingsPatchForModelSelection(
        modality,
        resolvedCustomProvider,
        clean,
        settings
      )
    );
    setOpen(false);
  };

  // Group non-auto presets by provider label for clean scannability
  const autoPreset = presets[0];
  const providerGroups = React.useMemo(() => {
    const groups: Array<{
      provider: CatalogProviderKey;
      providerLabel: string;
      items: typeof presets;
    }> = [];
    const seen = new Map<CatalogProviderKey, number>();

    for (const preset of presets.slice(1)) {
      const existingIdx = seen.get(preset.provider);
      if (existingIdx !== undefined) {
        groups[existingIdx] = {
          ...groups[existingIdx],
          items: [...groups[existingIdx].items, preset],
        };
      } else {
        seen.set(preset.provider, groups.length);
        groups.push({
          provider: preset.provider,
          providerLabel: preset.providerLabel,
          items: [preset],
        });
      }
    }
    return groups;
  }, [presets]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              setCustomError(null);
              if (active.isCustom && active.model && active.provider !== "auto") {
                setShowCustom(true);
                setCustomProvider(active.provider);
                setCustomModelInput(active.model);
              } else {
                setShowCustom(false);
                setCustomProvider("");
                setCustomModelInput("");
              }
            }
            return next;
          });
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Choose ${getComposerModalityTitle(modality)}: ${active.label}`}
        title={`${getComposerModalityTitle(modality)} — ${active.model ?? "Auto fallback chain"}`}
        className="inline-flex h-8 max-w-[200px] items-center gap-1.5 rounded-md border border-border bg-panel px-2.5 text-[12px] font-medium text-foreground transition-colors hover:border-primary/60 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ModalityIcon modality={modality} />
        <span className="truncate">{active.label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={getComposerModalityTitle(modality)}
          className="absolute bottom-full left-0 z-40 mb-2 flex max-h-[380px] w-[320px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-border bg-panel shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-[11.5px] font-semibold text-foreground">
              {getComposerModalityTitle(modality)}
            </span>
            <span className="font-mono text-[10.5px] text-muted-foreground">
              {useByok ? "BYOK" : "Admin Pool"}
            </span>
          </div>

          {/* Scrollable Presets List */}
          <div className="flex flex-1 flex-col gap-1 overflow-y-auto p-1.5">
            {autoPreset && (
              <button
                type="button"
                aria-pressed={active.provider === "auto"}
                onClick={() => handleSelectPreset("auto", null)}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors ${
                  active.provider === "auto"
                    ? "bg-accent text-accent-foreground"
                    : "text-foreground hover:bg-surface-hover"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[12.5px] font-medium">
                    {autoPreset.label}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    Free
                  </span>
                  {active.provider === "auto" && (
                    <Check
                      className="h-3.5 w-3.5 text-primary"
                      strokeWidth={2}
                    />
                  )}
                </div>
              </button>
            )}

            {providerGroups.map((group) => {
              const availability = isProviderAvailableInCurrentMode({
                provider: group.provider,
                modality,
                useByok,
                isAdmin,
                hud,
                vault,
                byokOnly: group.items[0]?.byokOnly,
              });

              return (
                <div key={group.provider} className="mt-1 flex flex-col gap-0.5">
                  <div className="flex items-center justify-between px-2.5 py-1">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      {group.providerLabel}
                    </span>
                    {!availability.available && (
                      <Link
                        href="/settings?tab=providers"
                        onClick={() => setOpen(false)}
                        className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-status-warning transition-colors hover:border-primary hover:text-foreground"
                      >
                        {availability.reason ?? "Needs key"}
                      </Link>
                    )}
                  </div>

                  {group.items.map((preset) => {
                    const isSelected =
                      active.provider === preset.provider &&
                      (active.model === preset.model ||
                        (active.model === null &&
                          preset === group.items[0]));

                    if (!availability.available) {
                      return (
                        <div
                          key={preset.id}
                          aria-disabled="true"
                          className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-muted-foreground/60"
                        >
                          <span className="truncate text-[12.5px]">
                            {preset.label}
                          </span>
                          {preset.badge && (
                            <span className="shrink-0 rounded border border-border/70 px-1.5 py-0.5 font-mono text-[10px] opacity-70">
                              {preset.badge}
                            </span>
                          )}
                        </div>
                      );
                    }

                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() =>
                          handleSelectPreset(preset.provider, preset.model)
                        }
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors ${
                          isSelected
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground hover:bg-surface-hover"
                        }`}
                      >
                        <span className="truncate text-[12.5px] font-medium">
                          {preset.label}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {preset.badge && (
                            <span className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                              {preset.badge}
                            </span>
                          )}
                          {isSelected && (
                            <Check
                              className="h-3.5 w-3.5 text-primary"
                              strokeWidth={2}
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>

          {/* Custom Model / Space ID Section */}
          <div className="border-t border-border bg-card/60 p-1.5">
            {!showCustom ? (
              <button
                type="button"
                onClick={() => {
                  setShowCustom(true);
                  requestAnimationFrame(() => customInputRef.current?.focus());
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <span className="inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Custom model / Space ID…</span>
                </span>
                {active.isCustom && (
                  <span className="rounded border border-primary/40 bg-accent px-1.5 py-0.5 font-mono text-[10px] text-accent-foreground">
                    Active
                  </span>
                )}
              </button>
            ) : (
              <div className="flex flex-col gap-2 p-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-foreground">
                    Custom Model / Space ID
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCustom(false);
                      setCustomError(null);
                    }}
                    className="text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Hide
                  </button>
                </div>

                {availableCustomProviders.length === 0 ? (
                  <Link
                    href="/settings?tab=providers"
                    onClick={() => setOpen(false)}
                    className="rounded border border-border bg-panel px-2.5 py-1.5 text-center text-[11px] text-status-warning hover:border-primary"
                  >
                    Add a provider key in Settings first →
                  </Link>
                ) : (
                  <>
                    <select
                      aria-label="Custom model provider"
                      value={resolvedCustomProvider}
                      onChange={(e) => {
                        setCustomProvider(
                          e.target.value as Exclude<CatalogProviderKey, "auto">
                        );
                        setCustomError(null);
                      }}
                      className="h-8 rounded border border-border bg-panel px-2 text-[12px] text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      {availableCustomProviders.map((opt) => (
                        <option key={opt.provider} value={opt.provider}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-1.5">
                      <input
                        ref={customInputRef}
                        type="text"
                        value={customModelInput}
                        onChange={(e) => {
                          setCustomModelInput(e.target.value);
                          if (customError) setCustomError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleApplyCustom();
                          }
                        }}
                        placeholder={
                          activeCustomOption?.placeholder ?? "provider/model-id"
                        }
                        aria-label="Custom model or Space ID"
                        className="h-8 min-w-0 flex-1 rounded border border-border bg-panel px-2 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                      <button
                        type="button"
                        onClick={handleApplyCustom}
                        className="h-8 shrink-0 rounded bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground hover:opacity-90"
                      >
                        Apply
                      </button>
                    </div>

                    {customError && (
                      <p className="text-[11px] text-status-error">
                        {customError}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
