import { abortError, requestSignal } from "../abort";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
  type ProviderId,
  type TextGenerateRequest,
  type TextGenerateResult,
  type TextStreamChunk,
} from "../types";

export interface OpenAICompatibleConfig {
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  extraHeaders?: Record<string, string>;
}

type OpenAIMessageContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    >;

function buildOpenAIMessages(req: TextGenerateRequest): Array<{
  role: "system" | "user" | "assistant";
  content: OpenAIMessageContent;
}> {
  const result: Array<{
    role: "system" | "user" | "assistant";
    content: OpenAIMessageContent;
  }> = [];

  if (req.systemInstruction) {
    result.push({ role: "system", content: req.systemInstruction });
  }

  req.messages.forEach((msg, index) => {
    const attachImage =
      index === req.messages.length - 1 &&
      msg.role === "user" &&
      Boolean(req.image);

    if (attachImage && req.image) {
      result.push({
        role: "user",
        content: [
          { type: "text", text: msg.content },
          {
            type: "image_url",
            image_url: {
              url: `data:${req.image.mimeType};base64,${req.image.base64}`,
            },
          },
        ],
      });
    } else {
      result.push({
        role: msg.role,
        content: msg.content,
      });
    }
  });

  return result;
}

function normalizeEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/chat/completions")
    ? trimmed
    : `${trimmed}/chat/completions`;
}

export async function generateOpenAICompatibleText(
  cfg: OpenAICompatibleConfig,
  req: TextGenerateRequest
): Promise<TextGenerateResult> {
  const endpoint = normalizeEndpoint(cfg.baseUrl);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
        ...cfg.extraHeaders,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: buildOpenAIMessages(req),
        stream: false,
        ...(typeof req.maxOutputTokens === "number"
          ? { max_tokens: req.maxOutputTokens }
          : {}),
        ...(typeof req.temperature === "number"
          ? { temperature: req.temperature }
          : {}),
      }),
      signal: requestSignal(45_000, req.signal),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw toSafeProviderError(
        cfg.provider,
        { status: response.status, message: errorText || `HTTP ${response.status}` },
        [cfg.apiKey]
      );
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: { total_tokens?: number };
    };

    const text = data.choices?.[0]?.message?.content ?? "";
    return {
      text,
      provider: cfg.provider,
      model: cfg.model,
      totalTokens: data.usage?.total_tokens,
    };
  } catch (error) {
    throw toSafeProviderError(cfg.provider, error, [cfg.apiKey]);
  }
}

const STREAM_CONNECT_TIMEOUT_MS = 60_000;
const STREAM_IDLE_TIMEOUT_MS = 60_000;

export async function* streamOpenAICompatibleText(
  cfg: OpenAICompatibleConfig,
  req: TextGenerateRequest
): AsyncIterable<TextStreamChunk> {
  const endpoint = normalizeEndpoint(cfg.baseUrl);
  let response: Response;
  const controller = new AbortController();
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const onExternalAbort = () => {
    controller.abort(req.signal?.reason ?? abortError());
  };

  if (req.signal?.aborted) {
    throw toSafeProviderError(
      cfg.provider,
      req.signal.reason ?? abortError(),
      [cfg.apiKey]
    );
  }
  req.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    connectTimer = setTimeout(() => {
      controller.abort(
        new DOMException("Connection timed out", "TimeoutError")
      );
    }, STREAM_CONNECT_TIMEOUT_MS);
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
        ...cfg.extraHeaders,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: buildOpenAIMessages(req),
        stream: true,
        ...(typeof req.maxOutputTokens === "number"
          ? { max_tokens: req.maxOutputTokens }
          : {}),
        ...(typeof req.temperature === "number"
          ? { temperature: req.temperature }
          : {}),
      }),
      signal: controller.signal,
    });
  } catch (error) {
    req.signal?.removeEventListener("abort", onExternalAbort);
    throw toSafeProviderError(cfg.provider, error, [cfg.apiKey]);
  } finally {
    if (connectTimer !== undefined) clearTimeout(connectTimer);
  }

  if (!response.ok) {
    req.signal?.removeEventListener("abort", onExternalAbort);
    const errorText = await response.text().catch(() => "");
    throw toSafeProviderError(
      cfg.provider,
      { status: response.status, message: errorText || `HTTP ${response.status}` },
      [cfg.apiKey]
    );
  }

  if (!response.body) {
    req.signal?.removeEventListener("abort", onExternalAbort);
    throw new ProviderError({
      provider: cfg.provider,
      code: "UNAVAILABLE",
      status: 503,
      message: `${cfg.provider} returned an empty response stream.`,
      retryable: true,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let totalTokens: number | undefined;

  const parseSseLine = (
    line: string
  ): { done: true } | { done: false; delta?: string } | null => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("data:")) return null;
    const payload = trimmed.slice(5).trim();
    if (payload === "[DONE]") {
      return { done: true };
    }
    try {
      const parsed = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: string | null } }>;
        usage?: { total_tokens?: number };
      };
      if (typeof parsed.usage?.total_tokens === "number") {
        totalTokens = parsed.usage.total_tokens;
      }
      const delta = parsed.choices?.[0]?.delta?.content;
      return delta ? { done: false, delta } : null;
    } catch {
      // Ignore partial or non-JSON keepalive comments.
      return null;
    }
  };

  try {
    while (true) {
      idleTimer = setTimeout(() => {
        controller.abort(
          new DOMException("Stream idle timeout", "TimeoutError")
        );
      }, STREAM_IDLE_TIMEOUT_MS);
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } finally {
        if (idleTimer !== undefined) {
          clearTimeout(idleTimer);
          idleTimer = undefined;
        }
      }
      const { value, done } = readResult;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const parsed = parseSseLine(line);
        if (!parsed) continue;
        if (parsed.done) {
          yield { delta: "", done: true, totalTokens };
          return;
        }
        if (parsed.delta) {
          yield { delta: parsed.delta };
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        const parsed = parseSseLine(line);
        if (!parsed) continue;
        if (parsed.done) {
          yield { delta: "", done: true, totalTokens };
          return;
        }
        if (parsed.delta) {
          yield { delta: parsed.delta };
        }
      }
    }

    yield { delta: "", done: true, totalTokens };
  } catch (error) {
    throw toSafeProviderError(cfg.provider, error, [cfg.apiKey]);
  } finally {
    req.signal?.removeEventListener("abort", onExternalAbort);
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    try {
      await reader.cancel();
    } catch {
      // The stream may already be closed or aborted.
    }
    controller.abort();
    reader.releaseLock();
  }
}
