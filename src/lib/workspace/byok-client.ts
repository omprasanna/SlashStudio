import {
  BYOK_PROVIDERS,
  type ByokProvider,
} from "@/lib/auth/constants";
import { buildByokHeaders, hasProviderKey } from "@/lib/byok";
import type { ByokVaultStatus, UserSettings } from "@/lib/settings/types";

export type RequestModality = "text" | "image" | "video" | "upload";

const TEXT_BYOK_ORDER: readonly ByokProvider[] = [
  "gemini",
  "groq",
  "openrouter",
  "openai",
];

const VISION_TEXT_BYOK_ORDER: readonly ByokProvider[] = [
  "gemini",
  "openai",
  "openrouter",
  "groq",
];

const IMAGE_BYOK_ORDER: readonly ByokProvider[] = [
  "cloudflare",
  "hf",
  "fal",
  "replicate",
  "openai",
];

const VIDEO_BYOK_ORDER: readonly ByokProvider[] = ["hf", "fal", "replicate"];

const UPLOAD_BYOK_ORDER: readonly ByokProvider[] = [
  "hf",
  "gemini",
  "openai",
  "groq",
  "openrouter",
  "cloudflare",
  "fal",
  "replicate",
];

function isByokProviderForList(
  value: string,
  allowed: readonly ByokProvider[]
): value is ByokProvider {
  return (allowed as readonly string[]).includes(value);
}

/**
 * Resolves which BYOK provider from the encrypted vault should be sent in
 * `x-byok-provider` for a given modality.
 */
export function selectByokProviderForModality(params: {
  modality: RequestModality;
  settings: UserSettings;
  vault: ByokVaultStatus;
  preferVision?: boolean;
}): ByokProvider | null {
  const { modality, settings, vault, preferVision } = params;

  if (modality === "text") {
    const order = preferVision ? VISION_TEXT_BYOK_ORDER : TEXT_BYOK_ORDER;
    if (
      settings.preferredTextProvider !== "auto" &&
      isByokProviderForList(settings.preferredTextProvider, order) &&
      hasProviderKey(settings.preferredTextProvider, vault)
    ) {
      return settings.preferredTextProvider;
    }
    return order.find((p) => hasProviderKey(p, vault)) ?? null;
  }

  if (modality === "image") {
    if (
      settings.preferredImageProvider !== "auto" &&
      isByokProviderForList(settings.preferredImageProvider, IMAGE_BYOK_ORDER) &&
      hasProviderKey(settings.preferredImageProvider, vault)
    ) {
      return settings.preferredImageProvider;
    }
    return IMAGE_BYOK_ORDER.find((p) => hasProviderKey(p, vault)) ?? null;
  }

  if (modality === "video") {
    if (
      settings.preferredVideoProvider !== "auto" &&
      isByokProviderForList(settings.preferredVideoProvider, VIDEO_BYOK_ORDER) &&
      hasProviderKey(settings.preferredVideoProvider, vault)
    ) {
      return settings.preferredVideoProvider;
    }
    return VIDEO_BYOK_ORDER.find((p) => hasProviderKey(p, vault)) ?? null;
  }

  // Upload: prefer video or vision key if stored, then any stored key.
  for (const provider of UPLOAD_BYOK_ORDER) {
    if (hasProviderKey(provider, vault)) {
      return provider;
    }
  }
  return BYOK_PROVIDERS.find((p) => hasProviderKey(p, vault)) ?? null;
}

/**
 * Builds request headers for Admin Pool or Browser BYOK requests without ever
 * leaking keys across unrelated providers.
 */
export function buildModalityRequestHeaders(params: {
  useByok: boolean;
  modality: RequestModality;
  settings: UserSettings;
  vault: ByokVaultStatus;
  preferVision?: boolean;
  includeJsonContentType?: boolean;
}): {
  headers: Record<string, string>;
  byokProvider: ByokProvider | null;
} {
  const headers: Record<string, string> = {};
  if (params.includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }

  if (!params.useByok) {
    return { headers, byokProvider: null };
  }

  const provider = selectByokProviderForModality({
    modality: params.modality,
    settings: params.settings,
    vault: params.vault,
    preferVision: params.preferVision,
  });

  if (!provider) {
    return { headers, byokProvider: null };
  }

  Object.assign(headers, buildByokHeaders(provider, params.vault));
  return { headers, byokProvider: provider };
}

export function getPreferredProviderParam(
  modality: "text" | "image" | "video",
  settings: UserSettings
): string | undefined {
  const value =
    modality === "text"
      ? settings.preferredTextProvider
      : modality === "image"
        ? settings.preferredImageProvider
        : settings.preferredVideoProvider;

  return value === "auto" ? undefined : value;
}

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  gemini: "Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  openai: "OpenAI",
  cloudflare: "Cloudflare",
  "hf-zerogpu": "ZeroGPU",
  hf: "ZeroGPU",
  pollinations: "Pollinations",
  fal: "Fal",
  replicate: "Replicate",
};

export function formatProviderName(provider: string | null | undefined): string {
  if (!provider) return "Auto";
  return PROVIDER_DISPLAY_NAMES[provider.toLowerCase()] ?? provider;
}

export function formatCompactNumber(value: number): string {
  if (value >= 10_000) {
    return `${Math.round(value / 1000)}k`;
  }
  return value.toLocaleString("en-US");
}

export function formatExpiryCountdown(
  expiresAt: number | null | undefined,
  nowMs: number
): string | null {
  if (!expiresAt) return null;
  const remainingMs = expiresAt - nowMs;
  if (remainingMs <= 0) return "Expiring soon";
  const hours = Math.floor(remainingMs / (60 * 60 * 1000));
  if (hours >= 1) {
    return `Expires in ${hours}h`;
  }
  const minutes = Math.max(1, Math.ceil(remainingMs / (60 * 1000)));
  return `Expires in ${minutes}m`;
}

export function formatElapsedSeconds(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}
