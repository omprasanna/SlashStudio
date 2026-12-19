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
  type AspectRatio,
  type ImageGenerateRequest,
  type ImageGenerateResult,
  type ImageProviderAdapter,
} from "../types";
import { applyStylePreset, normalizeImageMimeType } from "./utils";

const DEFAULT_CLOUDFLARE_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";

function getModel(): string {
  return (
    process.env.CLOUDFLARE_IMAGE_MODEL?.trim() || DEFAULT_CLOUDFLARE_IMAGE_MODEL
  );
}

function isFlux1SchnellModel(model: string): boolean {
  return /flux[-_.]?1[-_.]?schnell/i.test(model);
}

function isFlux2Model(model: string): boolean {
  return /flux[-_.]?2/i.test(model);
}

/**
 * Cloudflare Workers AI image models enforce a <= 1024px edge cap (multiples of 64).
 */
function cloudflareAspectRatioToDimensions(ar?: AspectRatio): {
  width: number;
  height: number;
} {
  switch (ar) {
    case "16:9":
      return { width: 1024, height: 576 };
    case "9:16":
      return { width: 576, height: 1024 };
    case "4:3":
      return { width: 1024, height: 768 };
    case "1:1":
    default:
      return { width: 1024, height: 1024 };
  }
}

function extractCloudflareErrorMessage(rawText: string, status: number): string {
  if (!rawText) return `HTTP ${status}`;
  try {
    const parsed = JSON.parse(rawText) as {
      errors?: Array<{ code?: number; message?: string }>;
      messages?: Array<{ message?: string }>;
    };
    const err = parsed.errors?.[0];
    if (err?.message) {
      return err.code ? `${err.message} (code ${err.code})` : err.message;
    }
    const msg = parsed.messages?.[0]?.message;
    if (msg) return msg;
  } catch {
    // Non-JSON response body; fall through to raw text snippet.
  }
  return rawText.slice(0, 400);
}

export const cloudflareImageAdapter: ImageProviderAdapter = {
  id: "cloudflare",
  adminPoolEligible: true,

  getModel,

  async generateImage(
    req: ImageGenerateRequest,
    cred: AdapterCredential
  ): Promise<ImageGenerateResult> {
    const apiKey = cred.apiKey ?? process.env.CLOUDFLARE_API_TOKEN?.trim();
    const accountId =
      cred.accountId ?? process.env.CLOUDFLARE_ACCOUNT_ID?.trim();

    if (!apiKey || !accountId) {
      throw new ProviderError({
        provider: "cloudflare",
        code: "UNCONFIGURED",
        message: "Cloudflare Workers AI token or account ID is not configured.",
        retryable: true,
      });
    }

    const model = sanitizeModelId(req.model) ?? getModel();
    const flux1Schnell = isFlux1SchnellModel(model);
    const flux2 = isFlux2Model(model);
    const steps = req.flags?.steps === 8 ? 8 : 4;
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    const { width, height } = flux1Schnell
      ? { width: 1024, height: 1024 }
      : cloudflareAspectRatioToDimensions(req.flags?.ar);

    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      accountId
    )}/ai/run/${model}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
    };
    let body: BodyInit;

    if (flux2) {
      // FLUX.2 models on Workers AI require multipart/form-data (let fetch set boundary).
      const form = new FormData();
      form.append("prompt", prompt);
      form.append("steps", String(steps));
      form.append("width", String(width));
      form.append("height", String(height));
      body = form;
    } else if (flux1Schnell) {
      // FLUX.1 schnell strictly accepts { prompt, steps } (fixed 1024x1024 output).
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({
        prompt,
        steps,
      });
    } else {
      // Other Workers AI image models (e.g. SDXL) use num_steps + clamped <= 1024px dims.
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({
        prompt,
        num_steps: steps,
        width,
        height,
      });
    }

    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body,
        signal: requestSignal(60_000, req.signal),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        const errorMessage = extractCloudflareErrorMessage(text, response.status);
        throw toSafeProviderError(
          "cloudflare",
          Object.assign(new Error(errorMessage), { status: response.status }),
          [apiKey, accountId]
        );
      }

      const contentType = response.headers.get("content-type") ?? "";
      let buffer: Buffer;
      let mimeType = "image/png";

      if (contentType.includes("application/json")) {
        const json = (await response.json()) as {
          success?: boolean;
          result?: { image?: string };
          errors?: Array<{ message?: string }>;
        };
        const base64 = json.result?.image;
        if (!base64) {
          throw new ProviderError({
            provider: "cloudflare",
            code: "UNAVAILABLE",
            status: 502,
            message:
              json.errors?.[0]?.message ||
              "Cloudflare returned no image payload.",
            retryable: true,
          });
        }
        buffer = Buffer.from(base64, "base64");
        mimeType = detectImageMimeFromMagicBytes(buffer) ?? "image/png";
      } else {
        buffer = await readResponseBufferWithLimit(
          response,
          MAX_PROVIDER_IMAGE_BYTES,
          "cloudflare"
        );
        mimeType =
          detectImageMimeFromMagicBytes(buffer) ??
          normalizeImageMimeType(contentType);
      }

      if (buffer.length === 0) {
        throw new ProviderError({
          provider: "cloudflare",
          code: "UNAVAILABLE",
          status: 502,
          message: "Cloudflare returned an empty image.",
          retryable: true,
        });
      }

      return {
        buffer,
        mimeType,
        width,
        height,
        provider: "cloudflare",
        model,
        unitsUsed: steps === 8 ? 110 : 60,
        unitType: "neurons",
      };
    } catch (error) {
      throw toSafeProviderError("cloudflare", error, [apiKey, accountId]);
    }
  },
};
