import crypto from "node:crypto";
import type { ByokProviderKeyStatus, ByokVaultStatus } from "@/lib/settings/types";
import {
  BYOK_PROVIDERS,
  BYOK_VAULT_PERSISTENT_TTL_SECONDS,
  type ByokProvider,
} from "./constants";

export const MAX_BYOK_FIELD_LENGTH = 512;
export const MAX_BYOK_COOKIE_VALUE_BYTES = 3800;

const VAULT_VERSION = 1;
const VAULT_VERSION_PREFIX = "v1";
const VAULT_AAD = Buffer.from("slashstudio-byok-vault-v1", "utf8");
const VAULT_HKDF_SALT = Buffer.from("slashstudio-byok-vault-salt-v1", "utf8");
const VAULT_HKDF_INFO = Buffer.from(
  "slashstudio-byok-vault-aes-256-gcm-v1",
  "utf8"
);
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface ByokVaultEntry {
  apiKey: string;
  accountId?: string;
}

export interface DecryptedByokVault {
  persistent: boolean;
  keys: Partial<Record<ByokProvider, ByokVaultEntry>>;
}

export class ByokVaultUnavailableError extends Error {
  constructor(
    message = "Encrypted BYOK vault is unavailable. Set BYOK_VAULT_SECRET or SESSION_SECRET."
  ) {
    super(message);
    this.name = "ByokVaultUnavailableError";
  }
}

export class ByokVaultSizeError extends Error {
  constructor(
    message = "Too many API keys to fit in a secure browser cookie. Remove an unused key and try again."
  ) {
    super(message);
    this.name = "ByokVaultSizeError";
  }
}

type GlobalWithDevVaultSecret = typeof globalThis & {
  __slashstudioDevByokVaultSecret?: string;
  __slashstudioDevByokVaultWarned?: boolean;
};

const globalForDevVault = globalThis as GlobalWithDevVaultSecret;

function resolveVaultMasterSecret(): string | null {
  const dedicated = process.env.BYOK_VAULT_SECRET?.trim();
  if (dedicated) {
    return dedicated;
  }

  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (sessionSecret) {
    return sessionSecret;
  }

  if (process.env.NODE_ENV === "production") {
    return null;
  }

  if (!globalForDevVault.__slashstudioDevByokVaultSecret) {
    globalForDevVault.__slashstudioDevByokVaultSecret = crypto
      .randomBytes(32)
      .toString("hex");
  }

  if (!globalForDevVault.__slashstudioDevByokVaultWarned) {
    globalForDevVault.__slashstudioDevByokVaultWarned = true;
    console.warn(
      "[byok-vault] Neither BYOK_VAULT_SECRET nor SESSION_SECRET is set; using an ephemeral in-memory dev secret. Stored BYOK cookies will reset on server restart."
    );
  }

  return globalForDevVault.__slashstudioDevByokVaultSecret;
}

export function isByokVaultConfigured(): boolean {
  return resolveVaultMasterSecret() !== null;
}

function deriveVaultKey(): Buffer {
  const masterSecret = resolveVaultMasterSecret();
  if (!masterSecret) {
    throw new ByokVaultUnavailableError();
  }

  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(masterSecret, "utf8"),
      VAULT_HKDF_SALT,
      VAULT_HKDF_INFO,
      32
    )
  );
}

function isByokProvider(value: string): value is ByokProvider {
  return (BYOK_PROVIDERS as readonly string[]).includes(value);
}

function normalizeVaultKeys(
  keys: Partial<Record<ByokProvider, ByokVaultEntry>>
): Partial<Record<ByokProvider, ByokVaultEntry>> {
  const cleaned: Partial<Record<ByokProvider, ByokVaultEntry>> = {};

  for (const provider of BYOK_PROVIDERS) {
    const entry = keys[provider];
    if (!entry) continue;
    const apiKey = typeof entry.apiKey === "string" ? entry.apiKey.trim() : "";
    if (!apiKey || apiKey.length > MAX_BYOK_FIELD_LENGTH) continue;

    if (provider === "cloudflare") {
      const accountId =
        typeof entry.accountId === "string" ? entry.accountId.trim() : "";
      if (!accountId || accountId.length > MAX_BYOK_FIELD_LENGTH) continue;
      cleaned[provider] = { apiKey, accountId };
    } else {
      cleaned[provider] = { apiKey };
    }
  }

  return cleaned;
}

interface CompactVaultPayload {
  v: number;
  p: boolean;
  k: Partial<Record<ByokProvider, ByokVaultEntry>>;
}

export function sealByokVault(vault: DecryptedByokVault): string {
  const key = deriveVaultKey();
  const payload: CompactVaultPayload = {
    v: VAULT_VERSION,
    p: Boolean(vault.persistent),
    k: normalizeVaultKeys(vault.keys),
  };

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(VAULT_AAD);

  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const token = `${VAULT_VERSION_PREFIX}.${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
  if (Buffer.byteLength(token, "utf8") > MAX_BYOK_COOKIE_VALUE_BYTES) {
    throw new ByokVaultSizeError();
  }

  return token;
}

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

export function unsealByokVaultCookie(
  rawCookie: string | undefined | null
): DecryptedByokVault | null {
  if (!rawCookie || typeof rawCookie !== "string") {
    return null;
  }

  const parts = rawCookie.split(".");
  if (parts.length !== 4) {
    return null;
  }

  const [version, ivB64, tagB64, ciphertextB64] = parts;
  if (
    version !== VAULT_VERSION_PREFIX ||
    !ivB64 ||
    !tagB64 ||
    !ciphertextB64 ||
    !BASE64URL_REGEX.test(ivB64) ||
    !BASE64URL_REGEX.test(tagB64) ||
    !BASE64URL_REGEX.test(ciphertextB64)
  ) {
    return null;
  }

  let key: Buffer;
  try {
    key = deriveVaultKey();
  } catch {
    return null;
  }

  try {
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const ciphertext = Buffer.from(ciphertextB64, "base64url");

    if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
      return null;
    }

    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(VAULT_AAD);
    decipher.setAuthTag(tag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");

    const parsed = JSON.parse(decrypted) as Record<string, unknown> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.v !== VAULT_VERSION ||
      typeof parsed.p !== "boolean" ||
      !parsed.k ||
      typeof parsed.k !== "object" ||
      Array.isArray(parsed.k)
    ) {
      return null;
    }

    const rawKeys = parsed.k as Record<string, unknown>;
    const validatedKeys: Partial<Record<ByokProvider, ByokVaultEntry>> = {};

    for (const [providerKey, rawEntry] of Object.entries(rawKeys)) {
      if (!isByokProvider(providerKey)) {
        return null;
      }
      if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
        return null;
      }

      const entryRecord = rawEntry as Record<string, unknown>;
      if (typeof entryRecord.apiKey !== "string") {
        return null;
      }
      const apiKey = entryRecord.apiKey.trim();
      if (!apiKey || apiKey.length > MAX_BYOK_FIELD_LENGTH) {
        return null;
      }

      if (providerKey === "cloudflare") {
        if (typeof entryRecord.accountId !== "string") {
          continue;
        }
        const accountId = entryRecord.accountId.trim();
        if (!accountId || accountId.length > MAX_BYOK_FIELD_LENGTH) {
          continue;
        }
        validatedKeys[providerKey] = { apiKey, accountId };
      } else {
        validatedKeys[providerKey] = { apiKey };
      }
    }

    return {
      persistent: parsed.p,
      keys: validatedKeys,
    };
  } catch {
    return null;
  }
}

export function maskLast4(secret: string | undefined | null): string | null {
  if (!secret || typeof secret !== "string") return null;
  const trimmed = secret.trim();
  if (trimmed.length < 8) return null;
  return trimmed.slice(-4);
}

export function toByokVaultStatus(
  vault: DecryptedByokVault | null,
  available = isByokVaultConfigured()
): ByokVaultStatus {
  const providers = {} as Record<ByokProvider, ByokProviderKeyStatus>;

  for (const provider of BYOK_PROVIDERS) {
    const entry = vault?.keys[provider];
    if (provider === "cloudflare") {
      const configured = Boolean(entry?.apiKey && entry?.accountId);
      providers[provider] = {
        configured,
        last4: configured ? maskLast4(entry?.apiKey) : null,
        accountIdLast4: configured ? maskLast4(entry?.accountId) : null,
      };
    } else {
      const configured = Boolean(entry?.apiKey);
      providers[provider] = {
        configured,
        last4: configured ? maskLast4(entry?.apiKey) : null,
      };
    }
  }

  return {
    available,
    persistent: Boolean(vault?.persistent),
    providers,
  };
}

export function getByokVaultCookieOptions(persistent: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    ...(persistent ? { maxAge: BYOK_VAULT_PERSISTENT_TTL_SECONDS } : {}),
  };
}

export function getClearByokVaultCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  };
}
