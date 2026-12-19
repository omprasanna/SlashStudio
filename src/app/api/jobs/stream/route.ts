import { asc, inArray } from "drizzle-orm";
import { db, jobs } from "@/db";
import { requireAdminResponse } from "@/lib/auth";
import { subscribeToJobUpdates } from "@/lib/queue/videoWorker";
import { toJobUpdateEvent } from "@/lib/jobs/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const encoder = new TextEncoder();
  let stopStream: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let release = () => {};

      const stop = () => {
        if (closed) return;
        closed = true;
        release();
        try {
          controller.close();
        } catch {
          // Already closed by the consumer.
        }
      };
      stopStream = stop;

      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          stop();
        }
      };

      const unsubscribe = subscribeToJobUpdates((event) => {
        send(`event: job_update\ndata: ${JSON.stringify(event)}\n\n`);
      });
      const heartbeat = setInterval(() => {
        send(": heartbeat\n\n");
      }, 20_000);
      const onAbort = () => stop();

      release = () => {
        unsubscribe();
        clearInterval(heartbeat);
        request.signal.removeEventListener("abort", onAbort);
      };

      if (request.signal.aborted) {
        stop();
        return;
      }
      request.signal.addEventListener("abort", onAbort, { once: true });

      // Flush headers immediately so SSE clients connect without waiting for
      // the first job update or the 20s heartbeat interval.
      send(": heartbeat\n\n");

      try {
        const activeJobs = db
          .select()
          .from(jobs)
          .where(inArray(jobs.status, ["queued", "processing"]))
          .orderBy(asc(jobs.createdAt), asc(jobs.id))
          .all();
        for (const job of activeJobs) {
          send(
            `event: job_update\ndata: ${JSON.stringify(
              toJobUpdateEvent(job)
            )}\n\n`
          );
        }
      } catch {
        // Initial snapshot is best-effort.
      }
    },
    cancel() {
      stopStream?.();
      stopStream = null;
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
