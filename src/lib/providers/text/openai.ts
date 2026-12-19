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

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

function resolveConfig(cred: AdapterCredential, modelOverride?: string) {
  if (!cred.isByok || !cred.apiKey) {
    throw new ProviderError({
      provider: "openai",
      code: "UNCONFIGURED",
      message: "OpenAI adapter requires a BYOK API key.",
      retryable: false,
    });
  }

  return {
    provider: "openai" as const,
    baseUrl:
      cred.baseUrl?.trim() ||
      process.env.OPENAI_BASE_URL?.trim() ||
      DEFAULT_OPENAI_BASE_URL,
    apiKey: cred.apiKey,
    model:
      sanitizeModelId(modelOverride) ??
      (process.env.OPENAI_TEXT_MODEL?.trim() || DEFAULT_OPENAI_MODEL),
  };
}

export const openaiTextAdapter: TextProviderAdapter = {
  id: "openai",
  supportsVision: true,
  adminPoolEligible: false,

  getModel() {
    return process.env.OPENAI_TEXT_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  },

  generateText(req: TextGenerateRequest, cred: AdapterCredential) {
    return generateOpenAICompatibleText(resolveConfig(cred, req.model), req);
  },

  streamText(req: TextGenerateRequest, cred: AdapterCredential) {
    return streamOpenAICompatibleText(resolveConfig(cred, req.model), req);
  },
};
