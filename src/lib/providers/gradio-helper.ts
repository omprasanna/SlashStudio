import { Client } from "@gradio/client";
import { abortError, requestSignal, withAbort } from "./abort";
import {
  MAX_PROVIDER_VIDEO_BYTES,
  readResponseBufferWithLimit,
  safeFetchMedia,
} from "./network";
import { ProviderError, sanitizeHfSpaceId } from "./types";

const HF_AUTH_ALLOWED_HOSTS: ReadonlyArray<RegExp> = [
  /(^|\.)hf\.space$/i,
  /(^|\.)huggingface\.co$/i,
];

export type HfTokenString = `hf_${string}`;

export function toHfToken(token?: string | null): HfTokenString | undefined {
  const trimmed = token?.trim();
  if (!trimmed || !trimmed.startsWith("hf_")) return undefined;
  return trimmed as HfTokenString;
}

export async function connectGradioSpace(
  spaceId: string,
  rawToken?: string | null,
  signal?: AbortSignal
): Promise<Client> {
  if (signal?.aborted) {
    throw abortError();
  }

  const cleanSpaceId = sanitizeHfSpaceId(spaceId);
  if (!cleanSpaceId) {
    throw new ProviderError({
      provider: "hf-zerogpu",
      code: "BAD_REQUEST",
      status: 400,
      message: "Invalid Hugging Face Space ID. Expected owner/space format.",
      retryable: false,
    });
  }

  const token = toHfToken(rawToken);
  const connectPromise = Client.connect(cleanSpaceId, token ? { token } : undefined);
  if (!signal) {
    return connectPromise;
  }

  // Close the client if it finishes connecting after the caller aborted.
  const guardedConnect = connectPromise.then((client) => {
    if (signal.aborted) {
      client.close();
      throw abortError();
    }
    return client;
  });

  return withAbort(guardedConnect, signal);
}

export interface GradioMediaRef {
  url: string;
}

export function extractGradioFileUrl(output: unknown): string | null {
  if (!output) return null;
  if (typeof output === "string" && /^https?:\/\//i.test(output)) {
    return output;
  }
  if (Array.isArray(output)) {
    for (const item of output) {
      const found = extractGradioFileUrl(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof output === "object") {
    const obj = output as Record<string, unknown>;
    if (typeof obj.url === "string" && /^https?:\/\//i.test(obj.url)) {
      return obj.url;
    }
    if (obj.video) {
      const found = extractGradioFileUrl(obj.video);
      if (found) return found;
    }
    if (obj.image) {
      const found = extractGradioFileUrl(obj.image);
      if (found) return found;
    }
    if (obj.value) {
      const found = extractGradioFileUrl(obj.value);
      if (found) return found;
    }
  }
  return null;
}

export async function fetchMediaBuffer(
  url: string,
  rawToken?: string | null,
  timeoutMs = 60_000,
  signal?: AbortSignal,
  maxBytes = MAX_PROVIDER_VIDEO_BYTES
): Promise<{ buffer: Buffer; mimeType: string | null }> {
  const headers: Record<string, string> = {};
  if (rawToken?.trim()) {
    headers.Authorization = `Bearer ${rawToken.trim()}`;
  }

  const response = await safeFetchMedia(url, {
    provider: "hf-zerogpu",
    headers,
    authAllowedHosts: HF_AUTH_ALLOWED_HOSTS,
    signal: requestSignal(timeoutMs, signal),
  });

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Failed to download Gradio output (HTTP ${response.status}).`);
  }

  const buffer = await readResponseBufferWithLimit(
    response,
    maxBytes,
    "hf-zerogpu"
  );
  return {
    buffer,
    mimeType: response.headers.get("content-type"),
  };
}

export async function resolveEndpointName(
  client: Client,
  preferredNames: readonly string[],
  signal?: AbortSignal
): Promise<string | number> {
  if (signal?.aborted) {
    throw abortError();
  }
  try {
    const api = signal
      ? await withAbort(client.view_api(), signal)
      : await client.view_api();
    const named = Object.keys(api.named_endpoints ?? {});
    for (const candidate of preferredNames) {
      if (named.includes(candidate)) return candidate;
    }
    if (named.length > 0) return named[0];
  } catch {
    if (signal?.aborted) {
      throw abortError();
    }
    // Fallback to fn_index 0 if view_api fails.
  }
  return 0;
}
