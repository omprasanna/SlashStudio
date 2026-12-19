export type Modality = "text" | "image" | "video";

export type ProviderId =
  | "gemini"
  | "groq"
  | "openrouter"
  | "cloudflare"
  | "hf-zerogpu"
  | "pollinations"
  | "fal"
  | "replicate"
  | "openai";

export type AspectRatio = "1:1" | "16:9" | "9:16" | "4:3";
export type StylePreset =
  | "none"
  | "cinematic"
  | "photorealistic"
  | "anime"
  | "illustration";

export interface GenerationFlags {
  ar?: AspectRatio;
  style?: StylePreset;
  steps?: 4 | 8;
}

const VALID_ASPECT_RATIOS = new Set<AspectRatio>(["1:1", "16:9", "9:16", "4:3"]);
const VALID_STYLE_PRESETS = new Set<StylePreset>([
  "none",
  "cinematic",
  "photorealistic",
  "anime",
  "illustration",
]);

export type ParseGenerationFlagsResult =
  | { ok: true; flags?: GenerationFlags }
  | { ok: false; message: string };

export function parseGenerationFlags(raw: unknown): ParseGenerationFlagsResult {
  if (raw === undefined || raw === null) {
    return { ok: true, flags: undefined };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "flags must be a JSON object." };
  }

  const record = raw as Record<string, unknown>;
  const cleaned: GenerationFlags = {};

  if (record.ar !== undefined && record.ar !== null) {
    if (
      typeof record.ar !== "string" ||
      !VALID_ASPECT_RATIOS.has(record.ar as AspectRatio)
    ) {
      return {
        ok: false,
        message: 'flags.ar must be one of "1:1", "16:9", "9:16", or "4:3".',
      };
    }
    cleaned.ar = record.ar as AspectRatio;
  }

  if (record.style !== undefined && record.style !== null) {
    if (
      typeof record.style !== "string" ||
      !VALID_STYLE_PRESETS.has(record.style as StylePreset)
    ) {
      return {
        ok: false,
        message:
          'flags.style must be one of "none", "cinematic", "photorealistic", "anime", or "illustration".',
      };
    }
    cleaned.style = record.style as StylePreset;
  }

  if (record.steps !== undefined && record.steps !== null) {
    if (record.steps !== 4 && record.steps !== 8) {
      return { ok: false, message: "flags.steps must be either 4 or 8." };
    }
    cleaned.steps = record.steps;
  }

  return {
    ok: true,
    flags: Object.keys(cleaned).length > 0 ? cleaned : undefined,
  };
}

export interface AdapterCredential {
  apiKey?: string;
  accountId?: string;
  baseUrl?: string;
  isByok: boolean;
}

export type ProviderErrorCode =
  | "RATE_LIMIT"
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "CANCELLED"
  | "AUTH"
  | "DAILY_CAP"
  | "UNCONFIGURED"
  | "BAD_REQUEST"
  | "UNKNOWN";

export class ProviderError extends Error {
  readonly provider: ProviderId;
  readonly code: ProviderErrorCode;
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(params: {
    provider: ProviderId;
    code: ProviderErrorCode;
    message: string;
    status?: number | null;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = "ProviderError";
    this.provider = params.provider;
    this.code = params.code;
    this.status = params.status ?? null;
    this.retryable =
      params.retryable ??
      (params.code === "RATE_LIMIT" ||
        params.code === "UNAVAILABLE" ||
        params.code === "TIMEOUT" ||
        params.code === "DAILY_CAP");
  }
}

export class AllProvidersExhaustedError extends Error {
  readonly exhaustedProviders: ProviderId[];
  readonly lastProvider: ProviderId | null;
  readonly fallbackExhausted = true;
  readonly httpStatus: number;

  constructor(params: {
    message: string;
    exhaustedProviders: ProviderId[];
    lastProvider: ProviderId | null;
    httpStatus?: number;
  }) {
    super(params.message);
    this.name = "AllProvidersExhaustedError";
    this.exhaustedProviders = params.exhaustedProviders;
    this.lastProvider = params.lastProvider;
    this.httpStatus = params.httpStatus ?? 503;
  }
}

const MODEL_ID_RE = /^[a-zA-Z0-9@][a-zA-Z0-9._:/@-]{0,119}$/;
const HF_SPACE_ID_RE =
  /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/;

/**
 * Validates and normalizes an optional model / Space ID override to prevent
 * URL path traversal, whitespace injection, or SSRF when interpolated into API URLs.
 */
export function sanitizeModelId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.includes("..") ||
    trimmed.includes("://") ||
    /^https?:/i.test(trimmed) ||
    !MODEL_ID_RE.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

/**
 * Strictly validates a Hugging Face Space ID in `owner/space` format so
 * `@gradio/client` can never interpret a caller-supplied override as a raw URL.
 */
export function sanitizeHfSpaceId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("..") || !HF_SPACE_ID_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function normalizeProviderId(
  raw?: unknown
): ProviderId | "auto" | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === "auto") return "auto";
  if (trimmed === "hf" || trimmed === "hf-zerogpu") return "hf-zerogpu";
  switch (trimmed) {
    case "gemini":
    case "groq":
    case "openrouter":
    case "cloudflare":
    case "pollinations":
    case "fal":
    case "replicate":
    case "openai":
      return trimmed;
    default:
      return null;
  }
}

// --- Text Adapter Contract ---

export interface TextMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ImageInput {
  base64: string;
  mimeType: string;
}

export interface TextGenerateRequest {
  messages: TextMessage[];
  systemInstruction?: string;
  image?: ImageInput;
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface TextStreamChunk {
  delta: string;
  done?: boolean;
  totalTokens?: number;
}

export interface TextGenerateResult {
  text: string;
  provider: ProviderId;
  model: string;
  totalTokens?: number;
}

export interface TextProviderAdapter {
  readonly id: ProviderId;
  readonly supportsVision: boolean;
  readonly adminPoolEligible: boolean;
  getModel(hasImage?: boolean): string;
  generateText(
    req: TextGenerateRequest,
    cred: AdapterCredential
  ): Promise<TextGenerateResult>;
  streamText(
    req: TextGenerateRequest,
    cred: AdapterCredential
  ): AsyncIterable<TextStreamChunk>;
}

// --- Image Adapter Contract ---

export interface ImageGenerateRequest {
  prompt: string;
  flags?: GenerationFlags;
  model?: string;
  signal?: AbortSignal;
}

export interface ImageGenerateResult {
  buffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
  provider: ProviderId;
  model: string;
  unitsUsed: number;
  unitType: "neurons" | "seconds" | "requests";
}

export interface ImageProviderAdapter {
  readonly id: ProviderId;
  readonly adminPoolEligible: boolean;
  getModel(): string;
  generateImage(
    req: ImageGenerateRequest,
    cred: AdapterCredential
  ): Promise<ImageGenerateResult>;
}

// --- Video Adapter Contract ---

export interface VideoGenerateRequest {
  mode: "t2v" | "i2v";
  prompt: string;
  flags?: GenerationFlags;
  model?: string;
  sourceImage?: ImageInput;
  signal?: AbortSignal;
  onProgress?: (update: {
    queuePosition?: number | null;
    message?: string;
    model?: string;
  }) => void | Promise<void>;
}

export interface VideoGenerateResult {
  buffer: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  provider: ProviderId;
  model: string;
  unitsUsed: number;
  unitType: "seconds" | "requests";
}

export interface VideoProviderAdapter {
  readonly id: ProviderId;
  readonly adminPoolEligible: boolean;
  getModel(mode: "t2v" | "i2v"): string;
  generateVideo(
    req: VideoGenerateRequest,
    cred: AdapterCredential
  ): Promise<VideoGenerateResult>;
}
