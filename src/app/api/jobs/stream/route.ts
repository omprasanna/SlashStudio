import { asc, inArray, or } from "drizzle-orm";
import { getDb, jobs } from "@/db";
import { requireAdminResponse } from "@/lib/auth";
import { toJobUpdateEvent } from "@/lib/jobs/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const POLL_INTERVAL_MS = 2_000;
const HEARTBEAT_INTERVAL_MS = 20_000;
const MAX_STREAM_LIFETIME_MS = 240_000;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isTerminalStatus(status: string): boolean {
  return status === "ready" || status === "failed" || status === "cancelled";
}

function jobSignature(job: typeof jobs.$inferSelect): string {
  return [
    job.status,
    job.updatedAt,
    job.progressMessage ?? "",
    job.queuePosition ?? "",
    job.mediaAssetId ?? "",
    job.errorMessage ?? "",
  ].join("|");
}

export async function GET(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const encoder = new TextEncoder();
  const internalAbort = new AbortController();
  const onRequestAbort = () => internalAbort.abort();
  request.signal.addEventListener("abort", onRequestAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;

      const send = (chunk: string) => {
        if (closed || internalAbort.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
          internalAbort.abort();
        }
      };

      const close = () => {
        if (closed) return;
        closed = true;
        request.signal.removeEventListener("abort", onRequestAbort);
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      };

      // Flush headers immediately so EventSource connects cleanly.
      send(": heartbeat\n\n");

      const startedAt = Date.now();
      let lastHeartbeatAt = startedAt;
      const trackedJobIds = new Set<string>();
      const lastSignature = new Map<string, string>();
      const db = getDb();

      try {
        while (!closed && !internalAbort.signal.aborted) {
          if (Date.now() - startedAt >= MAX_STREAM_LIFETIME_MS) {
            break;
          }

          try {
            const trackedList = Array.from(trackedJobIds);
            const whereClause =
              trackedList.length > 0
                ? or(
                    inArray(jobs.status, ["queued", "processing"]),
                    inArray(jobs.id, trackedList)
                  )
                : inArray(jobs.status, ["queued", "processing"]);

            const rows = await db
              .select()
              .from(jobs)
              .where(whereClause)
              .orderBy(asc(jobs.createdAt), asc(jobs.id));

            for (const job of rows) {
              const sig = jobSignature(job);
              if (lastSignature.get(job.id) !== sig) {
                lastSignature.set(job.id, sig);
                send(
                  `event: job_update\ndata: ${JSON.stringify(
                    toJobUpdateEvent(job)
                  )}\n\n`
                );
              }

              if (isTerminalStatus(job.status)) {
                trackedJobIds.delete(job.id);
              } else {
                trackedJobIds.add(job.id);
              }
            }
          } catch (err) {
            console.error("[jobs/stream] Failed to poll job updates:", err);
          }

          const now = Date.now();
          if (now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
            send(": heartbeat\n\n");
            lastHeartbeatAt = now;
          }

          await sleep(POLL_INTERVAL_MS, internalAbort.signal);
        }
      } finally {
        close();
      }
    },
    cancel() {
      internalAbort.abort();
      request.signal.removeEventListener("abort", onRequestAbort);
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
