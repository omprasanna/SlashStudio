import type { ByokProvider } from "@/lib/auth/constants";

export type LayoutDensity = "comfortable" | "compact";
export type SplitRatio = "50/50" | "65/35";
export type ReducedMotionSetting = "system" | "on" | "off";
export type FontScale = 14 | 15 | 17;
export type SendKeybinding = "enter" | "mod+enter";

export type AspectRatio = "1:1" | "16:9" | "9:16" | "4:3";
export type StylePreset =
  | "none"
  | "cinematic"
  | "photorealistic"
  | "anime"
  | "illustration";
export type ImageSteps = 4 | 8;
export type EnhanceMode = "preview" | "direct";

export type ActiveKeyMode = "showcase" | "admin" | "byok";
export type PreferredTextProvider =
  | "auto"
  | "gemini"
  | "groq"
  | "openrouter"
  | "openai";
export type PreferredImageProvider =
  | "auto"
  | "cloudflare"
  | "hf"
  | "pollinations"
  | "fal"
  | "replicate"
  | "openai";
export type PreferredVideoProvider = "auto" | "hf" | "fal" | "replicate";

export const MIN_RIGHT_PANE_PX = 280;
export const MIN_CHAT_PANE_PX = 380;
export const MAX_RIGHT_PANE_RATIO = 0.72;
export const MAX_STORED_RIGHT_PANE_PX = 1400;

export function clampRightPaneWidth(
  desiredPx: number,
  containerWidthPx: number
): number {
  const maxPx = Math.max(
    MIN_RIGHT_PANE_PX,
    Math.min(
      MAX_STORED_RIGHT_PANE_PX,
      Math.round(containerWidthPx * MAX_RIGHT_PANE_RATIO),
      Math.round(containerWidthPx - MIN_CHAT_PANE_PX)
    )
  );
  return Math.min(maxPx, Math.max(MIN_RIGHT_PANE_PX, Math.round(desiredPx)));
}

export interface UserSettings {
  // Tab 1: Appearance & Accessibility
  layoutDensity: LayoutDensity;
  autoOpenSplitPanel: boolean;
  splitRatio: SplitRatio;
  rightPaneWidthPx: number | null;
  reducedMotion: ReducedMotionSetting;
  fontScale: FontScale;
  sendKeybinding: SendKeybinding;

  // Tab 2: Generation & Media
  defaultAr: AspectRatio;
  defaultStyle: StylePreset;
  defaultSteps: ImageSteps;
  enhanceMode: EnhanceMode;
  lowDataMode: boolean;
  videoHoverAutoplay: boolean;
  videoLoop: boolean;

  // Tab 3: Providers & BYOK
  activeKeyMode: ActiveKeyMode;
  preferredTextProvider: PreferredTextProvider;
  preferredImageProvider: PreferredImageProvider;
  preferredVideoProvider: PreferredVideoProvider;
  preferredTextModel: string;
  preferredImageModel: string;
  preferredVideoT2vModel: string;
  preferredVideoI2vModel: string;
  showQuotaHud: boolean;
}

export interface ByokKeyVault {
  gemini: string;
  groq: string;
  openrouter: string;
  cloudflareToken: string;
  cloudflareAccountId: string;
  hf: string;
  fal: string;
  replicate: string;
  openai: string;
}

export interface ByokProviderKeyStatus {
  configured: boolean;
  last4: string | null;
  accountIdLast4?: string | null;
}

export interface ByokVaultStatus {
  available: boolean;
  persistent: boolean;
  providers: Record<ByokProvider, ByokProviderKeyStatus>;
}

const EMPTY_PROVIDER_STATUS: ByokProviderKeyStatus = {
  configured: false,
  last4: null,
};

export const EMPTY_BYOK_VAULT_STATUS: ByokVaultStatus = {
  available: true,
  persistent: false,
  providers: {
    gemini: { ...EMPTY_PROVIDER_STATUS },
    groq: { ...EMPTY_PROVIDER_STATUS },
    openrouter: { ...EMPTY_PROVIDER_STATUS },
    cloudflare: { ...EMPTY_PROVIDER_STATUS, accountIdLast4: null },
    hf: { ...EMPTY_PROVIDER_STATUS },
    fal: { ...EMPTY_PROVIDER_STATUS },
    replicate: { ...EMPTY_PROVIDER_STATUS },
    openai: { ...EMPTY_PROVIDER_STATUS },
  },
};

export const USER_SETTINGS_STORAGE_KEY = "slashstudio-settings";
export const BYOK_VAULT_STORAGE_KEY = "slashstudio-byok-vault";

export const DEFAULT_USER_SETTINGS: UserSettings = {
  layoutDensity: "comfortable",
  autoOpenSplitPanel: true,
  splitRatio: "50/50",
  rightPaneWidthPx: null,
  reducedMotion: "system",
  fontScale: 15,
  sendKeybinding: "enter",

  defaultAr: "1:1",
  defaultStyle: "none",
  defaultSteps: 4,
  enhanceMode: "preview",
  lowDataMode: false,
  videoHoverAutoplay: true,
  videoLoop: true,

  activeKeyMode: "admin",
  preferredTextProvider: "auto",
  preferredImageProvider: "auto",
  preferredVideoProvider: "auto",
  preferredTextModel: "",
  preferredImageModel: "",
  preferredVideoT2vModel: "",
  preferredVideoI2vModel: "",
  showQuotaHud: true,
};

export const EMPTY_BYOK_VAULT: ByokKeyVault = {
  gemini: "",
  groq: "",
  openrouter: "",
  cloudflareToken: "",
  cloudflareAccountId: "",
  hf: "",
  fal: "",
  replicate: "",
  openai: "",
};

function oneOf<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  fallback: T
): T {
  return typeof value === typeof fallback && (allowed as readonly unknown[]).includes(value)
    ? (value as T)
    : fallback;
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseUserSettings(raw: string | null): UserSettings {
  if (!raw) return DEFAULT_USER_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_USER_SETTINGS;

    return {
      layoutDensity: oneOf(
        parsed.layoutDensity,
        ["comfortable", "compact"],
        DEFAULT_USER_SETTINGS.layoutDensity
      ),
      autoOpenSplitPanel: asBool(
        parsed.autoOpenSplitPanel,
        DEFAULT_USER_SETTINGS.autoOpenSplitPanel
      ),
      splitRatio: oneOf(
        parsed.splitRatio,
        ["50/50", "65/35"],
        DEFAULT_USER_SETTINGS.splitRatio
      ),
      rightPaneWidthPx:
        typeof parsed.rightPaneWidthPx === "number" &&
        Number.isFinite(parsed.rightPaneWidthPx)
          ? Math.min(
              MAX_STORED_RIGHT_PANE_PX,
              Math.max(MIN_RIGHT_PANE_PX, Math.round(parsed.rightPaneWidthPx))
            )
          : null,
      reducedMotion: oneOf(
        parsed.reducedMotion,
        ["system", "on", "off"],
        DEFAULT_USER_SETTINGS.reducedMotion
      ),
      fontScale: oneOf(
        parsed.fontScale,
        [14, 15, 17],
        DEFAULT_USER_SETTINGS.fontScale
      ),
      sendKeybinding: oneOf(
        parsed.sendKeybinding,
        ["enter", "mod+enter"],
        DEFAULT_USER_SETTINGS.sendKeybinding
      ),

      defaultAr: oneOf(
        parsed.defaultAr,
        ["1:1", "16:9", "9:16", "4:3"],
        DEFAULT_USER_SETTINGS.defaultAr
      ),
      defaultStyle: oneOf(
        parsed.defaultStyle,
        ["none", "cinematic", "photorealistic", "anime", "illustration"],
        DEFAULT_USER_SETTINGS.defaultStyle
      ),
      defaultSteps: oneOf(
        parsed.defaultSteps,
        [4, 8],
        DEFAULT_USER_SETTINGS.defaultSteps
      ),
      enhanceMode: oneOf(
        parsed.enhanceMode,
        ["preview", "direct"],
        DEFAULT_USER_SETTINGS.enhanceMode
      ),
      lowDataMode: asBool(parsed.lowDataMode, DEFAULT_USER_SETTINGS.lowDataMode),
      videoHoverAutoplay: asBool(
        parsed.videoHoverAutoplay,
        DEFAULT_USER_SETTINGS.videoHoverAutoplay
      ),
      videoLoop: asBool(parsed.videoLoop, DEFAULT_USER_SETTINGS.videoLoop),

      activeKeyMode: oneOf(
        parsed.activeKeyMode,
        ["showcase", "admin", "byok"],
        DEFAULT_USER_SETTINGS.activeKeyMode
      ),
      preferredTextProvider: oneOf(
        parsed.preferredTextProvider,
        ["auto", "gemini", "groq", "openrouter", "openai"],
        DEFAULT_USER_SETTINGS.preferredTextProvider
      ),
      preferredImageProvider: oneOf(
        parsed.preferredImageProvider,
        ["auto", "cloudflare", "hf", "pollinations", "fal", "replicate", "openai"],
        DEFAULT_USER_SETTINGS.preferredImageProvider
      ),
      preferredVideoProvider: oneOf(
        parsed.preferredVideoProvider,
        ["auto", "hf", "fal", "replicate"],
        DEFAULT_USER_SETTINGS.preferredVideoProvider
      ),
      preferredTextModel: asString(parsed.preferredTextModel).trim().slice(0, 120),
      preferredImageModel: asString(parsed.preferredImageModel).trim().slice(0, 120),
      preferredVideoT2vModel: asString(parsed.preferredVideoT2vModel)
        .trim()
        .slice(0, 120),
      preferredVideoI2vModel: asString(parsed.preferredVideoI2vModel)
        .trim()
        .slice(0, 120),
      showQuotaHud: asBool(
        parsed.showQuotaHud,
        DEFAULT_USER_SETTINGS.showQuotaHud
      ),
    };
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

export function resolveEffectiveKeyMode(
  isAdmin: boolean,
  activeKeyMode: ActiveKeyMode,
  hasAnyByokKey: boolean
): ActiveKeyMode {
  if (isAdmin) {
    return activeKeyMode;
  }
  if (activeKeyMode === "admin") {
    return hasAnyByokKey ? "byok" : "showcase";
  }
  return activeKeyMode;
}

export function getKeyModeBadgeLabel(
  isAdmin: boolean,
  effectiveMode: ActiveKeyMode,
  hasAnyByokKey: boolean
): string {
  if (effectiveMode === "showcase") {
    return "Showcase";
  }
  if (effectiveMode === "admin") {
    return "Admin Pool";
  }
  if (isAdmin) {
    return hasAnyByokKey ? "Admin + BYOK" : "Admin + BYOK (No Keys)";
  }
  return hasAnyByokKey ? "Browser BYOK" : "BYOK (No Keys)";
}

export function parseByokVault(raw: string | null): ByokKeyVault {
  if (!raw) return EMPTY_BYOK_VAULT;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return EMPTY_BYOK_VAULT;

    return {
      gemini: asString(parsed.gemini),
      groq: asString(parsed.groq),
      openrouter: asString(parsed.openrouter),
      cloudflareToken: asString(parsed.cloudflareToken),
      cloudflareAccountId: asString(parsed.cloudflareAccountId),
      hf: asString(parsed.hf),
      fal: asString(parsed.fal),
      replicate: asString(parsed.replicate),
      openai: asString(parsed.openai),
    };
  } catch {
    return EMPTY_BYOK_VAULT;
  }
}
