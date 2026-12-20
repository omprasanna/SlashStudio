import type { ByokProvider } from "@/lib/auth/constants";
import { hasProviderKey } from "@/lib/byok";
import type { Modality, ProviderId } from "@/lib/providers/types";
import type {
  ByokVaultStatus,
  PreferredImageProvider,
  PreferredTextProvider,
  PreferredVideoProvider,
  UserSettings,
} from "@/lib/settings/types";
import type { QuotaHudResponse } from "@/components/workspace/types";

export type ComposerModality = "text" | "image" | "video-t2v" | "video-i2v";

export type CatalogProviderKey =
  | "auto"
  | "gemini"
  | "groq"
  | "openrouter"
  | "openai"
  | "cloudflare"
  | "hf"
  | "pollinations"
  | "fal"
  | "replicate";

export interface ModelPreset {
  id: string;
  provider: CatalogProviderKey;
  model: string | null;
  label: string;
  shortLabel: string;
  providerLabel: string;
  badge?: string;
  byokOnly?: boolean;
}

export interface CustomProviderOption {
  provider: Exclude<CatalogProviderKey, "auto">;
  label: string;
  placeholder: string;
  byokOnly?: boolean;
}

const TEXT_PRESETS: readonly ModelPreset[] = [
  {
    id: "auto",
    provider: "auto",
    model: null,
    label: "Auto (Free Fallback Chain)",
    shortLabel: "Auto",
    providerLabel: "Auto",
    badge: "Free",
  },
  {
    id: "gemini:gemini-3.5-flash-lite",
    provider: "gemini",
    model: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
    shortLabel: "Gemini 3.5 Lite",
    providerLabel: "Google AI Studio",
    badge: "Fast",
  },
  {
    id: "gemini:gemini-2.5-flash",
    provider: "gemini",
    model: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    shortLabel: "Gemini 2.5 Flash",
    providerLabel: "Google AI Studio",
    badge: "Free",
  },
  {
    id: "gemini:gemini-2.5-flash-lite",
    provider: "gemini",
    model: "gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash-Lite",
    shortLabel: "Gemini 2.5 Lite",
    providerLabel: "Google AI Studio",
    badge: "Fast",
  },
  {
    id: "groq:llama-3.3-70b-versatile",
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    label: "Llama 3.3 70B",
    shortLabel: "Llama 3.3 70B",
    providerLabel: "Groq",
    badge: "Fast",
  },
  {
    id: "groq:meta-llama/llama-4-scout-17b-16e-instruct",
    provider: "groq",
    model: "meta-llama/llama-4-scout-17b-16e-instruct",
    label: "Llama 4 Scout 17B",
    shortLabel: "Llama 4 Scout",
    providerLabel: "Groq",
    badge: "Vision",
  },
  {
    id: "groq:llama-3.1-8b-instant",
    provider: "groq",
    model: "llama-3.1-8b-instant",
    label: "Llama 3.1 8B Instant",
    shortLabel: "Llama 3.1 8B",
    providerLabel: "Groq",
    badge: "Fast",
  },
  {
    id: "openrouter:openrouter/free",
    provider: "openrouter",
    model: "openrouter/free",
    label: "OpenRouter Free Router",
    shortLabel: "OpenRouter Free",
    providerLabel: "OpenRouter",
    badge: "Free",
  },
  {
    id: "openrouter:deepseek/deepseek-r1:free",
    provider: "openrouter",
    model: "deepseek/deepseek-r1:free",
    label: "DeepSeek R1 (:free)",
    shortLabel: "DeepSeek R1",
    providerLabel: "OpenRouter",
    badge: "Free",
  },
  {
    id: "openrouter:qwen/qwen3-235b-a22b:free",
    provider: "openrouter",
    model: "qwen/qwen3-235b-a22b:free",
    label: "Qwen3 235B (:free)",
    shortLabel: "Qwen3 235B",
    providerLabel: "OpenRouter",
    badge: "Free",
  },
  {
    id: "openai:gpt-4o-mini",
    provider: "openai",
    model: "gpt-4o-mini",
    label: "GPT-4o Mini",
    shortLabel: "GPT-4o Mini",
    providerLabel: "OpenAI",
    badge: "BYOK",
    byokOnly: true,
  },
  {
    id: "openai:gpt-4o",
    provider: "openai",
    model: "gpt-4o",
    label: "GPT-4o",
    shortLabel: "GPT-4o",
    providerLabel: "OpenAI",
    badge: "BYOK",
    byokOnly: true,
  },
];

const IMAGE_PRESETS: readonly ModelPreset[] = [
  {
    id: "auto",
    provider: "auto",
    model: null,
    label: "Auto (Free Fallback Chain)",
    shortLabel: "Auto",
    providerLabel: "Auto",
    badge: "Free",
  },
  {
    id: "cloudflare:@cf/black-forest-labs/flux-1-schnell",
    provider: "cloudflare",
    model: "@cf/black-forest-labs/flux-1-schnell",
    label: "FLUX.1 Schnell",
    shortLabel: "FLUX.1 Schnell",
    providerLabel: "Cloudflare Workers AI",
    badge: "Fast",
  },
  {
    id: "cloudflare:@cf/black-forest-labs/flux-2-dev",
    provider: "cloudflare",
    model: "@cf/black-forest-labs/flux-2-dev",
    label: "FLUX.2 Dev",
    shortLabel: "FLUX.2 Dev",
    providerLabel: "Cloudflare Workers AI",
    badge: "Free",
  },
  {
    id: "cloudflare:@cf/bytedance/stable-diffusion-xl-lightning",
    provider: "cloudflare",
    model: "@cf/bytedance/stable-diffusion-xl-lightning",
    label: "SDXL Lightning",
    shortLabel: "SDXL Lightning",
    providerLabel: "Cloudflare Workers AI",
    badge: "Fast",
  },
  {
    id: "hf:black-forest-labs/FLUX.1-schnell",
    provider: "hf",
    model: "black-forest-labs/FLUX.1-schnell",
    label: "FLUX.1 Schnell (ZeroGPU)",
    shortLabel: "FLUX.1 (HF)",
    providerLabel: "HF ZeroGPU",
    badge: "Free",
  },
  {
    id: "pollinations:flux",
    provider: "pollinations",
    model: "flux",
    label: "Pollinations FLUX",
    shortLabel: "Pollinations FLUX",
    providerLabel: "Pollinations",
    badge: "Free",
  },
  {
    id: "pollinations:turbo",
    provider: "pollinations",
    model: "turbo",
    label: "Pollinations Turbo",
    shortLabel: "Pollinations Turbo",
    providerLabel: "Pollinations",
    badge: "Fast",
  },
  {
    id: "fal:fal-ai/flux/schnell",
    provider: "fal",
    model: "fal-ai/flux/schnell",
    label: "Fal FLUX Schnell",
    shortLabel: "Fal FLUX",
    providerLabel: "Fal.ai",
    badge: "BYOK",
    byokOnly: true,
  },
  {
    id: "replicate:black-forest-labs/flux-schnell",
    provider: "replicate",
    model: "black-forest-labs/flux-schnell",
    label: "Replicate FLUX Schnell",
    shortLabel: "Replicate FLUX",
    providerLabel: "Replicate",
    badge: "BYOK",
    byokOnly: true,
  },
  {
    id: "openai:gpt-image-1",
    provider: "openai",
    model: "gpt-image-1",
    label: "GPT Image 1",
    shortLabel: "GPT Image 1",
    providerLabel: "OpenAI",
    badge: "BYOK",
    byokOnly: true,
  },
];

const VIDEO_T2V_PRESETS: readonly ModelPreset[] = [
  {
    id: "auto",
    provider: "auto",
    model: null,
    label: "Auto (ZeroGPU Chain)",
    shortLabel: "Auto",
    providerLabel: "Auto",
    badge: "Free",
  },
  {
    id: "hf:Lightricks/ltx-video-distilled",
    provider: "hf",
    model: "Lightricks/ltx-video-distilled",
    label: "LTX-Video Distilled",
    shortLabel: "LTX-Video",
    providerLabel: "HF ZeroGPU",
    badge: "Free",
  },
  {
    id: "hf:DeepRat/LTX-Video-ZeroGPU-Optimized",
    provider: "hf",
    model: "DeepRat/LTX-Video-ZeroGPU-Optimized",
    label: "LTX-Video ZeroGPU Opt",
    shortLabel: "LTX Opt",
    providerLabel: "HF ZeroGPU",
    badge: "Free",
  },
  {
    id: "fal:fal-ai/wan/v2.2-a14b/text-to-video",
    provider: "fal",
    model: "fal-ai/wan/v2.2-a14b/text-to-video",
    label: "Fal Wan 2.2 T2V",
    shortLabel: "Fal Wan 2.2",
    providerLabel: "Fal.ai",
    badge: "BYOK",
    byokOnly: true,
  },
  {
    id: "replicate:wan-video/wan-2.1-t2v-480p",
    provider: "replicate",
    model: "wan-video/wan-2.1-t2v-480p",
    label: "Replicate Wan 2.1 T2V",
    shortLabel: "Replicate Wan",
    providerLabel: "Replicate",
    badge: "BYOK",
    byokOnly: true,
  },
];

const VIDEO_I2V_PRESETS: readonly ModelPreset[] = [
  {
    id: "auto",
    provider: "auto",
    model: null,
    label: "Auto (ZeroGPU Chain)",
    shortLabel: "Auto",
    providerLabel: "Auto",
    badge: "Free",
  },
  {
    id: "hf:zerogpu-aoti/wan2-2-fp8da-aoti-faster",
    provider: "hf",
    model: "zerogpu-aoti/wan2-2-fp8da-aoti-faster",
    label: "Wan 2.2 14B Fast",
    shortLabel: "Wan 2.2 Fast",
    providerLabel: "HF ZeroGPU",
    badge: "Fast",
  },
  {
    id: "hf:multimodalart/wan2-1-fast",
    provider: "hf",
    model: "multimodalart/wan2-1-fast",
    label: "Wan 2.1 Fast",
    shortLabel: "Wan 2.1 Fast",
    providerLabel: "HF ZeroGPU",
    badge: "Fast",
  },
  {
    id: "hf:Lightricks/ltx-video-distilled",
    provider: "hf",
    model: "Lightricks/ltx-video-distilled",
    label: "LTX-Video Distilled",
    shortLabel: "LTX-Video",
    providerLabel: "HF ZeroGPU",
    badge: "Free",
  },
  {
    id: "fal:fal-ai/wan/v2.2-a14b/image-to-video",
    provider: "fal",
    model: "fal-ai/wan/v2.2-a14b/image-to-video",
    label: "Fal Wan 2.2 I2V",
    shortLabel: "Fal Wan 2.2",
    providerLabel: "Fal.ai",
    badge: "BYOK",
    byokOnly: true,
  },
  {
    id: "replicate:wan-video/wan-2.1-i2v-480p",
    provider: "replicate",
    model: "wan-video/wan-2.1-i2v-480p",
    label: "Replicate Wan 2.1 I2V",
    shortLabel: "Replicate Wan",
    providerLabel: "Replicate",
    badge: "BYOK",
    byokOnly: true,
  },
];

const CUSTOM_PROVIDER_OPTIONS: Record<
  ComposerModality,
  readonly CustomProviderOption[]
> = {
  text: [
    {
      provider: "openrouter",
      label: "OpenRouter",
      placeholder: "e.g. meta-llama/llama-3.3-70b-instruct:free",
    },
    {
      provider: "groq",
      label: "Groq",
      placeholder: "e.g. llama-3.3-70b-versatile",
    },
    {
      provider: "gemini",
      label: "Gemini",
      placeholder: "e.g. gemini-2.5-flash",
    },
    {
      provider: "openai",
      label: "OpenAI (BYOK)",
      placeholder: "e.g. gpt-4.1-mini",
      byokOnly: true,
    },
  ],
  image: [
    {
      provider: "cloudflare",
      label: "Cloudflare Workers AI",
      placeholder: "e.g. @cf/black-forest-labs/flux-1-schnell",
    },
    {
      provider: "hf",
      label: "HF ZeroGPU Space",
      placeholder: "e.g. black-forest-labs/FLUX.1-schnell",
    },
    {
      provider: "pollinations",
      label: "Pollinations",
      placeholder: "e.g. flux or turbo",
    },
    {
      provider: "fal",
      label: "Fal.ai (BYOK)",
      placeholder: "e.g. fal-ai/flux/schnell",
      byokOnly: true,
    },
    {
      provider: "replicate",
      label: "Replicate (BYOK)",
      placeholder: "e.g. black-forest-labs/flux-schnell",
      byokOnly: true,
    },
    {
      provider: "openai",
      label: "OpenAI (BYOK)",
      placeholder: "e.g. gpt-image-1",
      byokOnly: true,
    },
  ],
  "video-t2v": [
    {
      provider: "hf",
      label: "HF ZeroGPU Space",
      placeholder: "e.g. Lightricks/ltx-video-distilled",
    },
    {
      provider: "fal",
      label: "Fal.ai (BYOK)",
      placeholder: "e.g. fal-ai/wan/v2.2-a14b/text-to-video",
      byokOnly: true,
    },
    {
      provider: "replicate",
      label: "Replicate (BYOK)",
      placeholder: "e.g. wan-video/wan-2.1-t2v-480p",
      byokOnly: true,
    },
  ],
  "video-i2v": [
    {
      provider: "hf",
      label: "HF ZeroGPU Space",
      placeholder: "e.g. zerogpu-aoti/wan2-2-fp8da-aoti-faster",
    },
    {
      provider: "fal",
      label: "Fal.ai (BYOK)",
      placeholder: "e.g. fal-ai/wan/v2.2-a14b/image-to-video",
      byokOnly: true,
    },
    {
      provider: "replicate",
      label: "Replicate (BYOK)",
      placeholder: "e.g. wan-video/wan-2.1-i2v-480p",
      byokOnly: true,
    },
  ],
};

export function getPresetsForModality(mode: ComposerModality): readonly ModelPreset[] {
  switch (mode) {
    case "image":
      return IMAGE_PRESETS;
    case "video-t2v":
      return VIDEO_T2V_PRESETS;
    case "video-i2v":
      return VIDEO_I2V_PRESETS;
    case "text":
    default:
      return TEXT_PRESETS;
  }
}

export function getCustomModelProvidersForModality(
  mode: ComposerModality
): readonly CustomProviderOption[] {
  return CUSTOM_PROVIDER_OPTIONS[mode];
}

export function getComposerModalityTitle(mode: ComposerModality): string {
  switch (mode) {
    case "image":
      return "/imagine Image Model";
    case "video-t2v":
      return "/video T2V Model";
    case "video-i2v":
      return "/animate I2V Model";
    case "text":
    default:
      return "Text Chat Model";
  }
}

export function getBaseModality(mode: ComposerModality): Modality {
  if (mode === "image") return "image";
  if (mode === "video-t2v" || mode === "video-i2v") return "video";
  return "text";
}

function truncateShortModelName(model: string): string {
  const leaf = model.includes("/") ? model.split("/").pop() ?? model : model;
  return leaf.length > 20 ? `${leaf.slice(0, 19)}…` : leaf;
}

export function resolveActiveModelSelection(
  mode: ComposerModality,
  settings: UserSettings
): {
  provider: CatalogProviderKey;
  model: string | null;
  label: string;
  isCustom: boolean;
} {
  const provider: CatalogProviderKey =
    mode === "image"
      ? settings.preferredImageProvider
      : mode === "video-t2v" || mode === "video-i2v"
        ? settings.preferredVideoProvider
        : settings.preferredTextProvider;

  const modelRaw =
    mode === "image"
      ? settings.preferredImageModel
      : mode === "video-t2v"
        ? settings.preferredVideoT2vModel
        : mode === "video-i2v"
          ? settings.preferredVideoI2vModel
          : settings.preferredTextModel;

  const model = modelRaw.trim() || null;

  if (provider === "auto") {
    return { provider: "auto", model: null, label: "Auto", isCustom: false };
  }

  const presets = getPresetsForModality(mode);
  if (model) {
    const exact = presets.find(
      (p) => p.provider === provider && p.model === model
    );
    if (exact) {
      return {
        provider,
        model,
        label: exact.shortLabel,
        isCustom: false,
      };
    }
    return {
      provider,
      model,
      label: truncateShortModelName(model),
      isCustom: true,
    };
  }

  const providerDefault = presets.find((p) => p.provider === provider);
  if (providerDefault) {
    return {
      provider,
      model: null,
      label: providerDefault.shortLabel,
      isCustom: false,
    };
  }

  return {
    provider,
    model: null,
    label: provider,
    isCustom: false,
  };
}

export function buildSettingsPatchForModelSelection(
  mode: ComposerModality,
  provider: CatalogProviderKey,
  model: string | null,
  currentSettings?: Pick<UserSettings, "preferredVideoProvider">
): Partial<UserSettings> {
  const cleanModel = provider === "auto" ? "" : (model?.trim() ?? "");

  if (mode === "image") {
    return {
      preferredImageProvider: provider as PreferredImageProvider,
      preferredImageModel: cleanModel,
    };
  }
  if (mode === "video-t2v") {
    const providerChanged =
      provider === "auto" ||
      (currentSettings !== undefined &&
        provider !== currentSettings.preferredVideoProvider);
    return {
      preferredVideoProvider: provider as PreferredVideoProvider,
      preferredVideoT2vModel: cleanModel,
      ...(providerChanged ? { preferredVideoI2vModel: "" } : {}),
    };
  }
  if (mode === "video-i2v") {
    const providerChanged =
      provider === "auto" ||
      (currentSettings !== undefined &&
        provider !== currentSettings.preferredVideoProvider);
    return {
      preferredVideoProvider: provider as PreferredVideoProvider,
      preferredVideoI2vModel: cleanModel,
      ...(providerChanged ? { preferredVideoT2vModel: "" } : {}),
    };
  }
  return {
    preferredTextProvider: provider as PreferredTextProvider,
    preferredTextModel: cleanModel,
  };
}

function toHudProviderId(provider: CatalogProviderKey): ProviderId | null {
  if (provider === "auto") return null;
  if (provider === "hf") return "hf-zerogpu";
  return provider;
}

export function isProviderAvailableInCurrentMode(params: {
  provider: CatalogProviderKey;
  modality: ComposerModality;
  useByok: boolean;
  isAdmin: boolean;
  hud: QuotaHudResponse | null;
  vault: ByokVaultStatus;
  byokOnly?: boolean;
}): { available: boolean; reason?: string } {
  const { provider, modality, useByok, isAdmin, hud, vault, byokOnly } = params;
  if (provider === "auto") {
    return { available: true };
  }

  if (useByok) {
    if (provider === "pollinations") {
      // Pollinations is only supported in the Admin Pool fallback chain (not a BYOK provider).
      return { available: false, reason: "Admin Pool" };
    }
    const ok = hasProviderKey(provider as ByokProvider, vault);
    return ok ? { available: true } : { available: false, reason: "Needs key" };
  }

  // Admin Pool mode
  if (byokOnly) {
    return { available: false, reason: "BYOK key" };
  }

  if (!isAdmin) {
    return { available: false, reason: "Needs key" };
  }

  const baseModality = getBaseModality(modality);
  const hudProviderId = toHudProviderId(provider);
  const entry = hud?.modalities[baseModality].providers.find(
    (p) => p.provider === hudProviderId
  );

  if (entry && !entry.configured) {
    return { available: false, reason: "Needs key" };
  }

  return { available: true };
}
