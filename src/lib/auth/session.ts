import crypto from "node:crypto";
import { SESSION_TTL_SECONDS } from "./constants";

export interface SessionPayload {
  role: "admin";
  iat: number;
  exp: number;
  jti: string;
}

function getAdminPassphrase(): string | null {
  const value = process.env.ADMIN_PASSPHRASE;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function getSessionSecret(): string | null {
  const value = process.env.SESSION_SECRET;
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function isAuthConfigured(): boolean {
  return Boolean(getAdminPassphrase() && getSessionSecret());
}

/**
 * Verifies an admin passphrase candidate against ADMIN_PASSPHRASE using
 * fixed-length HMAC-SHA256 digests and crypto.timingSafeEqual so length
 * differences never throw or leak timing information.
 */
export function verifyAdminPassphrase(candidate: string): boolean {
  const expected = getAdminPassphrase();
  if (!expected || typeof candidate !== "string" || candidate.length === 0) {
    return false;
  }

  const hmacKey = getSessionSecret() ?? "slashstudio-passphrase-compare";
  const candidateDigest = crypto
    .createHmac("sha256", hmacKey)
    .update(candidate, "utf8")
    .digest();
  const expectedDigest = crypto
    .createHmac("sha256", hmacKey)
    .update(expected, "utf8")
    .digest();

  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function createSessionToken(): string {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error("SESSION_SECRET environment variable is not configured.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    role: "admin",
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
    jti: crypto.randomBytes(16).toString("hex"),
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signature = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload, "utf8")
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(
  token: string | undefined | null
): SessionPayload | null {
  if (!token || typeof token !== "string") {
    return null;
  }

  const secret = getSessionSecret();
  if (!secret) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) {
    return null;
  }

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload, "utf8")
    .digest("base64url");

  const providedSignatureBuf = Buffer.from(providedSignature, "utf8");
  const expectedSignatureBuf = Buffer.from(expectedSignature, "utf8");

  if (providedSignatureBuf.length !== expectedSignatureBuf.length) {
    return null;
  }

  if (!crypto.timingSafeEqual(providedSignatureBuf, expectedSignatureBuf)) {
    return null;
  }

  try {
    const rawJson = Buffer.from(encodedPayload, "base64url").toString("utf8");
    const parsed = JSON.parse(rawJson) as Partial<SessionPayload>;

    if (
      parsed.role !== "admin" ||
      typeof parsed.iat !== "number" ||
      !Number.isFinite(parsed.iat) ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      typeof parsed.jti !== "string" ||
      parsed.jti.length === 0
    ) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) {
      return null;
    }

    return {
      role: "admin",
      iat: parsed.iat,
      exp: parsed.exp,
      jti: parsed.jti,
    };
  } catch {
    return null;
  }
}

export function getSessionCookieOptions(maxAge = SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
