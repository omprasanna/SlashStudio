import { detectImageMimeFromMagicBytes } from "@/lib/media/validation";
import { requestSignal } from "../abort";
import {
  MAX_PROVIDER_IMAGE_BYTES,
  readResponseBufferWithLimit,
} from "../network";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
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

const DEFAULT_CLOUDFLARE_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";

function getModel(): string {
  return (
    process.env.CLOUDFLARE_IMAGE_MODEL?.trim() || DEFAULT_CLOUDFLARE_IMAGE_MODEL
  );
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

    const model = getModel();
    const { width, height } = aspectRatioToDimensions(req.flags?.ar);
    const steps = req.flags?.steps === 8 ? 8 : 4;
    const prompt = applyStylePreset(req.prompt, req.flags?.style);

    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      accountId
    )}/ai/run/${model}`;

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          prompt,
          steps,
          width,
          height,
        }),
        signal: requestSignal(60_000, req.signal),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw toSafeProviderError(
          "cloudflare",
          { status: response.status, message: text || `HTTP ${response.status}` },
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
