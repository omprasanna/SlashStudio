import type { Client } from "@gradio/client";
import { detectImageMimeFromMagicBytes } from "@/lib/media/validation";
import { abortError, requestSignal, withAbort } from "../abort";
import {
  connectGradioSpace,
  extractGradioFileUrl,
  fetchMediaBuffer,
  resolveEndpointName,
} from "../gradio-helper";
import { MAX_PROVIDER_IMAGE_BYTES } from "../network";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
  sanitizeHfSpaceId,
  type AdapterCredential,
  type ImageGenerateRequest,
  type ImageGenerateResult,
  type ImageProviderAdapter,
} from "../types";
import {
  applyStylePreset,
  aspectRatioToDimensions,
  normalizeImageMimeType,
} from "./utils";

const DEFAULT_HF_IMAGE_SPACE = "black-forest-labs/FLUX.1-schnell";
const HF_IMAGE_TIMEOUT_MS = 90_000;

function getSpaceId(): string {
  return process.env.HF_IMAGE_SPACE_ID?.trim() || DEFAULT_HF_IMAGE_SPACE;
}

export const hfImageAdapter: ImageProviderAdapter = {
  id: "hf-zerogpu",
  adminPoolEligible: true,

  getModel: getSpaceId,

  async generateImage(
    req: ImageGenerateRequest,
    cred: AdapterCredential
  ): Promise<ImageGenerateResult> {
    const token = cred.apiKey ?? process.env.HF_TOKEN?.trim();
    const spaceId = sanitizeHfSpaceId(req.model) ?? getSpaceId();
    const { width, height } = aspectRatioToDimensions(req.flags?.ar);
    const steps = req.flags?.steps === 8 ? 8 : 4;
    const prompt = applyStylePreset(req.prompt, req.flags?.style);
    const startMs = Date.now();
    const signal = requestSignal(HF_IMAGE_TIMEOUT_MS, req.signal);
    let client: Client | null = null;
    const onAbort = () => {
      client?.close();
    };
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      client = await connectGradioSpace(spaceId, token, signal);
      const endpoint = await resolveEndpointName(
        client,
        ["/infer", "/generate", "/predict"],
        signal
      );
      if (signal.aborted) {
        throw abortError();
      }

      const prediction = await withAbort(
        client.predict(endpoint, {
          prompt,
          seed: 0,
          randomize_seed: true,
          width,
          height,
          num_inference_steps: steps,
        }),
        signal
      );

      const fileUrl = extractGradioFileUrl(prediction.data);
      if (!fileUrl) {
        throw new ProviderError({
          provider: "hf-zerogpu",
          code: "UNAVAILABLE",
          status: 502,
          message: "HF ZeroGPU image space did not return an image URL.",
          retryable: true,
        });
      }

      const downloaded = await fetchMediaBuffer(
        fileUrl,
        token,
        60_000,
        signal,
        MAX_PROVIDER_IMAGE_BYTES
      );
      if (downloaded.buffer.length === 0) {
        throw new ProviderError({
          provider: "hf-zerogpu",
          code: "UNAVAILABLE",
          status: 502,
          message: "HF ZeroGPU image space returned an empty image.",
          retryable: true,
        });
      }
      const elapsedSec = Math.max(1, (Date.now() - startMs) / 1000);

      return {
        buffer: downloaded.buffer,
        mimeType:
          detectImageMimeFromMagicBytes(downloaded.buffer) ??
          normalizeImageMimeType(downloaded.mimeType),
        width,
        height,
        provider: "hf-zerogpu",
        model: spaceId,
        unitsUsed: Math.round(elapsedSec * 10) / 10,
        unitType: "seconds",
      };
    } catch (error) {
      if (req.signal?.aborted) {
        throw new ProviderError({
          provider: "hf-zerogpu",
          code: "CANCELLED",
          status: 499,
          message: "hf-zerogpu request cancelled.",
          retryable: false,
        });
      }
      if (signal.aborted) {
        throw new ProviderError({
          provider: "hf-zerogpu",
          code: "TIMEOUT",
          status: 504,
          message: "hf-zerogpu request timed out.",
          retryable: true,
        });
      }
      throw toSafeProviderError("hf-zerogpu", error, [token]);
    } finally {
      signal.removeEventListener("abort", onAbort);
      client?.close();
    }
  },
};
