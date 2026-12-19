import { isIP } from "node:net";
import { RATE_LIMIT_MAX_ATTEMPTS, RATE_LIMIT_WINDOW_MS } from "./constants";
import { getSocketRemoteIp } from "./remote-address";

const FALLBACK_CLIENT_KEY = "unknown-client";
const HEADER_NAME_REGEX = /^[a-z0-9-]+$/;
const IPV4_PORT_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}:\d+$/;

export function parseTrustedProxyHops(
  raw: string | undefined
): number {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return 0;
  const hops = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(hops) && hops > 0 ? hops : 0;
}

function getTrustedProxyHops(): number {
  return parseTrustedProxyHops(process.env.TRUSTED_PROXY_HOPS);
}

function getTrustedClientIpHeader(): string | null {
  const configured = process.env.TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (configured && HEADER_NAME_REGEX.test(configured)) {
    return configured;
  }

  // Managed platforms inject these headers themselves and strip client-
  // supplied values, so they are a trustworthy client IP source there.
  if (process.env.VERCEL === "1") {
    return "x-vercel-forwarded-for";
  }
  if (process.env.CF_PAGES === "1") {
    return "cf-connecting-ip";
  }

  return null;
}

export function hasTrustedClientIpSource(): boolean {
  return (
    getTrustedProxyHops() > 0 || getTrustedClientIpHeader() !== null
  );
}

function extractFirstIp(headerValue: string | null): string | null {
  if (!headerValue) return null;
  for (const part of headerValue.split(",")) {
    const ip = normalizeIp(part);
    if (ip) return ip;
  }
  return null;
}

function normalizeIp(value: string): string | null {
  let candidate = value.trim();
  if (!candidate) return null;

  // Strip optional brackets around IPv6 and a trailing port (e.g. [::1]:3000).
  if (candidate.startsWith("[")) {
    const closing = candidate.indexOf("]");
    if (closing === -1) return null;
    const rest = candidate.slice(closing + 1);
    if (rest && !/^:\d+$/.test(rest)) return null;
    candidate = candidate.slice(1, closing);
  } else if (IPV4_PORT_REGEX.test(candidate)) {
    // Only strip IPv4:port forms; IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
    // also contains both "." and ":" and must be validated as IPv6.
    candidate = candidate.slice(0, candidate.lastIndexOf(":"));
  }

  return isIP(candidate) ? candidate : null;
}

type RateLimitStore = Map<string, number[]>;

type GlobalWithRateLimit = typeof globalThis & {
  __slashstudioLoginRateLimit?: RateLimitStore;
};

const globalForRateLimit = globalThis as GlobalWithRateLimit;

function getStore(): RateLimitStore {
  if (!globalForRateLimit.__slashstudioLoginRateLimit) {
    globalForRateLimit.__slashstudioLoginRateLimit = new Map<string, number[]>();
  }
  return globalForRateLimit.__slashstudioLoginRateLimit;
}

function pruneExpired(timestamps: number[], now: number): number[] {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  return timestamps.filter((ts) => ts > cutoff);
}

function computeRetryAfterSec(attempts: number[], now: number): number {
  if (attempts.length === 0) return 0;
  const oldest = attempts[0];
  const remainingMs = oldest + RATE_LIMIT_WINDOW_MS - now;
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

export function getClientIp(request: Request): string {
  const trustedProxyHops = getTrustedProxyHops();

  // Do not trust caller-controlled forwarding headers unless an explicit
  // number of trusted reverse-proxy hops is configured.
  if (trustedProxyHops > 0) {
    const forwardedFor = request.headers.get("x-forwarded-for");
    if (forwardedFor) {
      const chain = forwardedFor.split(",").map((part) => part.trim());

      // Walk from the right: the rightmost entries are appended by trusted
      // proxies, so the client is `trustedProxyHops` entries from the end.
      const candidate = chain[chain.length - trustedProxyHops];
      const ip = candidate ? normalizeIp(candidate) : null;
      if (ip) return ip;
    }
  }

  // Explicitly configured or managed-platform client IP header.
  const trustedHeader = getTrustedClientIpHeader();
  if (trustedHeader) {
    const ip = extractFirstIp(request.headers.get(trustedHeader));
    if (ip) return ip;
  }

  // Direct connections: read the peer address captured from the Node socket
  // by instrumentation. The header is authenticated with a per-process token
  // so callers cannot spoof it if the server patch was not installed.
  const socketValue = getSocketRemoteIp(request);
  const socketIp = socketValue ? normalizeIp(socketValue) : null;
  if (socketIp) return socketIp;

  // Last resort only (e.g. runtimes without a socket/trusted IP source).
  return FALLBACK_CLIENT_KEY;
}

export interface RateLimitStatus {
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSec: number;
}

export function checkLoginRateLimit(ip: string, now = Date.now()): RateLimitStatus {
  const store = getStore();
  const active = pruneExpired(store.get(ip) ?? [], now);

  if (active.length === 0) {
    store.delete(ip);
    return {
      allowed: true,
      remainingAttempts: RATE_LIMIT_MAX_ATTEMPTS,
      retryAfterSec: 0,
    };
  }

  store.set(ip, active);

  if (active.length >= RATE_LIMIT_MAX_ATTEMPTS) {
    return {
      allowed: false,
      remainingAttempts: 0,
      retryAfterSec: computeRetryAfterSec(active, now),
    };
  }

  return {
    allowed: true,
    remainingAttempts: RATE_LIMIT_MAX_ATTEMPTS - active.length,
    retryAfterSec: 0,
  };
}

export function recordFailedLoginAttempt(
  ip: string,
  now = Date.now()
): { remainingAttempts: number; retryAfterSec: number } {
  const store = getStore();
  const active = pruneExpired(store.get(ip) ?? [], now);
  active.push(now);

  // Prevent unbounded key accumulation from distributed probes.
  if (store.size >= 10_000) {
    for (const [key, timestamps] of store.entries()) {
      if (pruneExpired(timestamps, now).length === 0) {
        store.delete(key);
      }
    }
    if (store.size >= 10_000) {
      for (const key of store.keys()) {
        if (store.size < 10_000) break;
        store.delete(key);
      }
    }
  }

  store.set(ip, active);
  const remainingAttempts = Math.max(0, RATE_LIMIT_MAX_ATTEMPTS - active.length);
  const retryAfterSec =
    remainingAttempts === 0 ? computeRetryAfterSec(active, now) : 0;

  return { remainingAttempts, retryAfterSec };
}

export function clearLoginRateLimit(ip: string): void {
  getStore().delete(ip);
}

const MAX_RATE_LIMIT_KEYS = 10_000;

interface RequestRateLimitBucket {
  timestamps: number[];
  windowMs: number;
}

type RequestRateLimitStore = Map<string, RequestRateLimitBucket>;

type GlobalWithRequestRateLimit = typeof globalThis & {
  __slashstudioRequestRateLimit?: RequestRateLimitStore;
};

const globalForRequestRateLimit = globalThis as GlobalWithRequestRateLimit;

function getRequestRateLimitStore(): RequestRateLimitStore {
  if (!globalForRequestRateLimit.__slashstudioRequestRateLimit) {
    globalForRequestRateLimit.__slashstudioRequestRateLimit = new Map();
  }
  return globalForRequestRateLimit.__slashstudioRequestRateLimit;
}

export interface ConsumeRateLimitOptions {
  maxAttempts: number;
  windowMs: number;
}

/**
 * Records an attempt for a named sliding-window rate limit bucket.
 * Callers should consume an attempt only when about to perform the limited
 * operation so cached/idempotent requests do not use up the quota.
 */
export function consumeRateLimit(
  key: string,
  options: ConsumeRateLimitOptions,
  now = Date.now()
): RateLimitStatus {
  const store = getRequestRateLimitStore();
  const cutoff = now - options.windowMs;
  const existing = store.get(key);
  const existingTimestamps = Array.isArray(existing)
    ? existing
    : existing?.timestamps ?? [];
  const active = existingTimestamps.filter((ts) => ts > cutoff);

  if (active.length >= options.maxAttempts) {
    store.set(key, { timestamps: active, windowMs: options.windowMs });
    return {
      allowed: false,
      remainingAttempts: 0,
      retryAfterSec: Math.max(
        1,
        Math.ceil((active[0] + options.windowMs - now) / 1000)
      ),
    };
  }

  active.push(now);
  store.set(key, { timestamps: active, windowMs: options.windowMs });

  if (store.size > MAX_RATE_LIMIT_KEYS) {
    for (const [existingKey, entry] of store.entries()) {
      const timestamps = Array.isArray(entry) ? entry : entry.timestamps;
      const entryWindowMs = Array.isArray(entry)
        ? options.windowMs
        : entry.windowMs;
      const entryCutoff = now - entryWindowMs;
      if (timestamps.every((ts) => ts <= entryCutoff)) {
        store.delete(existingKey);
      }
    }
    if (store.size > MAX_RATE_LIMIT_KEYS) {
      for (const existingKey of store.keys()) {
        if (store.size <= MAX_RATE_LIMIT_KEYS) break;
        store.delete(existingKey);
      }
    }
  }

  return {
    allowed: true,
    remainingAttempts: Math.max(0, options.maxAttempts - active.length),
    retryAfterSec: 0,
  };
}
