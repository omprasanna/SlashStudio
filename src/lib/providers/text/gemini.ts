import { GoogleGenAI, type Interactions } from "@google/genai";
import { abortError, requestSignal } from "../abort";
import { toSafeProviderError } from "../redact";
import {
  ProviderError,
  sanitizeModelId,
  type AdapterCredential,
  type TextGenerateRequest,
  type TextGenerateResult,
  type TextProviderAdapter,
  type TextStreamChunk,
} from "../types";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_REQUEST_TIMEOUT_MS = 45_000;
const GEMINI_STREAM_CONNECT_TIMEOUT_MS = 60_000;
const GEMINI_STREAM_IDLE_TIMEOUT_MS = 60_000;

function getGeminiModel(): string {
  return process.env.GEMINI_TEXT_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

function buildInteractionsInput(
  req: TextGenerateRequest
): Interactions.CreateModelInteractionParamsNonStreaming["input"] {
  const messages = req.messages;

  if (messages.length <= 1 && !req.image) {
    return messages[0]?.content ?? "";
  }

  if (messages.length <= 1 && req.image) {
    return [
      {
        type: "text",
        text: messages[0]?.content ?? "",
      },
      {
        type: "image",
        data: req.image.base64,
        mime_type: req.image.mimeType,
      },
    ];
  }

  const steps: Interactions.Step[] = messages.map((msg, idx) => {
    const isLastUser =
      idx === messages.length - 1 && msg.role === "user" && Boolean(req.image);

    if (msg.role === "assistant") {
      return {
        type: "model_output",
        content: [{ type: "text", text: msg.content }],
      };
    }

    const content: Interactions.Content[] = [{ type: "text", text: msg.content }];
    if (isLastUser && req.image) {
      content.push({
        type: "image",
        data: req.image.base64,
        mime_type: req.image.mimeType,
      });
    }

    return {
      type: "user_input",
      content,
    };
  });

  return steps;
}

export const geminiTextAdapter: TextProviderAdapter = {
  id: "gemini",
  supportsVision: true,
  adminPoolEligible: true,

  getModel() {
    return getGeminiModel();
  },

  async generateText(
    req: TextGenerateRequest,
    cred: AdapterCredential
  ): Promise<TextGenerateResult> {
    const apiKey = cred.apiKey ?? process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderError({
        provider: "gemini",
        code: "UNCONFIGURED",
        message: "GEMINI_API_KEY is not configured.",
        retryable: true,
      });
    }

    const model = sanitizeModelId(req.model) ?? getGeminiModel();
    try {
      const ai = new GoogleGenAI({ apiKey });
      const interaction = await ai.interactions.create(
        {
          model,
          input: buildInteractionsInput(req),
          system_instruction: req.systemInstruction,
          store: false,
          generation_config: {
            ...(typeof req.maxOutputTokens === "number"
              ? { max_output_tokens: req.maxOutputTokens }
              : {}),
            ...(typeof req.temperature === "number"
              ? { temperature: req.temperature }
              : {}),
          },
        },
        { signal: requestSignal(GEMINI_REQUEST_TIMEOUT_MS, req.signal) }
      );

      return {
        text: interaction.output_text ?? "",
        provider: "gemini",
        model,
        totalTokens: interaction.usage?.total_tokens ?? undefined,
      };
    } catch (error) {
      throw toSafeProviderError("gemini", error, [apiKey]);
    }
  },

  async *streamText(
    req: TextGenerateRequest,
    cred: AdapterCredential
  ): AsyncIterable<TextStreamChunk> {
    const apiKey = cred.apiKey ?? process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderError({
        provider: "gemini",
        code: "UNCONFIGURED",
        message: "GEMINI_API_KEY is not configured.",
        retryable: true,
      });
    }

    const model = sanitizeModelId(req.model) ?? getGeminiModel();
    const controller = new AbortController();
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    const onExternalAbort = () => {
      controller.abort(req.signal?.reason ?? abortError());
    };

    if (req.signal?.aborted) {
      throw toSafeProviderError(
        "gemini",
        req.signal.reason ?? abortError(),
        [apiKey]
      );
    }
    req.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const ai = new GoogleGenAI({ apiKey });
      connectTimer = setTimeout(() => {
        controller.abort(
          new DOMException("Connection timed out", "TimeoutError")
        );
      }, GEMINI_STREAM_CONNECT_TIMEOUT_MS);

      let stream;
      try {
        stream = await ai.interactions.create(
          {
            model,
            input: buildInteractionsInput(req),
            system_instruction: req.systemInstruction,
            store: false,
            stream: true,
            generation_config: {
              ...(typeof req.maxOutputTokens === "number"
                ? { max_output_tokens: req.maxOutputTokens }
                : {}),
              ...(typeof req.temperature === "number"
                ? { temperature: req.temperature }
                : {}),
            },
          },
          { signal: controller.signal }
        );
      } finally {
        if (connectTimer !== undefined) {
          clearTimeout(connectTimer);
          connectTimer = undefined;
        }
      }

      const iterator = stream[Symbol.asyncIterator]();
      try {
        while (true) {
          idleTimer = setTimeout(() => {
            controller.abort(
              new DOMException("Stream idle timeout", "TimeoutError")
            );
          }, GEMINI_STREAM_IDLE_TIMEOUT_MS);

          let next;
          try {
            next = await iterator.next();
          } finally {
            if (idleTimer !== undefined) {
              clearTimeout(idleTimer);
              idleTimer = undefined;
            }
          }
          if (next.done) break;
          const event = next.value;
          if (event.event_type === "step.delta") {
            if (event.delta?.type === "text" && event.delta.text) {
              yield { delta: event.delta.text };
            }
          } else if (event.event_type === "interaction.completed") {
            yield {
              delta: "",
              done: true,
              totalTokens: event.interaction?.usage?.total_tokens ?? undefined,
            };
          }
        }
      } finally {
        await iterator.return?.().catch(() => {});
      }
    } catch (error) {
      throw toSafeProviderError("gemini", error, [apiKey]);
    } finally {
      req.signal?.removeEventListener("abort", onExternalAbort);
      if (connectTimer !== undefined) clearTimeout(connectTimer);
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      controller.abort();
    }
  },
};
