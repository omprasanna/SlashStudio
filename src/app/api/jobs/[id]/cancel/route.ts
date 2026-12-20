import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { firstRow, getDb, jobs, messages } from "@/db";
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
  const db = getDb();
  const existing = firstRow(
    await db.select().from(jobs).where(eq(jobs.id, id)).limit(1)
  );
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
  const cancelledJob = await db.transaction(async (tx) => {
    const updated = firstRow(
      await tx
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
        .returning()
    );

    if (updated && existing.messageId) {
      await tx
        .update(messages)
        .set({
          content: "Video generation cancelled.",
        })
        .where(eq(messages.id, existing.messageId));
    }

    return updated ?? null;
  });

  if (!cancelledJob) {
    const latest = firstRow(
      await db.select().from(jobs).where(eq(jobs.id, id)).limit(1)
    );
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
  emitJobUpdate(cancelledJob);
  await refreshQueuePositions();

  return NextResponse.json(
    { cancelled: true, job: cancelledJob },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
