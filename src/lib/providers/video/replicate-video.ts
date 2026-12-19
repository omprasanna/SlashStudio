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

const REPLICATE_T2V_MODEL = "wan-video/wan-2.1-t2v-480p";
const REPLICATE_I2V_MODEL = "wan-video/wan-2.1-i2v-480p";
const REPLICATE_ALLOWED_AUTH_HOSTS: ReadonlyArray<string> = [
  "api.replicate.com",
];

function replicateHttpError(status: number, context: string): ProviderError {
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
    provider: "replicate",
    code,
    status,
    retryable: code === "RATE_LIMIT" || code === "UNAVAILABLE",
    message: `Replicate ${context} failed (HTTP ${status}).`,
  });
}

export const replicateVideoAdapter: VideoProviderAdapter = {
  id: "replicate",
  adminPoolEligible: false,

  getModel(mode: "t2v" | "i2v") {
    return mode === "i2v" ? REPLICATE_I2V_MODEL : REPLICATE_T2V_MODEL;
  },

  async generateVideo(
    req: VideoGenerateRequest,
    cred: AdapterCredential
  ): Promise<VideoGenerateResult> {
    if (!cred.isByok || !cred.apiKey) {
      throw new ProviderError({
        provider: "replicate",
        code: "UNCONFIGURED",
        message: "Replicate video adapter requires a BYOK API key.",
        retryable: false,
      });
    }

    const model = sanitizeModelId(req.model) ?? this.getModel(req.mode);
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    try {
      const input: Record<string, unknown> = { prompt };
      if (req.mode === "i2v" && req.sourceImage) {
        input.image = `data:${req.sourceImage.mimeType};base64,${req.sourceImage.base64}`;
      }

      const createRes = await fetch(
        `https://api.replicate.com/v1/models/${model}/predictions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cred.apiKey}`,
          },
          body: JSON.stringify({ input }),
          signal: requestSignal(30_000, req.signal),
        }
      );

      if (!createRes.ok) {
        const text = await createRes.text().catch(() => "");
        throw toSafeProviderError(
          "replicate",
          { status: createRes.status, message: text || `HTTP ${createRes.status}` },
          [cred.apiKey]
        );
      }

      let prediction = (await createRes.json()) as {
        status?: string;
        output?: string | string[];
        error?: string;
        urls?: { get?: string };
      };

      const pollUrl = prediction.urls?.get
        ? assertAllowedProviderUrl(
            prediction.urls.get,
            REPLICATE_ALLOWED_AUTH_HOSTS,
            "replicate"
          ).toString()
        : null;
      const deadline = Date.now() + 10 * 60 * 1000;

      while (
        pollUrl &&
        prediction.status !== "succeeded" &&
        prediction.status !== "failed" &&
        prediction.status !== "canceled" &&
        Date.now() < deadline
      ) {
        await req.onProgress?.({
          model,
          message: `Replicate status: ${prediction.status ?? "processing"}`,
        });
        await abortableSleep(3000, req.signal);
        const pollRes = await fetch(pollUrl, {
          headers: { Authorization: `Bearer ${cred.apiKey}` },
          redirect: "error",
          signal: requestSignal(15_000, req.signal),
        });
        if (!pollRes.ok) {
          await pollRes.body?.cancel().catch(() => {});
          throw replicateHttpError(pollRes.status, "status request");
        }
        prediction = (await pollRes.json()) as typeof prediction;
      }

      if (prediction.status !== "succeeded") {
        const timedOut =
          prediction.status !== "failed" &&
          prediction.status !== "canceled" &&
          Date.now() >= deadline;
        throw new ProviderError({
          provider: "replicate",
          code: timedOut ? "TIMEOUT" : "UNAVAILABLE",
          status: timedOut ? 504 : 502,
          message: timedOut
            ? "Replicate video generation timed out."
            : prediction.error || "Replicate video generation failed.",
          retryable: true,
        });
      }

      const videoUrl = Array.isArray(prediction.output)
        ? prediction.output[0]
        : prediction.output;

      if (!videoUrl || typeof videoUrl !== "string") {
        throw new ProviderError({
          provider: "replicate",
          code: "UNAVAILABLE",
          status: 502,
          message: "Replicate returned no video URL.",
          retryable: true,
        });
      }

      const vidRes = await safeFetchMedia(videoUrl, {
        provider: "replicate",
        signal: requestSignal(120_000, req.signal),
      });
      if (!vidRes.ok) {
        await vidRes.body?.cancel().catch(() => {});
        throw replicateHttpError(vidRes.status, "video download");
      }
      const buffer = await readResponseBufferWithLimit(
        vidRes,
        MAX_PROVIDER_VIDEO_BYTES,
        "replicate"
      );
      const validatedMime = validateVideoPayload(
        buffer,
        vidRes.headers.get("content-type")
      );
      if (!validatedMime) {
        throw new ProviderError({
          provider: "replicate",
          code: "UNAVAILABLE",
          status: 502,
          message: "Replicate returned an invalid or empty video payload.",
          retryable: true,
        });
      }

      return {
        buffer,
        mimeType: validatedMime,
        width: null,
        height: null,
        durationSec: 5,
        provider: "replicate",
        model,
        unitsUsed: 1,
        unitType: "requests",
      };
    } catch (error) {
      if (req.signal?.aborted) {
        throw new ProviderError({
          provider: "replicate",
          code: "CANCELLED",
          status: 499,
          message: "Replicate video generation cancelled.",
          retryable: false,
        });
      }
      throw toSafeProviderError("replicate", error, [cred.apiKey]);
    }
  },
};
