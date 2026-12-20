"use client";

import * as React from "react";
import { useTheme, type Theme } from "@/components/theme-provider";
import { useUserSettings } from "@/components/settings-provider";
import type {
  FontScale,
  LayoutDensity,
  ReducedMotionSetting,
  SendKeybinding,
  SplitRatio,
} from "@/lib/settings/types";
import { SegmentedControl, ToggleSwitch } from "./controls";

export function TabAppearance() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const { settings, effectiveReducedMotion, updateSettings } = useUserSettings();

  return (
    <div className="flex flex-col gap-6">
      {/* Theme & Typography */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Theme &amp; Typography
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Customize color scheme, visual density, and readable base font scale. Saved locally in your browser.
          </p>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Color Theme
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                {theme === "system"
                  ? `Following OS preference (currently ${resolvedTheme}).`
                  : `Pinned to ${theme} mode.`}
              </span>
            </div>
            <SegmentedControl<Theme>
              ariaLabel="Color Theme"
              value={theme}
              onChange={setTheme}
              options={[
                { value: "system", label: "System" },
                { value: "dark", label: "Dark" },
                { value: "light", label: "Light" },
              ]}
            />
          </div>

          <div className="flex flex-col justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Layout Density
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Adjust spacing across thread lists, cards, and media grids.
              </span>
            </div>
            <SegmentedControl<LayoutDensity>
              ariaLabel="Layout Density"
              value={settings.layoutDensity}
              onChange={(layoutDensity) => updateSettings({ layoutDensity })}
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
            />
          </div>

          <div className="flex flex-col justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Font Size Scale
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Base root text size for chat messages and workspace labels.
              </span>
            </div>
            <SegmentedControl<FontScale>
              ariaLabel="Font Size Scale"
              value={settings.fontScale}
              onChange={(fontScale) => updateSettings({ fontScale })}
              mono
              options={[
                { value: 14, label: "Small (14px)" },
                { value: 15, label: "Default (15px)" },
                { value: 17, label: "Large (17px)" },
              ]}
            />
          </div>
        </div>
      </section>

      {/* Split-Screen Behavior */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Split-Screen Workspace
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Control how the right Gallery and Job Queue pane opens and sizes on desktop.
          </p>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Auto-open right panel on media generation
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Expand the Gallery &amp; Job Queue panel when running /imagine, /video, or /animate.
              </span>
            </div>
            <ToggleSwitch
              checked={settings.autoOpenSplitPanel}
              onCheckedChange={(autoOpenSplitPanel) =>
                updateSettings({ autoOpenSplitPanel })
              }
              ariaLabel="Auto-open right panel on media generation"
            />
          </div>

          <div className="flex flex-col justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Default Split Ratio
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                {settings.rightPaneWidthPx !== null
                  ? `Custom width active (${settings.rightPaneWidthPx}px). Drag the workspace divider or select a preset to reset.`
                  : "Chat stream vs. right media pane width balance (or drag the divider on desktop)."}
              </span>
            </div>
            <SegmentedControl<SplitRatio>
              ariaLabel="Default Split Ratio"
              value={settings.splitRatio}
              onChange={(splitRatio) =>
                updateSettings({ splitRatio, rightPaneWidthPx: null })
              }
              mono
              options={[
                { value: "50/50", label: "50 / 50" },
                { value: "65/35", label: "65 / 35" },
              ]}
            />
          </div>
        </div>
      </section>

      {/* Accessibility & Keyboard */}
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] font-semibold leading-[26px] tracking-[-0.2px] text-foreground">
            Accessibility &amp; Input
          </h2>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Motion reduction and composer keyboard shortcuts.
          </p>
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Reduced Motion
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Disables queue pulse animations and video hover-autoplay (currently{" "}
                {effectiveReducedMotion ? "reduced" : "standard"}).
              </span>
            </div>
            <SegmentedControl<ReducedMotionSetting>
              ariaLabel="Reduced Motion"
              value={settings.reducedMotion}
              onChange={(reducedMotion) => updateSettings({ reducedMotion })}
              options={[
                { value: "system", label: "System" },
                { value: "on", label: "On" },
                { value: "off", label: "Off" },
              ]}
            />
          </div>

          <div className="flex flex-col justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-medium leading-[20px] text-foreground">
                Send Keybinding
              </span>
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                Choose how messages and slash commands submit from the composer.
              </span>
            </div>
            <SegmentedControl<SendKeybinding>
              ariaLabel="Send Keybinding"
              value={settings.sendKeybinding}
              onChange={(sendKeybinding) => updateSettings({ sendKeybinding })}
              options={[
                { value: "enter", label: "Enter to Send" },
                { value: "mod+enter", label: "Ctrl/Cmd + Enter" },
              ]}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
