import {
  ProviderError,
  sanitizeModelId,
  type AdapterCredential,
  type TextGenerateRequest,
  type TextProviderAdapter,
} from "../types";
import {
  generateOpenAICompatibleText,
  streamOpenAICompatibleText,
} from "./openai-compatible";

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
const DEFAULT_GROQ_VISION_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct";

function resolveModel(hasImage?: boolean): string {
  if (hasImage) {
    return process.env.GROQ_VISION_MODEL?.trim() || DEFAULT_GROQ_VISION_MODEL;
  }
  return process.env.GROQ_TEXT_MODEL?.trim() || DEFAULT_GROQ_MODEL;
}

function resolveKey(cred: AdapterCredential): string {
  const apiKey = cred.apiKey ?? process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new ProviderError({
      provider: "groq",
      code: "UNCONFIGURED",
      message: "GROQ_API_KEY is not configured.",
      retryable: true,
    });
  }
  return apiKey;
}

export const groqTextAdapter: TextProviderAdapter = {
  id: "groq",
  supportsVision: true,
  adminPoolEligible: true,

  getModel(hasImage?: boolean) {
    return resolveModel(hasImage);
  },

  generateText(req: TextGenerateRequest, cred: AdapterCredential) {
    return generateOpenAICompatibleText(
      {
        provider: "groq",
        baseUrl: GROQ_BASE_URL,
        apiKey: resolveKey(cred),
        model: sanitizeModelId(req.model) ?? resolveModel(Boolean(req.image)),
      },
      req
    );
  },

  streamText(req: TextGenerateRequest, cred: AdapterCredential) {
    return streamOpenAICompatibleText(
      {
        provider: "groq",
        baseUrl: GROQ_BASE_URL,
        apiKey: resolveKey(cred),
        model: sanitizeModelId(req.model) ?? resolveModel(Boolean(req.image)),
      },
      req
    );
  },
};
