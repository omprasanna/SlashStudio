"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
  size?: "md" | "sm";
}

export function ToggleSwitch({
  id,
  checked,
  onCheckedChange,
  ariaLabel,
  disabled = false,
  size = "md",
}: ToggleSwitchProps) {
  const isSmall = size === "sm";

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50",
        isSmall ? "h-5 w-9" : "h-6 w-11",
        checked
          ? "border-primary bg-[#4F46E5]"
          : "border-border bg-panel"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none inline-block rounded-full transition-transform duration-100",
          isSmall ? "h-4 w-4" : "h-5 w-5",
          checked
            ? cn("bg-white", isSmall ? "translate-x-4" : "translate-x-5")
            : "translate-x-0.5 bg-muted-foreground"
        )}
      />
    </button>
  );
}

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string | number> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  ariaLabel: string;
  mono?: boolean;
}

export function SegmentedControl<T extends string | number>({
  value,
  onChange,
  options,
  ariaLabel,
  mono = false,
}: SegmentedControlProps<T>) {
  const buttonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const firstEnabledIndex = options.findIndex((o) => !o.disabled);
  const activeIndex = options.findIndex((o) => o.value === value && !o.disabled);
  const tabbableIndex = activeIndex !== -1 ? activeIndex : firstEnabledIndex;

  function findNextEnabledIndex(startIndex: number, step: 1 | -1): number {
    const len = options.length;
    for (let offset = 1; offset <= len; offset++) {
      const candidate = (startIndex + offset * step + len) % len;
      if (!options[candidate]?.disabled) {
        return candidate;
      }
    }
    return -1;
  }

  function handleKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) {
    let targetIndex = -1;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      targetIndex = findNextEnabledIndex(index, 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      targetIndex = findNextEnabledIndex(index, -1);
    } else if (event.key === "Home") {
      targetIndex = options.findIndex((o) => !o.disabled);
    } else if (event.key === "End") {
      for (let i = options.length - 1; i >= 0; i--) {
        if (!options[i]?.disabled) {
          targetIndex = i;
          break;
        }
      }
    }

    if (targetIndex !== -1) {
      event.preventDefault();
      const target = options[targetIndex];
      buttonRefs.current[targetIndex]?.focus();
      if (target && target.value !== value) {
        onChange(target.value);
      }
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center gap-1 self-start rounded-[10px] border border-border bg-panel p-1"
    >
      {options.map((option, index) => {
        const active = option.value === value;
        const isTabbable = index === tabbableIndex;
        return (
          <button
            key={String(option.value)}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={option.disabled ? -1 : isTabbable ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "rounded-[6px] px-3 py-1.5 font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50",
              mono ? "font-mono text-[12px] leading-[16px]" : "text-[12px] leading-[16px] tracking-[0.1px]",
              active
                ? "bg-[#4F46E5] text-white"
                : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
