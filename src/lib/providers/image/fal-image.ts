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

const FAL_IMAGE_MODEL = "fal-ai/flux/schnell";

export const falImageAdapter: ImageProviderAdapter = {
  id: "fal",
  adminPoolEligible: false,

  getModel() {
    return FAL_IMAGE_MODEL;
  },

  async generateImage(
    req: ImageGenerateRequest,
    cred: AdapterCredential
  ): Promise<ImageGenerateResult> {
    if (!cred.isByok || !cred.apiKey) {
      throw new ProviderError({
        provider: "fal",
        code: "UNCONFIGURED",
        message: "Fal.ai adapter requires a BYOK API key.",
        retryable: false,
      });
    }

    const model = sanitizeModelId(req.model) ?? FAL_IMAGE_MODEL;
    const { width, height } = aspectRatioToDimensions(req.flags?.ar);
    const steps = req.flags?.steps === 8 ? 8 : 4;
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    try {
      const response = await fetch(`https://fal.run/${model}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Key ${cred.apiKey}`,
        },
        body: JSON.stringify({
          prompt,
          image_size: { width, height },
          num_inference_steps: steps,
        }),
        signal: requestSignal(60_000, req.signal),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw toSafeProviderError(
          "fal",
          { status: response.status, message: text || `HTTP ${response.status}` },
          [cred.apiKey]
        );
      }

      const json = (await response.json()) as {
        images?: Array<{ url?: string; content_type?: string }>;
      };
      const imageUrl = json.images?.[0]?.url;
      if (!imageUrl) {
        throw new ProviderError({
          provider: "fal",
          code: "UNAVAILABLE",
          status: 502,
          message: "Fal.ai returned no image URL.",
          retryable: true,
        });
      }

      const imgRes = await safeFetchMedia(imageUrl, {
        provider: "fal",
        signal: requestSignal(30_000, req.signal),
      });
      if (!imgRes.ok) {
        await imgRes.body?.cancel().catch(() => {});
        throw new ProviderError({
          provider: "fal",
          code: "UNAVAILABLE",
          status: imgRes.status,
          message: "Failed to download image from Fal.ai.",
          retryable: true,
        });
      }

      const buffer = await readResponseBufferWithLimit(
        imgRes,
        MAX_PROVIDER_IMAGE_BYTES,
        "fal"
      );
      if (buffer.length === 0) {
        throw new ProviderError({
          provider: "fal",
          code: "UNAVAILABLE",
          status: 502,
          message: "Fal.ai returned an empty image.",
          retryable: true,
        });
      }
      return {
        buffer,
        mimeType:
          detectImageMimeFromMagicBytes(buffer) ??
          normalizeImageMimeType(
            json.images?.[0]?.content_type ?? imgRes.headers.get("content-type")
          ),
        width,
        height,
        provider: "fal",
        model,
        unitsUsed: 1,
        unitType: "requests",
      };
    } catch (error) {
      throw toSafeProviderError("fal", error, [cred.apiKey]);
    }
  },
};
