import {
  BYOK_HEADER_ACCOUNT_ID,
  BYOK_HEADER_KEY,
  BYOK_HEADER_PROVIDER,
  BYOK_PROVIDERS,
  type ByokProvider,
} from "@/lib/auth/constants";
import type { ByokKeyVault, ByokVaultStatus } from "@/lib/settings/types";

export function hasProviderKey(
  provider: ByokProvider,
  vault: ByokVaultStatus
): boolean {
  return Boolean(vault.providers[provider]?.configured);
}

/**
 * Returns only the provider selector header (`x-byok-provider`).
 * Raw API keys live exclusively in the encrypted HttpOnly vault cookie and are
 * resolved server-side from the cookie.
 */
export function buildByokHeaders(
  provider: ByokProvider,
  vault: ByokVaultStatus
): Record<string, string> {
  if (!hasProviderKey(provider, vault)) return {};
  return {
    [BYOK_HEADER_PROVIDER]: provider,
  };
}

/**
 * Builds explicit `x-byok-*` headers strictly for one-off test-before-save
 * verification of an unsaved draft key entered in Settings.
 */
export function buildDraftByokHeaders(
  provider: ByokProvider,
  apiKey: string,
  accountId?: string
): Record<string, string> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) return {};

  const headers: Record<string, string> = {
    [BYOK_HEADER_PROVIDER]: provider,
    [BYOK_HEADER_KEY]: trimmedKey,
  };

  if (provider === "cloudflare") {
    const trimmedAccountId = accountId?.trim() ?? "";
    if (trimmedAccountId) {
      headers[BYOK_HEADER_ACCOUNT_ID] = trimmedAccountId;
    }
  }

  return headers;
}

export function hasAnyByokKey(vault: ByokVaultStatus): boolean {
  return countStoredByokKeys(vault) > 0;
}

export function countStoredByokKeys(vault: ByokVaultStatus): number {
  let count = 0;
  for (const provider of BYOK_PROVIDERS) {
    if (hasProviderKey(provider, vault)) {
      count++;
    }
  }
  return count;
}

const PRINTABLE_ASCII_REGEX = /^[\x20-\x7E]+$/;
const CLOUDFLARE_ACCOUNT_ID_REGEX = /^[A-Za-z0-9_-]+$/;
const MAX_LEGACY_BYOK_FIELD_LENGTH = 512;

function isValidApiKey(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_LEGACY_BYOK_FIELD_LENGTH &&
    PRINTABLE_ASCII_REGEX.test(value)
  );
}

function isValidCloudflareAccountId(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_LEGACY_BYOK_FIELD_LENGTH &&
    CLOUDFLARE_ACCOUNT_ID_REGEX.test(value)
  );
}

export function extractLegacyByokMigrationPayload(
  legacy: ByokKeyVault
): Partial<Record<ByokProvider, { apiKey: string; accountId?: string }>> {
  const payload: Partial<
    Record<ByokProvider, { apiKey: string; accountId?: string }>
  > = {};

  const simpleFields: Array<[Exclude<ByokProvider, "cloudflare">, keyof ByokKeyVault]> = [
    ["gemini", "gemini"],
    ["groq", "groq"],
    ["openrouter", "openrouter"],
    ["hf", "hf"],
    ["fal", "fal"],
    ["replicate", "replicate"],
    ["openai", "openai"],
  ];

  for (const [provider, field] of simpleFields) {
    const apiKey = legacy[field].trim();
    if (isValidApiKey(apiKey)) {
      payload[provider] = { apiKey };
    }
  }

  const cfToken = legacy.cloudflareToken.trim();
  const cfAccountId = legacy.cloudflareAccountId.trim();
  if (isValidApiKey(cfToken) && isValidCloudflareAccountId(cfAccountId)) {
    payload.cloudflare = { apiKey: cfToken, accountId: cfAccountId };
  }

  return payload;
}
