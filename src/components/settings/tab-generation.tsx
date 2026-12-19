"use client";

import * as React from "react";
import { useUserSettings } from "@/components/settings-provider";
import type {
  AspectRatio,
  EnhanceMode,
  ImageSteps,
  StylePreset,
} from "@/lib/settings/types";
import { SegmentedControl, ToggleSwitch } from "./controls";

export function TabGeneration() {
  const { settings, effectiveReducedMotion, updateSettings } = useUserSettings();

  return (
    <div className="flex flex-col gap-6">
      {/* Default Slash-Command Flags */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Default Generation Flags
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Fallback values applied when <code className="font-mono text-[12px] text-foreground">--ar</code>,{" "}
            <code className="font-mono text-[12px] text-foreground">--style</code>, or{" "}
            <code className="font-mono text-[12px] text-foreground">--steps</code> are omitted from slash commands.
          </p>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Default Aspect Ratio (<code className="font-mono text-[12px]">--ar</code>)
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Applied to <code className="font-mono text-[12px]">/imagine</code>,{" "}
                <code className="font-mono text-[12px]">/video</code>, and{" "}
                <code className="font-mono text-[12px]">/animate</code>.
              </span>
            </div>
            <SegmentedControl<AspectRatio>
              ariaLabel="Default Aspect Ratio"
              value={settings.defaultAr}
              onChange={(defaultAr) => updateSettings({ defaultAr })}
              mono
              options={[
                { value: "1:1", label: "1:1" },
                { value: "16:9", label: "16:9" },
                { value: "9:16", label: "9:16" },
                { value: "4:3", label: "4:3" },
              ]}
            />
          </div>

          <div className="flex flex-col justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Default Style Preset (<code className="font-mono text-[12px]">--style</code>)
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Optional aesthetic preset appended when no style flag is specified.
              </span>
            </div>
            <select
              aria-label="Default Style Preset"
              value={settings.defaultStyle}
              onChange={(event) =>
                updateSettings({
                  defaultStyle: event.target.value as StylePreset,
                })
              }
              className="rounded-lg border border-border bg-panel py-2 pl-3 pr-8 text-[13px] leading-[18px] text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="none">None</option>
              <option value="cinematic">Cinematic</option>
              <option value="photorealistic">Photorealistic</option>
              <option value="anime">Anime</option>
              <option value="illustration">Illustration</option>
            </select>
          </div>

          <div className="flex flex-col justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Default Image Steps (<code className="font-mono text-[12px]">--steps</code>)
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Speed vs. detail tradeoff for Cloudflare Workers AI FLUX models.
              </span>
            </div>
            <SegmentedControl<ImageSteps>
              ariaLabel="Default Image Steps"
              value={settings.defaultSteps}
              onChange={(defaultSteps) => updateSettings({ defaultSteps })}
              options={[
                { value: 4, label: "Fast (4 steps)" },
                { value: 8, label: "Balanced (8 steps)" },
              ]}
            />
          </div>
        </div>
      </section>

      {/* On-Demand Prompt Enhancer */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            On-Demand Prompt Enhancer
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Enhancement never runs automatically when pressing Send — it only triggers when you click the Enhance button.
          </p>
        </div>

        <div className="flex flex-col justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
          <div className="flex flex-col gap-0.5">
            <span className="text-[14px] font-medium leading-[20px] text-foreground">
              Enhance Button Behavior
            </span>
            <span className="text-[13px] leading-[18px] text-muted-foreground">
              Compare Original vs. Enhanced in a card, or replace directly with one-click Undo.
            </span>
          </div>
          <SegmentedControl<EnhanceMode>
            ariaLabel="Prompt Enhancer Mode"
            value={settings.enhanceMode}
            onChange={(enhanceMode) => updateSettings({ enhanceMode })}
            options={[
              { value: "preview", label: "Preview Card" },
              { value: "direct", label: "Direct Replace + Undo" },
            ]}
          />
        </div>
      </section>

      {/* Bandwidth & Video Playback */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Bandwidth &amp; Video Playback
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Optimize MP4 streaming behavior in chat cards, the right pane gallery, and the Media Library.
          </p>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Bandwidth Saver / Low-Data Mode
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Render static video poster frames first and stream MP4 files only on click.
              </span>
            </div>
            <ToggleSwitch
              checked={settings.lowDataMode}
              onCheckedChange={(lowDataMode) => updateSettings({ lowDataMode })}
              ariaLabel="Bandwidth Saver / Low-Data Mode"
            />
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Muted Autoplay on Hover
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                {effectiveReducedMotion
                  ? "Paused while Reduced Motion is active."
                  : "Preview video cards silently when hovering in the gallery."}
              </span>
            </div>
            <ToggleSwitch
              checked={settings.videoHoverAutoplay}
              onCheckedChange={(videoHoverAutoplay) =>
                updateSettings({ videoHoverAutoplay })
              }
              ariaLabel="Muted Autoplay on Hover"
            />
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Loop Playback
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Automatically loop short generated video clips during playback.
              </span>
            </div>
            <ToggleSwitch
              checked={settings.videoLoop}
              onCheckedChange={(videoLoop) => updateSettings({ videoLoop })}
              ariaLabel="Loop Playback"
            />
          </div>
        </div>
      </section>
    </div>
  );
}
