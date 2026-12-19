import type { AspectRatio, StylePreset } from "../types";

export function aspectRatioToDimensions(ar?: AspectRatio): {
  width: number;
  height: number;
} {
  switch (ar) {
    case "16:9":
      return { width: 1344, height: 768 };
    case "9:16":
      return { width: 768, height: 1344 };
    case "4:3":
      return { width: 1152, height: 896 };
    case "1:1":
    default:
      return { width: 1024, height: 1024 };
  }
}

export function applyStylePreset(prompt: string, style?: StylePreset): string {
  const trimmed = prompt.trim();
  if (!style || style === "none") {
    return trimmed;
  }

  const suffixes: Record<Exclude<StylePreset, "none">, string> = {
    cinematic: "cinematic lighting, 35mm film grain, dramatic depth of field",
    photorealistic: "photorealistic, ultra detailed, natural lighting, 8k raw photo",
    anime: "anime key visual style, crisp cel shading, vibrant studio aesthetic",
    illustration: "editorial digital illustration, clean linework, rich color palette",
  };

  if (!Object.hasOwn(suffixes, style)) {
    return trimmed;
  }

  return `${trimmed}, ${suffixes[style]}`;
}

export function detectImageExtension(mimeType: string): "png" | "jpg" | "webp" {
  const lower = mimeType.toLowerCase();
  if (lower.includes("webp")) return "webp";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  return "png";
}

export function normalizeImageMimeType(headerMime: string | null): string {
  if (!headerMime) return "image/png";
  const clean = headerMime.split(";")[0]?.trim().toLowerCase();
  if (
    clean === "image/png" ||
    clean === "image/jpeg" ||
    clean === "image/webp"
  ) {
    return clean;
  }
  return "image/png";
}
