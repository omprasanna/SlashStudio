import { validateVideoPayload } from "@/lib/media/validation";
import { abortableSleep, requestSignal } from "../abort";
import { applyStylePreset } from "../image/utils";
import {
  assertAllowedProviderUrl,
  MAX_PROVIDER_VIDEO_BYTES,
  readResponseBufferWithLimit,
  safeFetchMedia,
} from "../network";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
  sanitizeModelId,
  type AdapterCredential,
  type VideoGenerateRequest,
  type VideoGenerateResult,
  type VideoProviderAdapter,
} from "../types";

const FAL_T2V_MODEL = "fal-ai/wan/v2.2-a14b/text-to-video";
const FAL_I2V_MODEL = "fal-ai/wan/v2.2-a14b/image-to-video";
const FAL_ALLOWED_AUTH_HOSTS: ReadonlyArray<RegExp> = [
  /(^|\.)fal\.run$/i,
  /(^|\.)fal\.ai$/i,
];

function falHttpError(status: number, context: string): ProviderError {
  const code =
    status === 429
      ? "RATE_LIMIT"
      : status === 401
        ? "AUTH"
        : status >= 500 || status === 403 || status === 404
          ? "UNAVAILABLE"
          : status === 400 || status === 422
            ? "BAD_REQUEST"
            : "UNKNOWN";
  return new ProviderError({
    provider: "fal",
    code,
    status,
    retryable: code === "RATE_LIMIT" || code === "UNAVAILABLE",
    message: `Fal.ai ${context} failed (HTTP ${status}).`,
  });
}

export const falVideoAdapter: VideoProviderAdapter = {
  id: "fal",
  adminPoolEligible: false,

  getModel(mode: "t2v" | "i2v") {
    return mode === "i2v" ? FAL_I2V_MODEL : FAL_T2V_MODEL;
  },

  async generateVideo(
    req: VideoGenerateRequest,
    cred: AdapterCredential
  ): Promise<VideoGenerateResult> {
    if (!cred.isByok || !cred.apiKey) {
      throw new ProviderError({
        provider: "fal",
        code: "UNCONFIGURED",
        message: "Fal.ai video adapter requires a BYOK API key.",
        retryable: false,
      });
    }

    const model = sanitizeModelId(req.model) ?? this.getModel(req.mode);
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    try {
      const payload: Record<string, unknown> = {
        prompt,
        aspect_ratio: req.flags?.ar ?? "16:9",
      };

      if (req.mode === "i2v" && req.sourceImage) {
        payload.image_url = `data:${req.sourceImage.mimeType};base64,${req.sourceImage.base64}`;
      }

      const submitRes = await fetch(`https://queue.fal.run/${model}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Key ${cred.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: requestSignal(30_000, req.signal),
      });

      if (!submitRes.ok) {
        const text = await submitRes.text().catch(() => "");
        throw toSafeProviderError(
          "fal",
          { status: submitRes.status, message: text || `HTTP ${submitRes.status}` },
          [cred.apiKey]
        );
      }

      const queued = (await submitRes.json()) as {
        status_url?: string;
        response_url?: string;
      };
      if (!queued.status_url || !queued.response_url) {
        throw new ProviderError({
          provider: "fal",
          code: "UNAVAILABLE",
          status: 502,
          message: "Fal.ai queue did not return status URLs.",
          retryable: true,
        });
      }

      const statusUrl = assertAllowedProviderUrl(
        queued.status_url,
        FAL_ALLOWED_AUTH_HOSTS,
        "fal"
      ).toString();
      const responseUrl = assertAllowedProviderUrl(
        queued.response_url,
        FAL_ALLOWED_AUTH_HOSTS,
        "fal"
      ).toString();

      let completed = false;
      const deadline = Date.now() + 10 * 60 * 1000;
      while (Date.now() < deadline) {
        const statusRes = await fetch(statusUrl, {
          headers: { Authorization: `Key ${cred.apiKey}` },
          redirect: "error",
          signal: requestSignal(15_000, req.signal),
        });
        if (!statusRes.ok) {
          await statusRes.body?.cancel().catch(() => {});
          throw falHttpError(statusRes.status, "status request");
        }
        const statusJson = (await statusRes.json()) as {
          status?: string;
          queue_position?: number;
        };

        if (statusJson.status === "COMPLETED") {
          completed = true;
          break;
        }
        if (statusJson.status === "FAILED") {
          throw new ProviderError({
            provider: "fal",
            code: "UNAVAILABLE",
            status: 502,
            message: "Fal.ai video job failed.",
            retryable: true,
          });
        }

        await req.onProgress?.({
          model,
          queuePosition: statusJson.queue_position ?? null,
          message: `Fal.ai status: ${statusJson.status ?? "IN_QUEUE"}`,
        });

        await abortableSleep(3000, req.signal);
      }

      if (!completed) {
        throw new ProviderError({
          provider: "fal",
          code: "TIMEOUT",
          status: 504,
          message: "Fal.ai video generation timed out.",
          retryable: true,
        });
      }

      const resultRes = await fetch(responseUrl, {
        headers: { Authorization: `Key ${cred.apiKey}` },
        redirect: "error",
        signal: requestSignal(30_000, req.signal),
      });
      if (!resultRes.ok) {
        await resultRes.body?.cancel().catch(() => {});
        throw falHttpError(resultRes.status, "result request");
      }
      const resultJson = (await resultRes.json()) as {
        video?: { url?: string; content_type?: string };
      };
      const videoUrl = resultJson.video?.url;
      if (!videoUrl) {
        throw new ProviderError({
          provider: "fal",
          code: "UNAVAILABLE",
          status: 502,
          message: "Fal.ai completed without a video URL.",
          retryable: true,
        });
      }

      const vidRes = await safeFetchMedia(videoUrl, {
        provider: "fal",
        signal: requestSignal(120_000, req.signal),
      });
      if (!vidRes.ok) {
        await vidRes.body?.cancel().catch(() => {});
        throw falHttpError(vidRes.status, "video download");
      }
      const buffer = await readResponseBufferWithLimit(
        vidRes,
        MAX_PROVIDER_VIDEO_BYTES,
        "fal"
      );
      const validatedMime = validateVideoPayload(
        buffer,
        resultJson.video?.content_type ?? vidRes.headers.get("content-type")
      );
      if (!validatedMime) {
        throw new ProviderError({
          provider: "fal",
          code: "UNAVAILABLE",
          status: 502,
          message: "Fal.ai returned an invalid or empty video payload.",
          retryable: true,
        });
      }

      return {
        buffer,
        mimeType: validatedMime,
        width: null,
        height: null,
        durationSec: 5,
        provider: "fal",
        model,
        unitsUsed: 1,
        unitType: "requests",
      };
    } catch (error) {
      if (req.signal?.aborted) {
        throw new ProviderError({
          provider: "fal",
          code: "CANCELLED",
          status: 499,
          message: "Fal.ai video generation cancelled.",
          retryable: false,
        });
      }
      throw toSafeProviderError("fal", error, [cred.apiKey]);
    }
  },
};
