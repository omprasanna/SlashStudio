import { NextResponse } from "next/server";
import {
  apiErrorResponse,
  checkLoginRateLimit,
  clearLoginRateLimit,
  createSessionToken,
  getClientIp,
  getSessionCookieOptions,
  isAuthConfigured,
  recordFailedLoginAttempt,
  SESSION_COOKIE_NAME,
  verifyAdminPassphrase,
} from "@/lib/auth";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rateStatus = checkLoginRateLimit(ip);

  if (!rateStatus.allowed) {
    return apiErrorResponse(
      "RATE_LIMIT_EXHAUSTED",
      `Too many failed login attempts. Try again in ${rateStatus.retryAfterSec} seconds.`,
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  const passphrase =
    typeof body === "object" &&
    body !== null &&
    "passphrase" in body &&
    typeof (body as { passphrase: unknown }).passphrase === "string"
      ? (body as { passphrase: string }).passphrase
      : "";

  if (!passphrase) {
    return apiErrorResponse("VALIDATION_ERROR", "Passphrase is required.", 400);
  }

  if (!isAuthConfigured()) {
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Server authentication is not configured. Set ADMIN_PASSPHRASE and SESSION_SECRET.",
      500
    );
  }

  if (!verifyAdminPassphrase(passphrase)) {
    const { remainingAttempts, retryAfterSec } = recordFailedLoginAttempt(ip);
    if (remainingAttempts === 0) {
      return apiErrorResponse(
        "UNAUTHORIZED",
        "Invalid passphrase. Too many failed attempts; temporarily locked out.",
        401,
        { remainingAttempts: 0, retryAfterSec },
        {
          headers: {
            "Retry-After": String(retryAfterSec),
            "Cache-Control": "no-store",
          },
        }
      );
    }

    return apiErrorResponse(
      "UNAUTHORIZED",
      "Invalid passphrase.",
      401,
      { remainingAttempts },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  clearLoginRateLimit(ip);
  const token = createSessionToken();
  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  response.cookies.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions());
  return response;
}
