import crypto from "node:crypto";
import http from "node:http";

const INTERNAL_HEADER_PREFIX = "x-slashstudio-remote-";

interface RemoteAddressState {
  headerName: string;
  token: string;
}

type GlobalWithRemoteAddress = typeof globalThis & {
  __slashstudioRemoteAddress?: RemoteAddressState;
};

const globalForRemoteAddress = globalThis as GlobalWithRemoteAddress;

type PatchedEmit = typeof http.Server.prototype.emit & {
  __slashstudioRemoteIpPatched?: boolean;
};

/**
 * Captures the peer socket address on every incoming HTTP request so route
 * handlers can rate-limit per client without trusting spoofable forwarding
 * headers. Web `Request` objects do not expose the underlying socket.
 *
 * The internal header name and value prefix are random per process so callers
 * cannot forge them when the HTTP server patch is not in effect.
 */
export function installRemoteAddressHeader(): void {
  if (globalForRemoteAddress.__slashstudioRemoteAddress) return;

  const originalEmit = http.Server.prototype.emit as PatchedEmit;
  if (originalEmit.__slashstudioRemoteIpPatched) return;

  const state: RemoteAddressState = {
    headerName: `${INTERNAL_HEADER_PREFIX}${crypto
      .randomBytes(8)
      .toString("hex")}`,
    token: crypto.randomBytes(16).toString("hex"),
  };
  globalForRemoteAddress.__slashstudioRemoteAddress = state;

  const patchedEmit = function (
    this: http.Server,
    event: string | symbol,
    ...args: unknown[]
  ): boolean {
    if (event === "request") {
      const req = args[0] as http.IncomingMessage | undefined;
      if (req?.headers) {
        for (const name of Object.keys(req.headers)) {
          if (name.startsWith(INTERNAL_HEADER_PREFIX)) {
            delete req.headers[name];
          }
        }
        const remoteAddress = req.socket?.remoteAddress;
        if (remoteAddress) {
          req.headers[state.headerName] = `${state.token}:${remoteAddress}`;
        }
      }
    }
    return originalEmit.apply(this, [event, ...args] as Parameters<PatchedEmit>);
  } as PatchedEmit;

  patchedEmit.__slashstudioRemoteIpPatched = true;
  http.Server.prototype.emit = patchedEmit;
}

/**
 * Returns the raw peer socket address captured by instrumentation, or null if
 * the request did not carry a valid per-process token.
 */
export function getSocketRemoteIp(request: Request): string | null {
  const state = globalForRemoteAddress.__slashstudioRemoteAddress;
  if (!state) return null;

  const raw = request.headers.get(state.headerName);
  if (!raw) return null;

  const prefix = `${state.token}:`;
  if (!raw.startsWith(prefix)) return null;

  const value = raw.slice(prefix.length);
  return value || null;
}
