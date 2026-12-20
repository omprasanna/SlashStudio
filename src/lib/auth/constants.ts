export const SESSION_COOKIE_NAME = "slashstudio_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export const BYOK_VAULT_COOKIE_NAME = "slashstudio_byok_vault";
export const BYOK_VAULT_PERSISTENT_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export const RATE_LIMIT_MAX_ATTEMPTS = 5;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const BYOK_PROVIDERS = [
  "gemini",
  "groq",
  "openrouter",
  "cloudflare",
  "hf",
  "fal",
  "replicate",
  "openai",
] as const;

export type ByokProvider = (typeof BYOK_PROVIDERS)[number];

export const BYOK_HEADER_PROVIDER = "x-byok-provider";
export const BYOK_HEADER_KEY = "x-byok-key";
export const BYOK_HEADER_ACCOUNT_ID = "x-byok-account-id";
