import { NextResponse } from "next/server";
import { apiErrorResponse, getClientIp, parseByokHeaders } from "@/lib/auth";
import {
  consumeByokVerificationRateLimit,
  testByokCredentials,
} from "@/lib/providers/test-key";

export async function POST(request: Request) {
  const credentials = parseByokHeaders(request.headers);

  if (!credentials) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Missing or unsupported x-byok-provider / x-byok-key headers.",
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
