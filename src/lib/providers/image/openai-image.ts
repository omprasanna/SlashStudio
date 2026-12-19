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
import { applyStylePreset, normalizeImageMimeType } from "./utils";

const OPENAI_IMAGE_MODEL = "gpt-image-1";

function resolveOpenAIImageDimensions(ar?: string): {
  size: "1536x1024" | "1024x1536" | "1024x1024";
  width: number;
  height: number;
} {
  if (ar === "16:9") {
    return { size: "1536x1024", width: 1536, height: 1024 };
  }
  if (ar === "9:16") {
    return { size: "1024x1536", width: 1024, height: 1536 };
  }
  return { size: "1024x1024", width: 1024, height: 1024 };
}

export const openaiImageAdapter: ImageProviderAdapter = {
  id: "openai",
  adminPoolEligible: false,

  getModel() {
    return OPENAI_IMAGE_MODEL;
  },

  async generateImage(
    req: ImageGenerateRequest,
    cred: AdapterCredential
  ): Promise<ImageGenerateResult> {
    if (!cred.isByok || !cred.apiKey) {
      throw new ProviderError({
        provider: "openai",
        code: "UNCONFIGURED",
        message: "OpenAI image adapter requires a BYOK API key.",
        retryable: false,
      });
    }

    const model = sanitizeModelId(req.model) ?? OPENAI_IMAGE_MODEL;
    const { size, width, height } = resolveOpenAIImageDimensions(req.flags?.ar);
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    try {
      const response = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cred.apiKey}`,
        },
        body: JSON.stringify({
          model,
          prompt,
          size,
        }),
        signal: requestSignal(60_000, req.signal),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw toSafeProviderError(
          "openai",
          { status: response.status, message: text || `HTTP ${response.status}` },
          [cred.apiKey]
        );
      }

      const json = (await response.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      const entry = json.data?.[0];

      let buffer: Buffer;
      let mimeType = "image/png";
      if (entry?.b64_json) {
        buffer = Buffer.from(entry.b64_json, "base64");
        mimeType = detectImageMimeFromMagicBytes(buffer) ?? "image/png";
      } else if (entry?.url) {
        const imgRes = await safeFetchMedia(entry.url, {
          provider: "openai",
          signal: requestSignal(30_000, req.signal),
        });
        if (!imgRes.ok) {
          await imgRes.body?.cancel().catch(() => {});
          throw new ProviderError({
            provider: "openai",
            code: "UNAVAILABLE",
            status: imgRes.status,
            message: "Failed to download image from OpenAI.",
            retryable: true,
          });
        }
        buffer = await readResponseBufferWithLimit(
          imgRes,
          MAX_PROVIDER_IMAGE_BYTES,
          "openai"
        );
        mimeType =
          detectImageMimeFromMagicBytes(buffer) ??
          normalizeImageMimeType(imgRes.headers.get("content-type"));
      } else {
        throw new ProviderError({
          provider: "openai",
          code: "UNAVAILABLE",
          status: 502,
          message: "OpenAI returned no image payload.",
          retryable: true,
        });
      }

      if (buffer.length === 0) {
        throw new ProviderError({
          provider: "openai",
          code: "UNAVAILABLE",
          status: 502,
          message: "OpenAI returned an empty image.",
          retryable: true,
        });
      }

      return {
        buffer,
        mimeType,
        width,
        height,
        provider: "openai",
        model,
        unitsUsed: 1,
        unitType: "requests",
      };
    } catch (error) {
      throw toSafeProviderError("openai", error, [cred.apiKey]);
    }
  },
};
