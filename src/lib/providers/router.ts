import type { RequestAuthContext } from "@/lib/auth/context";
import { cloudflareImageAdapter } from "./image/cloudflare";
import { falImageAdapter } from "./image/fal-image";
import { hfImageAdapter } from "./image/hf-image";
import { openaiImageAdapter } from "./image/openai-image";
import { pollinationsImageAdapter } from "./image/pollinations";
import { replicateImageAdapter } from "./image/replicate-image";
import {
  isAdminProviderConfigured,
  isProviderDailyCapExhausted,
  recordProviderError,
  recordProviderUsage,
} from "./quota";
import { geminiTextAdapter } from "./text/gemini";
import { groqTextAdapter } from "./text/groq";
import { openaiTextAdapter } from "./text/openai";
import { openrouterTextAdapter } from "./text/openrouter";
import {
  AllProvidersExhaustedError,
  normalizeProviderId,
  ProviderError,
  sanitizeModelId,
  type AdapterCredential,
  type ImageGenerateRequest,
  type ImageGenerateResult,
  type ImageProviderAdapter,
  type Modality,
  type ProviderId,
  type TextGenerateRequest,
  type TextGenerateResult,
  type TextProviderAdapter,
  type TextStreamChunk,
  type VideoGenerateRequest,
  type VideoGenerateResult,
  type VideoProviderAdapter,
} from "./types";
import { falVideoAdapter } from "./video/fal-video";
import { hfVideoAdapter } from "./video/hf-video";
import { replicateVideoAdapter } from "./video/replicate-video";

export interface AdapterRegistry {
  text: Partial<Record<ProviderId, TextProviderAdapter>>;
  image: Partial<Record<ProviderId, ImageProviderAdapter>>;
  video: Partial<Record<ProviderId, VideoProviderAdapter>>;
}

export const DEFAULT_ADAPTER_REGISTRY: AdapterRegistry = {
  text: {
    gemini: geminiTextAdapter,
    groq: groqTextAdapter,
    openrouter: openrouterTextAdapter,
    openai: openaiTextAdapter,
  },
  image: {
    cloudflare: cloudflareImageAdapter,
    "hf-zerogpu": hfImageAdapter,
    pollinations: pollinationsImageAdapter,
    fal: falImageAdapter,
    replicate: replicateImageAdapter,
    openai: openaiImageAdapter,
  },
  video: {
    "hf-zerogpu": hfVideoAdapter,
    fal: falVideoAdapter,
    replicate: replicateVideoAdapter,
  },
};

export interface RouterHooks {
  isConfigured?: (provider: ProviderId) => boolean;
  isCapExhausted?: (
    provider: ProviderId,
    modality: Modality
  ) => boolean | Promise<boolean>;
  recordUsage?: (
    params: Parameters<typeof recordProviderUsage>[0]
  ) => void | Promise<void>;
  recordError?: (
    params: Parameters<typeof recordProviderError>[0]
  ) => void | Promise<void>;
}

const DEFAULT_ADMIN_CHAINS: Record<Modality, ProviderId[]> = {
  text: ["gemini", "groq", "openrouter"],
  image: ["cloudflare", "hf-zerogpu", "pollinations"],
  video: ["hf-zerogpu"],
};

export interface RoutedTextResult extends TextGenerateResult {
  fallbackReason: string | null;
}

export interface RoutedImageResult extends ImageGenerateResult {
  fallbackReason: string | null;
}

export interface RoutedVideoResult extends VideoGenerateResult {
  fallbackReason: string | null;
}

export interface RoutedTextStream {
  provider: ProviderId;
  model: string;
  fallbackReason: string | null;
  stream: AsyncIterable<TextStreamChunk>;
}

function assertAdminPreferredProviderEligible(
  modality: Modality,
  preferredProvider: string | null | undefined,
  registry: AdapterRegistry
): void {
  const normalized = normalizeProviderId(preferredProvider);
  if (!normalized || normalized === "auto") return;
  const adapter = registry[modality][normalized];
  if (adapter && !adapter.adminPoolEligible) {
    throw new ProviderError({
      provider: normalized,
      code: "BAD_REQUEST",
      status: 400,
      message: `Provider "${normalized}" requires Browser BYOK headers.`,
      retryable: false,
    });
  }
}

function buildAdminCandidateOrder(
  modality: Modality,
  preferredProvider?: string | null
): ProviderId[] {
  const base = [...DEFAULT_ADMIN_CHAINS[modality]];
  const normalized = normalizeProviderId(preferredProvider);
  if (normalized && normalized !== "auto" && base.includes(normalized)) {
    return [normalized, ...base.filter((p) => p !== normalized)];
  }
  return base;
}

function resolveByokTarget(
  auth: RequestAuthContext,
  modality: Modality,
  registry: AdapterRegistry
): { provider: ProviderId; cred: AdapterCredential } | null {
  if (!auth.byok) return null;

  const provider = normalizeProviderId(auth.byok.provider);
  if (!provider || provider === "auto") {
    throw new ProviderError({
      provider: "openai",
      code: "BAD_REQUEST",
      status: 400,
      message: `Unsupported BYOK provider "${auth.byok.provider}".`,
      retryable: false,
    });
  }

  const adapterMap = registry[modality];
  if (!adapterMap[provider]) {
    throw new ProviderError({
      provider,
      code: "BAD_REQUEST",
      status: 400,
      message: `Provider "${provider}" does not support ${modality} generation.`,
      retryable: false,
    });
  }

  return {
    provider,
    cred: {
      apiKey: auth.byok.apiKey,
      accountId: auth.byok.accountId,
      isByok: true,
    },
  };
}

function buildHooks(hooks?: RouterHooks): Required<RouterHooks> {
  return {
    isConfigured: hooks?.isConfigured ?? isAdminProviderConfigured,
    isCapExhausted: hooks?.isCapExhausted ?? isProviderDailyCapExhausted,
    recordUsage: hooks?.recordUsage ?? recordProviderUsage,
    recordError: hooks?.recordError ?? recordProviderError,
  };
}

function formatFallbackReason(reasons: string[]): string | null {
  return reasons.length > 0 ? reasons.join("; ") : null;
}

export async function routeTextGenerate(params: {
  auth: RequestAuthContext;
  request: TextGenerateRequest;
  preferredProvider?: string | null;
  preferredModel?: string | null;
  registry?: AdapterRegistry;
  hooks?: RouterHooks;
}): Promise<RoutedTextResult> {
  const registry = params.registry ?? DEFAULT_ADAPTER_REGISTRY;
  const hooks = buildHooks(params.hooks);
  const byok = resolveByokTarget(params.auth, "text", registry);
  const normalizedPreferred = normalizeProviderId(params.preferredProvider);
  const cleanModel = sanitizeModelId(params.preferredModel);

  // Strict BYOK path: never falls back to Admin .env pool and never writes daily_usage.
  if (byok) {
    const adapter = registry.text[byok.provider]!;
    if (params.request.image && !adapter.supportsVision) {
      throw new ProviderError({
        provider: byok.provider,
        code: "BAD_REQUEST",
        status: 400,
        message: `${byok.provider} does not support Vision inputs.`,
        retryable: false,
      });
    }
    const byokModel =
      cleanModel &&
      (!normalizedPreferred ||
        normalizedPreferred === "auto" ||
        normalizedPreferred === byok.provider)
        ? cleanModel
        : undefined;
    const reqForAdapter = byokModel
      ? { ...params.request, model: byokModel }
      : params.request;
    const result = await adapter.generateText(reqForAdapter, byok.cred);
    return { ...result, fallbackReason: null };
  }

  if (!params.auth.isAdmin) {
    throw new ProviderError({
      provider: "gemini",
      code: "AUTH",
      status: 401,
      message: "Authentication or BYOK headers required.",
      retryable: false,
    });
  }

  assertAdminPreferredProviderEligible("text", params.preferredProvider, registry);
  const order = buildAdminCandidateOrder("text", params.preferredProvider);
  const reasons: string[] = [];
  const attempted: ProviderId[] = [];
  let lastError: ProviderError | null = null;

  for (const providerId of order) {
    const adapter = registry.text[providerId];
    if (!adapter || !adapter.adminPoolEligible) continue;
    if (params.request.image && !adapter.supportsVision) {
      reasons.push(`${providerId}: no vision support`);
      continue;
    }
    if (!hooks.isConfigured(providerId)) {
      reasons.push(`${providerId}: not configured`);
      continue;
    }
    if (await hooks.isCapExhausted(providerId, "text")) {
      reasons.push(`${providerId}: daily cap exhausted`);
      await hooks.recordError({ provider: providerId, modality: "text", errorCode: "DAILY_CAP" });
      continue;
    }

    const reqForAdapter =
      cleanModel &&
      normalizedPreferred &&
      normalizedPreferred !== "auto" &&
      providerId === normalizedPreferred
        ? { ...params.request, model: cleanModel }
        : params.request;

    attempted.push(providerId);
    try {
      const result = await adapter.generateText(reqForAdapter, { isByok: false });
      await hooks.recordUsage({
        provider: providerId,
        modality: "text",
        unitsUsed: result.totalTokens ?? 1,
        unitType: "requests",
      });
      return {
        ...result,
        fallbackReason: formatFallbackReason(reasons),
      };
    } catch (error) {
      const safeErr =
        error instanceof ProviderError
          ? error
          : new ProviderError({
              provider: providerId,
              code: "UNKNOWN",
              message: "Text generation failed.",
              retryable: true,
            });
      if (safeErr.code === "CANCELLED") {
        throw safeErr;
      }
      lastError = safeErr;
      const errCode = safeErr.status ? String(safeErr.status) : safeErr.code;
      await hooks.recordError({ provider: providerId, modality: "text", errorCode: errCode });
      reasons.push(`${providerId}: ${errCode}`);

      if (!safeErr.retryable && safeErr.code !== "AUTH") {
        throw safeErr;
      }
    }
  }

  throw new AllProvidersExhaustedError({
    message:
      lastError?.message ??
      "All configured free text providers are unavailable or exhausted.",
    exhaustedProviders: attempted.length > 0 ? attempted : order,
    lastProvider: attempted[attempted.length - 1] ?? null,
    httpStatus: lastError?.status === 429 ? 429 : 503,
  });
}

export async function routeTextStream(params: {
  auth: RequestAuthContext;
  request: TextGenerateRequest;
  preferredProvider?: string | null;
  preferredModel?: string | null;
  registry?: AdapterRegistry;
  hooks?: RouterHooks;
}): Promise<RoutedTextStream> {
  const registry = params.registry ?? DEFAULT_ADAPTER_REGISTRY;
  const hooks = buildHooks(params.hooks);
  const byok = resolveByokTarget(params.auth, "text", registry);
  const normalizedPreferred = normalizeProviderId(params.preferredProvider);
  const cleanModel = sanitizeModelId(params.preferredModel);

  async function primeIterator(
    iterable: AsyncIterable<TextStreamChunk>
  ): Promise<AsyncIterable<TextStreamChunk>> {
    const iterator = iterable[Symbol.asyncIterator]();
    let first: IteratorResult<TextStreamChunk>;
    try {
      first = await iterator.next();
    } catch (err) {
      await iterator.return?.().catch(() => {});
      throw err;
    }

    let consumedFirst = false;
    let closed = false;
    const closeUpstream = async () => {
      if (closed) return;
      closed = true;
      await iterator.return?.().catch(() => {});
    };

    return {
      [Symbol.asyncIterator](): AsyncIterator<TextStreamChunk> {
        return {
          async next(): Promise<IteratorResult<TextStreamChunk>> {
            if (closed) {
              return { value: undefined, done: true };
            }
            if (!consumedFirst) {
              consumedFirst = true;
              if (first.done) {
                await closeUpstream();
                return { value: undefined, done: true };
              }
              return { value: first.value, done: false };
            }
            try {
              const next = await iterator.next();
              if (next.done) {
                await closeUpstream();
              }
              return next;
            } catch (err) {
              await closeUpstream();
              throw err;
            }
          },
          async return(): Promise<IteratorResult<TextStreamChunk>> {
            await closeUpstream();
            return { value: undefined, done: true };
          },
        };
      },
    };
  }

  if (byok) {
    const adapter = registry.text[byok.provider]!;
    if (params.request.image && !adapter.supportsVision) {
      throw new ProviderError({
        provider: byok.provider,
        code: "BAD_REQUEST",
        status: 400,
        message: `${byok.provider} does not support Vision inputs.`,
        retryable: false,
      });
    }
    const byokModel =
      cleanModel &&
      (!normalizedPreferred ||
        normalizedPreferred === "auto" ||
        normalizedPreferred === byok.provider)
        ? cleanModel
        : undefined;
    const reqForAdapter = byokModel
      ? { ...params.request, model: byokModel }
      : params.request;
    const rawStream = adapter.streamText(reqForAdapter, byok.cred);
    const primed = await primeIterator(rawStream);
    return {
      provider: byok.provider,
      model: byokModel ?? adapter.getModel(Boolean(params.request.image)),
      fallbackReason: null,
      stream: primed,
    };
  }

  if (!params.auth.isAdmin) {
    throw new ProviderError({
      provider: "gemini",
      code: "AUTH",
      status: 401,
      message: "Authentication or BYOK headers required.",
      retryable: false,
    });
  }

  assertAdminPreferredProviderEligible("text", params.preferredProvider, registry);
  const order = buildAdminCandidateOrder("text", params.preferredProvider);
  const reasons: string[] = [];
  const attempted: ProviderId[] = [];
  let lastError: ProviderError | null = null;

  for (const providerId of order) {
    const adapter = registry.text[providerId];
    if (!adapter || !adapter.adminPoolEligible) continue;
    if (params.request.image && !adapter.supportsVision) {
      reasons.push(`${providerId}: no vision support`);
      continue;
    }
    if (!hooks.isConfigured(providerId)) {
      reasons.push(`${providerId}: not configured`);
      continue;
    }
    if (await hooks.isCapExhausted(providerId, "text")) {
      reasons.push(`${providerId}: daily cap exhausted`);
      await hooks.recordError({ provider: providerId, modality: "text", errorCode: "DAILY_CAP" });
      continue;
    }

    const reqForAdapter =
      cleanModel &&
      normalizedPreferred &&
      normalizedPreferred !== "auto" &&
      providerId === normalizedPreferred
        ? { ...params.request, model: cleanModel }
        : params.request;

    attempted.push(providerId);
    try {
      const rawStream = adapter.streamText(reqForAdapter, { isByok: false });
      const primed = await primeIterator(rawStream);

      const primedIterator = primed[Symbol.asyncIterator]();
      let recorded = false;
      let hadNonCancelError = false;
      const recordOnce = async (unitsUsed = 1) => {
        if (recorded || hadNonCancelError) return;
        recorded = true;
        await hooks.recordUsage({
          provider: providerId,
          modality: "text",
          unitsUsed,
          unitType: "requests",
        });
      };

      const trackedStream: AsyncIterable<TextStreamChunk> = {
        [Symbol.asyncIterator](): AsyncIterator<TextStreamChunk> {
          return {
            async next(): Promise<IteratorResult<TextStreamChunk>> {
              try {
                const next = await primedIterator.next();
                if (next.done) {
                  await recordOnce(1);
                  return next;
                }
                if (next.value.done) {
                  await recordOnce(next.value.totalTokens ?? 1);
                }
                return next;
              } catch (streamErr) {
                const isCancelled =
                  streamErr instanceof ProviderError &&
                  streamErr.code === "CANCELLED";
                if (isCancelled) {
                  await recordOnce(1);
                } else {
                  hadNonCancelError = true;
                  const code =
                    streamErr instanceof ProviderError && streamErr.status
                      ? String(streamErr.status)
                      : "STREAM_ERROR";
                  await hooks.recordError({
                    provider: providerId,
                    modality: "text",
                    errorCode: code,
                  });
                }
                throw streamErr;
              }
            },
            async return(): Promise<IteratorResult<TextStreamChunk>> {
              try {
                await primedIterator.return?.();
              } finally {
                await recordOnce(1);
              }
              return { value: undefined, done: true };
            },
          };
        },
      };

      return {
        provider: providerId,
        model: reqForAdapter.model ?? adapter.getModel(Boolean(params.request.image)),
        fallbackReason: formatFallbackReason(reasons),
        stream: trackedStream,
      };
    } catch (error) {
      const safeErr =
        error instanceof ProviderError
          ? error
          : new ProviderError({
              provider: providerId,
              code: "UNKNOWN",
              message: "Text stream initialization failed.",
              retryable: true,
            });
      if (safeErr.code === "CANCELLED") {
        throw safeErr;
      }
      lastError = safeErr;
      const errCode = safeErr.status ? String(safeErr.status) : safeErr.code;
      await hooks.recordError({ provider: providerId, modality: "text", errorCode: errCode });
      reasons.push(`${providerId}: ${errCode}`);

      if (!safeErr.retryable && safeErr.code !== "AUTH") {
        throw safeErr;
      }
    }
  }

  throw new AllProvidersExhaustedError({
    message:
      lastError?.message ??
      "All configured free text providers are unavailable or exhausted.",
    exhaustedProviders: attempted.length > 0 ? attempted : order,
    lastProvider: attempted[attempted.length - 1] ?? null,
    httpStatus: lastError?.status === 429 ? 429 : 503,
  });
}

export async function routeImageGenerate(params: {
  auth: RequestAuthContext;
  request: ImageGenerateRequest;
  preferredProvider?: string | null;
  preferredModel?: string | null;
  registry?: AdapterRegistry;
  hooks?: RouterHooks;
}): Promise<RoutedImageResult> {
  const registry = params.registry ?? DEFAULT_ADAPTER_REGISTRY;
  const hooks = buildHooks(params.hooks);
  const byok = resolveByokTarget(params.auth, "image", registry);
  const normalizedPreferred = normalizeProviderId(params.preferredProvider);
  const cleanModel = sanitizeModelId(params.preferredModel);

  if (byok) {
    const adapter = registry.image[byok.provider]!;
    const byokModel =
      cleanModel &&
      (!normalizedPreferred ||
        normalizedPreferred === "auto" ||
        normalizedPreferred === byok.provider)
        ? cleanModel
        : undefined;
    const reqForAdapter = byokModel
      ? { ...params.request, model: byokModel }
      : params.request;
    const result = await adapter.generateImage(reqForAdapter, byok.cred);
    return { ...result, fallbackReason: null };
  }

  if (!params.auth.isAdmin) {
    throw new ProviderError({
      provider: "cloudflare",
      code: "AUTH",
      status: 401,
      message: "Authentication or BYOK headers required.",
      retryable: false,
    });
  }

  assertAdminPreferredProviderEligible("image", params.preferredProvider, registry);
  const order = buildAdminCandidateOrder("image", params.preferredProvider);
  const reasons: string[] = [];
  const attempted: ProviderId[] = [];
  let lastError: ProviderError | null = null;

  for (const providerId of order) {
    const adapter = registry.image[providerId];
    if (!adapter || !adapter.adminPoolEligible) continue;
    if (!hooks.isConfigured(providerId)) {
      reasons.push(`${providerId}: not configured`);
      continue;
    }
    if (await hooks.isCapExhausted(providerId, "image")) {
      reasons.push(`${providerId}: daily cap exhausted`);
      await hooks.recordError({
        provider: providerId,
        modality: "image",
        errorCode: "DAILY_CAP",
      });
      continue;
    }

    const reqForAdapter =
      cleanModel &&
      normalizedPreferred &&
      normalizedPreferred !== "auto" &&
      providerId === normalizedPreferred
        ? { ...params.request, model: cleanModel }
        : params.request;

    attempted.push(providerId);
    try {
      const result = await adapter.generateImage(reqForAdapter, { isByok: false });
      await hooks.recordUsage({
        provider: providerId,
        modality: "image",
        unitsUsed: result.unitsUsed,
        unitType: result.unitType,
      });
      return {
        ...result,
        fallbackReason: formatFallbackReason(reasons),
      };
    } catch (error) {
      const safeErr =
        error instanceof ProviderError
          ? error
          : new ProviderError({
              provider: providerId,
              code: "UNKNOWN",
              message: "Image generation failed.",
              retryable: true,
            });
      if (safeErr.code === "CANCELLED") {
        throw safeErr;
      }
      lastError = safeErr;
      const errCode = safeErr.status ? String(safeErr.status) : safeErr.code;
      await hooks.recordError({
        provider: providerId,
        modality: "image",
        errorCode: errCode,
      });
      reasons.push(`${providerId}: ${errCode}`);

      if (!safeErr.retryable && safeErr.code !== "AUTH") {
        throw safeErr;
      }
    }
  }

  throw new AllProvidersExhaustedError({
    message:
      lastError?.message ??
      "All configured free image providers are unavailable or exhausted.",
    exhaustedProviders: attempted.length > 0 ? attempted : order,
    lastProvider: attempted[attempted.length - 1] ?? null,
    httpStatus: lastError?.status === 429 ? 429 : 503,
  });
}

export async function routeVideoGenerate(params: {
  auth: RequestAuthContext;
  request: VideoGenerateRequest;
  preferredProvider?: string | null;
  preferredModel?: string | null;
  registry?: AdapterRegistry;
  hooks?: RouterHooks;
}): Promise<RoutedVideoResult> {
  const registry = params.registry ?? DEFAULT_ADAPTER_REGISTRY;
  const hooks = buildHooks(params.hooks);
  const byok = resolveByokTarget(params.auth, "video", registry);
  const normalizedPreferred = normalizeProviderId(params.preferredProvider);
  const cleanModel = sanitizeModelId(params.preferredModel);

  if (byok) {
    const adapter = registry.video[byok.provider]!;
    const byokModel =
      cleanModel &&
      (!normalizedPreferred ||
        normalizedPreferred === "auto" ||
        normalizedPreferred === byok.provider)
        ? cleanModel
        : undefined;
    const reqForAdapter = byokModel
      ? { ...params.request, model: byokModel }
      : params.request;
    const result = await adapter.generateVideo(reqForAdapter, byok.cred);
    return { ...result, fallbackReason: null };
  }

  if (!params.auth.isAdmin) {
    throw new ProviderError({
      provider: "hf-zerogpu",
      code: "AUTH",
      status: 401,
      message: "Authentication or BYOK headers required.",
      retryable: false,
    });
  }

  assertAdminPreferredProviderEligible("video", params.preferredProvider, registry);
  const order = buildAdminCandidateOrder("video", params.preferredProvider);
  const reasons: string[] = [];
  const attempted: ProviderId[] = [];
  let lastError: ProviderError | null = null;

  for (const providerId of order) {
    const adapter = registry.video[providerId];
    if (!adapter || !adapter.adminPoolEligible) continue;
    if (!hooks.isConfigured(providerId)) {
      reasons.push(`${providerId}: not configured`);
      continue;
    }
    if (await hooks.isCapExhausted(providerId, "video")) {
      reasons.push(`${providerId}: daily cap exhausted`);
      await hooks.recordError({
        provider: providerId,
        modality: "video",
        errorCode: "DAILY_CAP",
      });
      continue;
    }

    const reqForAdapter =
      cleanModel &&
      normalizedPreferred &&
      normalizedPreferred !== "auto" &&
      providerId === normalizedPreferred
        ? { ...params.request, model: cleanModel }
        : params.request;

    attempted.push(providerId);
    try {
      const result = await adapter.generateVideo(reqForAdapter, { isByok: false });
      await hooks.recordUsage({
        provider: providerId,
        modality: "video",
        unitsUsed: result.unitsUsed,
        unitType: result.unitType,
      });
      return {
        ...result,
        fallbackReason: formatFallbackReason(reasons),
      };
    } catch (error) {
      const safeErr =
        error instanceof ProviderError
          ? error
          : new ProviderError({
              provider: providerId,
              code: "UNKNOWN",
              message: "Video generation failed.",
              retryable: true,
            });
      if (safeErr.code === "CANCELLED") {
        throw safeErr;
      }
      lastError = safeErr;
      const errCode = safeErr.status ? String(safeErr.status) : safeErr.code;
      await hooks.recordError({
        provider: providerId,
        modality: "video",
        errorCode: errCode,
      });
      reasons.push(`${providerId}: ${errCode}`);

      if (!safeErr.retryable && safeErr.code !== "AUTH") {
        throw safeErr;
      }
    }
  }

  throw new AllProvidersExhaustedError({
    message:
      lastError?.message ??
      "All configured free video providers are unavailable or exhausted.",
    exhaustedProviders: attempted.length > 0 ? attempted : order,
    lastProvider: attempted[attempted.length - 1] ?? null,
    httpStatus: lastError?.status === 429 ? 429 : 503,
  });
}
