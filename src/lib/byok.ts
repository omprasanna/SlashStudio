import {
  BYOK_HEADER_ACCOUNT_ID,
  BYOK_HEADER_KEY,
  BYOK_HEADER_PROVIDER,
  BYOK_PROVIDERS,
  type ByokProvider,
} from "@/lib/auth/constants";
import type { ByokKeyVault } from "@/lib/settings/types";

export function getProviderKeyFromVault(
  provider: ByokProvider,
  vault: ByokKeyVault
): { apiKey: string; accountId?: string } | null {
  switch (provider) {
    case "gemini": {
      const apiKey = vault.gemini.trim();
      return apiKey ? { apiKey } : null;
    }
    case "groq": {
      const apiKey = vault.groq.trim();
      return apiKey ? { apiKey } : null;
    }
    case "openrouter": {
      const apiKey = vault.openrouter.trim();
      return apiKey ? { apiKey } : null;
    }
    case "cloudflare": {
      const apiKey = vault.cloudflareToken.trim();
      const accountId = vault.cloudflareAccountId.trim();
      return apiKey ? { apiKey, ...(accountId ? { accountId } : {}) } : null;
    }
    case "hf": {
      const apiKey = vault.hf.trim();
      return apiKey ? { apiKey } : null;
    }
    case "fal": {
      const apiKey = vault.fal.trim();
      return apiKey ? { apiKey } : null;
    }
    case "replicate": {
      const apiKey = vault.replicate.trim();
      return apiKey ? { apiKey } : null;
    }
    case "openai": {
      const apiKey = vault.openai.trim();
      return apiKey ? { apiKey } : null;
    }
  }
}

export function buildByokHeaders(
  provider: ByokProvider,
  vault: ByokKeyVault
): Record<string, string> {
  const creds = getProviderKeyFromVault(provider, vault);
  if (!creds) return {};

  const headers: Record<string, string> = {
    [BYOK_HEADER_PROVIDER]: provider,
    [BYOK_HEADER_KEY]: creds.apiKey,
  };

  if (creds.accountId) {
    headers[BYOK_HEADER_ACCOUNT_ID] = creds.accountId;
  }

  return headers;
}

export function hasProviderKey(
  provider: ByokProvider,
  vault: ByokKeyVault
): boolean {
  const creds = getProviderKeyFromVault(provider, vault);
  if (!creds) return false;
  if (provider === "cloudflare") {
    return Boolean(creds.apiKey && creds.accountId);
  }
  return Boolean(creds.apiKey);
}

export function hasAnyByokKey(vault: ByokKeyVault): boolean {
  return countStoredByokKeys(vault) > 0;
}

export function hasAnyVaultInput(vault: ByokKeyVault): boolean {
  return (
    Boolean(vault.gemini.trim()) ||
    Boolean(vault.groq.trim()) ||
    Boolean(vault.openrouter.trim()) ||
    Boolean(vault.cloudflareToken.trim()) ||
    Boolean(vault.cloudflareAccountId.trim()) ||
    Boolean(vault.hf.trim()) ||
    Boolean(vault.fal.trim()) ||
    Boolean(vault.replicate.trim()) ||
    Boolean(vault.openai.trim())
  );
}

export function countStoredByokKeys(vault: ByokKeyVault): number {
  let count = 0;
  for (const provider of BYOK_PROVIDERS) {
    if (hasProviderKey(provider, vault)) {
      count++;
    }
  }
  return count;
}
