import { NextResponse } from "next/server";
import {
  BYOK_HEADER_ACCOUNT_ID,
  BYOK_VAULT_COOKIE_NAME,
  apiErrorResponse,
  getClientIp,
  parseCookieHeader,
  resolveByokCredentials,
  unsealByokVaultCookie,
} from "@/lib/auth";
import {
  consumeByokVerificationRateLimit,
  testByokCredentials,
} from "@/lib/providers/test-key";

export async function POST(request: Request) {
  const rawVaultCookie = parseCookieHeader(
    request.headers.get("cookie"),
    BYOK_VAULT_COOKIE_NAME
  );
  let credentials = resolveByokCredentials(request.headers, rawVaultCookie);

  if (credentials?.provider === "cloudflare") {
    const explicitAccountId = request.headers
      .get(BYOK_HEADER_ACCOUNT_ID)
      ?.trim();
    if (explicitAccountId) {
      credentials = { ...credentials, accountId: explicitAccountId };
    } else if (!credentials.accountId && rawVaultCookie) {
      const savedAccountId =
        unsealByokVaultCookie(rawVaultCookie)?.keys.cloudflare?.accountId;
      if (savedAccountId) {
        credentials = { ...credentials, accountId: savedAccountId };
      }
    }
  }

  if (!credentials) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Missing API key or saved vault entry for the requested x-byok-provider.",
      400
    );
  }

  if (credentials.provider === "cloudflare" && !credentials.accountId) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Cloudflare Account ID (x-byok-account-id) is required.",
      400,
      { provider: "cloudflare" }
    );
  }

  const rateStatus = consumeByokVerificationRateLimit(getClientIp(request));
  if (!rateStatus.allowed) {
    return apiErrorResponse(
      "RATE_LIMIT_EXHAUSTED",
      `Too many BYOK key verification attempts. Try again in ${rateStatus.retryAfterSec} seconds.`,
      429,
      { retryAfterSec: rateStatus.retryAfterSec },
      {
        headers: {
          "Retry-After": String(rateStatus.retryAfterSec),
          "Cache-Control": "no-store",
        },
      }
    );
  }

  const result = await testByokCredentials(credentials);
  if (result.status === "busy") {
    return apiErrorResponse(
      "PROVIDER_ERROR",
      result.message,
      503,
      undefined,
      { headers: { "Retry-After": "5", "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
