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

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_OPENROUTER_MODEL = "openrouter/free";

function resolveModel(): string {
  return process.env.OPENROUTER_TEXT_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;
}

function resolveKey(cred: AdapterCredential): string {
  const apiKey = cred.apiKey ?? process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new ProviderError({
      provider: "openrouter",
      code: "UNCONFIGURED",
      message: "OPENROUTER_API_KEY is not configured.",
      retryable: true,
    });
  }
  return apiKey;
}

function getExtraHeaders(): Record<string, string> {
  return {
    "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000",
    "X-Title": "SlashStudio",
  };
}

export const openrouterTextAdapter: TextProviderAdapter = {
  id: "openrouter",
  supportsVision: true,
  adminPoolEligible: true,

  getModel() {
    return resolveModel();
  },

  generateText(req: TextGenerateRequest, cred: AdapterCredential) {
    return generateOpenAICompatibleText(
      {
        provider: "openrouter",
        baseUrl: OPENROUTER_BASE_URL,
        apiKey: resolveKey(cred),
        model: sanitizeModelId(req.model) ?? resolveModel(),
        extraHeaders: getExtraHeaders(),
      },
      req
    );
  },

  streamText(req: TextGenerateRequest, cred: AdapterCredential) {
    return streamOpenAICompatibleText(
      {
        provider: "openrouter",
        baseUrl: OPENROUTER_BASE_URL,
        apiKey: resolveKey(cred),
        model: sanitizeModelId(req.model) ?? resolveModel(),
        extraHeaders: getExtraHeaders(),
      },
      req
    );
  },
};
