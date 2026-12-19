import { NextResponse } from "next/server";
import { apiErrorResponse, type ApiErrorCode } from "@/lib/auth";
import { sanitizeSecrets } from "./redact";
import { AllProvidersExhaustedError, ProviderError } from "./types";

export function toErrorEnvelope(
  error: unknown,
  secrets: readonly (string | undefined | null)[] = []
): {
  status: number;
  code: ApiErrorCode;
  message: string;
  provider?: string;
  fallbackExhausted?: boolean;
  exhaustedProviders?: string[];
} {
  if (error instanceof AllProvidersExhaustedError) {
    return {
      status: error.httpStatus,
      code: "RATE_LIMIT_EXHAUSTED",
      message: sanitizeSecrets(error.message, secrets),
      provider: error.lastProvider ?? undefined,
      fallbackExhausted: true,
      exhaustedProviders: error.exhaustedProviders,
    };
  }

  if (error instanceof ProviderError) {
    const code: ApiErrorCode =
      error.code === "AUTH"
        ? "UNAUTHORIZED"
        : error.code === "RATE_LIMIT" || error.code === "DAILY_CAP"
          ? "RATE_LIMIT_EXHAUSTED"
          : error.code === "BAD_REQUEST"
            ? "VALIDATION_ERROR"
            : "PROVIDER_ERROR";

    const status =
      error.status ??
      (code === "UNAUTHORIZED"
        ? 401
        : code === "RATE_LIMIT_EXHAUSTED"
          ? 429
          : code === "VALIDATION_ERROR"
            ? 400
            : 502);

    return {
      status,
      code,
      message: sanitizeSecrets(error.message, secrets),
      provider: error.provider,
      fallbackExhausted: false,
    };
  }

  const message =
    error instanceof Error
      ? sanitizeSecrets(error.message, secrets)
      : "Unexpected provider error.";
  return {
    status: 500,
    code: "PROVIDER_ERROR",
    message,
    fallbackExhausted: false,
  };
}

export function handleProviderRouteError(
  error: unknown,
  secrets: readonly (string | undefined | null)[] = []
): NextResponse {
  const envelope = toErrorEnvelope(error, secrets);
  return apiErrorResponse(envelope.code, envelope.message, envelope.status, {
    ...(envelope.provider ? { provider: envelope.provider } : {}),
    ...(envelope.fallbackExhausted !== undefined
      ? { fallbackExhausted: envelope.fallbackExhausted }
      : {}),
    ...(envelope.exhaustedProviders
      ? { exhaustedProviders: envelope.exhaustedProviders }
      : {}),
  });
}
