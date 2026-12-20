import { NextResponse } from "next/server";
import {
  BYOK_PROVIDERS,
  BYOK_VAULT_COOKIE_NAME,
  ByokVaultSizeError,
  ByokVaultUnavailableError,
  MAX_BYOK_FIELD_LENGTH,
  apiErrorResponse,
  getByokVaultCookieOptions,
  getClearByokVaultCookieOptions,
  isByokVaultConfigured,
  parseCookieHeader,
  parseTrustedProxyHops,
  sealByokVault,
  toByokVaultStatus,
  unsealByokVaultCookie,
  type ByokProvider,
  type ByokVaultEntry,
  type DecryptedByokVault,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

const PRINTABLE_ASCII_REGEX = /^[\x20-\x7E]+$/;
const CLOUDFLARE_ACCOUNT_ID_REGEX = /^[A-Za-z0-9_-]+$/;

function isByokProvider(value: string): value is ByokProvider {
  return (BYOK_PROVIDERS as readonly string[]).includes(value);
}

function getExpectedHost(request: Request): string | null {
  const hops = parseTrustedProxyHops(process.env.TRUSTED_PROXY_HOPS);
  if (hops > 0) {
    const forwardedHost = request.headers.get("x-forwarded-host");
    if (forwardedHost) {
      const parts = forwardedHost
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      const selected = parts[Math.max(0, parts.length - hops)];
      if (selected) {
        return selected.toLowerCase();
      }
    }
  }

  const host = request.headers.get("host")?.trim().toLowerCase();
  return host || null;
}

function isSameOriginMutation(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  const origin = request.headers.get("origin")?.trim();

  if (!secFetchSite && !origin) {
    return false;
  }

  if (secFetchSite && secFetchSite !== "same-origin") {
    return false;
  }

  if (origin) {
    const expectedHost = getExpectedHost(request);
    if (!expectedHost) {
      return false;
    }
    try {
      const originUrl = new URL(origin);
      if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
        return false;
      }
      if (!originUrl.host) {
        return false;
      }
      const expectedUrl = new URL(`${originUrl.protocol}//${expectedHost}`);
      if (
        !expectedUrl.host ||
        expectedUrl.username ||
        expectedUrl.password ||
        expectedUrl.pathname !== "/" ||
        expectedUrl.search ||
        expectedUrl.hash
      ) {
        return false;
      }
      if (originUrl.host.toLowerCase() !== expectedUrl.host.toLowerCase()) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function readVaultFromRequest(request: Request): DecryptedByokVault | null {
  const rawCookie = parseCookieHeader(
    request.headers.get("cookie"),
    BYOK_VAULT_COOKIE_NAME
  );
  return unsealByokVaultCookie(rawCookie);
}

export async function GET(request: Request) {
  const vault = readVaultFromRequest(request);
  return jsonNoStore(toByokVaultStatus(vault, isByokVaultConfigured()));
}

export async function PUT(request: Request) {
  if (!isSameOriginMutation(request)) {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Cross-origin BYOK vault mutation rejected.",
      403
    );
  }

  if (!isByokVaultConfigured()) {
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Encrypted BYOK vault is unavailable. Set BYOK_VAULT_SECRET or SESSION_SECRET.",
      503
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Invalid JSON body for BYOK vault update.",
      400
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "BYOK vault update payload must be an object.",
      400
    );
  }

  const record = body as Record<string, unknown>;
  const existing = readVaultFromRequest(request);

  if (
    record.persistent !== undefined &&
    typeof record.persistent !== "boolean"
  ) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "`persistent` must be a boolean.",
      400
    );
  }

  if (
    record.migrateOnlyIfEmpty !== undefined &&
    typeof record.migrateOnlyIfEmpty !== "boolean"
  ) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "`migrateOnlyIfEmpty` must be a boolean.",
      400
    );
  }

  const migrateOnlyIfEmpty = record.migrateOnlyIfEmpty === true;
  if (
    migrateOnlyIfEmpty &&
    existing &&
    Object.keys(existing.keys).length > 0
  ) {
    return jsonNoStore(toByokVaultStatus(existing, true));
  }

  const nextPersistent =
    typeof record.persistent === "boolean"
      ? record.persistent
      : Boolean(existing?.persistent);

  const nextKeys: Partial<Record<ByokProvider, ByokVaultEntry>> = {
    ...(existing?.keys ?? {}),
  };

  if (record.providers !== undefined) {
    if (
      !record.providers ||
      typeof record.providers !== "object" ||
      Array.isArray(record.providers)
    ) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "`providers` must be an object mapping provider IDs to key entries or null.",
        400
      );
    }

    const providersRecord = record.providers as Record<string, unknown>;
    for (const [providerKey, rawEntry] of Object.entries(providersRecord)) {
      if (!isByokProvider(providerKey)) {
        return apiErrorResponse(
          "VALIDATION_ERROR",
          `Unsupported BYOK provider: ${providerKey}.`,
          400
        );
      }

      if (rawEntry === null) {
        delete nextKeys[providerKey];
        continue;
      }

      if (
        !rawEntry ||
        typeof rawEntry !== "object" ||
        Array.isArray(rawEntry)
      ) {
        return apiErrorResponse(
          "VALIDATION_ERROR",
          `Invalid entry for provider ${providerKey}.`,
          400
        );
      }

      const entryRecord = rawEntry as Record<string, unknown>;
      const hasApiKey = Object.prototype.hasOwnProperty.call(
        entryRecord,
        "apiKey"
      );
      const hasAccountId = Object.prototype.hasOwnProperty.call(
        entryRecord,
        "accountId"
      );

      if (hasApiKey && entryRecord.apiKey !== undefined && typeof entryRecord.apiKey !== "string") {
        return apiErrorResponse(
          "VALIDATION_ERROR",
          `API key for ${providerKey} must be a string.`,
          400
        );
      }
      if (hasAccountId && entryRecord.accountId !== undefined && typeof entryRecord.accountId !== "string") {
        return apiErrorResponse(
          "VALIDATION_ERROR",
          `Account ID for ${providerKey} must be a string.`,
          400
        );
      }

      if (providerKey === "cloudflare") {
        const prev = existing?.keys.cloudflare;
        const apiKey =
          typeof entryRecord.apiKey === "string"
            ? entryRecord.apiKey.trim()
            : prev?.apiKey ?? "";
        const accountId =
          typeof entryRecord.accountId === "string"
            ? entryRecord.accountId.trim()
            : prev?.accountId ?? "";

        if (
          apiKey.length > MAX_BYOK_FIELD_LENGTH ||
          accountId.length > MAX_BYOK_FIELD_LENGTH
        ) {
          return apiErrorResponse(
            "VALIDATION_ERROR",
            `Cloudflare credentials must be ${MAX_BYOK_FIELD_LENGTH} characters or fewer.`,
            400
          );
        }

        if (!apiKey && !accountId) {
          delete nextKeys.cloudflare;
          continue;
        }

        if (!apiKey || !accountId) {
          return apiErrorResponse(
            "VALIDATION_ERROR",
            "Both Cloudflare API Token and Account ID are required.",
            400,
            { provider: "cloudflare" }
          );
        }

        if (!PRINTABLE_ASCII_REGEX.test(apiKey)) {
          return apiErrorResponse(
            "VALIDATION_ERROR",
            "Cloudflare API Token contains invalid characters.",
            400,
            { provider: "cloudflare" }
          );
        }

        if (!CLOUDFLARE_ACCOUNT_ID_REGEX.test(accountId)) {
          return apiErrorResponse(
            "VALIDATION_ERROR",
            "Cloudflare Account ID contains invalid characters.",
            400,
            { provider: "cloudflare" }
          );
        }

        nextKeys.cloudflare = { apiKey, accountId };
      } else {
        if (!hasApiKey || typeof entryRecord.apiKey !== "string") {
          return apiErrorResponse(
            "VALIDATION_ERROR",
            `API key for ${providerKey} must be provided as a string.`,
            400
          );
        }

        const apiKey = entryRecord.apiKey.trim();
        if (apiKey.length > MAX_BYOK_FIELD_LENGTH) {
          return apiErrorResponse(
            "VALIDATION_ERROR",
            `API key for ${providerKey} must be ${MAX_BYOK_FIELD_LENGTH} characters or fewer.`,
            400
          );
        }

        if (!apiKey) {
          delete nextKeys[providerKey];
        } else {
          if (!PRINTABLE_ASCII_REGEX.test(apiKey)) {
            return apiErrorResponse(
              "VALIDATION_ERROR",
              `API key for ${providerKey} contains invalid characters.`,
              400
            );
          }
          nextKeys[providerKey] = { apiKey };
        }
      }
    }
  }

  if (Object.keys(nextKeys).length === 0) {
    const response = jsonNoStore(
      toByokVaultStatus({ persistent: false, keys: {} }, true)
    );
    response.cookies.set(
      BYOK_VAULT_COOKIE_NAME,
      "",
      getClearByokVaultCookieOptions()
    );
    return response;
  }

  const nextVault: DecryptedByokVault = {
    persistent: nextPersistent,
    keys: nextKeys,
  };

  try {
    const sealed = sealByokVault(nextVault);
    const response = jsonNoStore(toByokVaultStatus(nextVault, true));
    response.cookies.set(
      BYOK_VAULT_COOKIE_NAME,
      sealed,
      getByokVaultCookieOptions(nextPersistent)
    );
    return response;
  } catch (error) {
    if (error instanceof ByokVaultSizeError) {
      return apiErrorResponse("VALIDATION_ERROR", error.message, 400);
    }
    if (error instanceof ByokVaultUnavailableError) {
      return apiErrorResponse("PROVIDER_ERROR", error.message, 503);
    }
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Failed to encrypt BYOK vault cookie.",
      500
    );
  }
}

export async function DELETE(request: Request) {
  if (!isSameOriginMutation(request)) {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Cross-origin BYOK vault mutation rejected.",
      403
    );
  }

  const response = jsonNoStore(
    toByokVaultStatus(null, isByokVaultConfigured())
  );
  response.cookies.set(
    BYOK_VAULT_COOKIE_NAME,
    "",
    getClearByokVaultCookieOptions()
  );
  return response;
}
