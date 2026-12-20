import { ProviderError, type ProviderId } from "./types";

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{10,}/g,
  /\bgsk_[0-9A-Za-z\-_]{8,}/g,
  /\bsk-or-v1-[0-9A-Za-z\-_]{8,}/g,
  /\bsk-(?:proj-|ant-)?[0-9A-Za-z\-_]{8,}/g,
  /\bhf_[0-9A-Za-z\-_]{8,}/g,
  /\br8_[0-9A-Za-z\-_]{8,}/g,
  /\bfal_(?:key_)?[0-9A-Za-z\-_]{8,}/g,
  /\b(?:Bearer|Key)\s+[A-Za-z0-9._\-:=+/]{8,}/gi,
  /([?&](?:key|api_key|token|access_token)=)[^&\s]+/gi,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strips literal credentials and common API key token patterns from any error
 * message before returning it to clients or storing it in SQLite.
 */
export function sanitizeSecrets(
  input: string,
  secrets: readonly (string | undefined | null)[] = []
): string {
  let output = input;
  const allSecrets = new Set<string>();

  for (const secret of [...secrets, ...collectEnvSecrets()]) {
    if (secret && secret.length >= 4) {
      allSecrets.add(secret);
    }
  }

  for (const secret of allSecrets) {
    output = output.replace(new RegExp(escapeRegExp(secret), "g"), "[REDACTED]");
  }

  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (match, prefix?: string) =>
      prefix ? `${prefix}[REDACTED]` : "[REDACTED]"
    );
  }

  return output;
}

export function collectEnvSecrets(): string[] {
  const keys = [
    process.env.GEMINI_API_KEY,
    process.env.GROQ_API_KEY,
    process.env.OPENROUTER_API_KEY,
    process.env.CLOUDFLARE_API_TOKEN,
    process.env.CLOUDFLARE_ACCOUNT_ID,
    process.env.HF_TOKEN,
    process.env.POLLINATIONS_API_KEY,
    process.env.ADMIN_PASSPHRASE,
    process.env.SESSION_SECRET,
    process.env.BYOK_VAULT_SECRET,
  ];
  return keys.filter((k): k is string => Boolean(k && k.trim().length > 0));
}

function extractHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const record = error as Record<string, unknown>;
  for (const field of ["status", "statusCode", "httpStatus"]) {
    if (typeof record[field] === "number") {
      return record[field] as number;
    }
  }
  if (
    record.response &&
    typeof record.response === "object" &&
    typeof (record.response as Record<string, unknown>).status === "number"
  ) {
    return (record.response as Record<string, unknown>).status as number;
  }
  return null;
}

export function toSafeProviderError(
  provider: ProviderId,
  error: unknown,
  secrets: readonly (string | undefined | null)[] = []
): ProviderError {
  if (error instanceof ProviderError) {
    return new ProviderError({
      provider: error.provider,
      code: error.code,
      status: error.status,
      retryable: error.retryable,
      message: sanitizeSecrets(error.message, secrets),
    });
  }

  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Provider request failed.";
  const safeMessage = sanitizeSecrets(rawMessage, secrets);
  const status = extractHttpStatus(error);

  const isTimeout =
    (error instanceof Error &&
      (error.name === "TimeoutError" ||
        error.name === "RequestTimeoutError")) ||
    /timed?\s*out|timeout|etimedout/i.test(safeMessage);

  if (isTimeout) {
    return new ProviderError({
      provider,
      code: "TIMEOUT",
      status: 504,
      retryable: true,
      message: `${provider} request timed out.`,
    });
  }

  const isAbort =
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "RequestAbortedError");

  if (isAbort) {
    return new ProviderError({
      provider,
      code: "CANCELLED",
      status: 499,
      retryable: false,
      message: `${provider} request cancelled.`,
    });
  }

  if (status === 429 || /\b429\b|rate.?limit|quota|too many requests/i.test(safeMessage)) {
    return new ProviderError({
      provider,
      code: "RATE_LIMIT",
      status: 429,
      retryable: true,
      message: `${provider} rate limit reached (429).`,
    });
  }

  if (status === 401 || status === 403 || /\b(401|403)\b|unauthorized|invalid.*key/i.test(safeMessage)) {
    return new ProviderError({
      provider,
      code: "AUTH",
      status: status ?? 401,
      retryable: false,
      message: `${provider} rejected API credentials (${status ?? 401}).`,
    });
  }

  if (status === 502 || status === 503 || status === 504 || /\b(502|503|504)\b|service unavailable|overloaded/i.test(safeMessage)) {
    return new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: status ?? 503,
      retryable: true,
      message: `${provider} temporarily unavailable (${status ?? 503}).`,
    });
  }

  if (status === 400 || status === 422) {
    return new ProviderError({
      provider,
      code: "BAD_REQUEST",
      status,
      retryable: false,
      message: safeMessage || `${provider} rejected request (${status}).`,
    });
  }

  if (
    /fetch failed|econnrefused|enotfound|econnreset|network/i.test(safeMessage)
  ) {
    return new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: 503,
      retryable: true,
      message: `${provider} network request failed.`,
    });
  }

  return new ProviderError({
    provider,
    code: "UNKNOWN",
    status,
    retryable: status !== null ? status >= 500 : false,
    message: safeMessage || `${provider} request failed.`,
  });
}
