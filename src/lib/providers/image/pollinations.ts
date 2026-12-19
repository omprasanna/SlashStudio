import { detectImageMimeFromMagicBytes } from "@/lib/media/validation";
import { requestSignal } from "../abort";
import {
  MAX_PROVIDER_IMAGE_BYTES,
  readResponseBufferWithLimit,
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

const POLLINATIONS_MODEL = "flux";

export const pollinationsImageAdapter: ImageProviderAdapter = {
  id: "pollinations",
  adminPoolEligible: true,

  getModel() {
    return POLLINATIONS_MODEL;
  },

  async generateImage(
    req: ImageGenerateRequest,
    cred: AdapterCredential
  ): Promise<ImageGenerateResult> {
    const apiKey = cred.apiKey ?? process.env.POLLINATIONS_API_KEY?.trim();
    const model = sanitizeModelId(req.model) ?? POLLINATIONS_MODEL;
    const { width, height } = aspectRatioToDimensions(req.flags?.ar);
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(
      prompt
    )}?width=${width}&height=${height}&model=${encodeURIComponent(model)}&nologo=true`;

    try {
      const headers: Record<string, string> = {};
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const response = await fetch(url, {
        method: "GET",
        headers,
        signal: requestSignal(60_000, req.signal),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw toSafeProviderError(
          "pollinations",
          { status: response.status, message: text || `HTTP ${response.status}` },
          [apiKey]
        );
      }

      const buffer = await readResponseBufferWithLimit(
        response,
        MAX_PROVIDER_IMAGE_BYTES,
        "pollinations"
      );
      if (buffer.length === 0) {
        throw new ProviderError({
          provider: "pollinations",
          code: "UNAVAILABLE",
          status: 502,
          message: "Pollinations returned an empty image.",
          retryable: true,
        });
      }

      return {
        buffer,
        mimeType:
          detectImageMimeFromMagicBytes(buffer) ??
          normalizeImageMimeType(response.headers.get("content-type")),
        width,
        height,
        provider: "pollinations",
        model,
        unitsUsed: 1,
        unitType: "requests",
      };
    } catch (error) {
      throw toSafeProviderError("pollinations", error, [apiKey]);
    }
  },
};
