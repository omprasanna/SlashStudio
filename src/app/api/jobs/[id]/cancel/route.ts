import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, jobs, messages, sqlite } from "@/db";
import { apiErrorResponse, requireAdminResponse } from "@/lib/auth";
import {
  abortJobExecution,
  emitJobUpdate,
  refreshQueuePositions,
} from "@/lib/queue/videoWorker";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const existing = db.select().from(jobs).where(eq(jobs.id, id)).get();
  if (!existing) {
    return apiErrorResponse("NOT_FOUND", "Job not found.", 404);
  }

  if (existing.status !== "queued" && existing.status !== "processing") {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Only queued or processing jobs can be cancelled.",
      409
    );
  }

  const now = Date.now();
  const cancelTx = sqlite.transaction(() => {
    const result = db
      .update(jobs)
      .set({
        status: "cancelled",
        progressMessage: "Cancelled",
        queuePosition: null,
        completedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(jobs.id, id),
          inArray(jobs.status, ["queued", "processing"])
        )
      )
      .run();

    if (result.changes === 1 && existing.messageId) {
      db.update(messages)
        .set({
          content: "Video generation cancelled.",
        })
        .where(eq(messages.id, existing.messageId))
        .run();
    }

    return result.changes;
  });

  const changes = cancelTx();

  if (changes !== 1) {
    const latest = db.select().from(jobs).where(eq(jobs.id, id)).get();
    if (latest?.status === "cancelled") {
      return NextResponse.json(
        { cancelled: true, job: latest },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Job is no longer active.",
      409
    );
  }

  abortJobExecution(id);
  const updated = db.select().from(jobs).where(eq(jobs.id, id)).get();
  if (updated) emitJobUpdate(updated);
  refreshQueuePositions();

  return NextResponse.json(
    { cancelled: true, job: updated },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
