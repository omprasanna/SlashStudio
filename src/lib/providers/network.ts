import dns from "node:dns/promises";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { abortError, withAbort } from "./abort";
import { ProviderError, type ProviderId } from "./types";

export const MAX_PROVIDER_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_PROVIDER_VIDEO_BYTES = 100 * 1024 * 1024;

interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

function isPrivateIpv4Octets(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number.parseInt(segment, 10));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  return isPrivateIpv4Octets(parts[0], parts[1], parts[2]);
}

function parseIpv6Groups(rawIp: string): number[] | null {
  const withoutBrackets = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  const ip = withoutBrackets.split("%")[0] ?? "";
  if (!ip || isIP(ip) !== 6) return null;

  const parts = ip.split("::");
  if (parts.length > 2) return null;

  const parseSegmentList = (segmentStr: string): number[] | null => {
    if (!segmentStr) return [];
    const tokens = segmentStr.split(":");
    const result: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes(".")) {
        if (i !== tokens.length - 1 || isIP(token) !== 4) return null;
        const octets = token.split(".").map((o) => Number.parseInt(o, 10));
        result.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        result.push(Number.parseInt(token, 16));
      }
    }
    return result;
  };

  const left = parseSegmentList(parts[0]);
  if (!left) return null;

  if (parts.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSegmentList(parts[1]);
  if (!right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function embeddedIpv4IsPrivate(hi: number, lo: number): boolean {
  const a = (hi >> 8) & 0xff;
  const b = hi & 0xff;
  const c = (lo >> 8) & 0xff;
  return isPrivateIpv4Octets(a, b, c);
}

function isPrivateIpv6(rawIp: string): boolean {
  const g = parseIpv6Groups(rawIp);
  if (!g) return true;

  // ::/96 (unspecified ::, loopback ::1, deprecated IPv4-compatible)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0
  ) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0xffff
  ) {
    return embeddedIpv4IsPrivate(g[6], g[7]);
  }

  // ::ffff:0:0:0/96 (IPv4-translated)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0xffff &&
    g[5] === 0
  ) {
    return true;
  }

  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
  if (g[0] === 0x0064 && g[1] === 0xff9b) {
    if (g[2] === 0x0001) return true;
    if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return embeddedIpv4IsPrivate(g[6], g[7]);
    }
  }

  // 100::/64 (discard-only)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) {
    return true;
  }

  // 2001:db8::/32 (documentation) and 2001::/32 (Teredo)
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0x0000)) {
    return true;
  }

  // 2002::/16 (6to4 — carries embedded IPv4 in groups 1 and 2)
  if (g[0] === 0x2002) {
    return embeddedIpv4IsPrivate(g[1], g[2]);
  }

  // fc00::/7 (unique local)
  if ((g[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (multicast)
  if ((g[0] & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedPrivateHost(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!normalized) return true;
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized === "metadata.google.internal"
  ) {
    return true;
  }

  const ipVersion = isIP(normalized);
  if (ipVersion === 4) return isPrivateIpv4(normalized);
  if (ipVersion === 6) return isPrivateIpv6(normalized);

  // Reject single-label hostnames (e.g., Docker service names like "caddy", "redis").
  if (!normalized.includes(".")) {
    return true;
  }

  return false;
}

function hostMatchesAllowlist(
  hostname: string,
  allowlist: ReadonlyArray<string | RegExp>
): boolean {
  const normalized = hostname.trim().toLowerCase();
  return allowlist.some((rule) =>
    typeof rule === "string"
      ? normalized === rule.toLowerCase()
      : rule.test(normalized)
  );
}

export function assertPublicHttpsUrl(
  rawUrl: string,
  provider: ProviderId
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: 502,
      message: `${provider} returned an invalid URL.`,
      retryable: false,
    });
  }

  if (
    parsed.protocol !== "https:" ||
    (parsed.port !== "" && parsed.port !== "443") ||
    parsed.username ||
    parsed.password ||
    isBlockedPrivateHost(parsed.hostname)
  ) {
    throw new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: 502,
      message: `${provider} returned a disallowed URL.`,
      retryable: false,
    });
  }

  return parsed;
}

export async function assertPublicHostnameResolvesSafely(
  hostname: string,
  provider: ProviderId,
  signal?: AbortSignal
): Promise<ResolvedAddress[]> {
  if (signal?.aborted) {
    throw abortError();
  }

  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");

  if (isBlockedPrivateHost(normalized)) {
    throw new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: 502,
      message: `${provider} returned a disallowed host.`,
      retryable: false,
    });
  }

  const literalVersion = isIP(normalized);
  if (literalVersion === 4 || literalVersion === 6) {
    return [{ address: normalized, family: literalVersion }];
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await withAbort(
      dns.lookup(normalized, { all: true, verbatim: true }),
      signal
    );
  } catch (err) {
    if (signal?.aborted) {
      throw err instanceof Error ? err : abortError();
    }
    throw new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: 503,
      message: `${provider} media host could not be resolved.`,
      retryable: true,
    });
  }

  if (records.length === 0) {
    throw new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: 502,
      message: `${provider} media host returned no DNS records.`,
      retryable: false,
    });
  }

  const resolved: ResolvedAddress[] = [];
  for (const record of records) {
    if (
      (record.family !== 4 && record.family !== 6) ||
      isBlockedPrivateHost(record.address)
    ) {
      throw new ProviderError({
        provider,
        code: "UNAVAILABLE",
        status: 502,
        message: `${provider} resolved to a disallowed host address.`,
        retryable: false,
      });
    }
    resolved.push({
      address: record.address,
      family: record.family,
    });
  }

  return resolved;
}

export function assertAllowedProviderUrl(
  rawUrl: string,
  allowedHosts: ReadonlyArray<string | RegExp>,
  provider: ProviderId
): URL {
  const parsed = assertPublicHttpsUrl(rawUrl, provider);
  if (!hostMatchesAllowlist(parsed.hostname, allowedHosts)) {
    throw new ProviderError({
      provider,
      code: "UNAVAILABLE",
      status: 502,
      message: `${provider} returned an unexpected host URL.`,
      retryable: false,
    });
  }
  return parsed;
}

function stripAuthorizationHeader(
  headers?: Record<string, string>
): Record<string, string> {
  if (!headers) return {};
  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== "authorization") {
      filtered[key] = value;
    }
  }
  return filtered;
}

function withIdentityEncoding(
  headers?: Record<string, string>
): Record<string, string> {
  const result: Record<string, string> = {};
  let hasAcceptEncoding = false;
  if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === "accept-encoding") {
        hasAcceptEncoding = true;
      }
      result[key] = value;
    }
  }
  if (!hasAcceptEncoding) {
    result["Accept-Encoding"] = "identity";
  }
  return result;
}

type PinnedHttpsOutcome =
  | { kind: "redirect"; location: string }
  | { kind: "response"; response: Response };

function httpsGetWithPinnedAddresses(
  url: URL,
  resolvedAddresses: ResolvedAddress[],
  headers: Record<string, string> | undefined,
  signal: AbortSignal | undefined
): Promise<PinnedHttpsOutcome> {
  if (signal?.aborted) {
    return Promise.reject(abortError());
  }

  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "GET",
        agent: false,
        headers: withIdentityEncoding(headers),
        signal,
        lookup: (_hostname, lookupOpts, callback) => {
          if (
            lookupOpts &&
            typeof lookupOpts === "object" &&
            "all" in lookupOpts &&
            lookupOpts.all
          ) {
            callback(null, resolvedAddresses);
          } else {
            callback(
              null,
              resolvedAddresses[0].address,
              resolvedAddresses[0].family
            );
          }
        },
      },
      (res) => {
        try {
          const status = res.statusCode ?? 502;
          const location =
            typeof res.headers.location === "string"
              ? res.headers.location
              : null;

          if (status >= 300 && status < 400 && location) {
            // Attach an error handler before destroying so peer TCP resets
            // cannot trigger an uncaught 'error' event on IncomingMessage.
            res.on("error", () => {});
            res.resume();
            res.destroy();
            resolve({ kind: "redirect", location });
            return;
          }

          if (status < 200 || status > 599) {
            res.on("error", () => {});
            res.resume();
            res.destroy();
            reject(new Error(`Upstream returned invalid HTTP status ${status}.`));
            return;
          }

          const responseHeaders = new Headers();
          for (const [key, val] of Object.entries(res.headers)) {
            if (Array.isArray(val)) {
              for (const item of val) {
                responseHeaders.append(key, item);
              }
            } else if (typeof val === "string") {
              responseHeaders.set(key, val);
            }
          }

          const isNullBodyStatus =
            status === 204 || status === 205 || status === 304;
          if (isNullBodyStatus) {
            res.on("error", () => {});
            res.resume();
            resolve({
              kind: "response",
              response: new Response(null, { status, headers: responseHeaders }),
            });
            return;
          }

          // Convert to a Web ReadableStream synchronously inside the response
          // callback so IncomingMessage always has error listeners attached.
          const webStream = Readable.toWeb(res) as ReadableStream<Uint8Array>;
          resolve({
            kind: "response",
            response: new Response(webStream, {
              status,
              headers: responseHeaders,
            }),
          });
        } catch (err) {
          res.on("error", () => {});
          res.resume();
          res.destroy();
          reject(err);
        }
      }
    );

    req.on("error", reject);
    req.end();
  });
}

export async function safeFetchMedia(
  rawUrl: string,
  options: {
    provider: ProviderId;
    headers?: Record<string, string>;
    authAllowedHosts?: ReadonlyArray<string | RegExp>;
    signal?: AbortSignal;
    maxRedirects?: number;
  }
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 5;
  let currentUrl = assertPublicHttpsUrl(rawUrl, options.provider);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const resolvedAddresses = await assertPublicHostnameResolvesSafely(
      currentUrl.hostname,
      options.provider,
      options.signal
    );

    const canSendAuth =
      !options.authAllowedHosts ||
      hostMatchesAllowlist(currentUrl.hostname, options.authAllowedHosts);
    const requestHeaders = canSendAuth
      ? options.headers
      : stripAuthorizationHeader(options.headers);

    const outcome = await httpsGetWithPinnedAddresses(
      currentUrl,
      resolvedAddresses,
      requestHeaders,
      options.signal
    );

    if (outcome.kind === "redirect") {
      if (hop === maxRedirects) {
        throw new ProviderError({
          provider: options.provider,
          code: "UNAVAILABLE",
          status: 502,
          message: `${options.provider} exceeded maximum download redirects.`,
          retryable: true,
        });
      }
      let nextRaw: string;
      try {
        nextRaw = new URL(outcome.location, currentUrl).toString();
      } catch {
        throw new ProviderError({
          provider: options.provider,
          code: "UNAVAILABLE",
          status: 502,
          message: `${options.provider} returned an invalid redirect URL.`,
          retryable: false,
        });
      }
      currentUrl = assertPublicHttpsUrl(nextRaw, options.provider);
      continue;
    }

    return outcome.response;
  }

  throw new ProviderError({
    provider: options.provider,
    code: "UNAVAILABLE",
    status: 502,
    message: `${options.provider} download redirect loop.`,
    retryable: true,
  });
}

export async function readResponseBufferWithLimit(
  response: Response,
  maxBytes: number,
  provider: ProviderId
): Promise<Buffer> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isSafeInteger(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new ProviderError({
        provider,
        code: "UNAVAILABLE",
        status: 502,
        message: `${provider} returned a media file exceeding the maximum allowed size.`,
        retryable: false,
      });
    }
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ProviderError({
          provider,
          code: "UNAVAILABLE",
          status: 502,
          message: `${provider} returned a media file exceeding the maximum allowed size.`,
          retryable: false,
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}
