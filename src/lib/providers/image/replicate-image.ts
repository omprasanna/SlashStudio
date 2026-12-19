import { detectImageMimeFromMagicBytes } from "@/lib/media/validation";
import { requestSignal } from "../abort";
import {
  MAX_PROVIDER_IMAGE_BYTES,
  readResponseBufferWithLimit,
  safeFetchMedia,
} from "../network";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
  sanitizeModelId,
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

const REPLICATE_IMAGE_MODEL = "black-forest-labs/flux-schnell";

export const replicateImageAdapter: ImageProviderAdapter = {
  id: "replicate",
  adminPoolEligible: false,

  getModel() {
    return REPLICATE_IMAGE_MODEL;
  },

  async generateImage(
    req: ImageGenerateRequest,
    cred: AdapterCredential
  ): Promise<ImageGenerateResult> {
    if (!cred.isByok || !cred.apiKey) {
      throw new ProviderError({
        provider: "replicate",
        code: "UNCONFIGURED",
        message: "Replicate adapter requires a BYOK API key.",
        retryable: false,
      });
    }

    const model = sanitizeModelId(req.model) ?? REPLICATE_IMAGE_MODEL;
    const { width, height } = aspectRatioToDimensions(req.flags?.ar);
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    try {
      const response = await fetch(
        `https://api.replicate.com/v1/models/${model}/predictions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cred.apiKey}`,
            Prefer: "wait=60",
          },
          body: JSON.stringify({
            input: {
              prompt,
              aspect_ratio: req.flags?.ar ?? "1:1",
              output_format: "webp",
            },
          }),
          signal: requestSignal(70_000, req.signal),
        }
      );

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw toSafeProviderError(
          "replicate",
          { status: response.status, message: text || `HTTP ${response.status}` },
          [cred.apiKey]
        );
      }

      const json = (await response.json()) as {
        output?: string | string[];
      };
      const imageUrl = Array.isArray(json.output)
        ? json.output[0]
        : json.output;

      if (!imageUrl || typeof imageUrl !== "string") {
        throw new ProviderError({
          provider: "replicate",
          code: "UNAVAILABLE",
          status: 502,
          message: "Replicate returned no image output URL.",
          retryable: true,
        });
      }

      const imgRes = await safeFetchMedia(imageUrl, {
        provider: "replicate",
        signal: requestSignal(30_000, req.signal),
      });
      if (!imgRes.ok) {
        await imgRes.body?.cancel().catch(() => {});
        throw new ProviderError({
          provider: "replicate",
          code: "UNAVAILABLE",
          status: imgRes.status,
          message: "Failed to download image from Replicate.",
          retryable: true,
        });
      }

      const buffer = await readResponseBufferWithLimit(
        imgRes,
        MAX_PROVIDER_IMAGE_BYTES,
        "replicate"
      );
      if (buffer.length === 0) {
        throw new ProviderError({
          provider: "replicate",
          code: "UNAVAILABLE",
          status: 502,
          message: "Replicate returned an empty image.",
          retryable: true,
        });
      }
      return {
        buffer,
        mimeType:
          detectImageMimeFromMagicBytes(buffer) ??
          normalizeImageMimeType(imgRes.headers.get("content-type")),
        width,
        height,
        provider: "replicate",
        model,
        unitsUsed: 1,
        unitType: "requests",
      };
    } catch (error) {
      throw toSafeProviderError("replicate", error, [cred.apiKey]);
    }
  },
};
