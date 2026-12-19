import type { ApiErrorCode, ByokCredentials } from "@/lib/auth/context";
import {
  consumeByokVerificationRateLimit,
  testByokCredentials,
} from "@/lib/providers/test-key";
import { hashByokCredentials } from "./ephemeral-uploads";

const VALIDATION_TTL_MS = 15 * 60 * 1000;
const INVALID_VALIDATION_TTL_MS = 2 * 60 * 1000;
const TRANSIENT_ACCEPT_TTL_MS = 2 * 60 * 1000;
const MAX_VALIDATION_CACHE_ENTRIES = 1024;

interface ValidationCacheEntry {
  outcome: "valid" | "invalid" | "transient";
  message: string;
  expiresAt: number;
}

interface ValidationCacheState {
  entries: Map<string, ValidationCacheEntry>;
}

type GlobalWithValidationCache = typeof globalThis & {
  __slashstudioByokUploadValidation?: ValidationCacheState;
};

const globalForValidation = globalThis as GlobalWithValidationCache;

function getState(): ValidationCacheState {
  if (!globalForValidation.__slashstudioByokUploadValidation) {
    globalForValidation.__slashstudioByokUploadValidation = {
      entries: new Map(),
    };
  }
  return globalForValidation.__slashstudioByokUploadValidation;
}

function pruneExpired(state: ValidationCacheState, now: number): void {
  for (const [ownerHash, entry] of state.entries) {
    if (entry.expiresAt <= now) {
      state.entries.delete(ownerHash);
    }
  }
}

function setCacheEntry(
  state: ValidationCacheState,
  ownerHash: string,
  entry: ValidationCacheEntry
): void {
  state.entries.delete(ownerHash);
  state.entries.set(ownerHash, entry);
  while (state.entries.size > MAX_VALIDATION_CACHE_ENTRIES) {
    const oldest = state.entries.keys().next().value as string | undefined;
    if (!oldest) break;
    state.entries.delete(oldest);
  }
}

export type ByokUploadValidationResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      code: Extract<
        ApiErrorCode,
        "UNAUTHORIZED" | "RATE_LIMIT_EXHAUSTED" | "PROVIDER_ERROR"
      >;
      message: string;
      retryAfterSec?: number;
    };

function consumeVerificationRateLimitResult(
  clientIp: string
): ByokUploadValidationResult | null {
  const rateStatus = consumeByokVerificationRateLimit(clientIp);
  if (rateStatus.allowed) return null;

  return {
    ok: false,
    status: 429,
    code: "RATE_LIMIT_EXHAUSTED",
    message: `Too many BYOK key verification attempts. Try again in ${rateStatus.retryAfterSec} seconds.`,
    retryAfterSec: rateStatus.retryAfterSec,
  };
}

export async function validateByokUploadCredentials(
  byok: ByokCredentials,
  clientIp: string
): Promise<ByokUploadValidationResult> {
  if (byok.provider === "cloudflare" && !byok.accountId) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message:
        "BYOK credentials could not be verified. Cloudflare Account ID (x-byok-account-id) is required.",
    };
  }

  const state = getState();
  const now = Date.now();
  pruneExpired(state, now);

  const ownerHash = hashByokCredentials(byok);
  const cached = state.entries.get(ownerHash);
  if (cached && cached.expiresAt > now) {
    if (cached.outcome === "valid") {
      return { ok: true };
    }
    if (cached.outcome === "invalid") {
      return {
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        message: `BYOK credentials could not be verified. ${cached.message}`,
      };
    }

    // Transiently accepted credentials are not verified. Count every upload
    // against the rate limit so one client cannot consume global capacity.
    const limited = consumeVerificationRateLimitResult(clientIp);
    if (limited) return limited;
    return { ok: true };
  }

  const limited = consumeVerificationRateLimitResult(clientIp);
  if (limited) return limited;

  const result = await testByokCredentials(byok);
  const completedAt = Date.now();

  if (result.status === "valid") {
    setCacheEntry(state, ownerHash, {
      outcome: "valid",
      message: result.message,
      expiresAt: completedAt + VALIDATION_TTL_MS,
    });
    return { ok: true };
  }

  if (result.status === "invalid") {
    setCacheEntry(state, ownerHash, {
      outcome: "invalid",
      message: result.message,
      expiresAt: completedAt + INVALID_VALIDATION_TTL_MS,
    });
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: `BYOK credentials could not be verified. ${result.message}`,
    };
  }

  if (result.status === "rate_limited" || result.status === "unavailable") {
    // Upload storage is local and does not call the provider. Do not reject
    // valid keys merely because the provider is temporarily unavailable, but
    // never treat transient acceptance as a fully verified cache hit.
    setCacheEntry(state, ownerHash, {
      outcome: "transient",
      message: result.message,
      expiresAt: completedAt + TRANSIENT_ACCEPT_TTL_MS,
    });
    return { ok: true };
  }

  return {
    ok: false,
    status: 503,
    code: "PROVIDER_ERROR",
    message: "BYOK provider verification is busy. Please try again shortly.",
  };
}
