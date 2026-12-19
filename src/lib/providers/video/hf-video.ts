import { handle_file, type Client } from "@gradio/client";
import { validateVideoPayload } from "@/lib/media/validation";
import { abortError, withAbort } from "../abort";
import {
  connectGradioSpace,
  extractGradioFileUrl,
  fetchMediaBuffer,
  resolveEndpointName,
} from "../gradio-helper";
import { applyStylePreset } from "../image/utils";
import { MAX_PROVIDER_VIDEO_BYTES } from "../network";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
  type AdapterCredential,
  type VideoGenerateRequest,
  type VideoGenerateResult,
  type VideoProviderAdapter,
} from "../types";

const DEFAULT_T2V_SPACES = ["Wan-AI/Wan2.1", "Lightricks/LTX-Video"];
const DEFAULT_I2V_SPACES = ["Wan-AI/Wan2.1", "Lightricks/LTX-Video"];
const HF_VIDEO_TIMEOUT_MS = 10 * 60 * 1000;

async function resolveImageParamKey(
  client: Client,
  endpoint: string | number,
  signal: AbortSignal
): Promise<string> {
  if (signal.aborted) {
    throw abortError();
  }
  if (typeof endpoint !== "string") return "image";
  try {
    const api = await withAbort(client.view_api(), signal);
    const meta = api.named_endpoints?.[endpoint] as
      | { parameters?: Array<{ parameter_name?: string }> }
      | undefined;
    const names = (meta?.parameters ?? [])
      .map((p) => p.parameter_name)
      .filter((n): n is string => typeof n === "string");
    if (names.includes("input_image") && !names.includes("image")) {
      return "input_image";
    }
    if (names.includes("image")) {
      return "image";
    }
    const imageLike = names.find((n) => n.toLowerCase().includes("image"));
    if (imageLike) return imageLike;
  } catch {
    if (signal.aborted) {
      throw abortError();
    }
  }
  return "image";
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

function buildVideoDimensions(ar?: string): { width: number; height: number } {
  switch (ar) {
    case "16:9":
      return { width: 832, height: 480 };
    case "9:16":
      return { width: 480, height: 832 };
    case "4:3":
      return { width: 768, height: 576 };
    default:
      return { width: 640, height: 640 };
  }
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
    const spaces = getConfiguredSpaces(req.mode);
    const prompt = applyStylePreset(req.prompt, req.flags?.style);
    const { width, height } = buildVideoDimensions(req.flags?.ar);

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

        const endpoint = await resolveEndpointName(
          client,
          [
            req.mode === "i2v" ? "/image_to_video" : "/text_to_video",
            "/generate",
            "/infer",
            "/predict",
          ],
          spaceController.signal
        );

        if (req.signal?.aborted) {
          throw videoCancelledError();
        }
        if (timedOut) {
          throw videoTimeoutError(spaceId);
        }

        const payload: Record<string, unknown> = {
          prompt,
          width,
          height,
        };

        if (req.mode === "i2v" && req.sourceImage) {
          const imageKey = await resolveImageParamKey(
            client,
            endpoint,
            spaceController.signal
          );
          const buf = Buffer.from(req.sourceImage.base64, "base64");
          const blob = new Blob([buf], { type: req.sourceImage.mimeType });
          payload[imageKey] = handle_file(blob);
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
        lastError = timedOut
          ? videoTimeoutError(spaceId)
          : toSafeProviderError("hf-zerogpu", error, [token]);
        if (!lastError.retryable) {
          throw lastError;
        }
      } finally {
        clearTimeout(spaceTimer);
        req.signal?.removeEventListener("abort", onExternalAbort);
        activeJob = null;
        client?.close();
      }
    }

    throw (
      lastError ??
      new ProviderError({
        provider: "hf-zerogpu",
        code: "UNAVAILABLE",
        status: 503,
        message: "All configured HF ZeroGPU video spaces failed.",
        retryable: true,
      })
    );
  },
};
