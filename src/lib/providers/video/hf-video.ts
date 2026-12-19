import { handle_file, type Client } from "@gradio/client";
import { validateVideoPayload } from "@/lib/media/validation";
import { abortError, withAbort } from "../abort";
import {
  connectGradioSpace,
  extractGradioFileUrl,
  fetchMediaBuffer,
} from "../gradio-helper";
import { applyStylePreset } from "../image/utils";
import { MAX_PROVIDER_VIDEO_BYTES } from "../network";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
  sanitizeHfSpaceId,
  type AdapterCredential,
  type ImageInput,
  type VideoGenerateRequest,
  type VideoGenerateResult,
  type VideoProviderAdapter,
} from "../types";

export const DEFAULT_I2V_SPACES = [
  "zerogpu-aoti/wan2-2-fp8da-aoti-faster",
  "multimodalart/wan2-1-fast",
  "Lightricks/ltx-video-distilled",
];

export const DEFAULT_T2V_SPACES = [
  "Lightricks/ltx-video-distilled",
  "DeepRat/LTX-Video-ZeroGPU-Optimized",
];

const HF_VIDEO_TIMEOUT_MS = 10 * 60 * 1000;
const UI_HELPER_ENDPOINT_RE =
  /^\/?(?:handle_|update_|apply_|reset|clear|load_)/i;

const IMAGE_PARAM_PRIORITY = [
  "input_image",
  "input_image_filepath",
  "image",
  "image_filepath",
];

export interface GradioParamMeta {
  parameter_name?: string;
  type?: string;
  component?: string;
}

export interface GradioApiInfoLike {
  named_endpoints?: Record<string, { parameters?: GradioParamMeta[] } | undefined>;
}

function getEndpointParamNames(
  api: GradioApiInfoLike | null,
  endpoint: string | number
): string[] {
  if (!api || typeof endpoint !== "string") return [];
  const meta = api.named_endpoints?.[endpoint];
  return (meta?.parameters ?? [])
    .map((p) => p.parameter_name)
    .filter((n): n is string => typeof n === "string" && n.length > 0);
}

function findPromptParamName(paramNames: string[]): string | null {
  if (paramNames.includes("prompt")) return "prompt";
  return (
    paramNames.find((name) => {
      const lower = name.toLowerCase();
      return lower.includes("prompt") && !lower.includes("negative");
    }) ?? null
  );
}

function findImageParamName(paramNames: string[]): string | null {
  for (const preferred of IMAGE_PARAM_PRIORITY) {
    if (paramNames.includes(preferred)) return preferred;
  }
  return (
    paramNames.find((name) => {
      const lower = name.toLowerCase();
      return lower.includes("image") && !lower.includes("video");
    }) ?? null
  );
}

export function selectVideoEndpoint(
  api: GradioApiInfoLike | null,
  mode: "t2v" | "i2v"
): string | number {
  const named = Object.keys(api?.named_endpoints ?? {});
  const preferred =
    mode === "i2v"
      ? [
          "/image_to_video",
          "/generate_video",
          "/i2v",
          "/generate",
          "/infer",
          "/predict",
        ]
      : [
          "/text_to_video",
          "/generate_video",
          "/t2v",
          "/generate",
          "/infer",
          "/predict",
        ];

  for (const candidate of preferred) {
    if (named.includes(candidate)) {
      if (mode === "i2v") {
        const params = getEndpointParamNames(api, candidate);
        if (params.length > 0 && findImageParamName(params) === null) {
          continue;
        }
      }
      return candidate;
    }
  }

  for (const endpoint of named) {
    if (UI_HELPER_ENDPOINT_RE.test(endpoint)) continue;
    const params = getEndpointParamNames(api, endpoint);
    const hasPrompt = findPromptParamName(params) !== null;
    const hasImage = findImageParamName(params) !== null;
    if (hasPrompt && (mode === "t2v" || hasImage)) {
      return endpoint;
    }
  }

  const nonHelper = named.find((endpoint) => !UI_HELPER_ENDPOINT_RE.test(endpoint));
  if (nonHelper) return nonHelper;
  return named[0] ?? 0;
}

function buildVideoDimensions(
  ar: string | undefined,
  variant: "standard" | "ui"
): { width: number; height: number } {
  if (variant === "ui") {
    switch (ar) {
      case "16:9":
        return { width: 704, height: 416 };
      case "9:16":
        return { width: 416, height: 704 };
      case "4:3":
        return { width: 640, height: 480 };
      default:
        return { width: 512, height: 512 };
    }
  }

  switch (ar) {
    case "16:9":
      return { width: 832, height: 480 };
    case "9:16":
      return { width: 480, height: 832 };
    case "4:3":
      return { width: 640, height: 480 };
    default:
      return { width: 512, height: 512 };
  }
}

export function buildSpacePayload(params: {
  api: GradioApiInfoLike | null;
  endpoint: string | number;
  mode: "t2v" | "i2v";
  prompt: string;
  ar?: string;
  sourceImage?: ImageInput;
}): {
  payload: Record<string, unknown>;
  width: number;
  height: number;
} {
  const paramNames = getEndpointParamNames(params.api, params.endpoint);
  const stdDims = buildVideoDimensions(params.ar, "standard");
  const uiDims = buildVideoDimensions(params.ar, "ui");

  // Fallback for Spaces where view_api() metadata was unavailable.
  if (paramNames.length === 0) {
    const fallbackPayload: Record<string, unknown> = {
      prompt: params.prompt,
      width: stdDims.width,
      height: stdDims.height,
    };
    if (params.mode === "i2v" && params.sourceImage) {
      const buf = Buffer.from(params.sourceImage.base64, "base64");
      fallbackPayload.image = handle_file(
        new Blob([buf], { type: params.sourceImage.mimeType })
      );
    }
    return {
      payload: fallbackPayload,
      width: stdDims.width,
      height: stdDims.height,
    };
  }

  const payload: Record<string, unknown> = {};
  const promptKey = findPromptParamName(paramNames);
  if (promptKey) {
    payload[promptKey] = params.prompt;
  }

  if (params.mode === "i2v" && params.sourceImage) {
    const imageKey = findImageParamName(paramNames);
    if (!imageKey) {
      throw new ProviderError({
        provider: "hf-zerogpu",
        code: "UNAVAILABLE",
        status: 502,
        message:
          "Selected HF Space endpoint does not accept an input image for /animate.",
        retryable: true,
      });
    }
    const buf = Buffer.from(params.sourceImage.base64, "base64");
    payload[imageKey] = handle_file(
      new Blob([buf], { type: params.sourceImage.mimeType })
    );
  }

  let outputWidth = stdDims.width;
  let outputHeight = stdDims.height;

  if (paramNames.includes("width") && paramNames.includes("height")) {
    payload.width = stdDims.width;
    payload.height = stdDims.height;
  } else if (
    paramNames.includes("width_ui") &&
    paramNames.includes("height_ui")
  ) {
    payload.width_ui = uiDims.width;
    payload.height_ui = uiDims.height;
    outputWidth = uiDims.width;
    outputHeight = uiDims.height;
  }

  if (paramNames.includes("mode")) {
    payload.mode =
      params.mode === "i2v" ? "image-to-video" : "text-to-video";
  }

  return { payload, width: outputWidth, height: outputHeight };
}

function getConfiguredSpaces(mode: "t2v" | "i2v"): string[] {
  const raw =
    mode === "i2v"
      ? process.env.HF_VIDEO_I2V_SPACES
      : process.env.HF_VIDEO_T2V_SPACES;
  const parsed = raw
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (parsed && parsed.length > 0) return parsed;
  return mode === "i2v" ? DEFAULT_I2V_SPACES : DEFAULT_T2V_SPACES;
}

function videoCancelledError(): ProviderError {
  return new ProviderError({
    provider: "hf-zerogpu",
    code: "CANCELLED",
    status: 499,
    message: "Video generation cancelled.",
    retryable: false,
  });
}

function videoTimeoutError(spaceId: string): ProviderError {
  return new ProviderError({
    provider: "hf-zerogpu",
    code: "TIMEOUT",
    status: 504,
    message: `${spaceId} timed out after 10 minutes.`,
    retryable: true,
  });
}

export const hfVideoAdapter: VideoProviderAdapter = {
  id: "hf-zerogpu",
  adminPoolEligible: true,

  getModel(mode: "t2v" | "i2v") {
    return getConfiguredSpaces(mode)[0];
  },

  async generateVideo(
    req: VideoGenerateRequest,
    cred: AdapterCredential
  ): Promise<VideoGenerateResult> {
    const token = cred.apiKey ?? process.env.HF_TOKEN?.trim();
    const configuredSpaces = getConfiguredSpaces(req.mode);
    const overrideSpace = sanitizeHfSpaceId(req.model);
    const spaces = overrideSpace
      ? [
          overrideSpace,
          ...configuredSpaces.filter((s) => s !== overrideSpace),
        ]
      : configuredSpaces;
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    const failureReasons: string[] = [];
    let lastError: ProviderError | null = null;

    for (const spaceId of spaces) {
      const startMs = Date.now();
      let client: Client | null = null;
      let activeJob: ReturnType<Client["submit"]> | null = null;
      const spaceController = new AbortController();
      let timedOut = false;

      const cancelActiveSpaceWork = () => {
        const job = activeJob;
        activeJob = null;
        if (job) {
          void job.return().catch(() => {});
          void job.cancel().catch(() => {});
        }
        client?.close();
      };

      const onExternalAbort = () => {
        spaceController.abort(req.signal?.reason ?? abortError());
        cancelActiveSpaceWork();
      };

      const spaceTimer = setTimeout(() => {
        timedOut = true;
        spaceController.abort(
          new DOMException("HF ZeroGPU space timed out", "TimeoutError")
        );
        cancelActiveSpaceWork();
      }, HF_VIDEO_TIMEOUT_MS);

      try {
        if (req.signal?.aborted) {
          throw videoCancelledError();
        }
        req.signal?.addEventListener("abort", onExternalAbort, { once: true });

        await req.onProgress?.({
          model: spaceId,
          message: `Connecting to ${spaceId}...`,
        });

        client = await connectGradioSpace(
          spaceId,
          token,
          spaceController.signal
        );
        if (req.signal?.aborted) {
          throw videoCancelledError();
        }
        if (timedOut) {
          throw videoTimeoutError(spaceId);
        }

        let api: GradioApiInfoLike | null = null;
        try {
          api = (await withAbort(
            client.view_api(),
            spaceController.signal
          )) as GradioApiInfoLike;
        } catch {
          if (req.signal?.aborted) {
            throw videoCancelledError();
          }
          if (timedOut) {
            throw videoTimeoutError(spaceId);
          }
          api = null;
        }

        const endpoint = selectVideoEndpoint(api, req.mode);
        const { payload, width, height } = buildSpacePayload({
          api,
          endpoint,
          mode: req.mode,
          prompt,
          ar: req.flags?.ar,
          sourceImage: req.sourceImage,
        });

        if (req.signal?.aborted) {
          throw videoCancelledError();
        }
        if (timedOut) {
          throw videoTimeoutError(spaceId);
        }

        const job = client.submit(endpoint, payload);
        activeJob = job;
        if (req.signal?.aborted) {
          cancelActiveSpaceWork();
          throw videoCancelledError();
        }
        if (timedOut) {
          cancelActiveSpaceWork();
          throw videoTimeoutError(spaceId);
        }

        let outputData: unknown = null;

        for await (const event of job) {
          if (req.signal?.aborted) {
            throw videoCancelledError();
          }
          if (timedOut) {
            throw videoTimeoutError(spaceId);
          }
          if (event.type === "status") {
            if (event.stage === "error") {
              throw new ProviderError({
                provider: "hf-zerogpu",
                code: "UNAVAILABLE",
                status: 503,
                message:
                  typeof event.message === "string"
                    ? event.message
                    : `${spaceId} returned an execution error.`,
                retryable: true,
              });
            }

            await req.onProgress?.({
              model: spaceId,
              queuePosition:
                typeof event.position === "number" ? event.position : null,
              message:
                typeof event.position === "number"
                  ? `ZeroGPU queue position #${event.position} (${spaceId})`
                  : event.stage === "generating"
                    ? `Generating video on ${spaceId}...`
                    : `Queued on ${spaceId}...`,
            });
          } else if (event.type === "data") {
            outputData = event.data;
          }
        }

        if (req.signal?.aborted) {
          throw videoCancelledError();
        }
        if (timedOut) {
          throw videoTimeoutError(spaceId);
        }

        const videoUrl = extractGradioFileUrl(outputData);
        if (!videoUrl) {
          throw new ProviderError({
            provider: "hf-zerogpu",
            code: "UNAVAILABLE",
            status: 502,
            message: `${spaceId} completed without a video URL.`,
            retryable: true,
          });
        }

        const downloaded = await fetchMediaBuffer(
          videoUrl,
          token,
          120_000,
          spaceController.signal,
          MAX_PROVIDER_VIDEO_BYTES
        );
        const validatedMime = validateVideoPayload(
          downloaded.buffer,
          downloaded.mimeType
        );
        if (!validatedMime) {
          throw new ProviderError({
            provider: "hf-zerogpu",
            code: "UNAVAILABLE",
            status: 502,
            message: `${spaceId} returned an invalid or empty video payload.`,
            retryable: true,
          });
        }
        const elapsedSec = Math.max(1, (Date.now() - startMs) / 1000);

        return {
          buffer: downloaded.buffer,
          mimeType: validatedMime,
          width,
          height,
          durationSec: 4,
          provider: "hf-zerogpu",
          model: spaceId,
          unitsUsed: Math.round(elapsedSec * 10) / 10,
          unitType: "seconds",
        };
      } catch (error) {
        if (req.signal?.aborted) {
          throw videoCancelledError();
        }
        const safeErr = timedOut
          ? videoTimeoutError(spaceId)
          : toSafeProviderError("hf-zerogpu", error, [token]);
        if (safeErr.code === "CANCELLED") {
          throw safeErr;
        }
        lastError = safeErr;
        failureReasons.push(`${spaceId}: ${safeErr.message}`);
        // Always continue to the next configured Space on Space-level errors (404, runtime error, timeout, etc.).
      } finally {
        clearTimeout(spaceTimer);
        req.signal?.removeEventListener("abort", onExternalAbort);
        activeJob = null;
        client?.close();
      }
    }

    throw new ProviderError({
      provider: "hf-zerogpu",
      code: lastError?.code ?? "UNAVAILABLE",
      status: lastError?.status ?? 503,
      message:
        failureReasons.length > 0
          ? `All configured HF ZeroGPU video Spaces failed (${failureReasons.join(" | ")}).`
          : "All configured HF ZeroGPU video spaces failed.",
      retryable: true,
    });
  },
};
