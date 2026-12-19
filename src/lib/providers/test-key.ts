import type { ByokProvider } from "@/lib/auth/constants";
import type { ByokCredentials } from "@/lib/auth/context";
import { consumeRateLimit, type RateLimitStatus } from "@/lib/auth/rate-limit";

export type TestKeyStatus =
  | "valid"
  | "invalid"
  | "rate_limited"
  | "unavailable"
  | "busy";

export interface TestKeyResult {
  ok: boolean;
  status: TestKeyStatus;
  provider: ByokProvider;
  latencyMs: number;
  message: string;
}

const MAX_CONCURRENT_PROVIDER_CHECKS = 8;
const VERIFICATION_RATE_LIMIT_MAX_ATTEMPTS = 20;
const VERIFICATION_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const VERIFICATION_RATE_LIMIT_PREFIX = "byok-verify:";

export function consumeByokVerificationRateLimit(
  clientIp: string
): RateLimitStatus {
  return consumeRateLimit(
    `${VERIFICATION_RATE_LIMIT_PREFIX}${clientIp}`,
    {
      maxAttempts: VERIFICATION_RATE_LIMIT_MAX_ATTEMPTS,
      windowMs: VERIFICATION_RATE_LIMIT_WINDOW_MS,
    }
  );
}

type GlobalWithTestKeyConcurrency = typeof globalThis & {
  __slashstudioByokTestInFlight?: number;
};

const globalForTestKey = globalThis as GlobalWithTestKeyConcurrency;

function getInFlightChecks(): number {
  return globalForTestKey.__slashstudioByokTestInFlight ?? 0;
}

function setInFlightChecks(value: number): void {
  globalForTestKey.__slashstudioByokTestInFlight = Math.max(0, value);
}

function failureResult(
  credentials: ByokCredentials,
  status: Exclude<TestKeyStatus, "valid">,
  message: string,
  latencyMs = 0
): TestKeyResult {
  return {
    ok: false,
    status,
    provider: credentials.provider,
    latencyMs,
    message,
  };
}

interface ProviderPingConfig {
  url: string;
  headers: Record<string, string>;
}

function buildPingConfig(credentials: ByokCredentials): ProviderPingConfig | null {
  const { provider, apiKey, accountId } = credentials;

  switch (provider) {
    case "gemini":
      return {
        url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
        headers: {
          "x-goog-api-key": apiKey,
        },
      };
    case "groq":
      return {
        url: "https://api.groq.com/openai/v1/models",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      };
    case "openrouter":
      return {
        url: "https://openrouter.ai/api/v1/auth/key",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      };
    case "cloudflare":
      if (!accountId) return null;
      return {
        url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
          accountId
        )}/ai/models/search?per_page=1`,
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      };
    case "hf":
      return {
        url: "https://huggingface.co/api/whoami-v2",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      };
    case "fal":
      return {
        url: "https://api.fal.ai/v1/models?limit=1",
        headers: {
          Authorization: `Key ${apiKey}`,
        },
      };
    case "replicate":
      return {
        url: "https://api.replicate.com/v1/account",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      };
    case "openai":
      return {
        url: "https://api.openai.com/v1/models",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      };
  }
}

function mapStatusMessage(status: number, provider: ByokProvider): string {
  if (status === 400) {
    if (provider === "gemini") return "Invalid API key.";
    if (provider === "cloudflare") return "Invalid API token or Account ID.";
  }
  if (status === 401) return "Invalid API key.";
  if (status === 403) return "API key lacks required permissions.";
  if (status === 404) return "Account or endpoint not found.";
  if (status === 429) return "Key accepted, but provider rate limit reached (429).";
  if (status >= 500) return `Provider service error (${status}).`;
  return `Provider rejected credentials (HTTP ${status}).`;
}

const PRINTABLE_ASCII_REGEX = /^[\x20-\x7E]+$/;
const CLOUDFLARE_ACCOUNT_ID_REGEX = /^[A-Za-z0-9_-]+$/;

/**
 * Tests a BYOK credential strictly in memory without persisting or logging
 * any secret material.
 */
export async function testByokCredentials(
  credentials: ByokCredentials
): Promise<TestKeyResult> {
  if (!PRINTABLE_ASCII_REGEX.test(credentials.apiKey)) {
    return failureResult(
      credentials,
      "invalid",
      "API key contains invalid characters."
    );
  }

  if (
    credentials.provider === "cloudflare" &&
    credentials.accountId !== undefined &&
    !CLOUDFLARE_ACCOUNT_ID_REGEX.test(credentials.accountId)
  ) {
    return failureResult(
      credentials,
      "invalid",
      "Cloudflare Account ID contains invalid characters."
    );
  }

  const start = Date.now();
  const config = buildPingConfig(credentials);

  if (!config) {
    return failureResult(
      credentials,
      "invalid",
      "Cloudflare Account ID is required."
    );
  }

  const inFlight = getInFlightChecks();
  if (inFlight >= MAX_CONCURRENT_PROVIDER_CHECKS) {
    return failureResult(
      credentials,
      "busy",
      "Provider verification is busy. Try again shortly."
    );
  }
  setInFlightChecks(inFlight + 1);

  try {
    const response = await fetch(config.url, {
      method: "GET",
      headers: config.headers,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });

    await response.body?.cancel().catch(() => {});

    const latencyMs = Date.now() - start;

    if (response.ok) {
      return {
        ok: true,
        status: "valid",
        provider: credentials.provider,
        latencyMs,
        message: "Connected",
      };
    }

    const status =
      response.status === 429
        ? "rate_limited"
        : response.status >= 500 || response.status === 408
          ? "unavailable"
          : "invalid";

    return failureResult(
      credentials,
      status,
      mapStatusMessage(response.status, credentials.provider),
      latencyMs
    );
  } catch (error) {
    const latencyMs = Date.now() - start;
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");

    return failureResult(
      credentials,
      "unavailable",
      isTimeout
        ? "Provider check timed out after 8s."
        : "Unable to reach provider API.",
      latencyMs
    );
  } finally {
    setInFlightChecks(getInFlightChecks() - 1);
  }
}
