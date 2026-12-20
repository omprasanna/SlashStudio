import { asc, eq } from "drizzle-orm";
import { ulid } from "ulid";
import { firstRow, getDb, messages, threads } from "@/db";
import { apiErrorResponse, getRequestAuthContext } from "@/lib/auth";
import { handleProviderRouteError, toErrorEnvelope } from "@/lib/providers/http";
import { routeTextStream } from "@/lib/providers/router";
import type { TextMessage, TextStreamChunk } from "@/lib/providers/types";

export const maxDuration = 300;

interface ChatRequestBody {
  threadId?: string;
  message?: string;
  history?: Array<{ role?: string; content?: string }>;
  preferredProvider?: string;
  preferredModel?: string;
}

const CHAT_SYSTEM_INSTRUCTION =
  "You are SlashStudio, a concise, helpful multimodal AI assistant. Respond clearly using clean Markdown.";

function formatSseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  );
}

function normalizeHistory(
  rawHistory: ChatRequestBody["history"]
): TextMessage[] {
  if (!Array.isArray(rawHistory)) return [];
  const items: TextMessage[] = [];
  for (const entry of rawHistory) {
    if (!entry || typeof entry.content !== "string") continue;
    const content = entry.content.trim();
    if (!content) continue;
    if (entry.role === "user" || entry.role === "assistant") {
      items.push({ role: entry.role, content });
    }
  }
  return items.slice(-20);
}

export async function POST(request: Request) {
  const auth = await getRequestAuthContext(request);
  if (auth.mode === "showcase") {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Sign in as Admin or supply Browser BYOK keys to chat.",
      401
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return apiErrorResponse("VALIDATION_ERROR", "Expected a JSON object.", 400);
  }

  const body = rawBody as ChatRequestBody;
  const userMessage =
    typeof body.message === "string" ? body.message.trim() : "";
  if (!userMessage) {
    return apiErrorResponse("VALIDATION_ERROR", "Message cannot be empty.", 400);
  }

  if (body.threadId != null && typeof body.threadId !== "string") {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "threadId must be a string.",
      400
    );
  }

  const isEphemeralByok = auth.mode === "byok";
  let threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
  let conversationMessages: TextMessage[] = normalizeHistory(body.history);
  let pendingThread: { id: string; title: string; createdAt: number } | null = null;
  const db = getDb();

  if (!isEphemeralByok && auth.isAdmin) {
    const now = Date.now();
    if (threadId) {
      const existingThread = firstRow(
        await db
          .select()
          .from(threads)
          .where(eq(threads.id, threadId))
          .limit(1)
      );
      if (!existingThread) {
        return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
      }
      if (conversationMessages.length === 0) {
        const storedRows = await db
          .select({ role: messages.role, content: messages.content })
          .from(messages)
          .where(eq(messages.threadId, threadId))
          .orderBy(asc(messages.createdAt));
        conversationMessages = storedRows
          .filter(
            (r): r is { role: "user" | "assistant"; content: string } =>
              (r.role === "user" || r.role === "assistant") &&
              r.content.trim().length > 0
          )
          .slice(-20);
      }
    } else {
      threadId = ulid();
      const title =
        userMessage.length > 48
          ? `${userMessage.slice(0, 48).trim()}...`
          : userMessage;
      pendingThread = { id: threadId, title, createdAt: now };
    }
  }

  // Strictly preserve the exact user message (never auto-enhance).
  const requestMessages: TextMessage[] = [
    ...conversationMessages,
    { role: "user", content: userMessage },
  ];

  const streamAbortController = new AbortController();
  const onRequestAbort = () => {
    streamAbortController.abort(request.signal.reason);
  };
  if (request.signal.aborted) {
    streamAbortController.abort(request.signal.reason);
  } else {
    request.signal.addEventListener("abort", onRequestAbort, { once: true });
  }

  let routed;
  try {
    routed = await routeTextStream({
      auth,
      request: {
        messages: requestMessages,
        systemInstruction: CHAT_SYSTEM_INSTRUCTION,
        signal: streamAbortController.signal,
      },
      preferredProvider: body.preferredProvider,
      preferredModel: body.preferredModel,
    });
  } catch (error) {
    request.signal.removeEventListener("abort", onRequestAbort);
    return handleProviderRouteError(error, [
      auth.byok?.apiKey,
      auth.byok?.accountId,
    ]);
  }

  const userMessageId = ulid();
  const assistantMessageId = ulid();

  if (!isEphemeralByok && auth.isAdmin && threadId) {
    const now = Date.now();
    try {
      const saved = await db.transaction(async (tx) => {
        if (pendingThread) {
          await tx.insert(threads).values({
            id: pendingThread.id,
            title: pendingThread.title,
            isShowcase: false,
            createdAt: pendingThread.createdAt,
            updatedAt: pendingThread.createdAt,
          });
        } else {
          const stillExists = firstRow(
            await tx
              .select({ id: threads.id })
              .from(threads)
              .where(eq(threads.id, threadId))
              .limit(1)
          );
          if (!stillExists) {
            return false;
          }
        }

        await tx.insert(messages).values({
          id: userMessageId,
          threadId,
          role: "user",
          command: null,
          content: userMessage,
          originalPrompt: userMessage,
          enhancedPrompt: null,
          flagsJson: null,
          providerUsed: null,
          modelUsed: null,
          fallbackReason: null,
          createdAt: now,
        });

        await tx
          .update(threads)
          .set({ updatedAt: now })
          .where(eq(threads.id, threadId));
        return true;
      });

      if (!saved) {
        request.signal.removeEventListener("abort", onRequestAbort);
        streamAbortController.abort();
        await routed.stream[Symbol.asyncIterator]().return?.().catch(() => {});
        return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
      }
    } catch (err) {
      console.error("[chat] Failed to persist user message:", err);
      request.signal.removeEventListener("abort", onRequestAbort);
      streamAbortController.abort();
      await routed.stream[Symbol.asyncIterator]().return?.().catch(() => {});
      return apiErrorResponse(
        "PROVIDER_ERROR",
        "Failed to save chat message.",
        500
      );
    }
  }

  let clientDisconnected = false;
  let fullText = "";
  let assistantPersisted = false;
  let activeIterator: AsyncIterator<TextStreamChunk> | null = null;
  const canPersistAssistant =
    !isEphemeralByok && auth.isAdmin && Boolean(threadId);

  const persistAssistantMessage = async (
    content: string,
    fallbackReason: string | null
  ): Promise<void> => {
    if (!canPersistAssistant || assistantPersisted || !threadId) return;
    assistantPersisted = true;
    const doneAt = Date.now();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(messages).values({
          id: assistantMessageId,
          threadId,
          role: "assistant",
          command: null,
          content,
          originalPrompt: null,
          enhancedPrompt: null,
          flagsJson: null,
          providerUsed: routed.provider,
          modelUsed: routed.model,
          fallbackReason,
          createdAt: doneAt,
        });

        await tx
          .update(threads)
          .set({ updatedAt: doneAt })
          .where(eq(threads.id, threadId));
      });
    } catch (err) {
      assistantPersisted = false;
      throw err;
    }
  };

  const combineFallbackReason = (errorMessage?: string): string | null => {
    const parts = [routed.fallbackReason, errorMessage].filter(
      (part): part is string => Boolean(part)
    );
    return parts.length > 0 ? parts.join("; ") : null;
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let totalTokens: number | undefined;

      try {
        controller.enqueue(
          formatSseEvent("meta", {
            threadId: threadId || null,
            userMessageId: isEphemeralByok ? null : userMessageId,
            messageId: assistantMessageId,
            provider: routed.provider,
            model: routed.model,
            fallbackReason: routed.fallbackReason,
          })
        );

        activeIterator = routed.stream[Symbol.asyncIterator]();
        while (true) {
          if (clientDisconnected) {
            throw new Error("Client disconnected before the response finished.");
          }
          const next = await activeIterator.next();
          if (next.done) break;
          const chunk = next.value;
          if (chunk.delta) {
            controller.enqueue(formatSseEvent("token", { delta: chunk.delta }));
            fullText += chunk.delta;
          }
          if (typeof chunk.totalTokens === "number") {
            totalTokens = chunk.totalTokens;
          }
        }

        if (clientDisconnected) {
          throw new Error("Client disconnected before the response finished.");
        }

        if (canPersistAssistant) {
          await persistAssistantMessage(fullText, routed.fallbackReason);
        }

        controller.enqueue(
          formatSseEvent("done", {
            threadId: threadId || null,
            messageId: assistantMessageId,
            usage: { tokens: totalTokens ?? null },
          })
        );
      } catch (error) {
        const envelope = toErrorEnvelope(error, [
          auth.byok?.apiKey,
          auth.byok?.accountId,
        ]);
        if (canPersistAssistant && fullText.length > 0 && !assistantPersisted) {
          try {
            await persistAssistantMessage(
              fullText,
              combineFallbackReason(envelope.message)
            );
          } catch {
            // Never let persistence failures mask the provider stream error.
          }
        }
        try {
          controller.enqueue(
            formatSseEvent("error", {
              error: {
                code: envelope.code,
                message: envelope.message,
                provider: envelope.provider,
                fallbackExhausted: envelope.fallbackExhausted ?? false,
              },
            })
          );
        } catch {
          // Client already disconnected.
        }
      } finally {
        request.signal.removeEventListener("abort", onRequestAbort);
        const iterator = activeIterator;
        activeIterator = null;
        if (iterator?.return) {
          try {
            await iterator.return();
          } catch {
            // Ignore iterator cleanup failures.
          }
        }
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      }
    },
    async cancel() {
      clientDisconnected = true;
      request.signal.removeEventListener("abort", onRequestAbort);
      streamAbortController.abort();
      if (canPersistAssistant && fullText.length > 0 && !assistantPersisted) {
        try {
          await persistAssistantMessage(
            fullText,
            combineFallbackReason(
              "Client disconnected before the response finished."
            )
          );
        } catch {
          // Ignore persistence failures during disconnect cleanup.
        }
      }
      const iterator = activeIterator;
      if (iterator?.return) {
        try {
          await iterator.return();
        } catch {
          // Ignore iterator cleanup failures.
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
