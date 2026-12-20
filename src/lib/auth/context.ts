import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import {
  BYOK_HEADER_ACCOUNT_ID,
  BYOK_HEADER_KEY,
  BYOK_HEADER_PROVIDER,
  BYOK_PROVIDERS,
  BYOK_VAULT_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  type ByokProvider,
} from "./constants";
import { unsealByokVaultCookie } from "./byok-vault";
import { verifySessionToken, type SessionPayload } from "./session";

export type RuntimeAuthMode = "admin" | "byok" | "showcase";

export interface ByokCredentials {
  provider: ByokProvider;
  apiKey: string;
  accountId?: string;
}

export interface AdminAuthContext {
  mode: "admin";
  isAdmin: true;
  session: SessionPayload;
  byok: ByokCredentials | null;
}

export interface ByokAuthContext {
  mode: "byok";
  isAdmin: false;
  session: null;
  byok: ByokCredentials;
}

export interface ShowcaseAuthContext {
  mode: "showcase";
  isAdmin: false;
  session: null;
  byok: null;
}

export type RequestAuthContext =
  | AdminAuthContext
  | ByokAuthContext
  | ShowcaseAuthContext;

export type ApiErrorCode =
  | "RATE_LIMIT_EXHAUSTED"
  | "UNAUTHORIZED"
  | "VALIDATION_ERROR"
  | "PROVIDER_ERROR"
  | "NOT_FOUND";

export class AuthError extends Error {
  readonly status = 401;
  readonly code: ApiErrorCode = "UNAUTHORIZED";

  constructor(message = "Admin authentication required.") {
    super(message);
    this.name = "AuthError";
  }
}

export function apiErrorResponse(
  code: ApiErrorCode,
  message: string,
  status: number,
  extra?: Record<string, unknown>,
  init?: ResponseInit
): NextResponse {
  const responseHeaders = new Headers(init?.headers);
  if (!responseHeaders.has("Cache-Control")) {
    responseHeaders.set("Cache-Control", "no-store");
  }

  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...extra,
      },
    },
    { ...init, status, headers: responseHeaders }
  );
}

const SENSITIVE_HEADER_NAMES = new Set([
  BYOK_HEADER_PROVIDER,
  BYOK_HEADER_KEY,
  BYOK_HEADER_ACCOUNT_ID,
  "cookie",
  "set-cookie",
  "authorization",
]);

/**
 * Strips BYOK credentials and cookie/auth headers before logging or telemetry.
 */
export function redactSensitiveHeaders(headerSource: Headers): Record<string, string> {
  const safe: Record<string, string> = {};
  headerSource.forEach((value, key) => {
    const normalized = key.toLowerCase();
    if (
      !SENSITIVE_HEADER_NAMES.has(normalized) &&
      !normalized.startsWith("x-byok-") &&
      !normalized.startsWith("x-slashstudio-remote-")
    ) {
      safe[key] = value;
    }
  });
  return safe;
}

function isByokProvider(value: string): value is ByokProvider {
  return (BYOK_PROVIDERS as readonly string[]).includes(value);
}

export function parseByokProviderHeader(
  headerSource: Headers
): ByokProvider | null {
  const rawProvider = headerSource.get(BYOK_HEADER_PROVIDER)?.trim().toLowerCase();
  if (!rawProvider || !isByokProvider(rawProvider)) {
    return null;
  }
  return rawProvider;
}

export function parseByokHeaders(headerSource: Headers): ByokCredentials | null {
  const rawProvider = headerSource.get(BYOK_HEADER_PROVIDER)?.trim().toLowerCase();
  const rawKey = headerSource.get(BYOK_HEADER_KEY)?.trim();

  if (!rawProvider || !rawKey || !isByokProvider(rawProvider)) {
    return null;
  }

  const rawAccountId =
    rawProvider === "cloudflare"
      ? headerSource.get(BYOK_HEADER_ACCOUNT_ID)?.trim()
      : undefined;
  return {
    provider: rawProvider,
    apiKey: rawKey,
    ...(rawAccountId ? { accountId: rawAccountId } : {}),
  };
}

/**
 * Resolves BYOK credentials from explicit request headers first (used for
 * test-before-save and programmatic/CLI callers), falling back to the
 * encrypted HttpOnly BYOK cookie vault ONLY when `x-byok-provider` is set so
 * Admin Pool and Showcase requests are never silently hijacked by a cookie.
 */
export function resolveByokCredentials(
  headerSource: Headers,
  rawVaultCookie?: string | null
): ByokCredentials | null {
  const explicit = parseByokHeaders(headerSource);
  if (explicit) {
    return explicit;
  }

  const provider = parseByokProviderHeader(headerSource);
  if (!provider || !rawVaultCookie) {
    return null;
  }

  const vault = unsealByokVaultCookie(rawVaultCookie);
  const entry = vault?.keys[provider];
  if (!entry?.apiKey) {
    return null;
  }

  if (provider === "cloudflare") {
    if (!entry.accountId) {
      return null;
    }
    return {
      provider,
      apiKey: entry.apiKey,
      accountId: entry.accountId,
    };
  }

  return {
    provider,
    apiKey: entry.apiKey,
  };
}

export function parseCookieHeader(
  cookieHeader: string | null,
  cookieName: string
): string | null {
  if (!cookieHeader) return null;

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex === -1) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === cookieName) {
      const value = pair.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }

  return null;
}

export async function getRequestAuthContext(
  request?: Request
): Promise<RequestAuthContext> {
  let rawSessionToken: string | null = null;
  let byok: ByokCredentials | null = null;

  if (request) {
    const cookieHeader = request.headers.get("cookie");
    rawSessionToken = parseCookieHeader(cookieHeader, SESSION_COOKIE_NAME);
    const rawVaultCookie = parseCookieHeader(cookieHeader, BYOK_VAULT_COOKIE_NAME);
    byok = resolveByokCredentials(request.headers, rawVaultCookie);
  } else {
    const cookieStore = await cookies();
    rawSessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
    const rawVaultCookie = cookieStore.get(BYOK_VAULT_COOKIE_NAME)?.value ?? null;
    const headerStore = await headers();
    byok = resolveByokCredentials(headerStore, rawVaultCookie);
  }

  const session = verifySessionToken(rawSessionToken);
  if (session) {
    return {
      mode: "admin",
      isAdmin: true,
      session,
      byok,
    };
  }

  if (byok) {
    return {
      mode: "byok",
      isAdmin: false,
      session: null,
      byok,
    };
  }

  return {
    mode: "showcase",
    isAdmin: false,
    session: null,
    byok: null,
  };
}

export async function requireAdmin(request?: Request): Promise<AdminAuthContext> {
  const ctx = await getRequestAuthContext(request);
  if (!ctx.isAdmin) {
    throw new AuthError("Admin authentication required.");
  }
  return ctx;
}

export async function requireAdminResponse(
  request?: Request
): Promise<
  { ok: true; context: AdminAuthContext } | { ok: false; response: NextResponse }
> {
  const ctx = await getRequestAuthContext(request);
  if (!ctx.isAdmin) {
    return {
      ok: false,
      response: apiErrorResponse(
        "UNAUTHORIZED",
        "Admin authentication required.",
        401
      ),
    };
  }
  return { ok: true, context: ctx };
}
